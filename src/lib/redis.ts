import { Redis, type RedisOptions } from "ioredis";
import { env } from "../config/env.js";
import { logger } from "./logger.js";

const clients: Redis[] = [];

export const createRedis = (options: RedisOptions = {}): Redis => {
	const client = new Redis(env.redisUrl, {
		connectTimeout: 5000,
		retryStrategy: (attempt) => Math.min(attempt * 200, 5000),
		...options,
	});
	let lastLogged = 0;
	client.on("error", (error) => {
		// Reconnect attempts fail often; log at most once every 10 seconds.
		if (Date.now() - lastLogged < 10_000) return;
		lastLogged = Date.now();
		logger.error({ err: error.message }, "Redis connection error");
	});
	clients.push(client);
	return client;
};

/**
 * Shared client for short commands. It fails fast, so an outage makes callers
 * fall back instead of hanging. Null when REDIS_URL is not configured.
 */
export const redis: Redis | null = env.redisUrl
	? createRedis({
			commandTimeout: 1000,
			maxRetriesPerRequest: 1,
			enableOfflineQueue: false,
	  })
	: null;

export const closeRedis = async () => {
	await Promise.allSettled(
		clients.map(async (client) => {
			try {
				await client.quit();
			} catch {
				client.disconnect();
			}
		})
	);
};
