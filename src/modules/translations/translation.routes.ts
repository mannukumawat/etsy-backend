import { Router } from 'express';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { getContentLangs, upsertTranslationSchema } from './translation.schema.js';
import { autoTranslateContentStrings, listTranslations, saveTranslation } from './translation.service.js';
import { listUiTranslations, removeOverride, setOverride } from '../ui-i18n/ui-i18n.service.js';
import { setOverrideSchema } from '../ui-i18n/ui-i18n.schema.js';

// Owner-only translation memory management.

export const translationsRouter = Router();
translationsRouter.use(requireOwner);

translationsRouter.get(
  '/',
  route(async (req, res) => {
    const q = String(req.query.q ?? '').trim().toLowerCase();
    const status = String(req.query.status ?? 'all');
    const validLangs = await getContentLangs();
    const rawLang = String(req.query.lang ?? '');
    const lang = validLangs.includes(rawLang) ? rawLang : null;
    const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize ?? '25'), 10) || 25));
    res.json(await listTranslations({ q, status, lang, page, pageSize }));
  }),
);

translationsRouter.put(
  '/',
  route(async (req, res) => {
    const { removed } = await saveTranslation(upsertTranslationSchema.parse(req.body));
    res.json(removed ? { ok: true, removed: true } : { ok: true });
  }),
);

translationsRouter.get('/ui', route(async (req, res) => {
  const validLangs = await getContentLangs();
  const rawLang = String(req.query.lang ?? '');
  const lang = validLangs.includes(rawLang) ? rawLang : (validLangs[0] ?? 'de');
  const q = String(req.query.q ?? '').trim().toLowerCase();
  const status = String(req.query.status ?? 'all');
  const page = Math.max(1, parseInt(String(req.query.page ?? '1'), 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize ?? '25'), 10) || 25));
  res.json(await listUiTranslations(lang, q, status, page, pageSize));
}));

translationsRouter.post('/auto-translate', route(async (req, res) => {
  const lang = String(req.body.lang ?? '');
  const validLangs = await getContentLangs();
  if (!validLangs.includes(lang)) { res.status(400).json({ error: 'Unsupported language.' }); return; }
  // 2000+ strings × 150ms/group = up to 60s; set a generous timeout so Express does not close the socket early
  req.socket.setTimeout(300_000);
  const result = await autoTranslateContentStrings(lang);
  res.json({ ok: true, ...result });
}));

translationsRouter.put('/ui', route(async (req, res) => {
  const { key, value } = setOverrideSchema.parse(req.body);
  const validLangs = await getContentLangs();
  const lang = validLangs.includes(String(req.body.lang ?? '')) ? String(req.body.lang) : null;
  if (!lang) throw new Error('Unsupported language.');
  if (value.trim()) await setOverride(lang, key, value.trim());
  else await removeOverride(lang, key);
  res.json({ ok: true });
}));
