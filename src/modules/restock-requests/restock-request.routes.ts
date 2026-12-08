import { Router } from 'express';
import { z } from 'zod';
import { route } from '../../shared/http/async-route.js';
import { restockRequestLimiter } from '../../shared/middleware/rate-limit.middleware.js';
import { createRestockRequest, listRestockRequests } from './restock-request.service.js';

const bodySchema = z.object({ email: z.string().trim().toLowerCase().email('Enter a valid email address.').max(190) });

/** Public: POST /api/products/:slug/restock-requests. Same 204 for every valid request (no probing). */
export const publicRestockRouter = Router();
publicRestockRouter.post('/products/:slug/restock-requests', restockRequestLimiter, route(async (req, res) => {
  const { email } = bodySchema.parse(req.body);
  await createRestockRequest(req.params.slug, email, req.customer?.sub ?? null);
  res.status(204).end();
}));

/** Owner: GET /api/admin/restock-requests?productId=... (read-only list for the product editor). */
export const adminRestockRouter = Router();
adminRestockRouter.get('/', route(async (req, res) => {
  res.json(await listRestockRequests(String(req.query.productId ?? '')));
}));
