import { z } from "zod";

const FIELDS = "Please enter all fields";
const text = (max: number, message = FIELDS) =>
	z.string({ message }).trim().min(1, message).max(max, `Maximum ${max} characters allowed`);

const objectId = z
	.string({ message: "Invalid id" })
	.regex(/^[a-f\d]{24}$/i, "Invalid id");
const email = text(254).pipe(z.email("Please enter a valid email"));
const newPassword = z
	.string({ message: FIELDS })
	.min(8, "Password must be at least 8 characters")
	.max(128, "Password must be at most 128 characters");
const yesNo = z
	.enum(["true", "false"], { message: FIELDS })
	.or(z.boolean())
	.transform((value) => value === true || value === "true");
const dob = text(40)
	.refine((value) => !Number.isNaN(Date.parse(value)), "Invalid date of birth")
	.transform((value) => new Date(value));
const sex = z.enum(["male", "female"], { message: "Please enter your sex" });
const name = text(50)
	.min(2, "Name must be at least 2 characters")
	.regex(/^[a-zA-Z\s]+$/, "Username can only contain letters and spaces");

const details = {
	name,
	dob,
	sex,
	city: text(100),
	smoking: yesNo,
	alcohol: yesNo,
};

const optional = <T extends z.ZodType>(schema: T) =>
	z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

export const schemas = {
	register: z.object({ ...details, email, password: newPassword, bio: text(500) }),
	login: z.object({
		email: text(254),
		password: z.string({ message: FIELDS }).min(1, FIELDS).max(128, "Invalid email or password"),
		cloudflareToken: z
			.string({ message: "Invalid reCAPTCHA token" })
			.min(1, "Please complete the captcha")
			.max(4096),
	}),
	verify: z.object({
		id: objectId,
		token: z.string({ message: "Invalid token or token expired" }).max(10),
	}),
	forgotPassword: z.object({ email }),
	resetPassword: z.object({
		token: z
			.string({ message: "Invalid or expired link" })
			.regex(/^[\w-]{43}$/, "Invalid or expired link"),
		password: newPassword,
	}),
	updateProfile: z.object(details),
	travel: z.object({
		destination: optional(z.string().trim().max(100)),
		date: optional(
			z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Invalid date")
		),
		explore: z.boolean().optional().default(false),
	}),
	rating: z.object({ id: objectId }),
	search: z.object({
		destination: optional(z.string().trim().max(100)),
		age: optional(z.coerce.number().int().min(1).max(150)),
		sex: optional(sex),
		page: z.coerce.number().int().min(1).max(10_000).default(1),
	}),
	page: z.object({
		page: z.coerce.number().int().min(1).max(10_000).default(1),
	}),
	id: z.object({ id: objectId }),
	friendRequest: z.object({ receiver: objectId }),
	acceptRequest: z.object({ requestId: objectId, accept: z.boolean() }),
	attachments: z.object({ chatId: objectId }),
	role: z.object({ role: z.enum(["user", "admin"], { message: "Invalid role" }) }),
};

/** Payloads of socket events. */
export const socketSchemas = {
	message: z.object({
		chatId: objectId,
		message: z.string().trim().min(1).max(5000),
	}),
	members: z.object({ members: z.array(objectId).max(10) }),
	chatMembers: z.object({ chatId: objectId, members: z.array(objectId).max(10) }),
};
