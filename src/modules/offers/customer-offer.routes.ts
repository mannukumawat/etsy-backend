import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireCustomer } from '../../shared/middleware/customer-auth.middleware.js';
import { offerLimiter } from '../../shared/middleware/rate-limit.middleware.js';
import { createOfferSchema } from './offer.schema.js';
import { acceptCounterOffer, createOffer, listCustomerOffers, withdrawOffer } from './offer.service.js';

// The signed-in buyer's offers: list, create, withdraw, accept the owner's counter.
export const customerOffersRouter = Router();
customerOffersRouter.use(requireCustomer);

customerOffersRouter.get('/', route(async (req, res) => {
  res.json({ items: await listCustomerOffers(req.customer!.sub) });
}));

customerOffersRouter.post('/', offerLimiter, route(async (req, res) => {
  const input = createOfferSchema.parse(req.body);
  res.status(201).json(await createOffer(req.customer!.sub, input));
}));

customerOffersRouter.post('/:id/withdraw', route(async (req, res) => {
  res.json(await withdrawOffer(req.customer!.sub, req.params.id));
}));

customerOffersRouter.post('/:id/accept-counter', route(async (req, res) => {
  res.json(await acceptCounterOffer(req.customer!.sub, req.params.id));
}));
