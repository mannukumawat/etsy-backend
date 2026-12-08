import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { shippingProfileInputSchema } from './shipping-profile.schema.js';
import { createShippingProfile, deleteShippingProfile, listShippingProfiles, updateShippingProfile } from './shipping-profile.service.js';

export const shippingProfilesRouter = Router();
shippingProfilesRouter.use(requireOwner);

shippingProfilesRouter.get('/', route(async (_req, res) => { res.json({ items: await listShippingProfiles() }); }));
shippingProfilesRouter.post('/', route(async (req, res) => { res.status(201).json(await createShippingProfile(shippingProfileInputSchema.parse(req.body))); }));
shippingProfilesRouter.put('/:id', route(async (req, res) => { res.json(await updateShippingProfile(req.params.id, shippingProfileInputSchema.parse(req.body))); }));
shippingProfilesRouter.delete('/:id', route(async (req, res) => { res.json(await deleteShippingProfile(req.params.id)); }));
