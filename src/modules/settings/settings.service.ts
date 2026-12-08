import { timingSafeEqual } from 'node:crypto';
import { env, isSmtpConfigured, mediaUrl } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { badRequest, HttpError, notFound } from '../../shared/errors/http-error.js';
import { recordAuditLog } from '../../shared/utils/audit-log.js';
import { stringifyJson } from '../../shared/utils/json.js';
import { syncLiveRates } from './exchange-rate.service.js';
import { CURRENCY_META as ALL_CURRENCY_META } from './currency-directory.js';
import { toAdminSettings, toPublicSettings } from './settings.mapper.js';
import { listShippingProfiles, resolveShippingProfileId } from '../shipping-profiles/shipping-profile.service.js';
import type { CurrencySettingsInput, ShippingSettingsInput, StoreSettingsInput, TaxSettingsInput } from './settings.schema.js';

// Four independently-editable settings sections (store, shipping, tax, currencies), each
// backed by its own singleton row (id = "singleton", created on first read by prisma/seed.ts) plus
// child rows for shipping zones / tax rules / currency configs. GET combines all five; each PUT
// replaces exactly one section, matching the five separate admin settings pages.

export async function loadAdminSettings() {
  const [store, shipping, tax, currencies, regions, profiles] = await Promise.all([
    prisma.storeSettings.findUniqueOrThrow({ where: { id: 'singleton' } }),
    prisma.shippingSettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { zones: { orderBy: { position: 'asc' } } } }),
    prisma.taxSettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { rules: true } }),
    prisma.currencySettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { currencies: true } }),
    prisma.supportedRegion.findMany({ where: { enabled: true }, orderBy: { position: 'asc' } }),
    listShippingProfiles(),
  ]);
  return {
    ...toAdminSettings({ store, shipping, tax, currencies, profiles }),
    regions: regions.map((r) => ({ code: r.code, name: r.name, languageCode: r.languageCode, currency: r.currency, enabled: r.enabled, position: r.position })),
    // M13: admin-only delivery status for password-reset emails. The customer reset
    // endpoint always answers { ok: true } (no user-enumeration leak), so this is the
    // only place that says whether a reset email can actually be delivered. Never
    // included in the public settings payload.
    smtpConfigured: isSmtpConfigured,
  };
}

// L-S5: every settings save is written to the admin audit log (the helper from the
// High phase) in the SAME transaction as the save, so a rolled-back save leaves no
// log row and a completed save always has one. `actor` is the owner's email.
export async function saveStoreSettings(input: StoreSettingsInput, actor: string) {
  if (input.logoId) {
    const media = await prisma.media.findUnique({ where: { id: input.logoId }, select: { id: true } });
    if (!media) throw badRequest('Unknown logo image.', [{ path: 'logoId', message: 'Image not found.' }]);
  }
  const data = {
    nameEn: input.name, taglineEn: input.tagline.en, taglineHi: input.tagline.hi, logoId: input.logoId,
    contactEmail: input.contact.email, contactPhone: input.contact.phone, contactAddress: input.contact.address,
    contactHoursEn: input.contact.hours.en, contactHoursHi: input.contact.hours.hi,
    socialInstagram: input.social.instagram, socialPinterest: input.social.pinterest, socialFacebook: input.social.facebook, socialYoutube: input.social.youtube,
    handlingMinDays: input.handlingDays.min, handlingMaxDays: input.handlingDays.max,
    maxQtyPerLine: input.maxQtyPerLine, lowStockThreshold: input.lowStockThreshold,
    ...(input.refundTax !== undefined ? { refundTax: input.refundTax } : {}),
    ...(input.refundShipping !== undefined ? { refundShipping: input.refundShipping } : {}),
  };
  await prisma.$transaction(async (tx) => {
    await tx.storeSettings.upsert({ where: { id: 'singleton' }, create: { id: 'singleton', ...data }, update: data });
    await recordAuditLog(tx, { actor, action: 'settings.store', targetType: 'settings', targetId: 'store', detail: `Store settings updated (name "${input.name}", handling ${input.handlingDays.min}–${input.handlingDays.max} days, low-stock threshold ${input.lowStockThreshold}).` });
  });
  return loadAdminSettings();
}

