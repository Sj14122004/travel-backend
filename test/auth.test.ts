import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { deleteFile, uploadAvatar } from "../src/lib/cloudinary.js";
import { User } from "../src/models/userModel.js";
import { app, makeUser, ORIGIN, outbox, PASSWORD, PNG, request, startApp, stopApp, visitor } from "./helpers.js";

beforeAll(startApp);
afterAll(stopApp);

const form = {
	name: "Ravi Kumar",
	email: "ravi@travel.example",
	password: PASSWORD,
	bio: "Weekend hiker",
	dob: "1994-02-10",
	sex: "male",
	city: "Pune",
	smoking: "false",
	alcohol: "true",
};

const signUp = (fields: Record<string, string> = {}, photo: Buffer | null = PNG) => {
	const req = visitor("post", "/user/register");
	for (const [key, value] of Object.entries({ ...form, ...fields })) req.field(key, value);
	return photo ? req.attach("photo", photo, "me.png") : req;
};

const login = (email: string, password: unknown = PASSWORD) =>
	visitor("post", "/user/login").send({ email, password, cloudflareToken: "human" });

const lastCode = () => /\n(\d{5})\n/.exec(outbox.at(-1)!.text)![1];
const lastResetToken = () => /reset-password#([\w-]+)/.exec(outbox.at(-1)!.text)![1];

describe("sign up, verify, log in, log out", () => {
	it("completes the journey and never leaks the code or password", async () => {
		const registered = await signUp();
		expect(registered.status).toBe(201);
		expect(Object.keys(registered.body.user).sort()).toEqual(["_id", "name"]);

		const id = registered.body.user._id;
		const code = lastCode();
		const stored = await User.findById(id).select("+verifyToken +password").lean();
		expect(stored!.verifyToken).not.toContain(code);
		expect(stored!.password).toMatch(/^\$argon2id\$/);
		expect(stored!.smoking).toBe(false);
		expect(stored!.alcohol).toBe(true);

		expect((await login(form.email)).status).toBe(400); // not verified yet

		const wrong = code === "00000" ? "11111" : "00000";
		expect((await visitor("put", "/user/verify").send({ id, token: wrong })).status).toBe(401);
		expect((await visitor("put", "/user/verify").send({ id, token: code })).status).toBe(200);
		expect((await visitor("put", "/user/verify").send({ id, token: code })).status).toBe(401);

		const loggedIn = await login(form.email);
		expect(loggedIn.status).toBe(200);
		expect(loggedIn.body.message).toBe("Welcome back Ravi Kumar");
		expect(JSON.stringify(loggedIn.body)).not.toMatch(/argon2|verifyToken/);

		const cookie = loggedIn.headers["set-cookie"][0];
		expect(cookie).toMatch(/HttpOnly/);
		expect(cookie).toMatch(/Secure/);
		expect(cookie).toMatch(/SameSite=None/);

		const me = await visitor("get", "/user/my").set("Cookie", cookie.split(";")[0]);
		expect(me.body.user.email).toBe(form.email);

		const out = await visitor("post", "/user/logout");
		expect(out.headers["set-cookie"][0]).toMatch(/tripunitetoken=;/);
	});

	it("blocks a code after five wrong guesses", async () => {
		const { body } = await signUp({ email: "guess@travel.example" });
		const code = lastCode();
		const wrong = code === "00000" ? "11111" : "00000";
		await Promise.all(
			Array.from({ length: 5 }, () =>
				visitor("put", "/user/verify").send({ id: body.user._id, token: wrong })
			)
		);
		const late = await visitor("put", "/user/verify").send({ id: body.user._id, token: code });
		expect(late.status).toBe(401);
	});

	it("replaces an unverified sign up and refuses a verified email", async () => {
		const email = "again@travel.example";
		await signUp({ email });
		const second = await signUp({ email });
		expect(second.status).toBe(201);
		expect(deleteFile).toHaveBeenCalled();
		expect(await User.countDocuments({ email })).toBe(1);

		await visitor("put", "/user/verify").send({ id: second.body.user._id, token: lastCode() });
		const third = await signUp({ email });
		expect(third.status).toBe(400);
		expect(third.body.message).toBe("Email already exists");
	});

	it.each([
		["short password", { password: "short" }, "Password must be at least 8 characters"],
		["bad email", { email: "nope" }, "Please enter a valid email"],
		["name with symbols", { name: "R@vi<script>" }, "Username can only contain letters and spaces"],
		["too young", { dob: new Date().toISOString().slice(0, 10) }, "User must be at least 10 years old"],
		["missing city", { city: "" }, "Please enter all fields"],
	])("rejects a %s", async (_name, fields, message) => {
		const res = await signUp(fields);
		expect(res.status).toBe(400);
		expect(res.body.message).toBe(message);
	});

	it("rejects a missing, fake or oversized photo", async () => {
		const before = (uploadAvatar as any).mock.calls.length;
		expect((await signUp({}, null)).body.message).toBe("Please upload a photo");
		expect((await signUp({}, Buffer.from("<script>alert(1)</script>"))).body.message).toMatch(/Photo must be/);
		const big = Buffer.concat([PNG, Buffer.alloc(5 * 1024 * 1024)]);
		expect((await signUp({}, big)).body.message).toBe("Each file must be smaller than 5 MB");
		expect((uploadAvatar as any).mock.calls.length).toBe(before);
	});
});

