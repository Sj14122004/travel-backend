import { randomUUID } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { logger, requestContext } from "../lib/logger.js";
import { requestDuration, requestQuantiles } from "../lib/metrics.js";

/** Gives each request an ID, then logs and times it when it finishes. */
export const observeRequest = (
	req: Request,
	res: Response,
	next: NextFunction
) => {
	const incoming = req.get("x-request-id");
	const requestId =
		incoming && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
	const start = process.hrtime.bigint();

	res.locals.requestId = requestId;
	res.setHeader("X-Request-Id", requestId);

	requestContext.run({ requestId }, () => {
		res.on("finish", () => {
			const seconds = Number(process.hrtime.bigint() - start) / 1e9;
			// The route pattern, not the URL: URLs carry IDs and search terms.
			const route = req.route
				? `${req.baseUrl}${req.route.path === "/" ? "" : req.route.path}` || "/"
				: "unmatched";
			const { method } = req;

			if (!route.startsWith("/health") && route !== "/metrics") {
				requestDuration.observe(
					{ method, route, status: String(res.statusCode) },
					seconds
				);
				requestQuantiles.observe({ method, route }, seconds);
				logger.info(
					{
						method,
						route,
						status: res.statusCode,
						durationMs: Math.round(seconds * 1000),
						...(req.user && { userId: req.user }),
					},
					"request"
				);
			}
		});
		next();
	});
};
