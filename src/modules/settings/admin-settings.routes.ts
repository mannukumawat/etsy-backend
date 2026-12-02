import { Router } from 'express';
import { z } from 'zod';
import { route } from '../../shared/http/async-route.js';
import { requireOwner } from '../../shared/middleware/auth.middleware.js';
import { currencySettingsSchema, shippingSettingsSchema, storeSettingsSchema, taxSettingsSchema } from './settings.schema.js';
import { loadAdminSettings, loadLanguages, loadRegions, refreshLiveCurrencyRates, saveCurrencySettings, saveLanguages, saveLocales, saveRegions, saveShippingSettings, saveStoreSettings, saveTaxSettings } from './settings.service.js';

export const settingsRouter = Router();

settingsRouter.use(requireOwner);

settingsRouter.get('/', route(async (_req, res) => res.json(await loadAdminSettings())));

settingsRouter.put(
  '/store',
  route(async (req, res) => {
    const input = storeSettingsSchema.parse(req.body);
    res.json(await saveStoreSettings(input, req.owner!.email));
  }),
);

settingsRouter.put(
  '/shipping',
  route(async (req, res) => {
    const input = shippingSettingsSchema.parse(req.body);
    res.json(await saveShippingSettings(input, req.owner!.email));
  }),
);

settingsRouter.put(
  '/tax',
  route(async (req, res) => {
    const input = taxSettingsSchema.parse(req.body);
    res.json(await saveTaxSettings(input, req.owner!.email));
  }),
);

settingsRouter.put(
  '/currencies',
  route(async (req, res) => {
    const input = currencySettingsSchema.parse(req.body);
    res.json(await saveCurrencySettings(input, req.owner!.email));
  }),
);

// Fetch live exchange rates right now for every currency marked "Live" (the same job the scheduler runs).
settingsRouter.post(
  '/currencies/refresh',
  route(async (_req, res) => {
    res.json(await refreshLiveCurrencyRates());
  }),
);

const languageItemSchema = z.object({ code: z.string().min(1).max(20), name: z.string().min(1).max(100), enabled: z.boolean(), position: z.number().int() });
const regionItemSchema = z.object({ code: z.string().min(1).max(10), name: z.string().min(1).max(100), languageCode: z.string().min(1).max(20), currency: z.string().min(1).max(10), enabled: z.boolean(), position: z.number().int() });

settingsRouter.get('/languages', route(async (_req, res) => res.json(await loadLanguages())));
settingsRouter.put('/languages', route(async (req, res) => {
  const items = z.array(languageItemSchema).parse(req.body);
  res.json(await saveLanguages(items, req.owner!.email));
}));

settingsRouter.get('/regions', route(async (_req, res) => res.json(await loadRegions())));
settingsRouter.put('/regions', route(async (req, res) => {
  const items = z.array(regionItemSchema).parse(req.body);
  res.json(await saveRegions(items, req.owner!.email));
}));

// Combined locales endpoint — saves regions + auto-syncs languages in one shot
const localeItemSchema = z.object({
  regionCode: z.string().min(1).max(10),
  regionName: z.string().min(1).max(100),
  langCode: z.string().min(1).max(20),
  langName: z.string().min(1).max(100),
  currency: z.string().min(1).max(10),
  enabled: z.boolean(),
  position: z.number().int(),
});
settingsRouter.get('/locales', route(async (_req, res) => {
  const regions = await loadRegions();
  const languages = await loadLanguages();
  const langMap = new Map(languages.map((l) => [l.code, l.name]));
  const locales = regions.map((r, i) => ({
    regionCode: r.code, regionName: r.name,
    langCode: r.languageCode, langName: langMap.get(r.languageCode) ?? r.languageCode,
    currency: r.currency, enabled: r.enabled, position: i,
  }));
  res.json(locales);
}));
settingsRouter.put('/locales', route(async (req, res) => {
  const items = z.array(localeItemSchema).parse(req.body);
  res.json(await saveLocales(items, req.owner!.email));
}));
