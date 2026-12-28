import mongoose, { Schema } from "mongoose";

type LoginAttempt = { _id: string; count: number; expiresAt: Date };

/**
 * Failed logins per email, stored hashed. Kept in the database so the lock holds
 * across every copy of the server, and for emails with no account, so being
 * locked does not reveal that an account exists.
 */
const schema = new Schema<LoginAttempt>(
	{
		_id: { type: String, required: true },
		count: { type: Number, required: true },
		expiresAt: { type: Date, required: true },
	},
	{ autoIndex: false }
);

schema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const LoginAttempt =
	(mongoose.models?.LoginAttempt as mongoose.Model<LoginAttempt>) ||
	mongoose.model<LoginAttempt>("LoginAttempt", schema);
