import { MongoMemoryReplSet } from "mongodb-memory-server";
import type { TestProject } from "vitest/node";

declare module "vitest" {
	interface ProvidedContext {
		mongoUrl: string;
	}
}

/** A throwaway database. TEST_MONGO_URL can point at a local replica set instead. */
export default async function setup(project: TestProject) {
	const given = process.env.TEST_MONGO_URL;
	if (given) {
		if (!/^mongodb:\/\/(localhost|127\.0\.0\.1)/.test(given)) {
			throw new Error("TEST_MONGO_URL must be a local database");
		}
		project.provide("mongoUrl", given);
		return;
	}
	const mongo = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
	project.provide("mongoUrl", mongo.getUri());
	return async () => {
		await mongo.stop();
	};
}
