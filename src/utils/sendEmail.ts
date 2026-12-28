import nodeMailer, { type Transporter } from "nodemailer";
import { env } from "../config/env.js";
import { protect } from "../lib/resilience.js";

export type EmailJob =
	| { template: "verification"; to: string; code: string }
	| { template: "password-reset"; to: string; link: string };

let transporter: Pick<Transporter, "sendMail"> | undefined;

/** Lets the tests read outgoing mail instead of sending it. */
export const setTransporter = (fake: Pick<Transporter, "sendMail">) => {
	transporter = fake;
};

const getTransporter = () =>
	(transporter ??= nodeMailer.createTransport({
		...(env.smtp.service
			? { service: env.smtp.service }
			: {
					host: env.smtp.host,
					port: env.smtp.port,
					secure: env.smtp.port === 465,
			  }),
		auth: { user: env.smtp.user, pass: env.smtp.pass },
		connectionTimeout: 8000,
		greetingTimeout: 8000,
		socketTimeout: 12_000,
	}));

const render = (job: EmailJob) => {
	if (job.template === "verification") {
		return {
			subject: "Travel Link - Verification Code",
			text: `Hello,

Thank you for joining Travel Link! To complete your registration, please verify your email address by using the following verification code:

${job.code}

If you did not sign up for Travel Link, please disregard this email.

Safe travels,
The Travel Link Team`,
		};
	}
	return {
		subject: "Travel Link - Reset Your Password",
		text: `Hello,

We received a request to reset your Travel Link password. Open this link within 30 minutes to choose a new one:

${job.link}

The link works once. If you did not ask for this, please disregard this email and your password will stay the same.

Safe travels,
The Travel Link Team`,
	};
};

export const sendEmail = protect(
	"smtp",
	async (job: EmailJob) => {
		await getTransporter().sendMail({
			from: { name: "Travel Link", address: env.smtp.user || "" },
			to: job.to,
			...render(job),
		});
	},
	{
		timeout: 15_000,
		// 5xx on the recipient: that mailbox does not exist, the mail server is fine.
		isInputError: (error) => error.code === "EENVELOPE",
	}
);
