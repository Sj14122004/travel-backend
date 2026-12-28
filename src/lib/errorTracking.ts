import { env } from "../config/env.js";

type Sentry = typeof import("@sentry/node");
let sentry: Sentry | undefined;

/** Does nothing until SENTRY_DSN is set. */
export const startErrorTracking = async () => {
	if (!env.sentryDsn || sentry) return;
	sentry = await import("@sentry/node");
	sentry.init({
		dsn: env.sentryDsn,
		environment: env.nodeEnv,
		release: env.version,
		// Errors only: tracing goes through our own OpenTelemetry setup, so leave
		// out the integrations that patch libraries.
		defaultIntegrations: false,
		dataCollection: {
			userInfo: false,
			cookies: false,
			httpHeaders: false,
			httpBodies: [],
			urlQueryParams: false,
		},
		beforeSend(event) {
			delete event.request?.cookies;
			delete event.request?.data;
			delete event.request?.headers;
			delete event.user;
			return event;
		},
	});
};

export const captureError = (error: unknown) => {
	sentry?.captureException(error);
};

export const flushErrors = async () => {
	await sentry?.flush(2000);
};
