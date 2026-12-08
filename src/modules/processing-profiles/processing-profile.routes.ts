import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { processingProfileInputSchema } from './processing-profile.schema.js';
import { createProcessingProfile, deleteProcessingProfile, listProcessingProfiles, updateProcessingProfile } from './processing-profile.service.js';

export const processingProfilesRouter = Router();
processingProfilesRouter.use(requireOwner);

processingProfilesRouter.get('/', route(async (_req, res) => { res.json({ items: await listProcessingProfiles() }); }));

processingProfilesRouter.post(
  '/',
  route(async (req, res) => {
    res.status(201).json(await createProcessingProfile(processingProfileInputSchema.parse(req.body)));
  }),
);

processingProfilesRouter.put(
  '/:id',
  route(async (req, res) => {
    res.json(await updateProcessingProfile(req.params.id, processingProfileInputSchema.parse(req.body)));
  }),
);

processingProfilesRouter.delete(
  '/:id',
  route(async (req, res) => {
    const reassignTo = typeof req.query.reassignTo === 'string' ? req.query.reassignTo : undefined;
    res.json(await deleteProcessingProfile(req.params.id, reassignTo));
  }),
);
