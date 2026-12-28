import { randomUUID } from "node:crypto";
import { v2 as cloudinary, type UploadApiResponse } from "cloudinary";
import { env } from "../config/env.js";
import ErrorHandler from "../utils/errorHandler.js";
import { protect, withRetry } from "./resilience.js";

cloudinary.config(env.cloudinary);

export type StoredFile = { public_id: string; url: string };
type ResourceType = "image" | "video" | "raw";

// The public ID is chosen before the first attempt, so a retry overwrites the
// same file instead of creating a second one.
const uploadOnce = protect(
	"cloudinary-upload",
	(buffer: Buffer, options: Record<string, unknown>) =>
		new Promise<UploadApiResponse>((resolve, reject) => {
			cloudinary.uploader
				.upload_stream({ timeout: 30_000, ...options }, (error, result) =>
					error || !result
						? reject(
								Object.assign(new Error(error?.message || "Upload failed"), {
									status: error?.http_code,
								})
						  )
						: resolve(result)
				)
				.end(buffer);
		}),
	{ timeout: 35_000, isInputError: (error) => error.status === 400 }
);

const destroyOnce = protect(
	"cloudinary-delete",
	(publicId: string, resourceType: ResourceType) =>
		cloudinary.uploader.destroy(publicId, { resource_type: resourceType })
);

const upload = async (
	file: Express.Multer.File,
	options: Record<string, unknown>
): Promise<StoredFile> => {
	const publicId = randomUUID();
	try {
		const result = await withRetry(
			() => uploadOnce(file.buffer, { public_id: publicId, ...options }),
			{ attempts: 2 }
		);
		return { public_id: result.public_id, url: result.secure_url };
	} catch (error) {
		if (error instanceof ErrorHandler) throw error;
		throw new ErrorHandler(502, "Failed to upload file. Please try again.");
	}
};

export const uploadAvatar = (file: Express.Multer.File) =>
	upload(file, { folder: "avatar", resource_type: "image" });

export const uploadAttachments = (files: Express.Multer.File[]) =>
	Promise.all(files.map((file) => upload(file, { resource_type: "auto" })));

export const deleteFile = async ({ public_id, url }: StoredFile) => {
	const type = (/\/(image|video|raw)\/upload\//.exec(url)?.[1] ??
		"image") as ResourceType;
	await destroyOnce(public_id, type);
};
