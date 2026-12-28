import { randomUUID } from "node:crypto";
import { inject, vi } from "vitest";

// Each test file gets its own database, so files can run side by side.
process.env.MONGO_URL = inject("mongoUrl");
process.env.MONGO_DB_NAME = `test-${randomUUID().slice(0, 8)}`;

// Outside services are replaced: nothing leaves this machine.
vi.mock("../src/lib/turnstile.js", () => ({
	isHuman: vi.fn(async (token: string) => token === "human"),
}));
vi.mock("../src/lib/cloudinary.js", () => {
	let n = 0;
	const store = async () => {
		const public_id = `file-${++n}`;
		return {
			public_id,
			url: `https://res.cloudinary.com/x/image/upload/${public_id}.png`,
		};
	};
	return {
		uploadAvatar: vi.fn(store),
		uploadAttachments: vi.fn((files: unknown[]) => Promise.all(files.map(store))),
		deleteFile: vi.fn(async () => {}),
	};
});
