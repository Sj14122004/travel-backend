import type { Request } from "express";
import type { Server } from "socket.io";
import { Chat } from "../models/chatModel.js";
import { cached, invalidate } from "./cache.js";

/** Every socket joins a room for its user, so this works from any server copy. */
export const userRoom = (userId: unknown) => `user:${String(userId)}`;

export const emitEvent = (
	req: Request,
	event: string,
	users: unknown[],
	data = {}
) => {
	const io = req.app.get("io") as Server | undefined;
	if (io && users.length) io.to(users.map(userRoom)).emit(event, data);
};

/** People this user shares a chat with: the only ones they may reach over a socket. */
export const contactsOf = (userId: string) =>
	cached<string[]>("contacts", userId, 60, async () => {
		const ids: unknown[] = await Chat.distinct("members", { members: userId });
		return ids.map(String);
	});

export const forgetContacts = (userIds: unknown[]) =>
	invalidate("contacts", ...userIds.map(String));

/** Reads one more row than the page needs, which shows if there is a next page without counting. */
export const toPage = <T>(rows: T[], limit: number) => ({
	items: rows.slice(0, limit),
	hasMore: rows.length > limit,
});
