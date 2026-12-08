import type { Prisma } from '@prisma/client';
import { mediaUrl } from '../../shared/config/env.js';
import { L, Lopt } from '../../shared/utils/localized.js';

export type CategoryRow = Prisma.CategoryGetPayload<object>;
type CategoryWithParent = CategoryRow & { parent?: { slug: string } | null };

export function toAdminCategory(c: CategoryRow, productCount?: number) {
  return {
    id: c.id,
    slug: c.slug,
    name: L(c.nameEn, c.nameHi),
    description: L(c.descriptionEn, c.descriptionHi),
    imageId: c.imageId,
    bannerId: c.bannerId,
    displayOrder: c.displayOrder,
    isActive: c.isActive,
    parentId: c.parentId ?? null,
    createdAt: c.createdAt.toISOString(),
    updatedAt: c.updatedAt.toISOString(),
    ...(productCount === undefined ? {} : { productCount }),
  };
}

export function toStorefrontCategory(c: CategoryWithParent) {
  return {
    id: c.slug,
    slug: c.slug,
    /** Parent category slug (storefront ids are slugs); null for top-level categories. */
    parentId: c.parent?.slug ?? null,
    name: Lopt(c.nameEn, c.nameHi),
    description: Lopt(c.descriptionEn, c.descriptionHi),
    image: { src: c.imageId ? mediaUrl(c.imageId) : '', alt: Lopt(c.nameEn, c.nameHi) },
    banner: c.bannerId ? mediaUrl(c.bannerId) : '',
  };
}
