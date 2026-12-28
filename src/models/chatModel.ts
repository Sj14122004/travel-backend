import mongoose, { Schema } from "mongoose";

const schema = new Schema(
	{
		members: [
			{
				type: Schema.Types.ObjectId,
				ref: "User",
				required: true,
			},
		],
	},
	{ timestamps: true, autoIndex: false }
);

schema.index({ members: 1 });

export const Chat = mongoose.models?.Chat || mongoose.model("Chat", schema);
