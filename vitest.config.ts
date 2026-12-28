import { defineConfig } from "vitest/config";

export default defineConfig({
	test: {
		include: ["test/**/*.test.ts"],
		globalSetup: "./test/globalSetup.ts",
		setupFiles: "./test/setup.ts",
		testTimeout: 20_000,
		hookTimeout: 60_000,
		maxWorkers: 4,
		env: {
			NODE_ENV: "test",
			JWT_SECRET: "test-secret-that-is-only-used-in-tests",
			CLIENT_SERVER: "https://travel.example",
			METRICS_TOKEN: "metrics-test-token",
			SECRET_KEY: "test",
			SMTP_MAIL: "noreply@travel.example",
		},
	},
});
