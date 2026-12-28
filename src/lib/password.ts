import { Algorithm, hash, verify } from "@node-rs/argon2";
import bcrypt from "bcryptjs";

// OWASP baseline for argon2id: 19 MiB of memory, 2 passes, 1 lane.
const options = {
	algorithm: Algorithm.Argon2id,
	memoryCost: 19456,
	timeCost: 2,
	parallelism: 1,
};

export const hashPassword = (password: string) => hash(password, options);

/** Accounts created before the move to argon2id still hold bcrypt hashes. */
export const needsRehash = (stored: string) => !stored.startsWith("$argon2id$");

export const verifyPassword = (stored: string, password: string) =>
	needsRehash(stored)
		? bcrypt.compare(password, stored)
		: verify(stored, password);

let decoy: Promise<string> | undefined;

/** Does the same work as a real check, so timing does not reveal who has an account. */
export const verifyDecoy = async (password: string) => {
	decoy ??= hashPassword("no-such-account");
	await verify(await decoy, password);
	return false;
};
