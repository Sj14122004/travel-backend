// Creates the first admin: npm run db:make-admin -- someone@example.com
import mongoose from "mongoose";
import { AuditLog } from "../models/auditLogModel.js";
import { User } from "../models/userModel.js";
import { connectDB } from "../utils/connectDB.js";

const email = process.argv[2];
if (!email) {
	console.error("Usage: npm run db:make-admin -- <email>");
	process.exit(1);
}

await connectDB();
const user = await User.findOneAndUpdate(
	{ email, isVerified: true },
	{ role: "admin" }
);
if (user) {
	await AuditLog.create({
		actor: user._id,
		action: "user.role.bootstrap",
		target: user._id,
		details: { from: user.role ?? "user", to: "admin" },
	});
}
console.log(user ? `${user.name} is now an admin` : "No verified user has that email");
await mongoose.disconnect();
process.exit(user ? 0 : 1);
