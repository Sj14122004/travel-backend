import CircuitBreaker from "opossum";
import ErrorHandler from "../utils/errorHandler.js";
import { logger } from "./logger.js";
import { breakerState } from "./metrics.js";

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Retries with exponential backoff. Only wrap calls that are safe to repeat. */
export const withRetry = async <T>(
	run: () => Promise<T>,
	{ attempts = 3, baseDelayMs = 200 } = {}
): Promise<T> => {
	for (let attempt = 1; ; attempt++) {
		try {
			return await run();
		} catch (error) {
			if (attempt >= attempts || error instanceof ErrorHandler) throw error;
			await wait(baseDelayMs * 2 ** (attempt - 1) * (0.5 + Math.random() / 2));
		}
	}
};

/**
 * Puts a timeout and circuit breaker around an outside service. After repeated
 * failures, calls fail at once with a 503 for `resetTimeout`, then one trial
 * call decides whether to resume.
 */
export const protect = <Args extends unknown[], Result>(
	service: string,
	call: (...args: Args) => Promise<Result>,
	{
		timeout = 10_000,
		resetTimeout = 30_000,
		// Errors caused by the input, which say nothing about the service's health.
		isInputError = (_error: any): boolean => false,
	} = {}
) => {
	const breaker = new CircuitBreaker(call, {
		name: service,
		timeout,
		resetTimeout,
		errorThresholdPercentage: 50,
		volumeThreshold: 5,
		errorFilter: isInputError,
	});

	breakerState.set({ service }, 0);
	breaker.on("open", () => {
		breakerState.set({ service }, 1);
		logger.error({ outsideService: service }, "Circuit opened");
	});
	breaker.on("close", () => {
		breakerState.set({ service }, 0);
		logger.info({ outsideService: service }, "Circuit closed");
	});

	return async (...args: Args): Promise<Result> => {
		try {
			return await breaker.fire(...args);
		} catch (error) {
			const code = (error as { code?: string }).code;
			logger.warn(
				{ outsideService: service, code, err: (error as Error).message },
				"Outside service call failed"
			);
			if (code === "EOPENBREAKER" || code === "ETIMEDOUT") {
				throw new ErrorHandler(
					503,
					"This service is temporarily unavailable. Please try again shortly."
				);
			}
			throw error;
		}
	};
};
