import { Queue, Worker, type Job } from "bullmq";
import { env } from "../config/env.js";
import { deleteFile, type StoredFile } from "../lib/cloudinary.js";
import { logger } from "../lib/logger.js";
import { jobResults } from "../lib/metrics.js";
import { createRedis } from "../lib/redis.js";
import { withRetry } from "../lib/resilience.js";
import { sendEmail, type EmailJob } from "../utils/sendEmail.js";

type Jobs = {
	email: EmailJob;
	"delete-files": { files: StoredFile[] };
};

const QUEUE = "travel-link";

const handlers: { [Name in keyof Jobs]: (data: Jobs[Name]) => Promise<void> } =
	{
		email: sendEmail,
		"delete-files": async ({ files }) => {
			await Promise.all(files.map(deleteFile));
		},
	};

// A serverless function is frozen once it responds, so nothing would be left
// running to work through a queue. There the job runs before the response.
const useQueue =
	Boolean(env.redisUrl) && !env.isServerless && !env.isTest;

let queue: Queue | undefined;
let worker: Worker | undefined;

const getQueue = () =>
	(queue ??= new Queue(QUEUE, {
		connection: createRedis({
			maxRetriesPerRequest: 1,
			enableOfflineQueue: false,
			commandTimeout: 2000,
		}),
		defaultJobOptions: {
			attempts: 5,
			backoff: { type: "exponential", delay: 2000 },
			// Finished jobs hold email addresses and codes, so drop them at once.
			removeOnComplete: true,
			removeOnFail: { age: 24 * 3600, count: 1000 },
		},
	}));

const run = async <Name extends keyof Jobs>(name: Name, data: Jobs[Name]) => {
	try {
		await handlers[name](data);
		jobResults.inc({ job: name, result: "ok" });
	} catch (error) {
		jobResults.inc({ job: name, result: "failed" });
		throw error;
	}
};

/** Queues a job, or runs it here with retries when there is no usable queue. */
export const enqueue = async <Name extends keyof Jobs>(
	name: Name,
	data: Jobs[Name]
) => {
	if (useQueue) {
		try {
			await getQueue().add(name, data);
			return;
		} catch (error) {
			logger.error(
				{ job: name, err: (error as Error).message },
				"Queue unavailable, running the job directly"
			);
		}
	}
	await withRetry(() => run(name, data));
};

/** For clean-up nobody is waiting on: a failure is logged, never shown to the user. */
export const enqueueCleanup = async (files: StoredFile[]) => {
	if (files.length === 0) return;
	try {
		await enqueue("delete-files", { files });
	} catch (error) {
		logger.error(
			{ err: (error as Error).message, files: files.map((f) => f.public_id) },
			"Could not delete files"
		);
	}
};

export const startWorker = () => {
	if (!useQueue || worker) return;
	getQueue();
	worker = new Worker(
		QUEUE,
		(job: Job) => run(job.name as keyof Jobs, job.data),
		{
			connection: createRedis({ maxRetriesPerRequest: null }),
			concurrency: 5,
		}
	);
	worker.on("failed", (job, error) =>
		logger.error(
			{ job: job?.name, attempt: job?.attemptsMade, err: error.message },
			"Job failed"
		)
	);
	worker.on("error", (error) =>
		logger.warn({ err: error.message }, "Worker error")
	);
};

export const stopWorker = async () => {
	await worker?.close();
	await queue?.close();
};
