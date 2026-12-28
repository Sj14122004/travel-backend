import type { NextFunction, Request, Response } from "express";
import { env } from "../config/env.js";
import ErrorHandler from "../utils/errorHandler.js";

export const isAllowedOrigin = (origin: string) =>
	env.allowedOrigins.includes(origin.replace(/\/$/, ""));

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * CSRF protection. The login cookie is sent across sites because the frontend
 * and API are on different domains, so every request that changes something
 * must come from our own frontend. Browsers always send Origin on these
 * requests and pages cannot forge it.
 */
export const requireTrustedOrigin = (
	req: Request,
	_res: Response,
	next: NextFunction
) => {
	if (SAFE.has(req.method)) return next();

	const origin = req.get("origin");
	const crossSite = req.get("sec-fetch-site") === "cross-site";

	if (origin ? !isAllowedOrigin(origin) : crossSite) {
		return next(new ErrorHandler(403, "Request blocked: untrusted origin"));
	}
	next();
};
