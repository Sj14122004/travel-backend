import compression from "compression";
import cookieParser from "cookie-parser";
import cors from "cors";
import express, { type RequestHandler } from "express";
import helmetModule, { type HelmetOptions } from "helmet";
import { createServer } from "http";
import mongoose from "mongoose";
import { assertEnv, env } from "./config/env.js";
import { startWorker, stopWorker } from "./jobs/queue.js";
import { captureError, flushErrors, startErrorTracking } from "./lib/errorTracking.js";
import { logger } from "./lib/logger.js";
import { closeRedis } from "./lib/redis.js";
import { errorMiddleware } from "./middlewares/error.js";
import { limits } from "./middlewares/rateLimits.js";
import { observeRequest } from "./middlewares/requestContext.js";
import { requireTrustedOrigin } from "./middlewares/security.js";
import adminRoutes from "./routes/adminRoutes.js";
import chatRoutes from "./routes/chatRoutes.js";
import healthRoutes, { markShuttingDown } from "./routes/healthRoutes.js";
import messageRoutes from "./routes/messageRoutes.js";
import requestRoutes from "./routes/requestRoutes.js";
import userRoutes from "./routes/userRoutes.js";
import { createSocketServer } from "./socket.js";
import { connectDB } from "./utils/connectDB.js";

assertEnv();
await startErrorTracking();

if (env.clientOrigins.length === 0) {
	logger.warn(
		"CLIENT_SERVER env var is not set - the deployed frontend's origin will be rejected by CORS."
	);
}

// Vercel compiles with settings that misread the type of this import.
const helmet = helmetModule as unknown as (
	options?: HelmetOptions
) => RequestHandler;

const app = express();
export const server = createServer(app);
export const io = createSocketServer(server);

app.set("io", io);
app.set("trust proxy", 1);
app.disable("x-powered-by");

app.use(observeRequest);
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));
app.use(
	cors({
		origin: env.allowedOrigins,
		methods: ["GET", "POST", "PUT", "DELETE"],
		credentials: true,
		maxAge: 600,
	})
);
app.use(compression()); // Brotli when the browser accepts it, otherwise gzip
app.use(healthRoutes);

app.get("/", (_req, res) => {
	res.send("Hello, World!");
});

app.use(limits.global);
app.use(requireTrustedOrigin);
app.use(express.json({ limit: "50kb" }));
app.use(cookieParser());

app.use((_req, res, next) => {
	// Answers are personal: browsers may keep them, shared caches may not.
	res.setHeader("Cache-Control", "private, no-cache");
	next();
});

app.use(async (_req, _res, next) => {
	try {
		await connectDB();
		next();
	} catch (error) {
		next(error);
	}
});

app.use("/api/v1/user", userRoutes);
app.use("/api/v1/request", requestRoutes);
app.use("/api/v1/chat", chatRoutes);
app.use("/api/v1/message", messageRoutes);
app.use("/api/v1/admin", adminRoutes);

app.use((_req, res) => {
	res.status(404).json({
		success: false,
		message: "Page not found",
	});
});

app.use(errorMiddleware);

/** Finishes what is in progress, then closes connections. */
const shutdown = async (reason: string, exitCode = 0) => {
	logger.info({ reason }, "Shutting down");
	markShuttingDown();
	setTimeout(() => process.exit(1), 15_000).unref();

	await io.close(); // Also stops new HTTP requests and waits for open ones
	await stopWorker();
	await mongoose.disconnect();
	await closeRedis();
	await flushErrors();
	process.exit(exitCode);
};

if (!env.isServerless && !env.isTest) {
	server.requestTimeout = 60_000;
	server.listen(env.port, () =>
		logger.info({ port: env.port, mode: env.nodeEnv }, "Server is working")
	);

	connectDB().catch(() => {}); // Logged already; requests try again
	if (env.runWorker) startWorker();

	process.once("SIGTERM", () => void shutdown("SIGTERM"));
	process.once("SIGINT", () => void shutdown("SIGINT"));
	process.once("uncaughtException", (error) => {
		logger.fatal({ err: error }, "Uncaught exception");
		captureError(error);
		void shutdown("uncaughtException", 1);
	});
}

process.on("unhandledRejection", (error) => {
	logger.error({ err: error }, "Unhandled rejection");
	captureError(error);
});

export default app;
