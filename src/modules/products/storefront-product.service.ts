import type { Prisma } from '@prisma/client';
import { prisma } from '../../shared/database/prisma.js';
import { notFound } from '../../shared/errors/http-error.js';
import { productReviewSummary, ratingSummaries } from '../reviews/review-stats.service.js';
import { categoryScopeBySlugs } from '../categories/category-tree.js';
import { attributeFilterWhere } from '../attributes/attribute.rules.js';
import { PRODUCT_INCLUDE, PRODUCT_LIST_SELECT, PRODUCT_LIST_SELECT_WITH_PERSONALISATION, toStorefrontListRow, toStorefrontProduct, type ProductListRow } from './product.mapper.js';
import { loadCatalogContext } from './catalog-context.js';
import { buildProductSearchQuery } from './product-search.js';
import type { StorefrontProductQuery } from './product.types.js';

// Public catalog. Only `active` products inside `isActive` categories are ever visible here —
// draft and archived products must not leak through the list, search, related, or direct slug lookup.

// A sub-category is only visible while its parent is active too.
const VISIBLE: Prisma.ProductWhereInput = { status: 'active', category: { isActive: true, OR: [{ parentId: null }, { parent: { isActive: true } }] } };

/** Facet category lookup is a helper for the grid, not the result itself: cap it. */
const FACET_CATEGORY_LIMIT = 100;

