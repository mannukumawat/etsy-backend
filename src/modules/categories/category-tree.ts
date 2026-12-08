import { prisma } from '../../shared/database/prisma.js';

/**
 * Ids a category filter should match: the category itself plus its sub-categories.
 * Picking a parent ("Rugs") therefore lists the products of every sub-category ("Runner", "Doormat");
 * picking a sub-category matches only itself. The tree is two levels deep, so one query is enough.
 */
export async function categoryScopeIds(categoryId: string): Promise<string[]> {
  const children = await prisma.category.findMany({ where: { parentId: categoryId }, select: { id: true } });
  return [categoryId, ...children.map((c) => c.id)];
}

/** Same as categoryScopeIds, but the filter value is the public slug (storefront URLs). */
export async function categoryScopeBySlugs(slugs: string[]): Promise<string[]> {
  if (!slugs.length) return [];
  const roots = await prisma.category.findMany({ where: { slug: { in: slugs } }, select: { id: true } });
  const ids = roots.map((r) => r.id);
  if (!ids.length) return [];
  const children = await prisma.category.findMany({ where: { parentId: { in: ids } }, select: { id: true } });
  return [...ids, ...children.map((c) => c.id)];
}
