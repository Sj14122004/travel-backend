import {
	createHash,
	createHmac,
	randomBytes,
	randomInt,
	timingSafeEqual,
} from "node:crypto";
import { env } from "../config/env.js";

export const newVerificationCode = () =>
	randomInt(0, 100_000).toString().padStart(5, "0");

/** Keyed, because a plain hash of a 5 digit code can be reversed instantly. */
export const hashCode = (userId: string, code: string) =>
	createHmac("sha256", env.jwtSecret).update(`${userId}:${code}`).digest("hex");

export const newResetToken = () => randomBytes(32).toString("base64url");

export const sha256 = (value: string) =>
	createHash("sha256").update(value).digest("hex");

export const safeEqual = (a: string, b: string) => {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
};
