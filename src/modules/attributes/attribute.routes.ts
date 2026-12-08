import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { attributeInputSchema } from './attribute.schema.js';
import { createAttribute, deleteAttribute, listAdminAttributes, listPublicAttributes, updateAttribute } from './attribute.service.js';

export const attributesRouter = Router();
attributesRouter.use(requireOwner);

attributesRouter.get('/', route(async (_req, res) => { res.json({ items: await listAdminAttributes() }); }));
attributesRouter.post('/', route(async (req, res) => { res.status(201).json(await createAttribute(attributeInputSchema.parse(req.body))); }));
attributesRouter.put('/:id', route(async (req, res) => { res.json(await updateAttribute(req.params.id, attributeInputSchema.parse(req.body))); }));
attributesRouter.delete('/:id', route(async (req, res) => { res.json(await deleteAttribute(req.params.id)); }));

export const publicAttributesRouter = Router();
publicAttributesRouter.get('/', route(async (_req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ items: await listPublicAttributes() });
}));
