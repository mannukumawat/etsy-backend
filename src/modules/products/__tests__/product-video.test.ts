import { beforeEach, describe, expect, it, vi } from 'vitest';

// Hermetic tests for product videos: schema limits + reference validation. Prisma is mocked.
const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return { prisma: { media: { findMany: vi.fn() } } };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { productInputSchema } from '../product.schema.js';
import { assertImagesAreNotVideos, assertProductVideos } from '../product-reference.service.js';
import { toAdminProduct, toStorefrontProduct, toStorefrontListProduct, toStorefrontListRow, type ProductListRow } from '../product.mapper.js';
import { productRow, validProductBody } from './product.fixtures.js';

const video = (n: number) => ({ mediaId: `m_v${n}`, position: n, posterMediaId: null });

describe('product videos: schema', () => {
  it('defaults to no videos', () => {
    const parsed = productInputSchema.parse(validProductBody());
    expect(parsed.videos).toEqual([]);
  });

  it('accepts up to 2 videos with their gallery position', () => {
    const parsed = productInputSchema.parse({ ...validProductBody(), videos: [video(0), { ...video(3), posterMediaId: 'm_poster' }] });
    expect(parsed.videos).toHaveLength(2);
    expect(parsed.videos[1]).toEqual({ mediaId: 'm_v3', position: 3, posterMediaId: 'm_poster' });
  });

  it('rejects a third video and duplicate videos', () => {
    const three = productInputSchema.safeParse({ ...validProductBody(), videos: [video(0), video(1), video(2)] });
    expect(three.success).toBe(false);
    if (!three.success) expect(three.error.issues[0].message).toBe('A product can have at most 2 videos.');
    const dup = productInputSchema.safeParse({ ...validProductBody(), videos: [video(0), video(0)] });
    expect(dup.success).toBe(false);
    if (!dup.success) expect(dup.error.issues.map((i) => i.message)).toContain('The same video is added twice.');
  });

  it('still caps photos at 20 (videos do not count against them)', () => {
    const images = Array.from({ length: 21 }, (_, i) => ({ mediaId: `m_${i}`, alt: { en: '' } }));
    expect(productInputSchema.safeParse({ ...validProductBody(), images }).success).toBe(false);
  });
});

describe('product videos: reference checks', () => {
  beforeEach(() => vi.clearAllMocks());

  it('passes when every video is a video row and the poster is an image row', async () => {
    mocks.prisma.media.findMany.mockResolvedValue([{ id: 'm_v0', mimeType: 'video/mp4' }, { id: 'm_poster', mimeType: 'image/jpeg' }]);
    await expect(assertProductVideos([{ mediaId: 'm_v0', posterMediaId: 'm_poster' }])).resolves.toBeUndefined();
  });

  it('does not touch the database when there are no videos', async () => {
    await assertProductVideos([]);
    expect(mocks.prisma.media.findMany).not.toHaveBeenCalled();
  });

  it('rejects a missing media row, an image used as a video and a non-image poster', async () => {
    mocks.prisma.media.findMany.mockResolvedValue([]);
    await expect(assertProductVideos([{ mediaId: 'm_gone', posterMediaId: null }])).rejects.toMatchObject({ status: 400, issues: [{ path: 'videos.0.mediaId', message: 'Video not found.' }] });
    mocks.prisma.media.findMany.mockResolvedValue([{ id: 'm_img', mimeType: 'image/png' }]);
    await expect(assertProductVideos([{ mediaId: 'm_img', posterMediaId: null }])).rejects.toMatchObject({ issues: [{ path: 'videos.0.mediaId', message: 'Not a video.' }] });
    mocks.prisma.media.findMany.mockResolvedValue([{ id: 'm_v0', mimeType: 'video/webm' }, { id: 'm_p', mimeType: 'video/mp4' }]);
    await expect(assertProductVideos([{ mediaId: 'm_v0', posterMediaId: 'm_p' }])).rejects.toMatchObject({ issues: [{ path: 'videos.0.posterMediaId', message: 'Poster must be an image.' }] });
  });
});

describe('product videos: mappers', () => {
  const withVideos = () => productRow({ videos: [{ id: 'pv1', productId: 'p-test-mug', mediaId: 'm_v0', posterMediaId: 'm_poster', position: 1 }] } as never);

  it('admin shape lists media ids and gallery position', () => {
    expect(toAdminProduct(withVideos()).videos).toEqual([{ mediaId: 'm_v0', position: 1, posterMediaId: 'm_poster' }]);
  });

  it('storefront detail resolves urls (poster optional) and list rows carry no videos', () => {
    const detail = toStorefrontProduct(withVideos());
    expect(detail.videos).toHaveLength(1);
    expect(detail.videos[0]).toMatchObject({ position: 1 });
    expect(detail.videos[0].src).toContain('m_v0');
    expect((detail.videos[0] as { poster?: string }).poster).toContain('m_poster');
    expect(toStorefrontListProduct(withVideos()).videos).toEqual([]);
  });

  it('GET /api/products list rows (toStorefrontListRow) always carry videos: []', () => {
    // toStorefrontListRow is the mapper the catalogue endpoint actually uses (PRODUCT_LIST_SELECT rows).
    const listRow = { ...withVideos(), attributeValues: [] } as unknown as ProductListRow;
    const row = toStorefrontListRow(listRow);
    expect(row).toHaveProperty('videos');
    expect(row.videos).toEqual([]);
  });

  it('tolerates rows without a videos relation', () => {
    const row = productRow();
    delete (row as { videos?: unknown }).videos;
    expect(toAdminProduct(row).videos).toEqual([]);
  });
});

describe('product photos must not be videos', () => {
  it('rejects a video media row in the photo list and accepts images', async () => {
    mocks.prisma.media.findMany.mockResolvedValue([{ id: 'm_a', mimeType: 'image/png' }, { id: 'm_v', mimeType: 'video/mp4' }]);
    await expect(assertImagesAreNotVideos(['m_a', 'm_v'])).rejects.toMatchObject({ status: 400, issues: [{ path: 'images' }] });
    mocks.prisma.media.findMany.mockResolvedValue([{ id: 'm_a', mimeType: 'image/png' }]);
    await expect(assertImagesAreNotVideos(['m_a'])).resolves.toBeUndefined();
  });
});
