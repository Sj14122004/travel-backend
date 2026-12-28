import type { NextFunction, Request, Response } from "express";
import type { ZodType } from "zod";
import ErrorHandler from "../utils/errorHandler.js";

type Part = "body" | "query" | "params";

/**
 * Checks and replaces one part of the request. Unknown keys are dropped and
 * types are enforced, so objects such as {"$ne": null} never reach a query.
 */
export const validate =
	(part: Part, schema: ZodType) =>
	(req: Request, _res: Response, next: NextFunction) => {
		const result = schema.safeParse(req[part] ?? {});
		if (!result.success) {
			return next(new ErrorHandler(400, result.error.issues[0].message));
		}
		req[part] = result.data as any;
		next();
	};
