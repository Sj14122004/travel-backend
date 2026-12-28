import { readFileSync } from "node:fs";
import type { Router } from "express";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import adminRoutes from "../src/routes/adminRoutes.js";
import chatRoutes from "../src/routes/chatRoutes.js";
import healthRoutes from "../src/routes/healthRoutes.js";
import messageRoutes from "../src/routes/messageRoutes.js";
import requestRoutes from "../src/routes/requestRoutes.js";
import userRoutes from "../src/routes/userRoutes.js";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const docs = parse(read("../docs/openapi.yaml"));

const routesOf = (prefix: string, router: Router) =>
	(router.stack as any[])
		.filter((layer) => layer.route)
		.flatMap(({ route }) =>
			Object.keys(route.methods)
				.filter((method) => method !== "_all")
				.map((method) => `${method} ${prefix}${route.path.replace(/:(\w+)/g, "{$1}")}`)
		);

describe("documentation", () => {
	it("covers exactly the routes that exist", () => {
		const real = [
			...routesOf("", healthRoutes),
			...routesOf("/api/v1/user", userRoutes),
			...routesOf("/api/v1/request", requestRoutes),
			...routesOf("/api/v1/chat", chatRoutes),
			...routesOf("/api/v1/message", messageRoutes),
			...routesOf("/api/v1/admin", adminRoutes),
		];
		const documented = Object.entries(docs.paths).flatMap(([path, methods]) =>
			Object.keys(methods as object).map((method) => `${method} ${path}`)
		);
		expect(documented.sort()).toEqual(real.sort());
	});

	it("only points at things that are defined", () => {
		const refs = JSON.stringify(docs).match(/#\/components\/[\w/]+/g)!;
		for (const ref of refs) {
			const target = ref.slice(2).split("/").reduce((at, key) => at?.[key], docs);
			expect(target, ref).toBeDefined();
		}
	});

	it("lists every setting in .env.example", () => {
		const used = read("../src/config/env.ts").match(/process\.env\.([A-Z_]+)/g)!;
		const fromPlatform = ["NODE_ENV", "VERCEL", "VERCEL_GIT_COMMIT_SHA", "HOSTNAME", "DOTENV_PATH", "INSTANCE_ID", "APP_VERSION"];
		const example = read("../.env.example");
		for (const name of new Set(used.map((item) => item.replace("process.env.", "")))) {
			if (!fromPlatform.includes(name)) expect(example).toMatch(new RegExp(`^${name}=`, "m"));
		}
	});
});
