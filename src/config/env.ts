import dotenv from "dotenv";

// Tests must never pick up the real .env file, which may point at a live database.
if (process.env.NODE_ENV?.trim() !== "test") {
	dotenv.config({ path: process.env.DOTENV_PATH || "./.env" });
}

const num = (value: string | undefined, fallback: number) => {
	const parsed = Number(value);
	return value && Number.isFinite(parsed) ? parsed : fallback;
};

const list = (value: string | undefined) =>
	value
		?.split(",")
		.map((item) => item.trim().replace(/\/$/, ""))
		.filter(Boolean) ?? [];

const nodeEnv = process.env.NODE_ENV?.trim() || "development";
const isProduction = nodeEnv === "production";
const sameSite = (process.env.COOKIE_SAMESITE?.trim().toLowerCase() ||
	"none") as "none" | "lax" | "strict";

const clientOrigins = list(process.env.CLIENT_SERVER);

export const env = {
	nodeEnv,
	isProduction,
	isTest: nodeEnv === "test",
	isServerless: process.env.VERCEL === "1",
	port: num(process.env.PORT, 3000),
	instanceId: process.env.INSTANCE_ID || process.env.HOSTNAME || "local",
	version:
		process.env.APP_VERSION || process.env.VERCEL_GIT_COMMIT_SHA || "dev",

	mongoUrl: process.env.MONGO_URL || "",
	mongoDbName: process.env.MONGO_DB_NAME || "tripunite",
	mongoPoolSize: num(
		process.env.MONGO_POOL_SIZE,
		process.env.VERCEL === "1" ? 5 : 20
	),
	redisUrl: process.env.REDIS_URL || "",

	jwtSecret: process.env.JWT_SECRET || "",
	cookieSameSite: sameSite,
	clientOrigins,
	allowedOrigins: isProduction
		? clientOrigins
		: ["http://localhost:5173", "http://localhost:4173", ...clientOrigins],
	// Links in emails always point at the first configured frontend.
	clientUrl: clientOrigins[0] || "http://localhost:5173",

	turnstileSecret: process.env.SECRET_KEY || "",
	cloudinary: {
		cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
		api_key: process.env.CLOUDINARY_API_KEY,
		api_secret: process.env.CLOUDINARY_API_SECRET,
	},
	smtp: {
		service: process.env.SMTP_SERVICE,
		host: process.env.SMTP_HOST,
		port: num(process.env.SMTP_PORT, 587),
		user: process.env.SMTP_MAIL,
		pass: process.env.APP_PASSWORD,
	},
	turn: {
		urls: list(process.env.TURN_URLS),
		username: process.env.TURN_USERNAME || "",
		credential: process.env.TURN_CREDENTIAL || "",
	},

	metricsToken: process.env.METRICS_TOKEN || "",
	sentryDsn: process.env.SENTRY_DSN || "",
	otlpEndpoint: process.env.OTEL_EXPORTER_OTLP_ENDPOINT || "",
	logLevel: process.env.LOG_LEVEL || (nodeEnv === "test" ? "silent" : "info"),
	runWorker: process.env.RUN_WORKER !== "false",
};

export const assertEnv = () => {
	const missing = [
		["MONGO_URL", env.mongoUrl],
		["JWT_SECRET", env.jwtSecret],
	]
		.filter(([, value]) => !value)
		.map(([name]) => name);

	if (missing.length) {
		throw new Error(
			`Missing required environment variables: ${missing.join(", ")}`
		);
	}
};