export async function listStorefrontProducts({ q, categories, ids, page, limit, attrFilters, country }: StorefrontProductQuery) {
  // M7: full-text search uses the @@fulltext([searchText]) index. The matching ids
  // come back from one MATCH...AGAINST query (bound parameter, never interpolated)
  // and the normal Prisma filters then apply on top. Short queries fall back to
  // the LIKE path — MySQL full-text cannot see words under 4 characters.
  let searchWhere = {};
  let matchIds: string[] | null = null;
  if (q) {
    const search = buildProductSearchQuery(q);
    if (search.mode === 'fulltext') {
      const matches = await prisma.$queryRaw<Array<{ id: string }>>`
        SELECT id FROM products WHERE MATCH(searchText) AGAINST(${search.booleanQuery} IN BOOLEAN MODE)
      `;
      matchIds = matches.map((m: { id: string }) => m.id);
    } else {
      // searchText is a pre-lowercased haystack (name + tags + SKUs), and the query is
      // lowercased too, so the LIKE fallback matches case-insensitively.
      searchWhere = { searchText: { contains: q.toLowerCase() } };
    }
  }
  // A parent category slug also matches the products of its sub-categories.
  const scopedCategoryIds = categories.length ? await categoryScopeBySlugs(categories) : [];
  // An explicit `ids` filter and a full-text search both constrain by id: intersect
  // them instead of letting one silently overwrite the other.
  const effectiveIds = matchIds !== null && ids.length ? ids.filter((id) => matchIds!.includes(id)) : (matchIds ?? (ids.length ? ids : null));
  // Everything except the attribute filter: the attribute facets are counted over this set, so choosing a
  // value does not zero out the other values of the same attribute (they stay selectable, like the category facets).
  const baseWhere: Prisma.ProductWhereInput = {
    ...VISIBLE,
    ...(effectiveIds ? { id: { in: effectiveIds } } : {}),
    ...(categories.length ? { categoryId: { in: scopedCategoryIds } } : {}),
    ...searchWhere,
  };
  // AND across attributes, OR across the values of one attribute.
  const attrWhere = attributeFilterWhere(attrFilters ?? {});
  const where: Prisma.ProductWhereInput = attrWhere.length ? { ...baseWhere, AND: attrWhere } : baseWhere;
  // Facet counts are computed over the full filtered set, not the page: category
  // counts ignore the category filter itself (like the storefront's client-side
  // facets), so selecting a category does not zero out the other counts.
  const facetWhere = {
    ...VISIBLE,
    ...(effectiveIds ? { id: { in: effectiveIds } } : {}),
    ...searchWhere,
  };

  const total = await prisma.product.count({ where });
  const pageCount = Math.max(1, Math.ceil(total / limit));
  // M6: a page past the end returns an EMPTY page for that page number — the old
  // silent clamp to the last page made the storefront show page 3's products
  // while the URL said page 99.
  const [rows, categoryGroups, inStock] = await Promise.all([
    prisma.product.findMany({
      where,
      // M6: list-only select — the grid never sees the full options/specs/images
      // hydration the detail endpoint needs (see PRODUCT_LIST_SELECT).
      // Fetch-by-ids (cart, wishlist) also needs the personalisation fields to show what the shopper entered.
      select: ids.length ? PRODUCT_LIST_SELECT_WITH_PERSONALISATION : PRODUCT_LIST_SELECT,
      orderBy: [{ displayOrder: 'asc' }, { nameEn: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.product.groupBy({ by: ['categoryId'], where: facetWhere, _count: { _all: true } }),
    prisma.product.count({ where: { ...where, stock: { gt: 0 } } }),
  ]);
  const ratings = await ratingSummaries(rows.map((r: { id: string }) => r.id));
  const catalog = await loadCatalogContext(new Date(), country);
  // groupBy returns category ids; the storefront keys facet counts by slug. A product also counts toward
  // its parent category, so "Rugs" shows the total of all its sub-categories.
  const categoryRows: Array<{ id: string; slug: string; parentId: string | null }> = await prisma.category.findMany({ select: { id: true, slug: true, parentId: true }, take: FACET_CATEGORY_LIMIT });
  const slugById = new Map(categoryRows.map((c) => [c.id, c.slug] as [string, string]));
  const parentById = new Map(categoryRows.map((c) => [c.id, c.parentId] as [string, string | null]));
  const categoryFacets: Record<string, number> = {};
  for (const group of categoryGroups as Array<{ categoryId: string; _count: { _all: number } }>) {
    const slug = slugById.get(group.categoryId);
    if (slug) categoryFacets[slug] = (categoryFacets[slug] ?? 0) + group._count._all;
    const parentSlug = parentById.get(group.categoryId) ? slugById.get(parentById.get(group.categoryId)!) : undefined;
    if (parentSlug) categoryFacets[parentSlug] = (categoryFacets[parentSlug] ?? 0) + group._count._all;
  }
  return {
    items: rows.map((r: ProductListRow) => toStorefrontListRow(r, ratings.get(r.id), catalog)),
    // Full filtered count (previously the returned page size) — the shop's
    // infinite scroll needs it for its result count and page count.
    total,
    page,
    pageSize: limit,
    pageCount,
    facets: { categories: categoryFacets, availability: { in_stock: inStock, out_of_stock: total - inStock }, attributes: await attributeFacets(baseWhere) },
  };
}

/** Attribute facets: for every active attribute, the values used by at least one product in `baseWhere`, with counts. */
async function attributeFacets(baseWhere: Prisma.ProductWhereInput) {
  const groups = await prisma.productAttributeValue.groupBy({
    by: ['attributeId', 'valueId'],
    where: { product: baseWhere },
    _count: { _all: true },
  });
  if (!groups.length) return [];
  const counts = new Map(groups.map((g) => [`${g.attributeId}:${g.valueId}`, g._count._all]));
  const defs = await prisma.attributeDef.findMany({
    where: { isActive: true, id: { in: [...new Set(groups.map((g) => g.attributeId))] } },
    orderBy: [{ position: 'asc' }, { nameEn: 'asc' }],
    include: { values: { orderBy: { position: 'asc' } } },
  });
  return defs
    .map((d) => ({
      id: d.id,
      name: d.nameEn,
      inputType: d.inputType as 'single' | 'multi',
      values: d.values.map((v) => ({ id: v.id, label: v.labelEn, count: counts.get(`${d.id}:${v.id}`) ?? 0 })).filter((v) => v.count > 0),
    }))
    .filter((d) => d.values.length > 0);
}

export async function getStorefrontProductBySlug(slug: string, country?: string | null) {
  const row = await prisma.product.findFirst({ where: { slug, ...VISIBLE }, include: PRODUCT_INCLUDE });
  // Deliberately 404 for draft/archived products: the public URL must not reveal that they exist.
  if (!row) throw notFound('Product not found.');
  return toStorefrontProduct(row, await productReviewSummary(row.id), await loadCatalogContext(new Date(), country));
}
