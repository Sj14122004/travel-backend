import { cacheRequests } from "./metrics.js";
import { logger } from "./logger.js";
import { redis } from "./redis.js";

/**
 * Read-through cache. Without Redis it simply runs `load`: an in-process cache
 * would go stale as soon as a second copy of the server handled an update.
 */
export const cached = async <T>(
	name: string,
	key: string,
	ttlSeconds: number,
	load: () => Promise<T>
): Promise<T> => {
	if (!redis) return load();

	const fullKey = `cache:${name}:${key}`;

	try {
		const hit = await redis.get(fullKey);
		if (hit !== null) {
			cacheRequests.inc({ cache: name, result: "hit" });
			return JSON.parse(hit) as T;
		}
	} catch {
		cacheRequests.inc({ cache: name, result: "error" });
		return load();
	}

	cacheRequests.inc({ cache: name, result: "miss" });
	const value = await load();
	if (value !== null && value !== undefined) {
		redis
			.set(fullKey, JSON.stringify(value), "EX", ttlSeconds)
			.catch((error) => logger.warn({ err: error.message }, "Cache write failed"));
	}
	return value;
};

export const invalidate = async (name: string, ...keys: string[]) => {
	if (!redis || keys.length === 0) return;
	try {
		await redis.del(...keys.map((key) => `cache:${name}:${key}`));
	} catch (error) {
		logger.warn({ err: (error as Error).message }, "Cache invalidation failed");
	}
};

/** Lists have many keys (one per page), so they are cleared by changing a version. */
export const listVersion = async (name: string): Promise<string> => {
	if (!redis) return "0";
	try {
		return (await redis.get(`cache-version:${name}`)) ?? "0";
	} catch {
		return "0";
	}
};

export const invalidateList = async (name: string) => {
	if (!redis) return;
	try {
		await redis.incr(`cache-version:${name}`);
	} catch (error) {
		logger.warn({ err: (error as Error).message }, "Cache invalidation failed");
	}
};
