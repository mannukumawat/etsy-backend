import { toAdminAttributeMap, toStorefrontAttributes } from '../attributes/attribute.service.js';
import type { Prisma } from '@prisma/client';
import { mediaUrl } from '../../shared/config/env.js';
import { parseStringArray, parseStringMap } from '../../shared/utils/json.js';
import { applySale } from '../sales/sale.pricing.js';
import { regionalListPrice } from '../pricing/regional-price.js';
import { EMPTY_CATALOG_CONTEXT, type CatalogContext } from './catalog-context.js';
import { profileRange, type ProcessingInfo } from '../processing-profiles/processing.rules.js';
import { policyFlags, type PolicyInfo } from '../return-policies/return-policy.rules.js';
import { L, Lopt } from '../../shared/utils/localized.js';
import { EMPTY_REVIEW_SUMMARY, type ReviewSummary } from '../reviews/review.mapper.js';

// Two shapes come out of one row set:
//   - toAdminProduct: mirrors admin/src/types Product (media *ids*, EN/HI pairs, status, SEO).
//   - toStorefrontProduct: mirrors frontend/src/types Product (resolved image *URLs*, derived price).
// Keeping both here means the apps' existing components and services need no reshaping.

export const PRODUCT_INCLUDE = {
  images: { orderBy: { position: 'asc' } },
  videos: { orderBy: { position: 'asc' } },
  options: { orderBy: { position: 'asc' }, include: { values: { orderBy: { position: 'asc' } } } },
  variants: { orderBy: { position: 'asc' }, include: { regionPrices: true } },
  specs: { orderBy: { position: 'asc' } },
  personalisations: { orderBy: { position: 'asc' }, include: { options: { orderBy: { position: 'asc' } } } },
  attributeValues: { include: { attribute: true, value: true } },
  category: true,
  returnPolicy: true,
  processingProfile: true,
  _count: { select: { restockRequests: { where: { notifiedAt: null } } } },
} satisfies Prisma.ProductInclude;

export type ProductRow = Prisma.ProductGetPayload<{ include: typeof PRODUCT_INCLUDE }>;

/**
 * List-only select for the storefront catalogue grid (M6): the grid needs the id,
 * slug, names, prices, the primary images and the rating fields — it never needs
 * the full options, specs or long descriptions, so they are not hydrated per row.
 * The detail endpoint keeps PRODUCT_INCLUDE + toStorefrontProduct.
 */
export const PRODUCT_LIST_SELECT = {
  id: true,
  slug: true,
  nameEn: true,
  nameHi: true,
  shortDescriptionEn: true,
  shortDescriptionHi: true,
  categoryId: true,
  navLinkId: true,
  basePrice: true,
  baseSalePrice: true,
  tags: true,
  materialsEn: true,
  materialsHi: true,
  returnPolicy: { select: { returnsAccepted: true, exchangesAccepted: true, windowDays: true } },
  processingProfile: { select: { kind: true, minDays: true, maxDays: true, unit: true } },
  isFeatured: true,
  isBestseller: true,
  isNew: true,
  displayOrder: true,
  stock: true,
  regionalPricingEnabled: true,
  shippingProfileId: true,
  createdAt: true,
  category: { select: { slug: true } },
  attributeValues: { select: { attributeId: true, valueId: true } },
  images: { orderBy: { position: 'asc' }, take: 2, select: { mediaId: true, altEn: true, altHi: true } },
  variants: {
    orderBy: { position: 'asc' },
    select: { id: true, sku: true, options: true, price: true, salePrice: true, stock: true, imageIds: true, isVisible: true, regionPrices: { select: { regionKey: true, price: true } } },
  },
} satisfies Prisma.ProductSelect;

export type ProductListRow = Prisma.ProductGetPayload<{ select: typeof PRODUCT_LIST_SELECT }>;

/** List select + the personalisation fields, used when products are fetched by id (cart / wishlist need the field titles). */
export const PRODUCT_LIST_SELECT_WITH_PERSONALISATION = {
  ...PRODUCT_LIST_SELECT,
  personalisations: { orderBy: { position: 'asc' }, include: { options: { orderBy: { position: 'asc' } } } },
} satisfies Prisma.ProductSelect;

