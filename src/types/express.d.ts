import type { Role } from "../models/userModel.js";

declare module "express-serve-static-core" {
	interface Request {
		user?: string;
		role?: Role;
	}
}
