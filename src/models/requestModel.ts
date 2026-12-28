import mongoose, { Document, Schema, Types } from "mongoose";

export interface RequestModel extends Document {
	requestType: string;
	sender: Types.ObjectId;
	receiver: Types.ObjectId;
	read: boolean;
}

const schema: Schema<RequestModel> = new Schema(
	{
		requestType: {
			type: String,
			required: true,
		},
		sender: {
			type: Schema.Types.ObjectId,
			ref: "User",
			required: true,
		},
		receiver: {
			type: Schema.Types.ObjectId,
			ref: "User",
			required: true,
		},
		read: {
			type: Boolean,
			default: false,
		},
	},
	{ timestamps: true, autoIndex: false }
);

schema.index({ receiver: 1, createdAt: -1 });
schema.index({ receiver: 1, read: 1 });
schema.index({ receiver: 1, requestType: 1 });
schema.index({ sender: 1, createdAt: -1 });
// Two quick clicks cannot create two requests to the same person.
schema.index(
	{ sender: 1, receiver: 1 },
	{ unique: true, partialFilterExpression: { requestType: "friend" } }
);

export const Requests =
	(mongoose.models?.Requests as mongoose.Model<RequestModel>) ||
	mongoose.model<RequestModel>("Requests", schema);
