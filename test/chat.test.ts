import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteFile } from "../src/lib/cloudinary.js";
import { Chat } from "../src/models/chatModel.js";
import { Message } from "../src/models/messageModel.js";
import { listen, makeChat, makeUser, nextEvent, openSocket, ORIGIN, PNG, startApp, stopApp, type TestUser } from "./helpers.js";

let url: string;
let a: TestUser, b: TestUser, stranger: TestUser, chatId: string;

beforeAll(async () => {
	await startApp();
	url = await listen();
	[a, b, stranger] = [await makeUser({ name: "Anu" }), await makeUser({ name: "Bina" }), await makeUser()];
	chatId = await makeChat(a, b);
});
afterAll(stopApp);

describe("chats over HTTP", () => {
	it("shows chats and messages to members only", async () => {
		await Message.insertMany(
			Array.from({ length: 21 }, (_, i) => ({ chat: chatId, sender: a.id, content: `m${i}`, createdAt: new Date(1e12 + i) }))
		);
		expect((await a.get(`/chat/${chatId}`)).body.chat).toMatchObject({ name: "Bina" });
		const page = (await b.get(`/message/${chatId}?page=1`)).body;
		expect(page.totalPages).toBe(2);
		expect(page.messages.at(-1).content).toBe("m20");
		expect((await b.get(`/message/${chatId}?page=2`)).body.messages[0].content).toBe("m0");

		expect((await stranger.get(`/chat/${chatId}`)).status).toBe(404);
		expect((await stranger.get(`/message/${chatId}`)).status).toBe(403);
		expect((await a.get(`/message/${"c".repeat(24)}`)).status).toBe(403);
	});

	it("does not let a stranger delete a chat or send files to it", async () => {
		expect((await stranger.delete(`/chat/${chatId}`)).status).toBe(404);
		expect(await Chat.countDocuments({ _id: chatId })).toBe(1);
		const res = await stranger.post("/message/attachments").field("chatId", chatId).attach("files", PNG, "x.png");
		expect(res.status).toBe(404);
	});

	it("accepts normal files and refuses dangerous ones", async () => {
		const send = (file: Buffer, name: string) =>
			a.post("/message/attachments").field("chatId", chatId).attach("files", file, name);
		expect((await send(PNG, "photo.png")).status).toBe(201);
		expect((await send(Buffer.from("day,plan\n1,beach"), "trip.csv")).status).toBe(201);
		expect((await send(Buffer.from("<script>1</script>"), "page.html")).status).toBe(400);
		expect((await send(Buffer.concat([Buffer.from("MZ"), Buffer.alloc(200)]), "photo.png")).status).toBe(400);
	});

	it("lets a member delete a chat with its messages and files", async () => {
		const other = await makeUser();
		const id = await makeChat(a, other);
		await a.post("/message/attachments").field("chatId", id).attach("files", PNG, "x.png");
		expect((await a.delete(`/chat/${id}`)).status).toBe(200);
		expect(await Message.countDocuments({ chat: id })).toBe(0);
		expect(deleteFile).toHaveBeenCalled();
	});
});

describe("live chat", () => {
	it("refuses connections without a login or from another site", async () => {
		await expect(openSocket(url, { Origin: ORIGIN })).rejects.toThrow(/login/);
		await expect(openSocket(url, { Origin: "https://evil.example", Cookie: a.cookie })).rejects.toThrow();
	});

	it("delivers and saves messages, and shows who is online", async () => {
		const [sa, sb] = await Promise.all([a, b].map((u) => openSocket(url, { Cookie: u.cookie, Origin: ORIGIN })));
		const online = nextEvent(sa, "ONLINE_USERS");
		sa.emit("ONLINE_USERS");
		expect((await online).sort()).toEqual([a.id, b.id].sort());

		const [got, echo, alert] = [nextEvent(sb, "NEW_MESSAGE"), nextEvent(sa, "NEW_MESSAGE"), nextEvent(sb, "NEW_MESSAGE_ALERT")];
		sa.emit("NEW_MESSAGE", { chatId, message: "Hello", members: [a.id, b.id] });
		expect((await got).message).toMatchObject({ content: "Hello", sender: { _id: a.id, name: "Anu" } });
		expect(await echo).toBeTruthy();
		expect(await alert).toEqual({ chatId });
		expect(await Message.countDocuments({ chat: chatId, content: "Hello" })).toBe(1);

		const typing = nextEvent(sb, "START_TYPING");
		sa.emit("START_TYPING", { chatId, members: [a.id, b.id] });
		expect(await typing).toEqual({ chatId });
		sa.close();
		sb.close();
	});

	it("runs the whole video call handshake", async () => {
		const [sa, sb] = await Promise.all([a, b].map((u) => openSocket(url, { Cookie: u.cookie, Origin: ORIGIN })));
		const ring = nextEvent(sb, "START_VIDEO_CALL");
		sa.emit("START_VIDEO_CALL", { members: [b.id], chatId });
		expect(await ring).toEqual({ name: "Anu", callChatId: chatId });

		const both = [nextEvent(sa, "SEND_OFFER"), nextEvent(sb, "SEND_OFFER")];
		sb.emit("INIT_VIDEO_CALL", { members: [a.id, b.id] });
		expect(await Promise.all(both)).toEqual([true, true]);

		const steps: [string, object][] = [
			["OFFER", { offer: { type: "offer", sdp: "x" } }],
			["ANSWER", { answer: { type: "answer", sdp: "y" } }],
			["ICE_CANDIDATE", { candidate: { candidate: "z" }, type: "sender" }],
		];
		for (const [event, data] of steps) {
			const got = nextEvent(sb, event);
			sa.emit(event, { ...data, members: [b.id] });
			expect(await got).toEqual(data);
		}
		const stop = nextEvent(sb, "STOP_VIDEO_CALL");
		sa.emit("STOP_VIDEO_CALL", { members: [b.id] });
		expect(await stop).toBe(true);
		sa.close();
		sb.close();
	});

	it("stops a stranger reaching people or chats that are not theirs", async () => {
		const [sb, bad] = await Promise.all([b, stranger].map((u) => openSocket(url, { Cookie: u.cookie, Origin: ORIGIN })));
		const quiet = [nextEvent(sb, "NEW_MESSAGE", 700), nextEvent(sb, "START_VIDEO_CALL", 700), nextEvent(sb, "OFFER", 700)];
		bad.emit("NEW_MESSAGE", { chatId, message: "spam", members: [b.id] });
		bad.emit("START_VIDEO_CALL", { chatId, members: [b.id] });
		bad.emit("OFFER", { offer: {}, members: [b.id] });
		bad.emit("NEW_MESSAGE", null);
		bad.emit("START_TYPING", { members: { $ne: 1 } });
		expect(await Promise.all(quiet)).toEqual([null, null, null]);
		expect(await Message.countDocuments({ content: "spam" })).toBe(0);
		expect(bad.connected).toBe(true);
		sb.close();
		bad.close();
	});
});