export async function saveShippingSettings(input: ShippingSettingsInput, actor: string) {
  const profileId = await resolveShippingProfileId(input.profileId);
  await prisma.$transaction(async (tx) => {
    const enabledRegions = await tx.supportedRegion.findMany({ where: { enabled: true }, select: { code: true } });
    const allowedCodes = new Set(enabledRegions.map((r) => r.code));
    const filteredZones = input.zones.map((z) => ({ ...z, countries: z.countries.filter((c) => c === '*' || allowedCodes.has(c)) }));
    await tx.shippingSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', unsupportedMessageEn: input.unsupportedMessage.en, unsupportedMessageHi: input.unsupportedMessage.hi, freeShippingThreshold: input.freeShippingThreshold ?? null },
      update: { unsupportedMessageEn: input.unsupportedMessage.en, unsupportedMessageHi: input.unsupportedMessage.hi, freeShippingThreshold: input.freeShippingThreshold ?? null },
    });
    // Only THIS delivery profile's zones are replaced; other profiles keep theirs.
    await tx.shippingZone.deleteMany({ where: { settingsId: 'singleton', profileId } });
    if (filteredZones.length) {
      await tx.shippingZone.createMany({
        data: filteredZones.map((z, position) => ({
          settingsId: 'singleton',
          profileId,
          nameEn: z.name,
          countries: stringifyJson(z.countries),
          standardEnabled: z.standard.enabled, standardRate: z.standard.rate, standardMinDays: z.standard.minDays, standardMaxDays: z.standard.maxDays,
          expressEnabled: z.express.enabled, expressRate: z.express.rate, expressMinDays: z.express.minDays, expressMaxDays: z.express.maxDays,
          position,
        })),
      });
    }
    await recordAuditLog(tx, { actor, action: 'settings.shipping', targetType: 'settings', targetId: 'shipping', detail: `Shipping settings updated (profile ${profileId}, ${filteredZones.length} zone(s), free-shipping threshold ${input.freeShippingThreshold == null ? 'off' : `${input.freeShippingThreshold} USD minor`}).` });
  });
  return loadAdminSettings();
}

export async function saveTaxSettings(input: TaxSettingsInput, actor: string) {
  await prisma.$transaction(async (tx) => {
    const enabledRegions = await tx.supportedRegion.findMany({ where: { enabled: true }, select: { code: true } });
    const allowedCodes = new Set(enabledRegions.map((r) => r.code));
    const filteredRules = input.rules.filter((r) => allowedCodes.has(r.country));
    await tx.taxSettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', pricesIncludeTax: input.pricesIncludeTax, defaultRate: input.defaultRate },
      update: { pricesIncludeTax: input.pricesIncludeTax, defaultRate: input.defaultRate },
    });
    await tx.taxRule.deleteMany({ where: { settingsId: 'singleton' } });
    if (filteredRules.length) {
      await tx.taxRule.createMany({ data: filteredRules.map((r) => ({ settingsId: 'singleton', country: r.country, region: r.region, rate: r.rate, label: r.label })) });
    }
    await recordAuditLog(tx, { actor, action: 'settings.tax', targetType: 'settings', targetId: 'tax', detail: `Tax settings updated (${filteredRules.length} rule(s), default rate ${input.defaultRate}%, prices ${input.pricesIncludeTax ? 'include' : 'exclude'} tax).` });
  });
  return loadAdminSettings();
}

