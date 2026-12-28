import { REFETCH_CHATS } from "../constants/events.js";
import { enqueueCleanup } from "../jobs/queue.js";
import { emitEvent, forgetContacts, toPage } from "../lib/helper.js";
import { TryCatch } from "../middlewares/error.js";
import { Chat } from "../models/chatModel.js";
import { Message } from "../models/messageModel.js";
import { inTransaction } from "../utils/connectDB.js";
import ErrorHandler from "../utils/errorHandler.js";

const PAGE_SIZE = 30;

type Member = { _id: string; name?: string; avatar?: { url?: string } };

const otherMember = (members: (Member | null)[], userId: string) =>
	members.find((member) => member?._id && String(member._id) !== userId);

export const getAllChats = TryCatch(async (req, res) => {
	const { page } = req.query;

	const rows = await Chat.find({ members: req.user })
		.sort({ _id: 1 })
		.skip((page - 1) * PAGE_SIZE)
		.limit(PAGE_SIZE + 1)
		.populate("members", "name avatar")
		.lean();

	const { items, hasMore } = toPage(rows, PAGE_SIZE);

	const chats = items.flatMap((chat: any) => {
		const other = otherMember(chat.members, req.user!);
		// Skip chats whose other member no longer exists
		if (!other) return [];
		return {
			_id: chat._id,
			name: other.name || "Unknown User",
			avatar: other.avatar?.url ? [other.avatar.url] : [],
			members: [other._id],
		};
	});

	return res.status(200).json({ success: true, chats, page, hasMore });
});

export const getChatDetails = TryCatch(async (req, res, next) => {
	const chat: any = await Chat.findOne({
		_id: req.params.id,
		members: req.user,
	})
		.populate("members", "name avatar")
		.lean();

	const other = chat && otherMember(chat.members, req.user!);

	if (!other) {
		return next(new ErrorHandler(404, "Chat does not exists"));
	}

	res.status(200).json({
		success: true,
		chat: {
			_id: chat._id,
			name: other.name,
			avatar: other.avatar?.url ? [other.avatar.url] : [],
			members: chat.members.map((member: Member) => member._id),
		},
	});
});

export const deleteChat = TryCatch(async (req, res, next) => {
	const chatId = req.params.id;

	const removed = await inTransaction(async (session) => {
		const chat = await Chat.findOneAndDelete(
			{ _id: chatId, members: req.user },
			{ session }
		).lean<{ members: unknown[] }>();
		if (!chat) return null;

		const messages = await Message.find(
			{ chat: chatId, "attachments.0": { $exists: true } },
			"attachments",
			{ session }
		).lean<{ attachments: { public_id: string; url: string }[] }[]>();

		await Message.deleteMany({ chat: chatId }, { session });

		return {
			members: chat.members,
			files: messages.flatMap(({ attachments }) =>
				attachments.map(({ public_id, url }) => ({ public_id, url }))
			),
		};
	});

	if (!removed) {
		return next(new ErrorHandler(404, "Chat does not exists"));
	}

	await forgetContacts(removed.members);
	await enqueueCleanup(removed.files);
	emitEvent(req, REFETCH_CHATS, removed.members);

	res.status(200).json({
		success: true,
		message: "Chat deleted successfully",
	});
});
