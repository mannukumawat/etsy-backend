import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict } from '../../shared/errors/http-error.js';
import type { ProductInput } from './product.types.js';
import { assertProductAttributes } from '../attributes/attribute.service.js';
import { assertMediaExists } from '../media/media-reference.service.js';

export async function assertProductReferencesExist(input: ProductInput) {
  if (input.categoryId) {
    const category = await prisma.category.findUnique({ where: { id: input.categoryId }, select: { id: true, isActive: true, _count: { select: { children: true } }, parent: { select: { isActive: true } } } });
    if (!category) throw badRequest('Choose an existing category.', [{ path: 'categoryId', message: 'Category not found.' }]);
    // Products live on leaf categories only: a category that has sub-categories cannot hold products itself.
    if (category._count.children > 0) {
      throw badRequest('This category has sub-categories. Choose one of its sub-categories.', [{ path: 'categoryId', message: 'Choose a sub-category.' }]);
    }
    if (input.status === 'active' && category.parent && !category.parent.isActive) {
      throw conflict('Its parent category is inactive, so the product would stay hidden. Activate the parent category first.', [
        { path: 'categoryId', message: 'Parent category is inactive.' },
      ]);
    }
    if (input.status === 'active' && !category.isActive) {
      throw conflict('Its category is inactive, so the product would stay hidden. Activate the category first.', [
        { path: 'categoryId', message: 'Category is inactive.' },
      ]);
    }
  }
  await assertMediaExists(input.images.map((i) => i.mediaId));
  await assertImagesAreNotVideos(input.images.map((i) => i.mediaId));
  await assertProductVideos(input.videos);
  await assertProductAttributes(input.categoryId, input.attributes);
  if (input.collectionId?.trim()) {
    const collection = await prisma.collection.findUnique({ where: { id: input.collectionId.trim() }, select: { id: true } });
    if (!collection) throw badRequest('Choose an existing collection.', [{ path: 'collectionId', message: 'Collection not found.' }]);
  }
  if (input.returnPolicyId?.trim()) {
    const policy = await prisma.returnPolicy.findUnique({ where: { id: input.returnPolicyId.trim() }, select: { id: true } });
    if (!policy) throw badRequest('Choose an existing return policy.', [{ path: 'returnPolicyId', message: 'Return policy not found.' }]);
  }
  if (input.shippingProfileId?.trim()) {
    const profile = await prisma.shippingProfile.findUnique({ where: { id: input.shippingProfileId.trim() }, select: { id: true } });
    if (!profile) throw badRequest('Choose an existing delivery profile.', [{ path: 'shippingProfileId', message: 'Delivery profile not found.' }]);
  }
  if (input.processingProfileId?.trim()) {
    const profile = await prisma.processingProfile.findUnique({ where: { id: input.processingProfileId.trim() }, select: { id: true } });
    if (!profile) throw badRequest('Choose an existing processing profile.', [{ path: 'processingProfileId', message: 'Processing profile not found.' }]);
  }
  if (input.navLinkId?.trim()) {
    const link = await prisma.navLink.findUnique({ where: { id: input.navLinkId.trim() }, select: { id: true } });
    if (!link) throw badRequest('Choose an existing nav link.', [{ path: 'navLinkId', message: 'Nav link not found.' }]);
  }
}

/** Slugs are unique catalogue-wide; the editor's client-side check only ever saw a
 *  capped page, so the server is the authority (H16) — same friendly conflict shape
 *  as the SKU check, with the field path so the editor can highlight the slug field. */
export async function assertProductSlugAvailable(slug: string, selfId: string | null) {
  const clash = await prisma.product.findUnique({ where: { slug }, select: { id: true, nameEn: true } });
  if (clash && clash.id !== selfId) {
    throw conflict(`Another product already uses the URL “/${slug}”.`, [
      { path: 'slug', message: `“${clash.nameEn}” already uses this URL.` },
    ]);
  }
}

/** SKUs are unique across the whole catalog, not just within a product. */
export async function assertProductSkusAvailable(input: ProductInput, selfId: string | null) {
  const skus = input.variants.map((v) => v.sku);
  const clashes = await prisma.productVariant.findMany({
    where: { sku: { in: skus }, ...(selfId ? { NOT: { productId: selfId } } : {}) },
    select: { sku: true, product: { select: { nameEn: true } } },
  });
  if (clashes.length) {
    throw conflict(
      `SKU already used by "${clashes[0].product.nameEn}".`,
      clashes.map((c) => ({ path: `variants.${skus.indexOf(c.sku)}.sku`, message: `SKU already used by "${c.product.nameEn}".` })),
    );
  }
}

/** Videos must reference existing VIDEO media rows; a poster, if given, must be an existing IMAGE media row. */
export async function assertProductVideos(videos: Array<{ mediaId: string; posterMediaId: string | null }>) {
  if (!videos.length) return;
  const ids = [...new Set(videos.flatMap((v) => [v.mediaId, v.posterMediaId]).filter((i): i is string => !!i))];
  const rows = await prisma.media.findMany({ where: { id: { in: ids } }, select: { id: true, mimeType: true } });
  const byId = new Map(rows.map((r) => [r.id, r.mimeType]));
  videos.forEach((v, index) => {
    const mime = byId.get(v.mediaId);
    if (!mime) throw badRequest('A video no longer exists. Upload it again.', [{ path: `videos.${index}.mediaId`, message: 'Video not found.' }]);
    if (!mime.startsWith('video/')) throw badRequest('Only video files can be added as a product video.', [{ path: `videos.${index}.mediaId`, message: 'Not a video.' }]);
    if (v.posterMediaId) {
      const posterMime = byId.get(v.posterMediaId);
      if (!posterMime || !posterMime.startsWith('image/')) throw badRequest('The video poster must be an uploaded image.', [{ path: `videos.${index}.posterMediaId`, message: 'Poster must be an image.' }]);
    }
  });
}

/** Photos must be images: a video media row cannot be used as a product photo (it would render as a broken <img>). */
export async function assertImagesAreNotVideos(mediaIds: string[]) {
  if (!mediaIds.length) return;
  const rows = await prisma.media.findMany({ where: { id: { in: mediaIds } }, select: { id: true, mimeType: true } });
  const bad = rows.find((r) => typeof r.mimeType === 'string' && r.mimeType.startsWith('video/'));
  if (bad) throw badRequest('Videos cannot be used as product photos. Add them under Videos.', [{ path: 'images', message: 'A video was added as a photo.' }]);
}
