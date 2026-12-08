import { badRequest } from '../../shared/errors/http-error.js';

/** Videos a product can carry (photos have their own cap of 20). One place for the number. */
export const MAX_PRODUCT_VIDEOS = 2;
/** Upload limits. Bytes stored in the database must fit MySQL's max_allowed_packet comfortably; Cloudinary can take more. */
export const MAX_VIDEO_BYTES_DB = 25 * 1024 * 1024;
export const MAX_VIDEO_BYTES_CLOUDINARY = 50 * 1024 * 1024;

export const ALLOWED_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime'] as const;
export type VideoMimeType = (typeof ALLOWED_VIDEO_TYPES)[number];

export function isVideoMime(mimeType: string): boolean {
  return mimeType.startsWith('video/');
}

/** Real container check from the first bytes: the declared mime type alone is never trusted. */
export function sniffVideoContainer(data: Buffer): 'mp4' | 'quicktime' | 'webm' | null {
  if (data.length >= 12 && data.toString('ascii', 4, 8) === 'ftyp') {
    // ISO base media file: the major brand tells QuickTime (.mov) apart from MP4.
    return data.toString('ascii', 8, 12) === 'qt  ' ? 'quicktime' : 'mp4';
  }
  if (data.length >= 4 && data[0] === 0x1a && data[1] === 0x45 && data[2] === 0xdf && data[3] === 0xa3) return 'webm';
  return null;
}

/** Throws a 400 when the declared type is not allowed, the bytes are not that container, or the file is empty/too large. */
export function assertValidVideoUpload(args: { mimeType: string; data: Buffer; maxBytes: number }) {
  const { mimeType, data, maxBytes } = args;
  if (!(ALLOWED_VIDEO_TYPES as readonly string[]).includes(mimeType)) {
    throw badRequest('Only MP4, WebM or MOV videos can be uploaded.');
  }
  if (!data.length) throw badRequest('The uploaded file is empty.');
  if (data.length > maxBytes) throw badRequest(`Videos must be ${Math.round(maxBytes / (1024 * 1024))} MB or smaller.`);
  const container = sniffVideoContainer(data);
  const expected = mimeType === 'video/webm' ? 'webm' : null;
  const ok = expected ? container === 'webm' : container === 'mp4' || container === 'quicktime';
  if (!ok) throw badRequest('That file is not a valid MP4, WebM or MOV video.');
}

/** Parses an HTTP Range header ("bytes=0-1023", "bytes=500-", "bytes=-500") against a known size. null = no/invalid range. */
export function parseByteRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  if (!header || !header.startsWith('bytes=') || header.includes(',')) return null;
  const [rawStart, rawEnd] = header.slice(6).split('-');
  if (rawStart === undefined || rawEnd === undefined) return null;
  let start: number;
  let end: number;
  if (rawStart === '') {
    const suffix = Number(rawEnd);
    if (!Number.isInteger(suffix) || suffix <= 0) return null;
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = rawEnd === '' ? size - 1 : Number(rawEnd);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end < start) return null;
  }
  if (start >= size) return 'unsatisfiable';
  return { start, end: Math.min(end, size - 1) };
}