describe("login protection", () => {
	it("accepts an old bcrypt password once, then stores argon2id", async () => {
		const user = await makeUser({ password: await bcrypt.hash("old-password-1", 10) });
		expect((await login(user.email, "old-password-1")).status).toBe(200);
		const stored = await User.findById(user.id).select("+password").lean();
		expect(stored!.password).toMatch(/^\$argon2id\$/);
		expect((await login(user.email, "old-password-1")).status).toBe(200);
	});

	it("locks after five failures, whether or not the account exists", async () => {
		const user = await makeUser();
		for (const email of [user.email, "nobody@travel.example"]) {
			for (let i = 0; i < 5; i++) {
				const res = await login(email, "wrong-password");
				expect(res.status).toBe(400);
				expect(res.body.message).toBe("Invalid email or password");
			}
			const locked = await login(email, PASSWORD);
			expect(locked.status).toBe(429);
		}
	});

	it("refuses NoSQL injection and a failed captcha", async () => {
		const user = await makeUser();
		expect((await login({ $ne: null } as any)).status).toBe(400);
		expect((await login(user.email, { $ne: null })).status).toBe(400);
		const bot = await visitor("post", "/user/login").send({ email: user.email, password: PASSWORD, cloudflareToken: "bot" });
		expect(bot.status).toBe(403);
	});
});

describe("sessions", () => {
	it.each([
		["no cookie", ""],
		["garbage", "tripunitetoken=garbage"],
		["expired", `tripunitetoken=${jwt.sign({ _id: "a".repeat(24), v: 0 }, "test-secret-that-is-only-used-in-tests", { expiresIn: -1 })}`],
		["wrong key", `tripunitetoken=${jwt.sign({ _id: "a".repeat(24), v: 0 }, "other")}`],
		["deleted user", `tripunitetoken=${jwt.sign({ _id: "a".repeat(24), v: 0 }, "test-secret-that-is-only-used-in-tests")}`],
	])("answers 401 for %s", async (_name, cookie) => {
		const res = await visitor("get", "/user/my").set("Cookie", cookie);
		expect(res.status).toBe(401);
	});

	it("accepts cookies issued before this version", async () => {
		const user = await makeUser();
		const old = jwt.sign({ _id: user.id }, "test-secret-that-is-only-used-in-tests", { expiresIn: "7d" });
		const res = await visitor("get", "/user/my").set("Cookie", `tripunitetoken=${old}`);
		expect(res.status).toBe(200);
	});
});

describe("password reset", () => {
	it("works once, signs out other devices and clears the lock", async () => {
		const user = await makeUser();
		for (let i = 0; i < 5; i++) await login(user.email, "wrong-password");

		const asked = await visitor("post", "/user/password/forgot").send({ email: user.email });
		expect(asked.status).toBe(200);
		expect(outbox.at(-1)!.text).toContain("https://travel.example/reset-password#");
		const token = lastResetToken();

		const weak = await visitor("put", "/user/password/reset").send({ token, password: "short" });
		expect(weak.status).toBe(400);

		const password = "a-brand-new-password";
		expect((await visitor("put", "/user/password/reset").send({ token, password })).status).toBe(200);
		expect((await visitor("put", "/user/password/reset").send({ token, password })).status).toBe(400);

		expect((await user.get("/user/my")).status).toBe(401);
		expect((await login(user.email)).status).toBe(400);
		expect((await login(user.email, password)).status).toBe(200);
	});

	it("gives the same answer for unknown emails and refuses expired links", async () => {
		const sent = outbox.length;
		const unknown = await visitor("post", "/user/password/forgot").send({ email: "ghost@travel.example" });
		const user = await makeUser();
		const known = await visitor("post", "/user/password/forgot").send({ email: user.email });
		expect(unknown.body).toEqual(known.body);
		expect(outbox.length).toBe(sent + 1);

		await User.updateOne({ _id: user.id }, { resetTokenExpiry: new Date(0) });
		const res = await visitor("put", "/user/password/reset").send({ token: lastResetToken(), password: PASSWORD });
		expect(res.status).toBe(400);
	});
});

describe("CSRF and headers", () => {
	it("blocks changes from other sites", async () => {
		const user = await makeUser();
		const evil = await request(app).put("/api/v1/request/read").set("Cookie", user.cookie).set("Origin", "https://evil.example");
		expect(evil.status).toBe(403);
		const hidden = await request(app).put("/api/v1/request/read").set("Cookie", user.cookie).set("Sec-Fetch-Site", "cross-site");
		expect(hidden.status).toBe(403);
		expect((await user.put("/request/read")).status).toBe(200);
	});

	it("allows only our origin and sends security headers", async () => {
		const good = await request(app).get("/").set("Origin", ORIGIN);
		expect(good.headers["access-control-allow-origin"]).toBe(ORIGIN);
		expect(good.headers["x-content-type-options"]).toBe("nosniff");
		expect(good.headers["strict-transport-security"]).toBeTruthy();
		expect(good.headers["x-powered-by"]).toBeUndefined();
		const evil = await request(app).get("/").set("Origin", "https://evil.example");
		expect(evil.headers["access-control-allow-origin"]).toBeUndefined();
	});
});
