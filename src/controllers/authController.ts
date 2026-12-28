import type { CookieOptions } from "express";
import { env } from "../config/env.js";
import { enqueue, enqueueCleanup } from "../jobs/queue.js";
import { uploadAvatar } from "../lib/cloudinary.js";
import { clearFailedLogins, isLocked, LOCK_MINUTES, recordFailedLogin } from "../lib/lockout.js";
import { logger } from "../lib/logger.js";
import {
	hashPassword,
	needsRehash,
	verifyDecoy,
	verifyPassword,
} from "../lib/password.js";
import {
	hashCode,
	newResetToken,
	newVerificationCode,
	safeEqual,
	sha256,
} from "../lib/tokens.js";
import { isHuman } from "../lib/turnstile.js";
import { AUTH_COOKIE, forgetSession, signSession } from "../middlewares/auth.js";
import { TryCatch } from "../middlewares/error.js";
import { User } from "../models/userModel.js";
import ErrorHandler from "../utils/errorHandler.js";

const MIN_AGE = 10;
const MAX_CODE_ATTEMPTS = 5;
const CODE_MINUTES = 5;
const RESET_MINUTES = 30;
const INVALID_LOGIN = "Invalid email or password";

const cookieOptions: CookieOptions = {
	httpOnly: true,
	secure: true,
	sameSite: env.cookieSameSite,
	path: "/",
};

const minutesFromNow = (minutes: number) =>
	new Date(Date.now() + minutes * 60_000);

const ageOn = (dob: Date, now = new Date()) => {
	const age = now.getFullYear() - dob.getFullYear();
	const months = now.getMonth() - dob.getMonth();
	const beforeBirthday =
		months < 0 || (months === 0 && now.getDate() < dob.getDate());
	return beforeBirthday ? age - 1 : age;
};

export const registerUser = TryCatch(async (req, res, next) => {
	const { email, password, dob, ...details } = req.body;
	const photo = req.file;

	if (ageOn(dob) < MIN_AGE) {
		return next(
			new ErrorHandler(400, `User must be at least ${MIN_AGE} years old`)
		);
	}
	if (!photo) {
		return next(new ErrorHandler(400, "Please upload a photo"));
	}

	const existing = await User.findOne({ email }, "isVerified avatar").lean();
	if (existing?.isVerified) {
		return next(new ErrorHandler(400, "Email already exists"));
	}

	const [hashedPassword, avatar] = await Promise.all([
		hashPassword(password),
		uploadAvatar(photo),
	]);

	if (existing) {
		// An earlier sign up that was never verified makes way for this one.
		await User.deleteOne({ _id: existing._id, isVerified: false });
		await enqueueCleanup([
			{ public_id: existing.avatar._id, url: existing.avatar.url },
		]);
	}

	const code = newVerificationCode();
	const user = new User({
		...details,
		email,
		dob,
		password: hashedPassword,
		avatar: { _id: avatar.public_id, url: avatar.url },
		verifyTokenExpiry: minutesFromNow(CODE_MINUTES),
		verifyAttempts: 0,
	});
	user.verifyToken = hashCode(String(user._id), code);

	try {
		await user.save();
	} catch (error) {
		await enqueueCleanup([avatar]);
		throw error;
	}

	try {
		await enqueue("email", { template: "verification", to: email, code });
	} catch {
		return next(new ErrorHandler(500, "Error sending verification email"));
	}

	return res.status(201).json({
		success: true,
		message: "User registered successfully. Verification email sent.",
		// Only what the next page needs. The code must never be in here.
		user: { _id: user._id, name: user.name },
	});
});

export const verifyUser = TryCatch(async (req, res, next) => {
	const { id, token } = req.body;
	const invalid = new ErrorHandler(401, "Invalid token or token expired");

	// Counting the attempt and reading the code in one step means parallel
	// guesses cannot get past the limit.
	const user = await User.findOneAndUpdate(
		{
			_id: id,
			isVerified: false,
			verifyTokenExpiry: { $gt: new Date() },
			verifyAttempts: { $lt: MAX_CODE_ATTEMPTS },
		},
		{ $inc: { verifyAttempts: 1 } }
	)
		.select("+verifyToken")
		.lean();

	if (!user?.verifyToken || !safeEqual(user.verifyToken, hashCode(id, token))) {
		return next(invalid);
	}

	await User.updateOne(
		{ _id: id },
		{
			$set: { isVerified: true },
			$unset: { verifyToken: 1, verifyTokenExpiry: 1, verifyAttempts: 1 },
		}
	);

	res.status(200).json({
		success: true,
		message: "User verified successfully. Login to continue",
	});
});

