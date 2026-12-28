import { toPage } from "../lib/helper.js";
import { requestQuantiles } from "../lib/metrics.js";
import { forgetSession } from "../middlewares/auth.js";
import { TryCatch } from "../middlewares/error.js";
import { AuditLog } from "../models/auditLogModel.js";
import { User } from "../models/userModel.js";
import { inTransaction } from "../utils/connectDB.js";
import ErrorHandler from "../utils/errorHandler.js";

const PAGE_SIZE = 50;

export const updateUserRole = TryCatch(async (req, res, next) => {
	const { id } = req.params;
	const { role } = req.body;

	if (id === req.user) {
		return next(new ErrorHandler(400, "You cannot change your own role"));
	}

	// The change and its audit entry are saved together, so neither exists alone.
	const changed = await inTransaction(async (session) => {
		const before = await User.findByIdAndUpdate(
			id,
			{ role },
			{ session, projection: "role" }
		).lean();
		if (!before) return false;

		await AuditLog.create(
			[
				{
					actor: req.user,
					action: "user.role.update",
					target: id,
					details: { from: before.role ?? "user", to: role },
					requestId: res.locals.requestId,
				},
			],
			{ session }
		);
		return true;
	});

	if (!changed) return next(new ErrorHandler(404, "User not found"));

	await forgetSession(id);

	res.status(200).json({ success: true, message: "Role updated successfully" });
});

export const getAuditLog = TryCatch(async (req, res) => {
	const { page } = req.query;
	const rows = await AuditLog.find()
		.sort({ createdAt: -1, _id: -1 })
		.skip((page - 1) * PAGE_SIZE)
		.limit(PAGE_SIZE + 1)
		.populate("actor target", "name")
		.lean();
	const { items, hasMore } = toPage(rows, PAGE_SIZE);

	res.status(200).json({ success: true, entries: items, page, hasMore });
});

/** P50/P95/P99 per route, slowest first, for the instance that answers. */
export const getLatency = TryCatch(async (_req, res) => {
	const { values } = await requestQuantiles.get();
	const routes = new Map<string, Record<string, unknown>>();

	for (const { labels, value } of values as any[]) {
		if (labels.quantile === undefined) continue;
		const route = `${labels.method} ${labels.route}`;
		const entry = routes.get(route) ?? { route };
		entry[`p${labels.quantile * 100}Ms`] = Math.round(value * 1000);
		routes.set(route, entry);
	}

	res.status(200).json({
		success: true,
		routes: [...routes.values()].sort(
			(a, b) => Number(b.p95Ms) - Number(a.p95Ms)
		),
	});
});
