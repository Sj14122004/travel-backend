import type { QueryFilter } from "mongoose";
import { env } from "../config/env.js";
import { enqueueCleanup } from "../jobs/queue.js";
import {
	cached,
	invalidate,
	invalidateList,
	listVersion,
} from "../lib/cache.js";
import { uploadAvatar } from "../lib/cloudinary.js";
import { toPage } from "../lib/helper.js";
import { TryCatch } from "../middlewares/error.js";
import { Requests } from "../models/requestModel.js";
import {
	CARD_FIELDS,
	OWN_FIELDS,
	PUBLIC_FIELDS,
	User,
	type UserModel,
} from "../models/userModel.js";
import ErrorHandler from "../utils/errorHandler.js";

const PAGE_SIZE = 20;

/** Call after anything that changes what other people see of a user. */
const refreshPublicData = (userId: string) =>
	Promise.all([invalidate("profile", userId), invalidateList("popular")]);

const escapeRegex = (value: string) =>
	value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export const getProfile = TryCatch(async (req, res, next) => {
	const { id } = req.params;

	const user = await cached("profile", id, 300, () =>
		User.findOne({ _id: id, isVerified: true }, PUBLIC_FIELDS).lean()
	);

	if (!user) return next(new ErrorHandler(404, "User not found"));

	return res.status(200).json({ success: true, user });
});

export const getMyProfile = TryCatch(async (req, res, next) => {
	const user = await User.findById(req.user, OWN_FIELDS).lean();

	if (!user) return next(new ErrorHandler(404, "User not found"));

	return res.status(200).json({ success: true, user });
});

export const getPopularUsers = TryCatch(async (req, res) => {
	const { page } = req.query;
	const version = await listVersion("popular");

	const { items, hasMore } = await cached(
		"popular",
		`${version}:${page}`,
		60,
		async () =>
			toPage(
				await User.find(
					{
						isVerified: true,
						isLookingForTraveller: true,
						rating: { $gte: 10 },
					},
					CARD_FIELDS
				)
					.sort({ _id: 1 })
					.skip((page - 1) * PAGE_SIZE)
					.limit(PAGE_SIZE + 1)
					.lean(),
				PAGE_SIZE
			)
	);

	res.status(200).json({ success: true, users: items, page, hasMore });
});

export const updateProfile = TryCatch(async (req, res, next) => {
	const photo = req.file;
	const avatar = photo && (await uploadAvatar(photo));

	const before = await User.findByIdAndUpdate(
		req.user,
		{
			...req.body,
			...(avatar && { avatar: { _id: avatar.public_id, url: avatar.url } }),
		},
		{ projection: "avatar", runValidators: true }
	).lean();

	if (!before) return next(new ErrorHandler(404, "User not found"));

	if (avatar) {
		// Only after the new photo is saved, so a failure never leaves no photo.
		await enqueueCleanup([
			{ public_id: before.avatar._id, url: before.avatar.url },
		]);
	}
	await refreshPublicData(req.user!);

	res
		.status(200)
		.json({ success: true, message: "Profile updated successfully" });
});

export const updateTravellerStatus = TryCatch(async (req, res, next) => {
	const { destination, date, explore } = req.body;

	const user = await User.findById(req.user, "isLookingForTraveller").lean();

	if (!user) return next(new ErrorHandler(404, "User not found"));

	if (!explore && user.isLookingForTraveller) {
		await User.updateOne(
			{ _id: req.user },
			{
				$set: { isLookingForTraveller: false },
				$unset: { destination: 1, date: 1 },
			}
		);
	} else {
		if (!destination || !date) {
			return next(
				new ErrorHandler(
					400,
					"Please enter destination place and date of visit"
				)
			);
		}

		if (new Date(date) < new Date()) {
			return next(
				new ErrorHandler(400, "Date of visit should be in the future")
			);
		}

		await User.updateOne(
			{ _id: req.user },
			{
				isLookingForTraveller: true,
				destination: destination.toLowerCase(),
				date: new Date(date),
			}
		);
	}

	await refreshPublicData(req.user!);

	res.status(200).json({
		success: true,
		message: "Traveller status updated successfully",
	});
});

export const updateRating = TryCatch(async (req, res, next) => {
	const { id } = req.body;
	const me = req.user!;

	// The condition and the change are one step, so two quick clicks can never
	// count the same person twice.
	const added = await User.updateOne(
		{ _id: id, isVerified: true, reviews: { $ne: me } },
		{ $addToSet: { reviews: me }, $inc: { rating: 1 } }
	);

	if (added.modifiedCount) {
		const notification = { requestType: "upvote", sender: me, receiver: id };
		if (!(await Requests.exists(notification))) {
			await Requests.create(notification);
		}
	} else {
		const removed = await User.updateOne(
			{ _id: id, reviews: me },
			{ $pull: { reviews: me }, $inc: { rating: -1 } }
		);
		if (!removed.matchedCount) {
			return next(new ErrorHandler(404, "User not found"));
		}
	}

	await refreshPublicData(id);

	res
		.status(200)
		.json({ success: true, message: "Rating updated successfully" });
});

export const hasUpvotedProfile = TryCatch(async (req, res, next) => {
	const user = await User.findById(req.params.id, {
		reviews: { $elemMatch: { $eq: req.user } },
	}).lean();

	if (!user) return next(new ErrorHandler(404, "User not found"));

	res
		.status(200)
		.json({ success: true, isPresent: Boolean(user.reviews?.length) });
});

export const searchTravellers = TryCatch(async (req, res) => {
	const { destination, age, sex, page } = req.query;

	const filter: QueryFilter<UserModel> = {
		_id: { $ne: req.user },
		isVerified: true,
		isLookingForTraveller: true,
	};

	// Destinations are stored in lower case.
	if (destination) {
		filter.destination = { $regex: escapeRegex(destination.toLowerCase()) };
	}
	if (age) {
		filter.dob = {
			$gte: new Date(Date.now() - age * 365 * 24 * 60 * 60 * 1000),
		};
	}
	if (sex) filter.sex = sex;

	const rows = await User.find(filter, CARD_FIELDS)
		.sort({ _id: 1 })
		.skip((page - 1) * PAGE_SIZE)
		.limit(PAGE_SIZE + 1)
		.maxTimeMS(5000)
		.lean();

	const { items, hasMore } = toPage(rows, PAGE_SIZE);

	return res.status(200).json({ success: true, users: items, page, hasMore });
});

/** Relay servers for video calls. Sent only to logged in users, never built into the site. */
export const getIceServers = TryCatch(async (_req, res) => {
	const { urls, username, credential } = env.turn;
	const iceServers: object[] = [{ urls: "stun:stun.relay.metered.ca:80" }];
	if (urls.length && username && credential) {
		iceServers.push({ urls, username, credential });
	}
	res.status(200).json({ success: true, iceServers });
});
