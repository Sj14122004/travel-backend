import type { Request } from "express";
import { rateLimit } from "express-rate-limit";
import { RedisStore } from "rate-limit-redis";
import { env } from "../config/env.js";
import { redis } from "../lib/redis.js";

const MINUTE = 60 * 1000;

const limiter = (
	name: string,
	windowMs: number,
	limit: number,
	perUser = false
) =>
	rateLimit({
		windowMs,
		limit,
		standardHeaders: "draft-7",
		legacyHeaders: false,
		skip: () => env.isTest && process.env.TEST_RATE_LIMITS !== "true",
		// If Redis is down, let people in rather than taking the site down.
		passOnStoreError: true,
		...(perUser && { keyGenerator: (req: Request) => req.user ?? req.ip ?? "" }),
		...(redis && {
			store: new RedisStore({
				prefix: `limit:${name}:`,
				sendCommand: (command: string, ...args: string[]) =>
					redis!.call(command, ...args) as Promise<any>,
			}),
		}),
		message: {
			success: false,
			message: "Too many requests. Please try again later.",
		},
	});

export const limits = {
	global: limiter("global", 15 * MINUTE, 1000),
	login: limiter("login", 15 * MINUTE, 20),
	register: limiter("register", 60 * MINUTE, 10),
	verify: limiter("verify", 15 * MINUTE, 20),
	passwordReset: limiter("password-reset", 60 * MINUTE, 5),
	search: limiter("search", MINUTE, 60, true),
	forms: limiter("forms", MINUTE, 60, true),
	uploads: limiter("uploads", MINUTE, 20, true),
};
