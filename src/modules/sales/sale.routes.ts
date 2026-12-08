import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { saleInputSchema } from './sale.schema.js';
import { createSale, deleteSale, endSale, listSales, updateSale } from './sale.service.js';

export const salesRouter = Router();
salesRouter.use(requireOwner);

salesRouter.get('/', route(async (_req, res) => { res.json({ items: await listSales() }); }));

salesRouter.post(
  '/',
  route(async (req, res) => {
    const input = saleInputSchema.parse(req.body);
    res.status(201).json(await createSale(input));
  }),
);

salesRouter.put(
  '/:id',
  route(async (req, res) => {
    const input = saleInputSchema.parse(req.body);
    res.json(await updateSale(req.params.id, input));
  }),
);

salesRouter.post('/:id/end', route(async (req, res) => { res.json(await endSale(req.params.id)); }));

salesRouter.delete('/:id', route(async (req, res) => { res.json(await deleteSale(req.params.id)); }));
