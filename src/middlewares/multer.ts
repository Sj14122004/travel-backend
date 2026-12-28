import type { NextFunction, Request, Response } from "express";
import { fileTypeFromBuffer } from "file-type";
import multer from "multer";
import ErrorHandler from "../utils/errorHandler.js";

const MAX_MB = 5;

const upload = multer({
	storage: multer.memoryStorage(),
	limits: {
		fileSize: 1024 * 1024 * MAX_MB,
		files: 5,
		fields: 20,
		fieldSize: 10 * 1024,
	},
});

const IMAGES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "image/avif"]);

const DOCUMENTS = new Set([
	"application/pdf",
	"application/zip",
	"application/rtf",
	"application/x-cfb", // .doc, .xls, .ppt
	"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"application/vnd.openxmlformats-officedocument.presentationml.presentation",
	"application/vnd.oasis.opendocument.text",
	"application/vnd.oasis.opendocument.spreadsheet",
	"application/vnd.oasis.opendocument.presentation",
]);

const TEXT_EXTENSIONS = /\.(txt|csv|md|json|ics|gpx)$/i;

// The type comes from the file's own bytes. The name and the type sent by the
// browser are whatever the sender says they are.
const isImage = async (file: Express.Multer.File) => {
	const type = await fileTypeFromBuffer(file.buffer);
	return Boolean(type && IMAGES.has(type.mime));
};

const isAttachment = async (file: Express.Multer.File) => {
	const type = await fileTypeFromBuffer(file.buffer);
	if (!type) {
		// Plain text has no signature: accept known extensions without binary data.
		return TEXT_EXTENSIONS.test(file.originalname) && !file.buffer.includes(0);
	}
	return (
		IMAGES.has(type.mime) ||
		DOCUMENTS.has(type.mime) ||
		/^(audio|video)\//.test(type.mime) ||
		type.mime === "application/ogg"
	);
};

export const singleUpload = [
	upload.single("photo"),
	async (req: Request, _res: Response, next: NextFunction) => {
		if (req.file && !(await isImage(req.file))) {
			return next(
				new ErrorHandler(400, "Photo must be a JPG, PNG, GIF, WebP or AVIF image")
			);
		}
		next();
	},
];

export const attachmentsMulter = [
	upload.array("files", 5),
	async (req: Request, _res: Response, next: NextFunction) => {
		const files = (req.files ?? []) as Express.Multer.File[];
		const allowed = await Promise.all(files.map(isAttachment));
		if (allowed.includes(false)) {
			return next(new ErrorHandler(400, "This file type is not allowed"));
		}
		next();
	},
];

export const uploadErrorMessage = (code: string) =>
	code === "LIMIT_FILE_SIZE"
		? `Each file must be smaller than ${MAX_MB} MB`
		: code === "LIMIT_FILE_COUNT" || code === "LIMIT_UNEXPECTED_FILE"
		? "Maximum 5 attachments are allowed"
		: "Upload could not be processed";
