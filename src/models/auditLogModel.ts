import mongoose, { Schema, type InferSchemaType } from "mongoose";

const schema = new Schema(
	{
		actor: { type: Schema.Types.ObjectId, ref: "User", required: true },
		action: { type: String, required: true },
		target: { type: Schema.Types.ObjectId, ref: "User" },
		details: { type: Schema.Types.Mixed },
		requestId: String,
	},
	{ timestamps: { createdAt: true, updatedAt: false }, autoIndex: false }
);

schema.index({ createdAt: -1 });

export const AuditLog =
	(mongoose.models?.AuditLog as mongoose.Model<InferSchemaType<typeof schema>>) ||
	mongoose.model("AuditLog", schema);
