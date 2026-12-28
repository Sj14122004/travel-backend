import { Router } from "express";
import { schemas } from "../lib/schemas.js";
import { isAuthenticated } from "../middlewares/auth.js";
import { limits } from "../middlewares/rateLimits.js";
import { validate } from "../middlewares/validate.js";
import {
	acceptFriendRequest,
	deleteNotification,
	getAllNotifications,
	getFriendRequests,
	getRecentActivity,
	getUnreadNotifications,
	markAllAsRead,
	sendFriendRequest,
} from "../controllers/requestController.js";

const app = Router();

app.use(isAuthenticated);

app.post(
	"/new",
	limits.forms,
	validate("body", schemas.friendRequest),
	sendFriendRequest
);
app.put(
	"/accept",
	limits.forms,
	validate("body", schemas.acceptRequest),
	acceptFriendRequest
);
app.delete(
	"/:id",
	limits.forms,
	validate("params", schemas.id),
	deleteNotification
);
app.get("/notifications", validate("query", schemas.page), getAllNotifications);
app.get("/friends", validate("query", schemas.page), getFriendRequests);
app.get("/recent", getRecentActivity);
app.put("/read", limits.forms, markAllAsRead);
app.get("/unread", getUnreadNotifications);

export default app;
