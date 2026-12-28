import { LoginAttempt } from "../models/loginAttemptModel.js";
import { sha256 } from "./tokens.js";

export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;

const key = (email: string) => sha256(email.trim().toLowerCase());

export const isLocked = async (email: string) =>
	Boolean(
		await LoginAttempt.exists({
			_id: key(email),
			count: { $gte: MAX_FAILED_LOGINS },
			expiresAt: { $gt: new Date() },
		})
	);

export const recordFailedLogin = async (email: string) => {
	const now = new Date();
	const active = { $gt: ["$expiresAt", now] };
	const update = () =>
		LoginAttempt.updateOne(
			{ _id: key(email) },
			[
				{
					$set: {
						count: { $cond: [active, { $add: ["$count", 1] }, 1] },
						expiresAt: new Date(now.getTime() + LOCK_MINUTES * 60_000),
					},
				},
			],
			{ upsert: true, updatePipeline: true }
		);
	try {
		await update();
	} catch (error) {
		// Two first failures at the same moment: one insert loses, so repeat it.
		if ((error as { code?: number }).code !== 11000) throw error;
		await update();
	}
};

export const clearFailedLogins = (email: string) =>
	LoginAttempt.deleteOne({ _id: key(email) });
