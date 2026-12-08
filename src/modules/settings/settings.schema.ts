import { z } from 'zod';
import { localized } from '../../shared/validation/common.schema.js';
import { SUPPORTED_CURRENCY_CODES } from './currency-directory.js';

export { SUPPORTED_CURRENCY_CODES } from './currency-directory.js';

const urlOrEmpty = z
  .string()
  .trim()
  // L-S2: social links must be https on both sides (the admin form already
  // requires https); plain http is rejected so a saved link can never be
  // downgraded by one side accepting what the other refuses.
  .refine((v) => v === '' || /^https:\/\//i.test(v), 'Use a full https:// URL, or leave it blank.')
  .default('');

export const storeSettingsSchema = z.object({
  name: z.string().trim().min(1, 'Store name is required.').max(60),
  // L-S2: tagline/hours caps match the admin form (120), not a looser backend guess.
  tagline: localized(120),
  logoId: z.string().nullable().default(null),
  contact: z.object({
    // L-S2: email is required on both sides — the admin form already requires it,
    // and the storefront shows it to customers who want to contact the store.
    email: z.string().trim().email('Enter a valid email address.'),
    // L-S2: phone max 30 (admin form) — the backend's 40 let a 31–40 char phone
    // pass the API and then fail the admin's own form on the next edit.
    phone: z.string().trim().max(30).default(''),
    // L-S2: address max 240 (admin form) — the backend's 300 had the same trap.
    address: z.string().trim().max(240).default(''),
    hours: localized(120),
  }),
  social: z.object({
    instagram: urlOrEmpty,
    pinterest: urlOrEmpty,
    facebook: urlOrEmpty,
    youtube: urlOrEmpty,
  }),
  handlingDays: z
    .object({ min: z.number().int().min(0).max(30), max: z.number().int().min(0).max(30) })
    .refine((v) => v.max >= v.min, { message: 'Max handling days must be at least the minimum.', path: ['max'] }),
  maxQtyPerLine: z.number().int().min(1).max(99),
  lowStockThreshold: z.number().int().min(0).max(1000),
  refundTax: z.boolean().optional(),
  refundShipping: z.boolean().optional(),
});
export type StoreSettingsInput = z.infer<typeof storeSettingsSchema>;

const shippingZoneSchema = z
  .object({
    id: z.string().min(1).optional(),
    name: z.string().trim().min(1, 'Zone name is required.').max(60),
    // A 2-letter country code, or '*' = "Everyone else" (every country not in another zone).
    countries: z
      .array(z.string().regex(/^([A-Za-z]{2}|\*)$/, 'Use a 2-letter country code.').transform((c) => c.toUpperCase()))
      .min(1, 'Add at least one country.')
      .refine((list) => !list.includes('*') || list.length === 1, 'The "Everyone else" zone cannot also list countries.'),
    standard: z.object({
      enabled: z.boolean(),
      rate: z.number().int().min(0).max(1_000_000),
      minDays: z.number().int().min(0).max(90),
      maxDays: z.number().int().min(0).max(90),
    }),
    express: z.object({
      enabled: z.boolean(),
      rate: z.number().int().min(0).max(1_000_000),
      minDays: z.number().int().min(0).max(90),
      maxDays: z.number().int().min(0).max(90),
    }),
  })
  .superRefine((z1, ctx) => {
    if (z1.standard.maxDays < z1.standard.minDays) ctx.addIssue({ code: 'custom', path: ['standard', 'maxDays'], message: 'Max days must be at least the minimum.' });
    if (z1.express.maxDays < z1.express.minDays) ctx.addIssue({ code: 'custom', path: ['express', 'maxDays'], message: 'Max days must be at least the minimum.' });
    if (!z1.standard.enabled && !z1.express.enabled) ctx.addIssue({ code: 'custom', path: ['standard', 'enabled'], message: 'Enable at least one shipping method.' });
  });

export const shippingSettingsSchema = z
  .object({
    // L-S3: at least one zone (checkout has nowhere to ship to with zero zones)
    // and at most 20 — the admin form enforces the same bounds, so a 21st zone
    // can no longer fail server-side with a `zones` error the form cannot show.
    /** Delivery profile whose zones are being saved. Omitted = the default profile (backward compatible). */
    profileId: z.string().min(1).optional(),
    zones: z.array(shippingZoneSchema).min(1, 'Add at least one shipping zone.').max(20, 'At most 20 shipping zones.'),
    unsupportedMessage: localized(300),
    /** Free-shipping threshold in USD minor units (M-S2). Null = no threshold. */
    freeShippingThreshold: z.number().int().min(0).max(100_000_000).nullable().default(null),
  })
  .superRefine((input, ctx) => {
    const names = new Set<string>();
    const countrySeen = new Map<string, number>();
    input.zones.forEach((z1, zi) => {
      const key = z1.name.trim().toLowerCase();
      if (names.has(key)) ctx.addIssue({ code: 'custom', path: ['zones', zi, 'name'], message: 'Zone names must be unique.' });
      names.add(key);
      for (const code of z1.countries) {
        if (countrySeen.has(code)) {
          ctx.addIssue({ code: 'custom', path: ['zones', zi, 'countries'], message: `${code} is already assigned to another zone.` });
        }
        countrySeen.set(code, zi);
      }
    });
  });
export type ShippingSettingsInput = z.infer<typeof shippingSettingsSchema>;

const taxRuleSchema = z.object({
  id: z.string().min(1).optional(),
  country: z.string().length(2),
  region: z.string().trim().max(80).default(''),
  rate: z.number().min(0).max(50),
  label: z.string().trim().min(1, 'Label is required.').max(80),
});

export const taxSettingsSchema = z
  .object({
    pricesIncludeTax: z.boolean().default(false),
    defaultRate: z.number().min(0).max(50),
    rules: z.array(taxRuleSchema).max(200),
  })
  .superRefine((input, ctx) => {
    const seen = new Set<string>();
    input.rules.forEach((r, i) => {
      const key = `${r.country}|${r.region.trim().toLowerCase()}`;
      if (seen.has(key)) ctx.addIssue({ code: 'custom', path: ['rules', i, 'region'], message: 'Duplicate country/region rule.' });
      seen.add(key);
    });
  });
export type TaxSettingsInput = z.infer<typeof taxSettingsSchema>;

const REQUIRED_CURRENCY_CODES = ['USD'] as const;

const currencyConfigSchema = z.object({
  code: z.enum(SUPPORTED_CURRENCY_CODES),
  name: z.string().trim().min(1).max(40),
  enabled: z.boolean(),
  rate: z.number().positive().max(100_000),
  autoRate: z.boolean().default(false),
  fractionDigits: z.number().int().min(0).max(4),
  roundingIncrement: z.number().int().positive().max(1000),
});

export const currencySettingsSchema = z
  .object({ currencies: z.array(currencyConfigSchema) })
  .superRefine((input, ctx) => {
    const codes = input.currencies.map((c) => c.code);
    for (const required of REQUIRED_CURRENCY_CODES) {
      if (!codes.includes(required)) ctx.addIssue({ code: 'custom', path: ['currencies'], message: `${required} cannot be removed.` });
    }
    if (new Set(codes).size !== codes.length) ctx.addIssue({ code: 'custom', path: ['currencies'], message: 'Duplicate currency code.' });
    const usd = input.currencies.find((c) => c.code === 'USD');
    if (usd && (usd.rate !== 1 || !usd.enabled)) ctx.addIssue({ code: 'custom', path: ['currencies'], message: 'USD is the base currency: rate must be 1 and it must stay enabled.' });
  });
export type CurrencySettingsInput = z.infer<typeof currencySettingsSchema>;
