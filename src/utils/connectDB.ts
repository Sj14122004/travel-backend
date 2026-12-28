import mongoose, { type ClientSession } from "mongoose";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

let connecting: Promise<unknown> | undefined;

/**
 * Resolves once the database is usable. A failed attempt is forgotten, so the
 * next request tries again instead of failing until the server is restarted.
 */
export const connectDB = async () => {
	if (mongoose.connection.readyState === 1) return;

	connecting ??= mongoose
		.connect(env.mongoUrl, {
			dbName: env.mongoDbName,
			serverSelectionTimeoutMS: 10_000,
			socketTimeoutMS: 45_000,
			maxPoolSize: env.mongoPoolSize,
			minPoolSize: env.isServerless ? 0 : 2,
			maxIdleTimeMS: 60_000,
			waitQueueTimeoutMS: 10_000,
			autoIndex: false,
			autoCreate: false,
		})
		.then(() => logger.info("Database connected"))
		.catch((error) => {
			logger.error({ err: error.message }, "Database connection failed");
			throw error;
		})
		.finally(() => {
			connecting = undefined;
		});

	await connecting;
};

/** All writes inside succeed together or not at all. Needs a replica set (Atlas is one). */
export const inTransaction = <T>(work: (session: ClientSession) => Promise<T>) =>
	mongoose.connection.transaction(work, {
		writeConcern: { w: "majority" },
	}) as Promise<T>;