export async function saveCurrencySettings(input: CurrencySettingsInput, actor: string) {
  const before = await prisma.currencyConfig.findMany({ where: { settingsId: 'singleton' } });
  const rateChanged = input.currencies.some((c) => {
    const prev = before.find((b) => b.code === c.code);
    return !prev || prev.rate !== c.rate;
  });
  await prisma.$transaction(async (tx) => {
    await tx.currencySettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', base: 'USD', ...(rateChanged ? { ratesUpdatedAt: new Date() } : {}) },
      update: { base: 'USD', ...(rateChanged ? { ratesUpdatedAt: new Date() } : {}) },
    });
    await tx.currencyConfig.deleteMany({ where: { settingsId: 'singleton' } });
    await tx.currencyConfig.createMany({
      data: input.currencies.map((c) => ({ settingsId: 'singleton', code: c.code, name: c.name, enabled: c.enabled, rate: c.rate, autoRate: c.code !== 'USD' && c.autoRate, fractionDigits: c.fractionDigits, roundingIncrement: c.roundingIncrement })),
    });
    const rates = input.currencies.filter((c) => c.code !== 'USD').map((c) => `${c.code} ${c.rate}${c.autoRate ? ' (live)' : ''}`).join(', ');
    await recordAuditLog(tx, { actor, action: 'settings.currencies', targetType: 'settings', targetId: 'currencies', detail: `Currency settings updated (${rates}).` });
  });
  return loadAdminSettings();
}

/** Fetch live exchange rates right now for every currency marked "Live" (the same job the scheduler runs). */
export async function refreshLiveCurrencyRates() {
  const live = await prisma.currencyConfig.count({ where: { settingsId: 'singleton', autoRate: true, code: { not: 'USD' } } });
  if (!live) throw badRequest('Turn on “Live rate” for at least one currency and save, then refresh.');
  try {
    await syncLiveRates();
  } catch (e) {
    throw new HttpError(502, 'upstream_error', e instanceof Error ? e.message : 'Could not fetch live rates.');
  }
  return loadAdminSettings();
}

// Checkout ITSELF never trusts the public settings: /api/checkout/totals recomputes shipping/tax
// server-side from the same tables, so a tampered client value can never change what an order is
// actually charged.
export async function loadLanguages() {
  return prisma.supportedLanguage.findMany({ orderBy: { position: 'asc' } });
}

export async function saveLanguages(items: Array<{ code: string; name: string; enabled: boolean; position: number }>, _actor?: string) {
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      await tx.supportedLanguage.upsert({
        where: { code: item.code },
        create: { id: `lang_${Date.now()}_${item.code.replace(/[^a-z0-9]/gi, '_')}`, code: item.code, name: item.name, enabled: item.enabled, position: item.position },
        update: { name: item.name, enabled: item.enabled, position: item.position },
      });
    }
    const codes = items.map((i) => i.code);
    await tx.supportedLanguage.deleteMany({ where: { code: { notIn: codes } } });
  });
  return loadLanguages();
}

export async function loadRegions() {
  return prisma.supportedRegion.findMany({ orderBy: { position: 'asc' } });
}

