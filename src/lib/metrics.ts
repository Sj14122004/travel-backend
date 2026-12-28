import client from "prom-client";
import { env } from "../config/env.js";

export const registry = new client.Registry();
registry.setDefaultLabels({ instance: env.instanceId });

if (!env.isTest) client.collectDefaultMetrics({ register: registry });

const labelNames = ["method", "route", "status"] as const;

/** Use this one across replicas: histogram_quantile(0.95, ...) */
export const requestDuration = new client.Histogram({
	name: "http_request_duration_seconds",
	help: "API latency by route",
	labelNames,
	buckets: [0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
	registers: [registry],
});

/** Ready-made P50/P95/P99 per route for this instance over the last 10 minutes. */
export const requestQuantiles = new client.Summary({
	name: "http_request_duration_quantiles_seconds",
	help: "API latency quantiles by route",
	labelNames: ["method", "route"] as const,
	percentiles: [0.5, 0.95, 0.99],
	maxAgeSeconds: 600,
	ageBuckets: 5,
	registers: [registry],
});

export const cacheRequests = new client.Counter({
	name: "cache_requests_total",
	help: "Cache lookups by result",
	labelNames: ["cache", "result"] as const,
	registers: [registry],
});

export const breakerState = new client.Gauge({
	name: "circuit_breaker_open",
	help: "1 while calls to the outside service are being short-circuited",
	labelNames: ["service"] as const,
	registers: [registry],
});

export const jobResults = new client.Counter({
	name: "jobs_total",
	help: "Background jobs by result",
	labelNames: ["job", "result"] as const,
	registers: [registry],
});
