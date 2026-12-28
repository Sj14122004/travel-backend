import { env } from "../config/env.js";
import { protect } from "./resilience.js";

const verify = protect(
	"turnstile",
	async (token: string, ip?: string) => {
		const body = new FormData();
		body.append("secret", env.turnstileSecret);
		body.append("response", token);
		if (ip) body.append("remoteip", ip);

		const response = await fetch(
			"https://challenges.cloudflare.com/turnstile/v0/siteverify",
			{ body, method: "POST", signal: AbortSignal.timeout(5000) }
		);
		if (response.status >= 500) throw new Error(`Status ${response.status}`);
		return Boolean((await response.json()).success);
	},
	{ timeout: 6000 }
);

export const isHuman = (token: string, ip?: string) => verify(token, ip);
