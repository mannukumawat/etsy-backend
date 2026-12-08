import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { toAdminMedia } from './media.mapper.js';
import { mediaUploadSchema, mediaUrlImportSchema } from './media.schema.js';
import { badRequest } from '../../shared/errors/http-error.js';
import { importMediaFromUrl, deleteMedia, listMedia, uploadMedia, uploadVideo, maxVideoBytes, getMediaUsages, updateMediaAlt } from './media.service.js';
import { MAX_VIDEO_BYTES_CLOUDINARY } from './video.rules.js';

export const adminMediaRouter = Router();
// Every route below requires the owner — including GET, which exposes the full upload inventory
// (filenames, alt text, upload history) for images that may not be public yet.
adminMediaRouter.use(requireOwner);

adminMediaRouter.get(
  '/',
  route(async (req, res) => {
    const q = String(req.query.q ?? '').trim();
    const rows = await listMedia(q);
    res.json({ items: rows.map(toAdminMedia) });
  }),
);

adminMediaRouter.post(
  '/',
  route(async (req, res) => {
    const input = mediaUploadSchema.parse(req.body);
    const row = await uploadMedia(input);
    res.status(201).json(toAdminMedia(row));
  }),
);

// Videos are too big for the base64 JSON route (express.json caps at 12 MB), so they use multipart.
// multer's own ceiling is the larger Cloudinary limit; the stricter per-storage limit is enforced in uploadVideo.
const videoUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_VIDEO_BYTES_CLOUDINARY, files: 1 } });

/** Runs multer and turns its errors (file too big, bad form) into friendly 400s instead of a 500. */
function receiveVideo(req: Request, res: Response, next: NextFunction) {
  videoUpload.single('file')(req, res, (error: unknown) => {
    if (!error) return next();
    const code = typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';
    if (code === 'LIMIT_FILE_SIZE') return next(badRequest(`Videos must be ${Math.round(MAX_VIDEO_BYTES_CLOUDINARY / (1024 * 1024))} MB or smaller.`));
    return next(badRequest('Could not read the uploaded video. Send it as multipart form data in the "file" field.'));
  });
}

adminMediaRouter.post(
  '/video',
  receiveVideo,
  route(async (req, res) => {
    const file = (req as typeof req & { file?: { originalname: string; mimetype: string; buffer: Buffer } }).file;
    if (!file) throw badRequest('Choose a video file to upload.');
    const alt = typeof req.body?.alt === 'string' ? req.body.alt : '';
    const row = await uploadVideo(file, alt);
    res.status(201).json({ ...toAdminMedia(row), maxVideoBytes: maxVideoBytes() });
  }),
);

adminMediaRouter.post(
  '/from-url',
  route(async (req, res) => {
    const input = mediaUrlImportSchema.parse(req.body);
    const row = await importMediaFromUrl(input);
    res.status(201).json(toAdminMedia(row));
  }),
);

adminMediaRouter.get(
  '/:id/usages',
  route(async (req, res) => {
    const usages = await getMediaUsages(req.params.id);
    res.json({ usages });
  }),
);

adminMediaRouter.put(
  '/:id',
  route(async (req, res) => {
    const alt = req.body?.alt ?? { en: '' };
    const row = await updateMediaAlt(req.params.id, alt);
    res.json(toAdminMedia(row));
  }),
);

adminMediaRouter.delete(
  '/:id',
  route(async (req, res) => {
    const { detached } = await deleteMedia(req.params.id);
    res.json({ ok: true, detached });
  }),
);
