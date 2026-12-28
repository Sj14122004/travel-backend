import { logger } from "./logger.js";
import { redis } from "./redis.js";

/**
 * Who is online, shared by every copy of the server. Each socket is one entry
 * that expires unless refreshed, so a crashed server cannot leave ghosts.
 */
const KEY = "presence";
export const PRESENCE_TTL_MS = 60_000;

const local = new Map<string, string>(); // socketId -> userId

export const refreshPresence = async () => {
	if (!redis || local.size === 0) return;
	const expiry = Date.now() + PRESENCE_TTL_MS;
	const entries = [...local].flatMap(([socketId, userId]) => [
		expiry,
		`${userId}:${socketId}`,
	]);
	try {
		await redis.zadd(KEY, ...entries);
	} catch (error) {
		logger.warn({ err: (error as Error).message }, "Presence refresh failed");
	}
};

export const addPresence = async (userId: string, socketId: string) => {
	local.set(socketId, userId);
	await refreshPresence();
};

export const removePresence = async (userId: string, socketId: string) => {
	local.delete(socketId);
	try {
		await redis?.zrem(KEY, `${userId}:${socketId}`);
	} catch {
		// The entry expires by itself.
	}
};

export const onlineUserIds = async (): Promise<string[]> => {
	if (redis) {
		try {
			const now = Date.now();
			await redis.zremrangebyscore(KEY, "-inf", now);
			const entries = await redis.zrangebyscore(KEY, now, "+inf");
			return [...new Set(entries.map((entry) => entry.split(":")[0]))];
		} catch {
			// Fall through to what this instance knows.
		}
	}
	return [...new Set(local.values())];
};