type PersonalisationRows = NonNullable<ProductRow['personalisations']>;

function toStorefrontPersonalisations(rows: PersonalisationRows | undefined) {
  return (rows ?? []).map((f) => ({
    id: f.id,
    title: f.title,
    type: f.type as 'text' | 'list',
    required: f.required,
    maxLength: f.maxLength,
    ...(f.instructions ? { instructions: f.instructions } : {}),
    options: f.options.map((o) => ({ id: o.id, label: o.label })),
  }));
}

/** Variant option maps and image id lists are stored as JSON text (see src/json.ts). */
const variantOptions = parseStringMap;

// ---------------------------------------------------------------------------------------------
// Admin shape
// ---------------------------------------------------------------------------------------------

export function toAdminProduct(p: ProductRow) {
  return {
    id: p.id,
    slug: p.slug,
    status: p.status as 'draft' | 'active' | 'archived',
    name: L(p.nameEn, p.nameHi),
    shortDescription: L(p.shortDescriptionEn, p.shortDescriptionHi),
    description: L(p.descriptionEn, p.descriptionHi),
    categoryId: p.categoryId,
    navLinkId: p.navLinkId ?? null,
    collectionId: p.collectionId ?? null,
    barcode: p.barcode ?? null,
    // M-P1: cost price is admin-only. toStorefrontProduct deliberately omits it,
    // so it can never leak to shoppers via any product endpoint.
    costPrice: p.costPrice ?? null,
    tags: parseStringArray(p.tags),
    basePrice: p.basePrice,
    baseSalePrice: p.baseSalePrice,
    /** Shared stock pool for the whole product (all variants draw from it). */
    stock: p.stock,
    images: p.images.map((i) => ({ mediaId: i.mediaId, alt: L(i.altEn, i.altHi) })),
    videos: (p.videos ?? []).map((v) => ({ mediaId: v.mediaId, position: v.position, posterMediaId: v.posterMediaId ?? null })),
    options: p.options.map((o) => ({
      id: o.id,
      name: L(o.nameEn, o.nameHi),
      type: o.type as 'swatch' | 'button',
      values: o.values.map((v) => ({ id: v.id, label: L(v.labelEn, v.labelHi), swatch: v.swatch })),
    })),
    variants: p.variants.map((v) => ({
      id: v.id,
      sku: v.sku,
      options: variantOptions(v.options),
      price: v.price,
      salePrice: v.salePrice,
      stock: p.stock,
      imageIds: parseStringArray(v.imageIds),
      isVisible: v.isVisible,
      regionPrices: Object.fromEntries((v.regionPrices ?? []).map((r) => [r.regionKey, r.price])),
    })),
    weight: { value: p.weightValue, unit: p.weightUnit as 'g' | 'kg' },
    dimensions: { length: p.dimLength, width: p.dimWidth, height: p.dimHeight, unit: p.dimUnit as 'cm' | 'in' },
    specs: p.specs.map((s) => ({ id: s.id, label: L(s.labelEn, s.labelHi), value: L(s.valueEn, s.valueHi) })),
    attributes: toAdminAttributeMap(p.attributeValues),
    personalisations: (p.personalisations ?? []).map((f) => ({
      id: f.id,
      title: f.title,
      type: f.type as 'text' | 'list',
      required: f.required,
      maxLength: f.maxLength,
      instructions: f.instructions,
      options: f.options.map((o) => ({ id: o.id, label: o.label })),
    })),
    materials: L(p.materialsEn, p.materialsHi),
    care: L(p.careEn, p.careHi),
    // Policy and processing profile are references now; the flags below are derived from the policy
    // (kept so existing readers of returnsAllowed / exchangeAllowed / returnDays keep working).
    returnPolicyId: p.returnPolicyId ?? null,
    processingProfileId: p.processingProfileId ?? null,
    shippingProfileId: p.shippingProfileId ?? null,
    regionalPricingEnabled: p.regionalPricingEnabled,
    allowRestockRequests: p.allowRestockRequests,
    allowOffers: p.allowOffers,
    /** Open 'notify me' requests (shown in the editor's stock card and the product list). */
    pendingRestockRequests: p._count?.restockRequests ?? 0,
    ...policyFlags(p.returnPolicy),
    isFeatured: p.isFeatured,
    isBestseller: p.isBestseller,
    isNew: p.isNew,
    displayOrder: p.displayOrder,
    seo: { title: L(p.seoTitleEn, p.seoTitleHi), description: L(p.seoDescriptionEn, p.seoDescriptionHi) },
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

// ---------------------------------------------------------------------------------------------
// Storefront shape
// ---------------------------------------------------------------------------------------------

/**
 * Prices every visible variant (manual sale price + live automatic sale, lower wins) and picks the cheapest.
 * Shared by the detail and list mappers so grid, product page and checkout show the same numbers.
 */
function priceVariants<V extends { id: string; price: number; salePrice: number | null; regionPrices?: Array<{ regionKey: string; price: number }> }>(productId: string, variants: V[], ctx: CatalogContext, regionalPricingEnabled = false) {
  const sale = ctx.sales.forProduct(productId);
  // Regional list price for the buyer's country first (same function checkout uses), then the sale on top of it.
  const priced = variants.map((v) => ({ v, ...applySale(regionalListPrice(v.price, v.regionPrices, regionalPricingEnabled, ctx.country), v.salePrice, sale) }));
  const byId = new Map(priced.map((x) => [x.v.id, x]));
  const cheapest = priced.reduce<(typeof priced)[number] | null>((best, x) => (best === null || (x.salePrice ?? x.price) < (best.salePrice ?? best.price) ? x : best), null);
  return { sale, byId, cheapest };
}

type PolicyRow = Pick<PolicyInfo, 'returnsAccepted' | 'exchangesAccepted' | 'windowDays'>;
type ProfileRow = Pick<ProcessingInfo, 'kind' | 'minDays' | 'maxDays' | 'unit'>;

/** returnsAllowed / exchangeAllowed / returnDays from the product's policy, else the store default policy. */
function storefrontPolicy(p: { returnPolicy?: PolicyRow | null }, ctx: CatalogContext) {
  return policyFlags(p.returnPolicy ?? ctx.defaults.returnPolicy);
}

/** The processing time (calendar days) the delivery estimate adds: the product's profile, else the default. */
function storefrontProcessing(p: { processingProfile?: ProfileRow | null }, ctx: CatalogContext) {
  const profile = p.processingProfile ?? ctx.defaults.processing;
  if (!profile) return {};
  const range = profileRange(profile);
  return { processing: { kind: profile.kind as 'made_to_order' | 'ready_to_dispatch', minDays: range.min, maxDays: range.max } };
}

/** The product-level sale/scarcity fields shared by the detail and list shapes. */
function saleFields(stock: number, cheapest: { percentOff: number | null; viaSale: boolean } | null, sale: { endsAt: Date } | null, ctx: CatalogContext) {
  return {
    ...(cheapest?.percentOff != null ? { percentOff: cheapest.percentOff } : {}),
    ...(sale && cheapest?.viaSale ? { saleEndsAt: sale.endsAt.toISOString() } : {}),
    ...(stock > 0 && stock <= ctx.lowStockThreshold ? { stockLeft: stock } : {}),
  };
}

export function toStorefrontProduct(p: ProductRow, reviews: ReviewSummary = EMPTY_REVIEW_SUMMARY, ctx: CatalogContext = EMPTY_CATALOG_CONTEXT) {
  const imageFor = (mediaId: string) => {
    const img = p.images.find((i) => i.mediaId === mediaId);
    return { src: mediaUrl(mediaId), alt: Lopt(img?.altEn ?? p.nameEn, img?.altHi ?? '') };
  };
  const gallery = p.images.map((i) => ({ src: mediaUrl(i.mediaId), alt: Lopt(i.altEn, i.altHi) }));
  const visibleVariants = p.variants.filter((v) => v.isVisible !== false);
  const { sale, byId, cheapest } = priceVariants(p.id, visibleVariants, ctx, p.regionalPricingEnabled);

  return {
    id: p.id,
    slug: p.slug,
    name: Lopt(p.nameEn, p.nameHi),
    shortDescription: Lopt(p.shortDescriptionEn, p.shortDescriptionHi),
    description: Lopt(p.descriptionEn, p.descriptionHi),
    categoryId: p.category?.slug ?? null,
    navLinkId: p.navLinkId ?? null,
    /** Delivery profile id (null = default): the storefront estimates delivery with that profile's zones. */
    shippingProfileId: p.shippingProfileId ?? null,
    price: cheapest?.price ?? p.basePrice,
    ...(cheapest?.salePrice != null ? { salePrice: cheapest.salePrice } : {}),
    ...saleFields(p.stock, cheapest, sale, ctx),
    images: gallery,
    // Videos are inserted into the gallery at `position` (index in the combined photo+video order).
    videos: (p.videos ?? []).map((v) => ({ src: mediaUrl(v.mediaId), position: v.position, ...(v.posterMediaId ? { poster: mediaUrl(v.posterMediaId) } : {}) })),
    options: p.options.map((o) => ({
      id: o.id,
      name: Lopt(o.nameEn, o.nameHi),
      type: o.type as 'swatch' | 'button',
      values: o.values.map((v) => ({ id: v.id, label: Lopt(v.labelEn, v.labelHi), ...(v.swatch ? { swatch: v.swatch } : {}) })),
    })),
    variants: visibleVariants.map((v) => ({
      id: v.id,
      sku: v.sku,
      options: variantOptions(v.options),
      price: byId.get(v.id)?.price ?? v.price,
      ...(byId.get(v.id)?.salePrice != null ? { salePrice: byId.get(v.id)!.salePrice! } : {}),
      stock: p.stock,
      // Only send true variant-specific images. Repeating the full product gallery inside every
      // variant made catalogue responses several times larger; the client falls back to `images`.
      images: parseStringArray(v.imageIds).map(imageFor),
    })),
    // Buyer-filled custom fields (title/option labels are owner-entered plain text, not translated).
    personalisations: toStorefrontPersonalisations(p.personalisations),
    attributes: toStorefrontAttributes(p.attributeValues),
    materials: Lopt(p.materialsEn, p.materialsHi),
    care: Lopt(p.careEn, p.careHi),
    ...storefrontPolicy(p, ctx),
    ...storefrontProcessing(p, ctx),
    /** Opt-in selling options: the storefront shows 'notify me' when sold out / 'Make an offer' when signed in. */
    allowRestockRequests: p.allowRestockRequests,
    allowOffers: p.allowOffers,
    dimensions: storefrontDimensions(p),
    // Published reviews only (hidden ones never count). The full paginated list is /products/:slug/reviews.
    reviews: reviews.recent,
    rating: reviews.rating,
    reviewCount: reviews.reviewCount,
    reviewDistribution: reviews.distribution,
    tags: parseStringArray(p.tags),
    isFeatured: p.isFeatured,
    isBestseller: p.isBestseller,
    isNew: p.isNew,
    createdAt: p.createdAt.toISOString(),
    featuredRank: p.displayOrder,
  };
}

/** Compact catalogue shape used by grids/search. Product detail keeps the complete payload above. */
export function toStorefrontListProduct(p: ProductRow, reviews: ReviewSummary = EMPTY_REVIEW_SUMMARY, ctx: CatalogContext = EMPTY_CATALOG_CONTEXT) {
  const product = toStorefrontProduct(p, reviews, ctx);
  return {
    ...product,
    description: { en: '' },
    care: { en: '' },
    images: product.images.slice(0, 2),
    videos: [],
    variants: product.variants.map((variant) => ({ ...variant, images: variant.images.slice(0, 1) })),
    dimensions: [],
    reviews: [],
  };
}

/**
 * Same compact catalogue shape as toStorefrontListProduct, built from a
 * PRODUCT_LIST_SELECT row instead of a fully hydrated one (M6). The only
 * content difference: `options` is always `[]` — the grid never renders
 * options, so they are not selected. Anything that needs options uses the
 * detail endpoint (`GET /api/products/:slug`).
 */
export function toStorefrontListRow(p: ProductListRow, reviews: ReviewSummary = EMPTY_REVIEW_SUMMARY, ctx: CatalogContext = EMPTY_CATALOG_CONTEXT) {
  const visibleVariants = p.variants.filter((v) => v.isVisible !== false);
  const { sale, byId, cheapest } = priceVariants(p.id, visibleVariants, ctx, p.regionalPricingEnabled);
  const imageFor = (mediaId: string) => {
    const img = p.images.find((i: { mediaId: string; altEn: string; altHi: string }) => i.mediaId === mediaId);
    return { src: mediaUrl(mediaId), alt: Lopt(img?.altEn ?? p.nameEn, img?.altHi ?? '') };
  };
  return {
    id: p.id,
    slug: p.slug,
    name: Lopt(p.nameEn, p.nameHi),
    shortDescription: Lopt(p.shortDescriptionEn, p.shortDescriptionHi),
    description: { en: '' },
    categoryId: p.category?.slug ?? null,
    /** `{ attributeId: valueId[] }`: lets the storefront filter the catalogue by attributes. */
    attributeValueIds: toAdminAttributeMap(p.attributeValues),
    navLinkId: p.navLinkId ?? null,
    shippingProfileId: p.shippingProfileId ?? null,
    price: cheapest?.price ?? p.basePrice,
    ...(cheapest?.salePrice != null ? { salePrice: cheapest.salePrice } : {}),
    ...saleFields(p.stock, cheapest, sale, ctx),
    images: p.images.map((i: { mediaId: string; altEn: string; altHi: string }) => ({ src: mediaUrl(i.mediaId), alt: Lopt(i.altEn, i.altHi) })),
    /** Grid/search rows never carry videos (detail does); the key is always present per the contract. */
    videos: [] as Array<{ src: string; position: number; poster?: string }>,
    // Present only when the row was selected with PRODUCT_LIST_SELECT_WITH_PERSONALISATION (fetch by ids).
    ...((p as { personalisations?: PersonalisationRows }).personalisations ? { personalisations: toStorefrontPersonalisations((p as { personalisations?: PersonalisationRows }).personalisations) } : {}),
    options: [] as Array<{ id: string; name: ReturnType<typeof Lopt>; type: 'swatch' | 'button'; values: Array<{ id: string; label: ReturnType<typeof Lopt>; swatch?: string }> }>,
    variants: visibleVariants.map((v) => ({
      id: v.id,
      sku: v.sku,
      options: variantOptions(v.options),
      price: byId.get(v.id)?.price ?? v.price,
      ...(byId.get(v.id)?.salePrice != null ? { salePrice: byId.get(v.id)!.salePrice! } : {}),
      stock: p.stock,
      images: parseStringArray(v.imageIds).slice(0, 1).map(imageFor),
    })),
    materials: Lopt(p.materialsEn, p.materialsHi),
    care: { en: '' },
    ...storefrontPolicy(p, ctx),
    ...storefrontProcessing(p, ctx),
    dimensions: [] as Array<{ key: string; value: string }>,
    reviews: [] as ReviewSummary['recent'],
    rating: reviews.rating,
    reviewCount: reviews.reviewCount,
    reviewDistribution: reviews.distribution,
    tags: parseStringArray(p.tags),
    isFeatured: p.isFeatured,
    isBestseller: p.isBestseller,
    isNew: p.isNew,
    createdAt: p.createdAt.toISOString(),
    featuredRank: p.displayOrder,
  };
}

/** The storefront shows dimensions as free-text rows; rebuild them from the structured columns + specs. */
function storefrontDimensions(p: ProductRow) {
  const unit = p.dimUnit;
  const rows: Array<{ key: string; value: string }> = [];
  const push = (key: string, n: number | null) => n != null && rows.push({ key, value: `${n} ${unit}` });
  push('length', p.dimLength);
  push('width', p.dimWidth);
  push('height', p.dimHeight);
  if (p.weightValue != null) rows.push({ key: 'weight', value: `${p.weightValue} ${p.weightUnit}` });
  for (const s of p.specs) rows.push({ key: s.labelEn.toLowerCase().replace(/\s+/g, ''), value: s.valueEn });
  return rows;
}
