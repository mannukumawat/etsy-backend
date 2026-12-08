import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import { assertMediaExists } from '../media/media-reference.service.js';
import { toAdminCategory } from './category.mapper.js';
import type { CategoryInput } from './category.schema.js';

/**
 * Tree rules (2 levels): the parent must exist and be top-level, a category cannot be its own parent,
 * a category that has sub-categories cannot become a sub-category, and a category that already has
 * products cannot become a parent (products live on leaf categories only).
 */
async function assertValidParent(selfId: string | null, parentId: string | null) {
  if (!parentId) return;
  if (parentId === selfId) throw badRequest('A category cannot be its own parent.', [{ path: 'parentId', message: 'Choose a different parent.' }]);
  const parent = await prisma.category.findUnique({ where: { id: parentId }, select: { id: true, parentId: true, _count: { select: { products: true } } } });
  if (!parent) throw badRequest('Parent category not found.', [{ path: 'parentId', message: 'Choose an existing category.' }]);
  if (parent.parentId) throw badRequest('Categories can only be two levels deep. Choose a top-level category as the parent.', [{ path: 'parentId', message: 'Parent must be a top-level category.' }]);
  if (parent._count.products > 0) {
    throw conflict(`${parent._count.products} product(s) are in this category. Move them to a sub-category first.`, [{ path: 'parentId', message: 'Parent has products.' }]);
  }
  if (selfId) {
    const children = await prisma.category.count({ where: { parentId: selfId } });
    if (children > 0) throw badRequest('This category has sub-categories, so it cannot become a sub-category itself.', [{ path: 'parentId', message: 'Move or delete its sub-categories first.' }]);
  }
}

export async function createCategory(input: CategoryInput) {
  await assertMediaExists([input.imageId, input.bannerId]);
  await assertValidParent(null, input.parentId);
  const row = await prisma.category.create({
    data: {
      id: input.slug,
      slug: input.slug,
      nameEn: input.name.en,
      nameHi: input.name.hi,
      descriptionEn: input.description.en,
      descriptionHi: input.description.hi,
      imageId: input.imageId,
      bannerId: input.bannerId,
      displayOrder: input.displayOrder,
      isActive: input.isActive,
      parentId: input.parentId,
    },
  });
  return toAdminCategory(row, 0);
}

export async function updateCategory(id: string, input: CategoryInput) {
  await assertMediaExists([input.imageId, input.bannerId]);
  await assertValidParent(id, input.parentId);
  const row = await prisma.category.update({
    where: { id },
    data: {
      slug: input.slug,
      nameEn: input.name.en,
      nameHi: input.name.hi,
      descriptionEn: input.description.en,
      descriptionHi: input.description.hi,
      imageId: input.imageId,
      bannerId: input.bannerId,
      displayOrder: input.displayOrder,
      isActive: input.isActive,
      parentId: input.parentId,
    },
    include: { _count: { select: { products: true } } },
  });
  return toAdminCategory(row, row._count.products);
}

export async function deleteCategory(id: string, reassignTo?: string) {
  const cat = await prisma.category.findUnique({ where: { id } });
  if (!cat) throw notFound('Category not found.');

  const childCount = await prisma.category.count({ where: { parentId: id } });
  if (childCount > 0) {
    throw conflict(`This category has ${childCount} sub-categor${childCount === 1 ? 'y' : 'ies'}. Delete or move them first.`, [{ path: 'id', message: 'Has sub-categories.' }]);
  }
  const productCount = await prisma.product.count({ where: { categoryId: id } });
  if (productCount > 0) {
    if (!reassignTo) {
      throw conflict(`${productCount} products use this category. Choose another category for them first.`, [
        { path: 'reassignTo', message: 'Reassignment category required.' },
      ]);
    }
    if (reassignTo === id) {
      throw badRequest('Cannot reassign to the category being deleted.', [
        { path: 'reassignTo', message: 'Choose a different category.' },
      ]);
    }
    const target = await prisma.category.findUnique({ where: { id: reassignTo }, include: { _count: { select: { children: true } } } });
    if (target && target._count.children > 0) {
      throw badRequest('That category has sub-categories. Choose one of its sub-categories.', [{ path: 'reassignTo', message: 'Choose a sub-category.' }]);
    }
    if (!target) {
      throw badRequest('Reassignment category not found.', [
        { path: 'reassignTo', message: 'Choose an existing category.' },
      ]);
    }
  }

  return prisma.$transaction(async (tx) => {
    if (productCount > 0 && reassignTo) {
      await tx.product.updateMany({
        where: { categoryId: id },
        data: { categoryId: reassignTo },
      });
    }
    await tx.category.delete({ where: { id } });
    return { moved: productCount, ok: true };
  });
}
