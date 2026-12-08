import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { decideOfferSchema } from './offer.schema.js';
import { decideOffer, listAdminOffers, pendingOfferCount, type OfferTab } from './offer.service.js';

// Owner side (mounted under /api/admin, behind the global requireOwner gate).
export const adminOffersRouter = Router();

adminOffersRouter.get('/', route(async (req, res) => {
  const raw = String(req.query.tab ?? 'pending');
  const tab: OfferTab = raw === 'accepted' || raw === 'declined' || raw === 'all' ? raw : 'pending';
  res.json(await listAdminOffers(tab));
}));

adminOffersRouter.get('/pending-count', route(async (_req, res) => {
  res.json({ count: await pendingOfferCount() });
}));

adminOffersRouter.post('/:id/decide', route(async (req, res) => {
  const input = decideOfferSchema.parse(req.body);
  res.json(await decideOffer(req.params.id, input));
}));
