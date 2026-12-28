import { Router } from "express";
import {
	forgotPassword,
	loginUser,
	logoutUser,
	registerUser,
	resetPassword,
	verifyUser,
} from "../controllers/authController.js";
import {
	getIceServers,
	getMyProfile,
	getPopularUsers,
	getProfile,
	hasUpvotedProfile,
	searchTravellers,
	updateProfile,
	updateRating,
	updateTravellerStatus,
} from "../controllers/userController.js";
import { schemas } from "../lib/schemas.js";
import { isAuthenticated } from "../middlewares/auth.js";
import { singleUpload } from "../middlewares/multer.js";
import { limits } from "../middlewares/rateLimits.js";
import { validate } from "../middlewares/validate.js";

const app = Router();

app.post(
	"/register",
	limits.register,
	singleUpload,
	validate("body", schemas.register),
	registerUser
);
app.post("/login", limits.login, validate("body", schemas.login), loginUser);
app.put("/verify", limits.verify, validate("body", schemas.verify), verifyUser);
app.post(
	"/password/forgot",
	limits.passwordReset,
	validate("body", schemas.forgotPassword),
	forgotPassword
);
app.put(
	"/password/reset",
	limits.passwordReset,
	validate("body", schemas.resetPassword),
	resetPassword
);
// Works with an expired login too, so nobody gets stuck.
app.post("/logout", logoutUser);

app.use(isAuthenticated);
app.get("/profile/:id", validate("params", schemas.id), getProfile);
app.get("/my", getMyProfile);
app.get("/ice-servers", getIceServers);

app.get("/popular", validate("query", schemas.page), getPopularUsers);
app.put(
	"/update",
	limits.uploads,
	singleUpload,
	validate("body", schemas.updateProfile),
	updateProfile
);
app.put(
	"/travel",
	limits.forms,
	validate("body", schemas.travel),
	updateTravellerStatus
);
app.put("/rating", limits.forms, validate("body", schemas.rating), updateRating);
app.get("/upvoted/:id", validate("params", schemas.id), hasUpvotedProfile);
app.get(
	"/search",
	limits.search,
	validate("query", schemas.search),
	searchTravellers
);

export default app;
