import { Router } from 'express';
import { z } from 'zod';
import { route } from '../../shared/http/async-route.js';
import { listEmailTemplates, saveEmailTemplate } from '../../shared/mail/template-store.js';

const saveSchema = z.object({
  subject: z.string().trim().min(1, 'Subject is required.').max(200),
  body: z.string().trim().min(1, 'Message body is required.').max(10_000),
});

export const adminEmailTemplateRouter = Router();

adminEmailTemplateRouter.get('/', route(async (_req, res) => res.json({ items: await listEmailTemplates() })));
adminEmailTemplateRouter.put('/:key', route(async (req, res) => {
  const input = saveSchema.parse(req.body);
  res.json(await saveEmailTemplate(req.params.key, input.subject, input.body));
}));
