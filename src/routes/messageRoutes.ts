import { Router } from "express";
import {
	getMessages,
	sendAttachments,
} from "../controllers/messageController.js";
import { schemas } from "../lib/schemas.js";
import { isAuthenticated } from "../middlewares/auth.js";
import { limits } from "../middlewares/rateLimits.js";
import { validate } from "../middlewares/validate.js";
import { attachmentsMulter } from "../middlewares/multer.js";

const app = Router();

app.use(isAuthenticated);

app.post(
	"/attachments",
	limits.uploads,
	attachmentsMulter,
	validate("body", schemas.attachments),
	sendAttachments
);
app.get(
	"/:id",
	validate("params", schemas.id),
	validate("query", schemas.page),
	getMessages
);

export default app;
