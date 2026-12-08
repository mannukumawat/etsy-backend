import { Router } from 'express';
import { prisma } from '../../shared/database/prisma.js';
import { route } from '../../shared/http/async-route.js';
import { toStorefrontCategory } from './category.mapper.js';

export const storefrontCategoryRouter = Router();

storefrontCategoryRouter.get(
  '/categories',
  route(async (_req, res) => {
    const rows = await prisma.category.findMany({
      // A sub-category is hidden while its parent is inactive.
      where: { isActive: true, OR: [{ parentId: null }, { parent: { isActive: true } }] },
      include: { parent: { select: { slug: true } } },
      orderBy: [{ displayOrder: 'asc' }, { nameEn: 'asc' }] });
    res.json({ items: rows.map(toStorefrontCategory) });
  }),
);
