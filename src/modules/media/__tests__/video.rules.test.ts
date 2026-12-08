import { describe, expect, it } from 'vitest';
import { ALLOWED_VIDEO_TYPES, MAX_PRODUCT_VIDEOS, assertValidVideoUpload, isVideoMime, parseByteRange, sniffVideoContainer } from '../video.rules.js';

const mp4 = () => Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom'), Buffer.alloc(32)]);
const mov = () => Buffer.concat([Buffer.from([0, 0, 0, 20]), Buffer.from('ftypqt  '), Buffer.alloc(32)]);
const webm = () => Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3]), Buffer.alloc(32)]);

describe('video rules', () => {
  it('allows two videos per product and the three container types', () => {
    expect(MAX_PRODUCT_VIDEOS).toBe(2);
    expect([...ALLOWED_VIDEO_TYPES]).toEqual(['video/mp4', 'video/webm', 'video/quicktime']);
    expect(isVideoMime('video/mp4')).toBe(true);
    expect(isVideoMime('image/png')).toBe(false);
  });

  it('sniffs the container from the first bytes', () => {
    expect(sniffVideoContainer(mp4())).toBe('mp4');
    expect(sniffVideoContainer(mov())).toBe('quicktime');
    expect(sniffVideoContainer(webm())).toBe('webm');
    expect(sniffVideoContainer(Buffer.from('<svg xmlns=""></svg>'))).toBeNull();
    expect(sniffVideoContainer(Buffer.alloc(3))).toBeNull();
  });

  it('accepts a matching type + bytes within the limit', () => {
    expect(() => assertValidVideoUpload({ mimeType: 'video/mp4', data: mp4(), maxBytes: 1000 })).not.toThrow();
    expect(() => assertValidVideoUpload({ mimeType: 'video/quicktime', data: mov(), maxBytes: 1000 })).not.toThrow();
    expect(() => assertValidVideoUpload({ mimeType: 'video/webm', data: webm(), maxBytes: 1000 })).not.toThrow();
  });

  it('rejects other mime types, spoofed bytes, empty and oversized files', () => {
    expect(() => assertValidVideoUpload({ mimeType: 'video/x-msvideo', data: mp4(), maxBytes: 1000 })).toThrow(/MP4, WebM or MOV/);
    expect(() => assertValidVideoUpload({ mimeType: 'image/png', data: mp4(), maxBytes: 1000 })).toThrow(/MP4, WebM or MOV/);
    // declared mp4 but the bytes are an HTML/script file
    expect(() => assertValidVideoUpload({ mimeType: 'video/mp4', data: Buffer.from('<html><script>alert(1)</script></html>'), maxBytes: 1000 })).toThrow(/not a valid/);
    // declared webm but the bytes are mp4
    expect(() => assertValidVideoUpload({ mimeType: 'video/webm', data: mp4(), maxBytes: 1000 })).toThrow(/not a valid/);
    expect(() => assertValidVideoUpload({ mimeType: 'video/mp4', data: Buffer.alloc(0), maxBytes: 1000 })).toThrow(/empty/);
    expect(() => assertValidVideoUpload({ mimeType: 'video/mp4', data: mp4(), maxBytes: 10 })).toThrow(/MB or smaller/);
  });

  it('parses HTTP byte ranges', () => {
    expect(parseByteRange(undefined, 100)).toBeNull();
    expect(parseByteRange('bytes=0-9', 100)).toEqual({ start: 0, end: 9 });
    expect(parseByteRange('bytes=10-', 100)).toEqual({ start: 10, end: 99 });
    expect(parseByteRange('bytes=-20', 100)).toEqual({ start: 80, end: 99 });
    expect(parseByteRange('bytes=50-500', 100)).toEqual({ start: 50, end: 99 });
    expect(parseByteRange('bytes=100-120', 100)).toBe('unsatisfiable');
    expect(parseByteRange('bytes=0-1,5-6', 100)).toBeNull();
    expect(parseByteRange('items=0-1', 100)).toBeNull();
    expect(parseByteRange('bytes=9-2', 100)).toBeNull();
  });
});
