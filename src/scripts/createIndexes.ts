// Creates missing indexes. Never drops one or changes a document.
// Shows the plan by default; add --apply to build them.
import mongoose from "mongoose";
import { AuditLog } from "../models/auditLogModel.js";
import { Chat } from "../models/chatModel.js";
import { LoginAttempt } from "../models/loginAttemptModel.js";
import { Message } from "../models/messageModel.js";
import { Requests } from "../models/requestModel.js";
import { User } from "../models/userModel.js";
import { connectDB } from "../utils/connectDB.js";

const apply = process.argv.includes("--apply");
let failed = 0;

await connectDB();
console.log(`Database: ${mongoose.connection.host}/${mongoose.connection.name}`);

for (const model of [User, Chat, Message, Requests, AuditLog, LoginAttempt]) {
	const collection = (model as mongoose.Model<any>).collection;
	const existing = await collection.indexes().catch(() => []);
	const have = new Set(existing.map((index) => JSON.stringify(index.key)));

	for (const [key, { background, ...options }] of (
		model as mongoose.Model<any>
	).schema.indexes() as [Record<string, 1 | -1>, any][]) {
		const name = `${collection.name} ${JSON.stringify(key)}`;
		if (have.has(JSON.stringify(key))) {
			console.log(`exists   ${name}`);
		} else if (!apply) {
			console.log(`missing  ${name}`);
		} else {
			try {
				await collection.createIndex(key, options);
				console.log(`created  ${name}`);
			} catch (error) {
				failed++;
				console.error(`FAILED   ${name}: ${(error as Error).message}`);
			}
		}
	}
}

if (!apply) console.log("\nNothing was changed. Run again with -- --apply to create the missing ones.");
await mongoose.disconnect();
process.exit(failed ? 1 : 0);