export async function saveLocales(
  items: Array<{ regionCode: string; regionName: string; langCode: string; langName: string; currency: string; enabled: boolean; position: number }>,
  _actor?: string,
) {
  await prisma.$transaction(async (tx) => {
    // Upsert regions
    for (const item of items) {
      await tx.supportedRegion.upsert({
        where: { code: item.regionCode },
        create: { id: `reg_${Date.now()}_${item.regionCode}`, code: item.regionCode, name: item.regionName, languageCode: item.langCode, currency: item.currency, enabled: item.enabled, position: item.position },
        update: { name: item.regionName, languageCode: item.langCode, currency: item.currency, enabled: item.enabled, position: item.position },
      });
    }
    const regionCodes = items.map((i) => i.regionCode);
    await tx.supportedRegion.deleteMany({ where: { code: { notIn: regionCodes } } });

    // Auto-sync languages from unique langCodes in regions
    const seenLangs = new Map<string, { name: string; enabled: boolean; position: number }>();
    for (const item of items) {
      if (!seenLangs.has(item.langCode)) {
        seenLangs.set(item.langCode, { name: item.langName, enabled: item.enabled, position: item.position });
      }
    }
    let langPos = 0;
    for (const [code, meta] of seenLangs) {
      await tx.supportedLanguage.upsert({
        where: { code },
        create: { id: `lang_${Date.now()}_${code.replace(/[^a-z0-9]/gi, '_')}`, code, name: meta.name, enabled: meta.enabled, position: langPos++ },
        update: { name: meta.name, enabled: meta.enabled, position: langPos++ },
      });
    }
    const langCodes = [...seenLangs.keys()];
    await tx.supportedLanguage.deleteMany({ where: { code: { notIn: langCodes } } });

    // Auto-add new currencies to currency_configs so they appear in Currencies settings
    const uniqueCurrencies = [...new Set(items.map((i) => i.currency))];
    // Known currency metadata (name, fractionDigits for zero-decimal currencies)
    const CURRENCY_META: Record<string, { name: string; fractionDigits: number }> = {
      INR: { name: 'Indian Rupee', fractionDigits: 2 },
      USD: { name: 'US Dollar', fractionDigits: 2 },
      GBP: { name: 'British Pound', fractionDigits: 2 },
      EUR: { name: 'Euro', fractionDigits: 2 },
      AUD: { name: 'Australian Dollar', fractionDigits: 2 },
      CAD: { name: 'Canadian Dollar', fractionDigits: 2 },
      CHF: { name: 'Swiss Franc', fractionDigits: 2 },
      JPY: { name: 'Japanese Yen', fractionDigits: 0 },
      CNY: { name: 'Chinese Yuan', fractionDigits: 2 },
      SGD: { name: 'Singapore Dollar', fractionDigits: 2 },
      AED: { name: 'UAE Dirham', fractionDigits: 2 },
      SAR: { name: 'Saudi Riyal', fractionDigits: 2 },
      BRL: { name: 'Brazilian Real', fractionDigits: 2 },
      MXN: { name: 'Mexican Peso', fractionDigits: 2 },
      ZAR: { name: 'South African Rand', fractionDigits: 2 },
      NZD: { name: 'New Zealand Dollar', fractionDigits: 2 },
      KRW: { name: 'South Korean Won', fractionDigits: 0 },
      RUB: { name: 'Russian Ruble', fractionDigits: 2 },
      PLN: { name: 'Polish Złoty', fractionDigits: 2 },
      SEK: { name: 'Swedish Krona', fractionDigits: 2 },
      NOK: { name: 'Norwegian Krone', fractionDigits: 2 },
      DKK: { name: 'Danish Krone', fractionDigits: 2 },
      THB: { name: 'Thai Baht', fractionDigits: 2 },
      IDR: { name: 'Indonesian Rupiah', fractionDigits: 0 },
      MYR: { name: 'Malaysian Ringgit', fractionDigits: 2 },
      PHP: { name: 'Philippine Peso', fractionDigits: 2 },
      PKR: { name: 'Pakistani Rupee', fractionDigits: 2 },
      BDT: { name: 'Bangladeshi Taka', fractionDigits: 2 },
      HKD: { name: 'Hong Kong Dollar', fractionDigits: 2 },
      TWD: { name: 'New Taiwan Dollar', fractionDigits: 0 },
      EGP: { name: 'Egyptian Pound', fractionDigits: 2 },
      NGN: { name: 'Nigerian Naira', fractionDigits: 2 },
      KES: { name: 'Kenyan Shilling', fractionDigits: 2 },
      GHS: { name: 'Ghanaian Cedi', fractionDigits: 2 },
      ILS: { name: 'Israeli Shekel', fractionDigits: 2 },
      TRY: { name: 'Turkish Lira', fractionDigits: 2 },
    };
    // Ensure CurrencySettings singleton exists
    await tx.currencySettings.upsert({
      where: { id: 'singleton' },
      create: { id: 'singleton', base: 'USD' },
      update: {},
    });
    for (const code of uniqueCurrencies) {
      const meta = ALL_CURRENCY_META[code] ?? CURRENCY_META[code] ?? { name: code, fractionDigits: 2 };
      const existing = await tx.currencyConfig.findFirst({ where: { settingsId: 'singleton', code } });
      if (!existing) {
        await tx.currencyConfig.create({
          data: {
            settingsId: 'singleton', code, name: meta.name,
            enabled: false, rate: code === 'USD' ? 1 : 0, autoRate: code !== 'USD',
            fractionDigits: meta.fractionDigits, roundingIncrement: meta.fractionDigits === 0 ? 1 : 100,
          },
        });
      }
    }

    // Localization is the source of truth for shopper currencies. Remove a currency only after its
    // last locale is removed; shared currencies (for example EUR) remain while any locale uses them.
    // USD is the store's base currency and must always remain available.
    await tx.currencyConfig.deleteMany({
      where: { settingsId: 'singleton', code: { not: 'USD', notIn: uniqueCurrencies } },
    });

  });
  return loadRegions();
}

