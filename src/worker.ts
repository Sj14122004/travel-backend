// Optional: runs background jobs in their own process. Set RUN_WORKER=false on
// the API servers when you use it.
import { assertEnv } from "./config/env.js";
import { startWorker, stopWorker } from "./jobs/queue.js";
import { logger } from "./lib/logger.js";
import { closeRedis } from "./lib/redis.js";

assertEnv();
startWorker();
logger.info("Worker started");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
	process.once(signal, async () => {
		await stopWorker();
		await closeRedis();
		process.exit(0);
	});
}
