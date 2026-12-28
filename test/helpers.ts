import type { AddressInfo } from "node:net";
import mongoose from "mongoose";
import { io as connect, type Socket } from "socket.io-client";
import request from "supertest";
import app, { io, server } from "../src/app.js";
import { hashPassword } from "../src/lib/password.js";
import { signSession } from "../src/middlewares/auth.js";
import { AuditLog } from "../src/models/auditLogModel.js";
import { Chat } from "../src/models/chatModel.js";
import { LoginAttempt } from "../src/models/loginAttemptModel.js";
import { Message } from "../src/models/messageModel.js";
import { Requests } from "../src/models/requestModel.js";
import { User } from "../src/models/userModel.js";
import { connectDB } from "../src/utils/connectDB.js";
import { setTransporter } from "../src/utils/sendEmail.js";

export const ORIGIN = "https://travel.example";
export const PASSWORD = "correct-horse-battery";
export const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64"
);

export const outbox: { to: string; subject: string; text: string }[] = [];

export const startApp = async () => {
	setTransporter({
		sendMail: async (mail: any) => {
			outbox.push(mail);
		},
	} as any);
	await connectDB();
	for (const model of [User, Chat, Message, Requests, LoginAttempt, AuditLog]) {
		await (model as mongoose.Model<any>).createCollection();
		await (model as mongoose.Model<any>).createIndexes();
	}
};

export const stopApp = async () => {
	await io.close();
	await mongoose.connection.dropDatabase();
	await mongoose.disconnect();
};

let count = 0;
let passwordHash: string;

export const makeUser = async (fields: Record<string, unknown> = {}) => {
	passwordHash ??= await hashPassword(PASSWORD);
	const user = await User.create({
		name: "Asha Rao",
		bio: "Loves mountains",
		email: `user${++count}@travel.example`,
		password: passwordHash,
		avatar: { _id: `a${count}`, url: `https://res.cloudinary.com/x/image/upload/a${count}.png` },
		dob: new Date("1995-05-05"),
		sex: "female",
		city: "Delhi",
		smoking: false,
		alcohol: false,
		isVerified: true,
		...fields,
	});
	const id = String(user._id);
	const cookie = `tripunitetoken=${signSession({ _id: id })}`;
	const send = (method: "get" | "post" | "put" | "delete", path: string) =>
		request(app)[method](`/api/v1${path}`).set("Cookie", cookie).set("Origin", ORIGIN);
	return {
		id,
		cookie,
		email: user.email,
		get: (path: string) => send("get", path),
		post: (path: string) => send("post", path),
		put: (path: string) => send("put", path),
		delete: (path: string) => send("delete", path),
	};
};

export type TestUser = Awaited<ReturnType<typeof makeUser>>;

export const visitor = (method: "get" | "post" | "put", path: string) =>
	request(app)[method](`/api/v1${path}`).set("Origin", ORIGIN);

export const makeChat = async (a: TestUser, b: TestUser) =>
	String((await Chat.create({ members: [a.id, b.id] }))._id);

export const listen = () =>
	new Promise<string>((resolve) => {
		server.listen(0, "127.0.0.1", () =>
			resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)
		);
	});

export const openSocket = (url: string, headers: Record<string, string>) =>
	new Promise<Socket>((resolve, reject) => {
		const socket = connect(url, {
			extraHeaders: headers,
			forceNew: true,
			reconnection: false,
			transports: ["websocket"],
		});
		socket.on("connect", () => resolve(socket));
		socket.on("connect_error", reject);
	});

/** Resolves with the event's data, or null if it does not arrive in time. */
export const nextEvent = (socket: Socket, event: string, ms = 2000) =>
	new Promise<any>((resolve) => {
		const timer = setTimeout(() => resolve(null), ms);
		socket.once(event, (data) => {
			clearTimeout(timer);
			resolve(data ?? true);
		});
	});

export { app, request };
