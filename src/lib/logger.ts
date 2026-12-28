import { AsyncLocalStorage } from "node:async_hooks";
import { trace } from "@opentelemetry/api";
import { pino } from "pino";
import { env } from "../config/env.js";

export const requestContext = new AsyncLocalStorage<{ requestId: string }>();

/**
 * Structured JSON logs. Every line written during a request carries its
 * request ID. Log IDs, never request bodies, emails, tokens or messages; the
 * redact list is a second line of defence.
 */
export const logger = pino({
	level: env.logLevel,
	base: { service: "travel-link-api", instance: env.instanceId },
	mixin() {
		const requestId = requestContext.getStore()?.requestId;
		const traceId = trace.getActiveSpan()?.spanContext().traceId;
		return { ...(requestId && { requestId }), ...(traceId && { traceId }) };
	},
	redact: {
		paths: [
			"password",
			"email",
			"token",
			"to",
			"*.password",
			"*.email",
			"*.token",
			"*.to",
			"req.headers.cookie",
			"req.headers.authorization",
			'res.headers["set-cookie"]',
		],
		censor: "[redacted]",
	},
});
