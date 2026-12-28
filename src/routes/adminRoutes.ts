import { Router } from "express";
import {
	getAuditLog,
	getLatency,
	updateUserRole,
} from "../controllers/adminController.js";
import { schemas } from "../lib/schemas.js";
import { isAuthenticated, requireRole } from "../middlewares/auth.js";
import { limits } from "../middlewares/rateLimits.js";
import { validate } from "../middlewares/validate.js";

const app = Router();

app.use(isAuthenticated, requireRole("admin"));

app.put(
	"/users/:id/role",
	limits.forms,
	validate("params", schemas.id),
	validate("body", schemas.role),
	updateUserRole
);
app.get("/audit", validate("query", schemas.page), getAuditLog);
app.get("/latency", getLatency);

export default app;
