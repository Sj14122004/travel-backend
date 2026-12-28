// Loaded before the app with `node --import`, so libraries can be traced.
import { register } from "node:module";
import { env } from "./config/env.js";

if (env.otlpEndpoint) {
	register("@opentelemetry/instrumentation/hook.mjs", import.meta.url);

	const [
		{ NodeSDK },
		{ OTLPTraceExporter },
		{ HttpInstrumentation },
		{ ExpressInstrumentation },
		{ MongoDBInstrumentation },
		{ IORedisInstrumentation },
	] = await Promise.all([
		import("@opentelemetry/sdk-node"),
		import("@opentelemetry/exporter-trace-otlp-http"),
		import("@opentelemetry/instrumentation-http"),
		import("@opentelemetry/instrumentation-express"),
		import("@opentelemetry/instrumentation-mongodb"),
		import("@opentelemetry/instrumentation-ioredis"),
	]);

	const sdk = new NodeSDK({
		serviceName: process.env.OTEL_SERVICE_NAME || "travel-link-api",
		traceExporter: new OTLPTraceExporter(),
		instrumentations: [
			new HttpInstrumentation({
				ignoreIncomingRequestHook: (req) =>
					/^\/(health|metrics)/.test(req.url ?? ""),
			}),
			new ExpressInstrumentation(),
			// Statements are recorded without their values, which are personal data.
			new MongoDBInstrumentation({ enhancedDatabaseReporting: false }),
			new IORedisInstrumentation({ dbStatementSerializer: (command) => command }),
		],
	});
	sdk.start();

	for (const signal of ["SIGTERM", "SIGINT"] as const) {
		process.once(signal, () => void sdk.shutdown().catch(() => {}));
	}
}
