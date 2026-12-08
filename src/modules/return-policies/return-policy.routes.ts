import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { returnPolicyInputSchema } from './return-policy.schema.js';
import { createReturnPolicy, deleteReturnPolicy, listReturnPolicies, updateReturnPolicy } from './return-policy.service.js';

export const returnPoliciesRouter = Router();
returnPoliciesRouter.use(requireOwner);

returnPoliciesRouter.get('/', route(async (_req, res) => { res.json({ items: await listReturnPolicies() }); }));

returnPoliciesRouter.post(
  '/',
  route(async (req, res) => {
    res.status(201).json(await createReturnPolicy(returnPolicyInputSchema.parse(req.body)));
  }),
);

returnPoliciesRouter.put(
  '/:id',
  route(async (req, res) => {
    res.json(await updateReturnPolicy(req.params.id, returnPolicyInputSchema.parse(req.body)));
  }),
);

returnPoliciesRouter.delete(
  '/:id',
  route(async (req, res) => {
    const reassignTo = typeof req.query.reassignTo === 'string' ? req.query.reassignTo : undefined;
    res.json(await deleteReturnPolicy(req.params.id, reassignTo));
  }),
);
