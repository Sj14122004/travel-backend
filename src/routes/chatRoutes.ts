import { Router } from "express";
import {
	deleteChat,
	getAllChats,
	getChatDetails,
} from "../controllers/chatController.js";
import { schemas } from "../lib/schemas.js";
import { isAuthenticated } from "../middlewares/auth.js";
import { limits } from "../middlewares/rateLimits.js";
import { validate } from "../middlewares/validate.js";

const app = Router();

app.use(isAuthenticated);

app.get("/my", validate("query", schemas.page), getAllChats);
app
	.route("/:id")
	.all(validate("params", schemas.id))
	.get(getChatDetails)
	.delete(limits.forms, deleteChat);

export default app;