export async function saveRegions(items: Array<{ code: string; name: string; languageCode: string; currency: string; enabled: boolean; position: number }>, _actor?: string) {
  await prisma.$transaction(async (tx) => {
    for (const item of items) {
      await tx.supportedRegion.upsert({
        where: { code: item.code },
        create: { id: `reg_${Date.now()}_${item.code}`, code: item.code, name: item.name, languageCode: item.languageCode, currency: item.currency, enabled: item.enabled, position: item.position },
        update: { name: item.name, languageCode: item.languageCode, currency: item.currency, enabled: item.enabled, position: item.position },
      });
    }
    const codes = items.map((i) => i.code);
    await tx.supportedRegion.deleteMany({ where: { code: { notIn: codes } } });
  });
  return loadRegions();
}

export async function getPublicSettings() {
  const [store, currencies, shipping, languages, regions] = await Promise.all([
    prisma.storeSettings.findUniqueOrThrow({ where: { id: 'singleton' } }),
    prisma.currencySettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { currencies: { where: { enabled: true } } } }),
    prisma.shippingSettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { zones: { orderBy: { position: 'asc' } } } }),
    prisma.supportedLanguage.findMany({ where: { enabled: true }, orderBy: { position: 'asc' } }),
    prisma.supportedRegion.findMany({ where: { enabled: true }, orderBy: { position: 'asc' } }),
  ]);
  // H1: resolve the chosen logo to a URL the storefront can render directly. A deleted
  // logo leaves logoUrl null (the id is still returned so the storefront can fall back
  // to its bundled mark instead of rendering a broken image).
  const logoMedia = store.logoId
    ? await prisma.media.findUnique({ where: { id: store.logoId }, select: { cloudinaryUrl: true } })
    : null;
  const logoUrl = store.logoId && logoMedia ? (logoMedia.cloudinaryUrl ?? mediaUrl(store.logoId)) : null;
  // L-S8: shop-profile stats, computed live from published reviews and paid orders.
  // Two small aggregates on an edge-cached (60s) endpoint — no per-row loads.
  const [reviewAgg, salesCount] = await Promise.all([
    prisma.review.aggregate({ where: { status: 'published' }, _avg: { rating: true }, _count: { _all: true } }),
    prisma.order.count({ where: { paymentStatus: { in: ['paid', 'partially_refunded', 'refunded'] } } }),
  ]);
  const stats = {
    rating: Math.round(((reviewAgg._avg.rating ?? 0) * 10)) / 10,
    reviewCount: reviewAgg._count._all,
    salesCount,
  };
  const shippingProfiles = await prisma.shippingProfile.findMany({ select: { id: true, isDefault: true } });
  return toPublicSettings({ store, currencies, shipping, logoUrl, stats, languages, regions, shippingProfiles });
}

/** Called by a scheduler on hosts that cannot keep a timer alive (Vercel Cron sends
 *  `Authorization: Bearer $CRON_SECRET`). Disabled (404) unless CRON_SECRET is configured. */
export async function syncRatesFromCron(authorizationHeader: string | undefined) {
  const secret = env.CRON_SECRET;
  if (!secret) throw notFound();
  const given = Buffer.from(authorizationHeader ?? '');
  const expected = Buffer.from(`Bearer ${secret}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, 'unauthorized', 'Invalid cron secret.');
  const result = await syncLiveRates();
  return { ok: true, source: result.source, updated: result.updated.length, skipped: result.skipped };
}
