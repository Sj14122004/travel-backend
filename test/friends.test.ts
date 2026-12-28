import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Chat } from "../src/models/chatModel.js";
import { Requests } from "../src/models/requestModel.js";
import { makeUser, startApp, stopApp, type TestUser } from "./helpers.js";

beforeAll(startApp);
afterAll(stopApp);

const requestFrom = async (from: TestUser, to: TestUser) => {
	const res = await from.post("/request/new").send({ receiver: to.id });
	expect(res.status).toBe(201);
	return (await to.get("/request/friends")).body.requests[0]._id as string;
};

describe("friend requests", () => {
	it("goes from request to chat, and tells the sender", async () => {
		const [a, b] = [await makeUser(), await makeUser({ name: "Bina Shah" })];
		const requestId = await requestFrom(a, b);

		expect((await b.get("/request/unread")).body.unreadNotifications).toBe(1);
		expect((await a.get("/request/recent")).body.requests[0].receiver.name).toBe("Bina Shah");
		expect((await b.post("/request/new").send({ receiver: a.id })).body.message).toBe("Request already sent");

		const accepted = await b.put("/request/accept").send({ requestId, accept: true });
		expect(accepted.body.message).toBe("Request accepted successfully");

		expect((await a.get("/chat/my")).body.chats).toMatchObject([{ name: "Bina Shah", members: [b.id] }]);
		expect((await a.get("/request/notifications")).body.requests[0].requestType).toBe("accept");
		expect((await a.post("/request/new").send({ receiver: b.id })).body.message).toBe("You are already friends");
	});

	it("creates one chat when accept is clicked several times at once", async () => {
		const [a, b] = [await makeUser(), await makeUser()];
		const requestId = await requestFrom(a, b);
		const results = await Promise.all(
			Array.from({ length: 5 }, () => b.put("/request/accept").send({ requestId, accept: true }))
		);
		expect(results.filter((r) => r.status === 200)).toHaveLength(1);
		expect(await Chat.countDocuments({ members: a.id })).toBe(1);
	});

	it("creates one request when send is clicked several times at once", async () => {
		const [a, b] = [await makeUser(), await makeUser()];
		await Promise.all(Array.from({ length: 5 }, () => a.post("/request/new").send({ receiver: b.id })));
		expect(await Requests.countDocuments({ sender: a.id })).toBe(1);
	});

	it("rejects without creating a chat", async () => {
		const [a, b] = [await makeUser(), await makeUser()];
		const requestId = await requestFrom(a, b);
		await b.put("/request/accept").send({ requestId, accept: false });
		expect(await Chat.countDocuments({ members: a.id })).toBe(0);
		expect((await a.get("/request/notifications")).body.requests[0].requestType).toBe("reject");
	});

	it("refuses strangers, yourself and unknown people", async () => {
		const [a, b, stranger] = [await makeUser(), await makeUser(), await makeUser()];
		const requestId = await requestFrom(a, b);
		expect((await stranger.put("/request/accept").send({ requestId, accept: true })).status).toBe(400);
		expect((await stranger.delete(`/request/${requestId}`)).status).toBe(400);
		expect((await a.post("/request/new").send({ receiver: a.id })).status).toBe(400);
		expect((await a.post("/request/new").send({ receiver: "b".repeat(24) })).body.message).toBe("User not found");
		expect(await Requests.countDocuments({ _id: requestId })).toBe(1);
	});
});

describe("notifications", () => {
	it("pages, marks as read and deletes", async () => {
		const [me, other] = [await makeUser(), await makeUser()];
		await Requests.insertMany(
			Array.from({ length: 23 }, () => ({ requestType: "upvote", sender: other.id, receiver: me.id }))
		);
		const first = (await me.get("/request/notifications")).body;
		expect([first.requests.length, first.hasMore]).toEqual([20, true]);
		const second = (await me.get("/request/notifications?page=2")).body;
		expect([second.requests.length, second.hasMore]).toEqual([3, false]);

		await me.put("/request/read");
		expect((await me.get("/request/unread")).body.unreadNotifications).toBe(0);
		expect((await me.delete(`/request/${first.requests[0]._id}`)).status).toBe(200);
		expect(await Requests.countDocuments({ receiver: me.id })).toBe(22);
	});
});
