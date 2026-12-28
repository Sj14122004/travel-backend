import { createAdapter } from "@socket.io/redis-adapter";
import cookieParser from "cookie-parser";
import type { Server as HttpServer } from "node:http";
import { Server, type Socket } from "socket.io";
import type { ZodType, z } from "zod";
import { env } from "./config/env.js";
import {
	ANSWER,
	ICE_CANDIDATE,
	INIT_VIDEO_CALL,
	NEW_MESSAGE,
	NEW_MESSAGE_ALERT,
	OFFER,
	ONLINE_USERS,
	SEND_OFFER,
	START_TYPING,
	START_VIDEO_CALL,
	STOP_TYPING,
	STOP_VIDEO_CALL,
} from "./constants/events.js";
import { contactsOf, userRoom } from "./lib/helper.js";
import { logger } from "./lib/logger.js";
import {
	addPresence,
	onlineUserIds,
	PRESENCE_TTL_MS,
	refreshPresence,
	removePresence,
} from "./lib/presence.js";
import { createRedis } from "./lib/redis.js";
import { socketSchemas } from "./lib/schemas.js";
import { AUTH_COOKIE, authenticateToken } from "./middlewares/auth.js";
import { isAllowedOrigin } from "./middlewares/security.js";
import { Chat } from "./models/chatModel.js";
import { Message } from "./models/messageModel.js";
import { User } from "./models/userModel.js";
import { connectDB } from "./utils/connectDB.js";
import ErrorHandler from "./utils/errorHandler.js";

const WINDOW_MS = 10_000;
const MAX_EVENTS = 200;
const MAX_MESSAGES = 30;

const counter = (limit: number) => {
	let count = 0;
	let resetAt = 0;
	return () => {
		const now = Date.now();
		if (now > resetAt) {
			count = 0;
			resetAt = now + WINDOW_MS;
		}
		return ++count <= limit;
	};
};

export const createSocketServer = (server: HttpServer) => {
	const io = new Server(server, {
		cors: {
			origin: env.allowedOrigins,
			methods: ["GET", "POST"],
			credentials: true,
		},
		// CORS does not cover WebSocket connections, so check the origin here too.
		allowRequest: (req, callback) => {
			const { origin } = req.headers;
			callback(null, !origin || isAllowedOrigin(origin));
		},
		maxHttpBufferSize: 100_000,
	});

	if (env.redisUrl && !env.isServerless) {
		const publisher = createRedis();
		const subscriber = createRedis();
		io.adapter(createAdapter(publisher, subscriber));
	}

	io.use((socket, next) => {
		const refuse = () =>
			next(new ErrorHandler(401, "Please login to access this resource"));

		cookieParser()(socket.request as any, {} as any, async () => {
			try {
				await connectDB();
				const session = await authenticateToken(
					(socket.request as any).cookies?.[AUTH_COOKIE]
				);
				const user =
					session && (await User.findById(session.id, "name").lean());
				if (!user) return refuse();
				socket.data.user = { id: session.id, name: user.name };
				next();
			} catch {
				refuse();
			}
		});
	});

	const heartbeat = setInterval(refreshPresence, PRESENCE_TTL_MS / 3);
	heartbeat.unref();

	io.on("connection", (socket: Socket) => {
		const user = socket.data.user as { id: string; name: string };
		const allowEvent = counter(MAX_EVENTS);
		const allowMessage = counter(MAX_MESSAGES);

		/** Registers a handler that only ever sees checked data and cannot crash the server. */
		const on = <Schema extends ZodType>(
			event: string,
			schema: Schema,
			handler: (data: z.infer<Schema>, raw: any) => Promise<void>
		) =>
			socket.on(event, async (raw: unknown) => {
				if (!allowEvent()) return;
				const parsed = schema.safeParse(raw);
				if (!parsed.success) return;
				try {
					await handler(parsed.data, raw);
				} catch (error) {
					logger.error({ event, err: (error as Error).message }, "Socket event failed");
				}
			});

		/** Drops anyone the sender does not share a chat with. */
		const reachable = async (members: string[]) => {
			const contacts = await contactsOf(user.id);
			return members.filter((id) => contacts.includes(id)).map(userRoom);
		};

		const relay = async (
			members: string[],
			event: string,
			data?: object,
			includeSelf = false
		) => {
			const rooms = await reachable(members);
			if (rooms.length === 0) return;
			const target = includeSelf ? io.to(rooms) : socket.to(rooms);
			data ? target.emit(event, data) : target.emit(event);
		};

		socket.join(userRoom(user.id));

		const announce = async () => {
			socket.broadcast.emit(ONLINE_USERS, await onlineUserIds());
		};
		void addPresence(user.id, socket.id).then(announce);

		on(NEW_MESSAGE, socketSchemas.message, async ({ chatId, message }) => {
			if (!allowMessage()) return;

			const chat = await Chat.findOne({
				_id: chatId,
				members: user.id,
			}).lean<{ members: unknown[] }>();
			if (!chat) return;

			// Saved first, so nobody sees a message that was then lost.
			const saved = await Message.create({
				content: message,
				sender: user.id,
				chat: chatId,
			});

			const rooms = chat.members.map(userRoom);
			io.to(rooms).emit(NEW_MESSAGE, {
				chatId,
				message: {
					_id: saved._id,
					content: message,
					sender: { _id: user.id, name: user.name },
					chat: chatId,
					createdAt: saved.createdAt,
				},
			});
			io.to(rooms).emit(NEW_MESSAGE_ALERT, { chatId });
		});

		on(START_TYPING, socketSchemas.chatMembers, ({ chatId, members }) =>
			relay(members, START_TYPING, { chatId })
		);
		on(STOP_TYPING, socketSchemas.chatMembers, ({ chatId, members }) =>
			relay(members, STOP_TYPING, { chatId })
		);

		socket.on(ONLINE_USERS, async () => {
			if (allowEvent()) socket.emit(ONLINE_USERS, await onlineUserIds());
		});

		on(START_VIDEO_CALL, socketSchemas.chatMembers, ({ members, chatId }) =>
			relay(members, START_VIDEO_CALL, { name: user.name, callChatId: chatId })
		);
		on(STOP_VIDEO_CALL, socketSchemas.members, ({ members }) =>
			relay(members, STOP_VIDEO_CALL)
		);
		on(INIT_VIDEO_CALL, socketSchemas.members, ({ members }) =>
			relay(members, SEND_OFFER, undefined, true)
		);
		on(OFFER, socketSchemas.members, ({ members }, { offer }) =>
			relay(members, OFFER, { offer }, true)
		);
		on(ANSWER, socketSchemas.members, ({ members }, { answer }) =>
			relay(members, ANSWER, { answer }, true)
		);
		on(
			ICE_CANDIDATE,
			socketSchemas.members,
			({ members }, { candidate, type }) =>
				relay(members, ICE_CANDIDATE, { candidate, type }, true)
		);

		socket.on("disconnect", async () => {
			await removePresence(user.id, socket.id);
			await announce();
		});
	});

	return io;
};
