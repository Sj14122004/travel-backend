import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Requests } from "../src/models/requestModel.js";
import { User } from "../src/models/userModel.js";
import { makeUser, PNG, startApp, stopApp, type TestUser } from "./helpers.js";

let me: TestUser;
beforeAll(async () => {
	await startApp();
	me = await makeUser();
});
afterAll(stopApp);

const inDays = (days: number) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

describe("travel status", () => {
	it("turns on, validates and turns off", async () => {
		const missing = await me.put("/user/travel").send({});
		expect(missing.body.message).toBe("Please enter destination place and date of visit");
		const past = await me.put("/user/travel").send({ destination: "Goa", date: "2020-01-01" });
		expect(past.body.message).toBe("Date of visit should be in the future");

		expect((await me.put("/user/travel").send({ destination: "Goa", date: inDays(9) })).status).toBe(200);
		let { user } = (await me.get("/user/my")).body;
		expect(user).toMatchObject({ isLookingForTraveller: true, destination: "goa" });

		await me.put("/user/travel").send({});
		user = (await me.get("/user/my")).body.user;
		expect(user.isLookingForTraveller).toBe(false);
		expect(user.destination).toBeUndefined();
	});
});

describe("search and popular lists", () => {
	beforeAll(async () => {
		const looking = { isLookingForTraveller: true, date: new Date(inDays(5)) };
		await Promise.all([
			...Array.from({ length: 25 }, () => makeUser({ ...looking, destination: "manali", rating: 12 })),
			makeUser({ ...looking, destination: "goa", sex: "male", dob: new Date("2010-01-01") }),
			makeUser({ ...looking, destination: "goa", isVerified: false }),
			makeUser({ destination: "goa" }),
		]);
	});

	it("filters by part of the destination, age and sex", async () => {
		const all = (await me.get("/user/search?destination=GO")).body.users;
		expect(all).toHaveLength(1);
		expect((await me.get("/user/search?destination=goa&sex=female")).body.users).toHaveLength(0);
		expect((await me.get("/user/search?destination=goa&sex=male&age=20")).body.users).toHaveLength(1);
		expect((await me.get("/user/search?age=20")).body.users).toHaveLength(1);
	});

	it("pages through every result exactly once", async () => {
		for (const path of ["/user/search?destination=manali&page=", "/user/popular?page="]) {
			const first = (await me.get(`${path}1`)).body;
			const second = (await me.get(`${path}2`)).body;
			expect([first.users.length, first.hasMore]).toEqual([20, true]);
			expect([second.users.length, second.hasMore]).toEqual([5, false]);
			const ids = [...first.users, ...second.users].map((u: any) => u._id);
			expect(new Set(ids).size).toBe(25);
		}
	});

	it("treats search text as text and rejects operators", async () => {
		expect((await me.get("/user/search?destination=.*")).body.users).toHaveLength(0);
		expect((await me.get("/user/search?destination=(((")).status).toBe(200);
		expect((await me.get("/user/search?destination[$ne]=x")).status).toBe(400);
		expect((await me.get("/user/search?page=-1")).status).toBe(400);
	});

	it("never exposes private fields", async () => {
		const [{ _id }] = (await me.get("/user/search?destination=manali")).body.users;
		const bodies = [
			(await me.get("/user/search")).text,
			(await me.get("/user/popular")).text,
			(await me.get(`/user/profile/${_id}`)).text,
		];
		for (const body of bodies) {
			expect(body).not.toMatch(/"email"|password|verifyToken|reviews|"role"|tokenVersion/);
		}
	});
});

describe("profile", () => {
	it("answers 404 and 400 for unknown and invalid ids", async () => {
		expect((await me.get(`/user/profile/${"a".repeat(24)}`)).status).toBe(404);
		expect((await me.get("/user/profile/nope")).status).toBe(400);
	});

	it("updates with or without a photo, and ignores fields it should not accept", async () => {
		const fields = { name: "New Name", dob: "1990-01-01", sex: "male", city: "Pune", smoking: "true", alcohol: "false" };
		const plain = await me.put("/user/update").send({ ...fields, role: "admin", rating: 999 });
		expect(plain.status).toBe(200);
		const saved = await User.findById(me.id).lean();
		expect(saved).toMatchObject({ name: "New Name", smoking: true, role: "user", rating: 0 });

		const withPhoto = me.put("/user/update");
		for (const [key, value] of Object.entries(fields)) withPhoto.field(key, value);
		await withPhoto.attach("photo", PNG, "new.png");
		expect((await User.findById(me.id).lean())!.avatar._id).not.toBe(saved!.avatar._id);
	});
});

describe("upvotes", () => {
	it("toggles, and counts simultaneous clicks from one person once", async () => {
		const target = await makeUser();
		const vote = () => me.put("/user/rating").send({ id: target.id });

		await vote();
		expect((await me.get(`/user/upvoted/${target.id}`)).body.isPresent).toBe(true);
		await vote();
		expect((await me.get(`/user/upvoted/${target.id}`)).body.isPresent).toBe(false);

		await Promise.all(Array.from({ length: 7 }, vote));
		const after = (await User.findById(target.id).lean())!;
		expect(after.rating).toBe(after.reviews.length);
		expect([0, 1]).toContain(after.rating);
	});

	it("notifies the person once", async () => {
		const target = await makeUser();
		for (let i = 0; i < 3; i++) await me.put("/user/rating").send({ id: target.id });
		expect(await Requests.countDocuments({ receiver: target.id, requestType: "upvote" })).toBe(1);
	});
});
