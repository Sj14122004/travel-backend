import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { protect, withRetry } from "../src/lib/resilience.js";
import { AuditLog } from "../src/models/auditLogModel.js";
import { app, makeUser, ORIGIN, request, startApp, stopApp, visitor } from "./helpers.js";

beforeAll(startApp);
afterAll(stopApp);

describe("roles and audit log", () => {
	it("keeps ordinary users out of every admin route", async () => {
		const user = await makeUser();
		expect((await user.get("/admin/audit")).status).toBe(403);
		expect((await user.get("/admin/latency")).status).toBe(403);
		expect((await user.put(`/admin/users/${user.id}/role`).send({ role: "admin" })).status).toBe(403);
		expect((await visitor("get", "/admin/audit")).status).toBe(401);
	});

	it("records who changed a role", async () => {
		const [admin, user] = [await makeUser({ role: "admin" }), await makeUser()];
		expect((await admin.put(`/admin/users/${user.id}/role`).send({ role: "admin" })).status).toBe(200);
		expect((await user.get("/admin/audit")).status).toBe(200);
		expect((await admin.put(`/admin/users/${admin.id}/role`).send({ role: "user" })).status).toBe(400);
		expect((await admin.put(`/admin/users/${user.id}/role`).send({ role: "boss" })).status).toBe(400);

		const [entry] = await AuditLog.find().lean();
		expect(String(entry.actor)).toBe(admin.id);
		expect(entry.details).toEqual({ from: "user", to: "admin" });
		expect(entry.requestId).toBeTruthy();
	});
});

describe("health, metrics and errors", () => {
	it("reports health", async () => {
		expect((await request(app).get("/health/live")).status).toBe(200);
		const ready = await request(app).get("/health/ready");
		expect(ready.status).toBe(200);
		expect(ready.body.checks.database).toBe("ok");
	});

	it("tracks P95 per route pattern and protects the metrics", async () => {
		const admin = await makeUser({ role: "admin" });
		await admin.get(`/user/profile/${admin.id}`);
		expect((await request(app).get("/metrics")).status).toBe(404);
		const { text } = await request(app).get("/metrics").set("Authorization", "Bearer metrics-test-token");
		expect(text).toMatch(/quantile="0.95",[^\n]*route="\/api\/v1\/user\/profile\/:id"/);
		expect(text).not.toContain(admin.id);

		const { routes } = (await admin.get("/admin/latency")).body;
		expect(routes[0]).toHaveProperty("p95Ms");
	});

	it("gives JSON 404s, request ids and no internals", async () => {
		const missing = await request(app).post("/api/v1/nope").set("Origin", ORIGIN);
		expect(missing.status).toBe(404);
		expect(missing.headers["x-request-id"]).toBeTruthy();
		const broken = await visitor("post", "/user/login").type("json").send("{oops");
		expect(broken.status).toBe(400);
		expect(broken.text).not.toMatch(/at |node_modules|SyntaxError/);
	});

	it.each(["br", "gzip"])("compresses with %s", async (encoding) => {
		const user = await makeUser();
		for (let i = 0; i < 12; i++) await makeUser({ isLookingForTraveller: true, destination: "leh" });
		const res = await user.get("/user/search").set("Accept-Encoding", encoding);
		expect(res.headers["content-encoding"]).toBe(encoding);
	});
});

describe("outside services", () => {
	it("retries, then succeeds", async () => {
		const call = vi.fn().mockRejectedValueOnce(new Error("blip")).mockResolvedValue("ok");
		expect(await withRetry(call, { baseDelayMs: 1 })).toBe("ok");
		expect(call).toHaveBeenCalledTimes(2);
	});

	it("opens after repeated failures, then recovers", async () => {
		let healthy = false;
		const call = vi.fn(async () => {
			if (!healthy) throw new Error("down");
			return "ok";
		});
		const guarded = protect("test-service", call, { resetTimeout: 100 });
		for (let i = 0; i < 5; i++) await expect(guarded()).rejects.toThrow("down");
		await expect(guarded()).rejects.toMatchObject({ statusCode: 503 });
		expect(call).toHaveBeenCalledTimes(5);
		healthy = true;
		await new Promise((resolve) => setTimeout(resolve, 150));
		expect(await guarded()).toBe("ok");
	});

	it("gives up on a call that hangs", async () => {
		const guarded = protect("slow-service", () => new Promise(() => {}), { timeout: 50 });
		await expect(guarded()).rejects.toMatchObject({ statusCode: 503 });
	});
});

describe("rate limits", () => {
	it("stops floods of password reset requests", async () => {
		process.env.TEST_RATE_LIMITS = "true";
		const statuses: number[] = [];
		for (let i = 0; i < 6; i++) {
			statuses.push((await visitor("post", "/user/password/forgot").send({ email: "x@travel.example" })).status);
		}
		delete process.env.TEST_RATE_LIMITS;
		expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
	});
});
