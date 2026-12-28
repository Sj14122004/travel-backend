import type { QueryFilter } from "mongoose";
import { REFETCH_CHATS } from "../constants/events.js";
import { emitEvent, forgetContacts, toPage } from "../lib/helper.js";
import { TryCatch } from "../middlewares/error.js";
import { Chat } from "../models/chatModel.js";
import { Requests, type RequestModel } from "../models/requestModel.js";
import { User } from "../models/userModel.js";
import { inTransaction } from "../utils/connectDB.js";
import ErrorHandler from "../utils/errorHandler.js";

const PAGE_SIZE = 20;

export const sendFriendRequest = TryCatch(async (req, res, next) => {
	const { receiver } = req.body;

	if (receiver === req.user) {
		return next(
			new ErrorHandler(400, "You cannot send a friend request to yourself")
		);
	}

	const [user, request, chat] = await Promise.all([
		User.exists({ _id: receiver, isVerified: true }),
		Requests.exists({
			requestType: "friend",
			$or: [
				{ sender: req.user, receiver },
				{ sender: receiver, receiver: req.user },
			],
		}),
		Chat.exists({ members: { $all: [req.user, receiver] } }),
	]);

	if (!user) return next(new ErrorHandler(400, "User not found"));
	if (request) return next(new ErrorHandler(400, "Request already sent"));
	if (chat) return next(new ErrorHandler(400, "You are already friends"));

	try {
		await Requests.create({
			requestType: "friend",
			sender: req.user,
			receiver,
		});
	} catch (error) {
		if ((error as { code?: number }).code === 11000) {
			return next(new ErrorHandler(400, "Request already sent"));
		}
		throw error;
	}

	return res.status(201).json({
		success: true,
		message: "Request sent successfully",
	});
});

export const acceptFriendRequest = TryCatch(async (req, res, next) => {
	const { requestId, accept } = req.body;

	// Taking the request, creating the chat and telling the sender happen
	// together. Deleting it first means a double click finds nothing to accept.
	const members = await inTransaction(async (session) => {
		const request = await Requests.findOneAndDelete(
			{ _id: requestId, receiver: req.user, requestType: "friend" },
			{ session }
		).lean();
		if (!request) return null;

		const pair = [String(request.sender), String(request.receiver)];

		if (accept) {
			const existing = await Chat.exists({ members: { $all: pair } }).session(
				session
			);
			if (!existing) await Chat.create([{ members: pair }], { session });
		}

		await Requests.create(
			[
				{
					requestType: accept ? "accept" : "reject",
					sender: request.receiver,
					receiver: request.sender,
				},
			],
			{ session }
		);
		return pair;
	});

	if (!members) return next(new ErrorHandler(400, "Request not found"));

	await forgetContacts(members);
	emitEvent(req, REFETCH_CHATS, members);

	return res.status(200).json({
		success: true,
		message: `Request ${accept ? "accepted" : "rejected"} successfully`,
	});
});

export const deleteNotification = TryCatch(async (req, res, next) => {
	const { deletedCount } = await Requests.deleteOne({
		_id: req.params.id,
		receiver: req.user,
	});

	if (!deletedCount) return next(new ErrorHandler(400, "Request not found"));

	return res.status(200).json({
		success: true,
		message: "Notification deleted successfully",
	});
});

const listRequests = (
	filter: QueryFilter<RequestModel>,
	page: number,
	person: "sender" | "receiver",
	fields: string,
	limit = PAGE_SIZE
) =>
	Requests.find(filter)
		.sort({ createdAt: -1, _id: -1 })
		.skip((page - 1) * limit)
		.limit(limit + 1)
		.populate(person, fields)
		.lean()
		.then((rows) => {
			const { items, hasMore } = toPage(rows, limit);
			// The other person may have deleted their account.
			return { requests: items.filter((row) => row[person]), hasMore };
		});

export const getAllNotifications = TryCatch(async (req, res) => {
	const { page } = req.query;
	const result = await listRequests(
		{ receiver: req.user } as QueryFilter<RequestModel>,
		page,
		"sender",
		"name avatar"
	);
	return res.status(200).json({ success: true, page, ...result });
});

export const getFriendRequests = TryCatch(async (req, res) => {
	const { page } = req.query;
	const result = await listRequests(
		{ receiver: req.user, requestType: "friend" } as QueryFilter<RequestModel>,
		page,
		"sender",
		"name avatar dob"
	);
	return res.status(200).json({ success: true, page, ...result });
});

export const getRecentActivity = TryCatch(async (req, res) => {
	const { requests } = await listRequests(
		{ sender: req.user } as QueryFilter<RequestModel>,
		1,
		"receiver",
		"name avatar dob",
		4
	);
	return res.status(200).json({ success: true, requests });
});

export const markAllAsRead = TryCatch(async (req, res) => {
	await Requests.updateMany({ receiver: req.user, read: false }, { read: true });

	return res.status(200).json({
		success: true,
		message: "All notifications marked as read",
	});
});

export const getUnreadNotifications = TryCatch(async (req, res) => {
	const unreadNotifications = await Requests.countDocuments({
		receiver: req.user,
		read: false,
	});

	return res.status(200).json({ success: true, unreadNotifications });
});
