import type { NextFunction, Request, Response } from "express";
import { MulterError } from "multer";
import mongoose from "mongoose";
import { captureError } from "../lib/errorTracking.js";
import { logger } from "../lib/logger.js";
import ErrorHandler from "../utils/errorHandler.js";
import { uploadErrorMessage } from "./multer.js";

const toHttpError = (err: any): { status: number; message: string } => {
	if (err instanceof ErrorHandler) {
		return { status: err.statusCode, message: err.message };
	}
	if (err instanceof MulterError) {
		return { status: 400, message: uploadErrorMessage(err.code) };
	}
	if (err instanceof mongoose.Error.ValidationError) {
		return {
			status: 400,
			message: Object.values(err.errors)[0]?.message || "Invalid input",
		};
	}
	if (err instanceof mongoose.Error.CastError) {
		return { status: 400, message: "Invalid input" };
	}
	if (err?.code === 11000) {
		return { status: 409, message: "Already exists" };
	}
	// Malformed or oversized bodies rejected by express.json()
	if (err?.expose && err.status >= 400 && err.status < 500) {
		return { status: err.status, message: "Invalid request" };
	}
	return { status: 500, message: "Internal Server Error" };
};

export const errorMiddleware = (
	err: unknown,
	req: Request,
	res: Response,
	next: NextFunction
) => {
	if (res.headersSent) return next(err);

	const { status, message } = toHttpError(err);

	if (status >= 500) {
		logger.error({ err, method: req.method, route: req.route?.path }, "Request failed");
		captureError(err);
	}

	return res
		.status(status)
		.json({ success: false, message, requestId: res.locals.requestId });
};

type ControllerType = (
	req: Request<any, any, any, any>,
	res: Response,
	next: NextFunction
) => Promise<void | Response<any, Record<string, any>>>;

export const TryCatch =
	(passedFunc: ControllerType) =>
	async (req: Request, res: Response, next: NextFunction) => {
		try {
			await passedFunc(req, res, next);
		} catch (error) {
			next(error);
		}
	};
