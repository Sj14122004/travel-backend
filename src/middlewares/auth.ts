import type { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { env } from "../config/env.js";
import { cached, invalidate } from "../lib/cache.js";
import { User, type Role } from "../models/userModel.js";
import ErrorHandler from "../utils/errorHandler.js";

export const AUTH_COOKIE = "tripunitetoken";
const LOGIN_REQUIRED = "Please login to access this resource";

type Session = { role: Role; tokenVersion: number };

export const signSession = (user: { _id: unknown; tokenVersion?: number }) =>
	jwt.sign({ _id: user._id, v: user.tokenVersion ?? 0 }, env.jwtSecret, {
		algorithm: "HS256",
		expiresIn: "7d",
	});

const loadSession = (userId: string) =>
	cached<Session | null>("session", userId, 60, async () => {
		const user = await User.findById(userId, "role tokenVersion").lean();
		return user
			? { role: user.role ?? "user", tokenVersion: user.tokenVersion ?? 0 }
			: null;
	});

export const forgetSession = (userId: string) => invalidate("session", userId);

/** Returns the user behind a cookie, or null if it is missing, forged, expired or revoked. */
export const authenticateToken = async (token: unknown) => {
	if (typeof token !== "string" || !token) return null;

	let payload: { _id: string; v?: number };
	try {
		payload = jwt.verify(token, env.jwtSecret, {
			algorithms: ["HS256"],
		}) as typeof payload;
	} catch {
		return null;
	}

	const session = await loadSession(payload._id);
	// Resetting a password raises the version, which signs out every device.
	if (!session || session.tokenVersion !== (payload.v ?? 0)) return null;
	return { id: payload._id, role: session.role };
};

export const isAuthenticated = async (
	req: Request,
	_res: Response,
	next: NextFunction
) => {
	try {
		const user = await authenticateToken(req.cookies?.[AUTH_COOKIE]);
		if (!user) return next(new ErrorHandler(401, LOGIN_REQUIRED));
		req.user = user.id;
		req.role = user.role;
		next();
	} catch (error) {
		next(error);
	}
};

export const requireRole =
	(...roles: Role[]) =>
	(req: Request, _res: Response, next: NextFunction) =>
		req.role && roles.includes(req.role)
			? next()
			: next(new ErrorHandler(403, "You are not authorized to do this"));