export const loginUser = TryCatch(async (req, res, next) => {
	const { email, password, cloudflareToken } = req.body;

	if (!(await isHuman(cloudflareToken, req.ip))) {
		return next(new ErrorHandler(403, "Invalid reCAPTCHA token"));
	}

	if (await isLocked(email)) {
		return next(
			new ErrorHandler(
				429,
				`Too many failed attempts. Please try again in ${LOCK_MINUTES} minutes.`
			)
		);
	}

	const user = await User.findOne({ email, isVerified: true }).select(
		"+password +tokenVersion"
	);

	const isMatch = user
		? await verifyPassword(user.password, password)
		: await verifyDecoy(password);

	if (!user || !isMatch) {
		await recordFailedLogin(email);
		return next(new ErrorHandler(400, INVALID_LOGIN));
	}

	await clearFailedLogins(email);

	if (needsRehash(user.password)) {
		await User.updateOne(
			{ _id: user._id, password: user.password },
			{ password: await hashPassword(password) }
		);
	}

	res
		.status(200)
		.cookie(AUTH_COOKIE, signSession(user), {
			...cookieOptions,
			maxAge: 7 * 24 * 60 * 60 * 1000,
		})
		.json({
			success: true,
			message: `Welcome back ${user.name}`,
			user: {
				_id: user._id,
				name: user.name,
				email: user.email,
				dob: user.dob,
				sex: user.sex,
				city: user.city,
				smoking: user.smoking,
				alcohol: user.alcohol,
				avatar: user.avatar,
				bio: user.bio,
				isLookingForTraveller: user.isLookingForTraveller,
				destination: user.destination,
				date: user.date,
				rating: user.rating,
			},
		});
});

export const logoutUser = TryCatch(async (_req, res) => {
	res
		.status(200)
		.clearCookie(AUTH_COOKIE, cookieOptions)
		.json({ success: true, message: "User logged out successfully" });
});

export const forgotPassword = TryCatch(async (req, res) => {
	const { email } = req.body;
	const token = newResetToken();

	const user = await User.findOneAndUpdate(
		{ email, isVerified: true },
		{
			resetTokenHash: sha256(token),
			resetTokenExpiry: minutesFromNow(RESET_MINUTES),
		},
		{ projection: "_id" }
	).lean();

	if (user) {
		// The token is after the #, so it is never sent to a server or put in logs.
		const link = `${env.clientUrl}/reset-password#${token}`;
		try {
			await enqueue("email", { template: "password-reset", to: email, link });
		} catch (error) {
			logger.error({ err: (error as Error).message }, "Reset email not sent");
		}
	}

	// The same answer either way, so this cannot be used to look up accounts.
	res.status(200).json({
		success: true,
		message: "If that email has an account, a reset link is on its way",
	});
});

export const resetPassword = TryCatch(async (req, res, next) => {
	const { token, password } = req.body;
	const valid = {
		resetTokenHash: sha256(token),
		resetTokenExpiry: { $gt: new Date() },
	};

	if (!(await User.exists(valid))) {
		return next(new ErrorHandler(400, "Invalid or expired link"));
	}

	const user = await User.findOneAndUpdate(
		valid,
		{
			$set: { password: await hashPassword(password) },
			$unset: { resetTokenHash: 1, resetTokenExpiry: 1 },
			$inc: { tokenVersion: 1 },
		},
		{ projection: "email" }
	).lean();

	if (!user) return next(new ErrorHandler(400, "Invalid or expired link"));

	await Promise.all([
		forgetSession(String(user._id)),
		clearFailedLogins(user.email),
	]);

	res.status(200).json({
		success: true,
		message: "Password changed successfully. Login to continue",
	});
});
