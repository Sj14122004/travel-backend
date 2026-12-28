import { Router } from "express";
import mongoose from "mongoose";
import { env } from "../config/env.js";
import { registry } from "../lib/metrics.js";
import { redis } from "../lib/redis.js";
import { safeEqual } from "../lib/tokens.js";
import { connectDB } from "../utils/connectDB.js";

const app = Router();

let shuttingDown = false;
export const markShuttingDown = () => {
	shuttingDown = true;
};

const within = <T>(ms: number, work: Promise<T>) => {
	let timer: NodeJS.Timeout;
	return Promise.race([
		work,
		new Promise<never>((_, reject) => {
			timer = setTimeout(() => reject(new Error("Timed out")), ms);
		}),
	]).finally(() => clearTimeout(timer));
};

const passes = async (work: () => Promise<unknown>) => {
	try {
		await within(3000, work());
		return true;
	} catch {
		return false;
	}
};

/** Is the process alive? If not, restart it. */
app.get("/health/live", (_req, res) => {
	res.json({ status: "ok", version: env.version });
});

/** Can it serve users? If not, send traffic elsewhere. */
app.get("/health/ready", async (_req, res) => {
	const [database, cache] = await Promise.all([
		passes(async () => {
			await connectDB();
			await mongoose.connection.db!.admin().ping();
		}),
		redis ? passes(() => redis!.ping()) : null,
	]);
	// Redis being down slows the site but does not break it.
	const ready = database && !shuttingDown;

	res.status(ready ? 200 : 503).json({
		status: ready ? "ok" : "unavailable",
		checks: {
			database: database ? "ok" : "failed",
			redis: cache === null ? "not configured" : cache ? "ok" : "failed",
		},
		version: env.version,
	});
});

app.get("/metrics", async (req, res) => {
	const given = req.get("authorization") ?? "";
	if (!env.metricsToken || !safeEqual(given, `Bearer ${env.metricsToken}`)) {
		return res.status(404).json({ success: false, message: "Page not found" });
	}
	res.type(registry.contentType).send(await registry.metrics());
});

export default app;
