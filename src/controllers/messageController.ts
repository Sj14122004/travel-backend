import { NEW_MESSAGE, NEW_MESSAGE_ALERT } from "../constants/events.js";
import { uploadAttachments } from "../lib/cloudinary.js";
import { emitEvent } from "../lib/helper.js";
import { TryCatch } from "../middlewares/error.js";
import { Chat } from "../models/chatModel.js";
import { Message } from "../models/messageModel.js";
import { User } from "../models/userModel.js";
import ErrorHandler from "../utils/errorHandler.js";

const PAGE_SIZE = 20;

export const sendAttachments = TryCatch(async (req, res, next) => {
	const { chatId } = req.body;
	const files = (req.files ?? []) as Express.Multer.File[];

	if (files.length === 0)
		return next(new ErrorHandler(400, "No attachments found"));

	const [chat, user] = await Promise.all([
		Chat.findOne({ _id: chatId, members: req.user }).lean<{
			members: unknown[];
		}>(),
		User.findById(req.user, "name").lean(),
	]);

	if (!chat || !user) return next(new ErrorHandler(404, "Chat not found"));

	const attachments = await uploadAttachments(files);

	const message = await Message.create({
		content: "",
		attachments,
		sender: req.user,
		chat: chatId,
	});

	emitEvent(req, NEW_MESSAGE, chat.members, {
		message: {
			_id: message._id,
			content: "",
			attachments,
			sender: { _id: req.user, name: user.name },
			chat: chatId,
			createdAt: message.createdAt,
		},
		chatId,
	});
	emitEvent(req, NEW_MESSAGE_ALERT, chat.members, { chatId });

	res.status(201).json({ success: true, message });
});

export const getMessages = TryCatch(async (req, res, next) => {
	const chatId = req.params.id;
	const { page } = req.query;

	if (!(await Chat.exists({ _id: chatId, members: req.user }))) {
		return next(new ErrorHandler(403, "You are not a member of this chat"));
	}

	const [messages, totalMessagesCount] = await Promise.all([
		Message.find({ chat: chatId })
			.sort({ createdAt: -1, _id: -1 })
			.skip((page - 1) * PAGE_SIZE)
			.limit(PAGE_SIZE)
			.populate("sender", "name")
			.lean(),
		Message.countDocuments({ chat: chatId }),
	]);

	return res.status(200).json({
		success: true,
		messages: messages.reverse(),
		totalPages: Math.ceil(totalMessagesCount / PAGE_SIZE) || 0,
	});
});
