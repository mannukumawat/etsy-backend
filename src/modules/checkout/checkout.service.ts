import { env, mediaUrl } from '../../shared/config/env.js';
import { defaultProcessingFallback } from '../processing-profiles/processing-profile.service.js';
import { longestRange } from '../processing-profiles/processing.rules.js';
import { prisma } from '../../shared/database/prisma.js';
import { badRequest } from '../../shared/errors/http-error.js';
import { convertFromBase } from '../../shared/utils/currency.js';
import { effectiveUnitPrice } from '../sales/sale.pricing.js';
import { regionalListPrice } from '../pricing/regional-price.js';
import { applyOfferToLine, findUsableOffers, offerCapError } from '../offers/offer.service.js';
import { loadSaleResolver } from '../sales/sale.service.js';
import { evaluateCoupon, type CartLineForCoupon } from '../coupons/coupon-rules.service.js';
import { assertPersonalisation } from '../personalisation/personalisation.rules.js';
import type { CheckoutTotalsInput, ValidateCouponInput } from './checkout.schema.js';
import type { Buyer, ResolvedLine, StockIssue, WalletPreviewInfo } from './checkout.types.js';
import { calculateTotals, getGroupedShippingQuote, getGroupedShippingQuotes, getTaxRate, type ShippingGroup } from './pricing.service.js';
import { getBalance } from '../wallet/wallet.service.js';
import { availableAfterHolds, reservedQuantities } from './stock-hold.service.js';
import { isRateStale, syncLiveRates } from '../settings/exchange-rate.service.js';
import { logger } from '../../shared/observability/logger.js';

// Server-calculated checkout: the client never computes a total that is trusted. Both /totals (a
// preview, no side effects) and /orders (places a real order) run the exact same pricing pipeline in
// pricing.service.ts, so a preview and the order it leads to can never disagree.

export const customerKeyFor = (buyer: Buyer) => (buyer.customerId ? `acct:${buyer.customerId}` : `guest:${buyer.email.trim().toLowerCase()}`);

async function loadPricingContext(currencyCode: string) {
  const [allCurrencies, shipping, tax, store, currencySettings] = await Promise.all([
    prisma.currencyConfig.findMany({ where: { settingsId: 'singleton' } }),
    prisma.shippingSettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { zones: { orderBy: { position: 'asc' } } } }),
    prisma.taxSettings.findUniqueOrThrow({ where: { id: 'singleton' }, include: { rules: true } }),
    prisma.storeSettings.findUnique({ where: { id: 'singleton' }, select: { maxQtyPerLine: true, handlingMinDays: true, handlingMaxDays: true } }),
    prisma.currencySettings.findUnique({ where: { id: 'singleton' }, select: { ratesUpdatedAt: true } }),
  ]);
  // The default delivery profile covers every product without its own profile.
  const defaultShippingProfileId = (await prisma.shippingProfile.findFirst({ where: { isDefault: true }, select: { id: true } }))?.id ?? shipping.zones[0]?.profileId ?? 'default-shipping-profile';
  const currency = allCurrencies.find((c) => c.code === currencyCode && c.enabled);
  if (!currency) throw badRequest('That currency is not available.', [{ path: 'currency', message: 'Not available.' }]);
  // M-S3: never price with a missing/zero rate — a stale or broken rate config must
  // fail the checkout loudly instead of charging NaN or 0.
  if (!Number.isFinite(currency.rate) || currency.rate <= 0) {
    throw badRequest('That currency is not available right now.', [{ path: 'currency', message: 'Exchange rate unavailable.' }]);
  }
  let effectiveCurrencies = allCurrencies;
  let effectiveCurrency = currency;
  let effectiveRatesUpdatedAt = currencySettings?.ratesUpdatedAt ?? null;

  // M12: stale-rate guard — a converted (non-USD) auto-synced checkout must not price off rates
  // older than 24h (MAX_RATE_AGE_MS). If the scheduled sync missed a window (e.g. cold sleep on
  // shared hosting), trigger one deduplicated on-demand sync before failing checkout.
  if (currencyCode !== 'USD' && currency.autoRate) {
    if (!effectiveRatesUpdatedAt) {
      logger.warn('exchange rates never synced, pricing checkout off seeded rates', { currency: currencyCode });
    } else if (isRateStale(effectiveRatesUpdatedAt)) {
      if (env.CURRENCY_AUTO_SYNC !== 'false') {
        try {
          await syncLiveRates();
          const [freshCurrencies, freshSettings] = await Promise.all([
            prisma.currencyConfig.findMany({ where: { settingsId: 'singleton' } }),
            prisma.currencySettings.findUnique({ where: { id: 'singleton' }, select: { ratesUpdatedAt: true } }),
          ]);
          effectiveCurrencies = freshCurrencies;
          effectiveCurrency = freshCurrencies.find((c) => c.code === currencyCode && c.enabled) ?? currency;
          effectiveRatesUpdatedAt = freshSettings?.ratesUpdatedAt ?? effectiveRatesUpdatedAt;
        } catch (e) {
          logger.warn('on-demand live exchange-rate sync failed during checkout', {
            currency: currencyCode,
            error: e instanceof Error ? e.message : String(e),
          });
        }
      }
      if (isRateStale(effectiveRatesUpdatedAt)) {
        throw badRequest('Exchange rates are stale (last sync over 24 hours ago). Please try again later.', [{ path: 'currency', message: 'Exchange rates are stale.' }]);
      }
    }
  }
  return {
    currency: effectiveCurrency, allCurrencies: effectiveCurrencies, zones: shipping.zones, defaultShippingProfileId, taxRules: tax.rules, defaultTaxRate: tax.defaultRate, pricesIncludeTax: tax.pricesIncludeTax,
    // M-S2: free-shipping threshold in USD minor units (null = no threshold).
    freeShippingThreshold: shipping.freeShippingThreshold ?? null,
    // M-S1: the live per-line quantity cap the owner set in Store settings (default 10).
    maxQtyPerLine: store?.maxQtyPerLine ?? 10,
    handlingDays: { min: store?.handlingMinDays ?? 1, max: store?.handlingMaxDays ?? 2 },
  };
}

async function resolveLines(
  lines: Array<{ productId: string; variantId: string; quantity: number; personalisation?: Record<string, string> }>,
  currency: { code: string; rate: number; fractionDigits: number; roundingIncrement: number },
  /** Shipping country (ISO-2): lets country-limited sales apply. Undefined = worldwide sales only, like the catalogue. */
  country?: string | null,
  /** The coupon check only needs prices and categories: a cart-page coupon must not fail because a personalisation answer is stale. */
  opts: { checkPersonalisation?: boolean; customerId?: string | null; excludeHoldsFor?: string | null } = {},
): Promise<{ resolved: ResolvedLine[]; stockIssues: StockIssue[] }> {
  const variantIds = lines.map((l) => l.variantId);
  const variants = await prisma.productVariant.findMany({
    where: { id: { in: variantIds } },
    include: {
      regionPrices: true,
      product: {
        select: {
          id: true, slug: true, nameEn: true, nameHi: true, categoryId: true, status: true, stock: true, regionalPricingEnabled: true, shippingProfileId: true,
          category: { select: { isActive: true, parent: { select: { isActive: true } } } },
          images: { orderBy: { position: 'asc' }, take: 1, select: { mediaId: true } },
          options: { include: { values: true } },
          personalisations: { orderBy: { position: 'asc' }, include: { options: { orderBy: { position: 'asc' } } } },
          processingProfile: { select: { minDays: true, maxDays: true, unit: true } },
        },
      },
    },
  });

  const resolved: ResolvedLine[] = [];
  const stockIssues: StockIssue[] = [];
  // Same pricing function the storefront uses (manual sale price + live automatic sale, lower wins), so the
  // price the buyer saw is the price they pay. The coupon is evaluated afterwards on these discounted lines.
  const sales = await loadSaleResolver();
  // An accepted buyer offer is a private price for this signed-in customer; the shared helper decides it.
  const offers = await findUsableOffers(opts.customerId ?? null, lines);
  const offerUnits = new Map<string, number>();

  // H5: availability subtracts unexpired stock holds (other shoppers mid-checkout),
  // in one indexed query — the variant's raw stock alone would oversell the last unit.
  // Stock is one pool per product, so holds from EVERY variant of the product count against it.
  const productIds = [...new Set(variants.map((v) => v.productId))];
  const siblings = await prisma.productVariant.findMany({ where: { productId: { in: productIds } }, select: { id: true, productId: true } });
  const reservedByVariant = await reservedQuantities(siblings.map((s) => s.id), undefined, opts.excludeHoldsFor ?? null);
  const reservedByProduct = new Map<string, number>();
  for (const s of siblings) reservedByProduct.set(s.productId, (reservedByProduct.get(s.productId) ?? 0) + (reservedByVariant.get(s.id) ?? 0));
  // Total requested per product across all its lines (two variants of one product share the pool).
  const requestedByProduct = new Map<string, number>();
  for (const l of lines) requestedByProduct.set(l.productId, (requestedByProduct.get(l.productId) ?? 0) + l.quantity);

  for (const [lineIndex, line] of lines.entries()) {
    const variant = variants.find((v) => v.id === line.variantId && v.productId === line.productId);
    if (!variant || variant.isVisible === false || variant.product.status !== 'active' || (variant.product.category && (!variant.product.category.isActive || (variant.product.category.parent && !variant.product.category.parent.isActive)))) {
      throw badRequest('One of the items in your cart is no longer available.', [{ path: 'lines', message: 'Unavailable.' }]);
    }
    const available = availableAfterHolds(variant.product.stock, reservedByProduct.get(line.productId) ?? 0);
    if (available < (requestedByProduct.get(line.productId) ?? line.quantity)) {
      stockIssues.push({ productId: line.productId, variantId: line.variantId, requested: line.quantity, available });
    }
    // Personalisation: required / max length / allowed list value / unknown fields are all enforced here, server side.
    const personalisation = opts.checkPersonalisation === false ? [] : assertPersonalisation(
      lineIndex,
      variant.product.personalisations.map((f) => ({
        id: f.id, title: f.title, type: f.type as 'text' | 'list', required: f.required, maxLength: f.maxLength,
        options: f.options.map((o) => ({ id: o.id, label: o.label })),
      })),
      line.personalisation,
    );
    const chosen = JSON.parse(variant.options || '{}') as Record<string, string>;
    const variantLabelEn = variant.product.options
      .map((o) => o.values.find((v) => v.id === chosen[o.id])?.labelEn)
      .filter((v): v is string => !!v)
      .join(' / ');
    const variantLabelHi = variant.product.options
      .map((o) => o.values.find((v) => v.id === chosen[o.id])?.labelHi)
      .filter((v): v is string => !!v)
      .join(' / ');
    // List price for the buyer's country (regional pricing), then the live sale on top of it.
    const listPrice = regionalListPrice(variant.price, variant.regionPrices, variant.product.regionalPricingEnabled, country);
    const normalUnitPrice = effectiveUnitPrice({ price: listPrice, salePrice: variant.salePrice }, sales.forProduct(variant.productId, country));
    const { unitPrice: baseUnitPrice, offer } = applyOfferToLine(normalUnitPrice, line, offers);
    if (offer) {
      // The offer's quantity caps the TOTAL units at the offer price across every cart line of that product/variant
      // (two lines with different personalisation share one cap). Over the cap = 400, same rule as the storefront.
      const message = offerCapError(offerUnits, offer, line.quantity);
      if (message) throw badRequest(message, [{ path: `lines.${lineIndex}.quantity`, message }]);
    }
    const unitPriceConverted = convertFromBase(baseUnitPrice, currency);
    resolved.push({
      productId: variant.productId,
      variantId: variant.id,
      categoryId: variant.product.categoryId,
      quantity: line.quantity,
      unitPriceConverted,
      lineTotalConverted: unitPriceConverted * line.quantity,
      sku: variant.sku,
      nameEn: variant.product.nameEn,
      nameHi: variant.product.nameHi,
      slug: variant.product.slug,
      variantLabelEn,
      variantLabelHi,
      imageUrl: variant.product.images[0] ? mediaUrl(variant.product.images[0].mediaId) : '',
      availableStock: available,
      personalisation,
      processing: variant.product.processingProfile ?? null,
      shippingProfileId: variant.product.shippingProfileId ?? null,
      ...(offer ? { offerId: offer.id } : {}),
    });
  }
  return { resolved, stockIssues };
}

/** The single pricing pipeline behind both the totals preview and order placement. */
/** `excludeHoldsFor`: the Razorpay order being paid for — its own stock holds do not count against it (F-3). */
export async function computePreview(input: CheckoutTotalsInput, customerKey: string, excludeHoldsFor?: string | null) {
  const context = await loadPricingContext(input.currency);
  // M-S1: the owner's per-line cap is enforced here, not just in the storefront UI —
  // a tampered client cannot order more than maxQtyPerLine of one variant.
  const overLimit = input.lines.find((l) => l.quantity > context.maxQtyPerLine);
  if (overLimit) {
    throw badRequest(`You can order at most ${context.maxQtyPerLine} of one item per line.`, [{ path: 'lines', message: `Maximum ${context.maxQtyPerLine} per line.` }]);
  }
  const { resolved, stockIssues } = await resolveLines(input.lines, context.currency, input.country, { customerId: customerKey.startsWith('acct:') ? customerKey.slice(5) : null, excludeHoldsFor: excludeHoldsFor ?? null });

  let discount = 0;
  let couponError: string | null = null;
  let coupon: Awaited<ReturnType<typeof prisma.coupon.findUnique>> | null = null;
  if (input.couponCode) {
    coupon = await prisma.coupon.findUnique({ where: { code: input.couponCode.trim().toUpperCase() } });
    if (!coupon) couponError = 'This coupon code does not exist.';
    else {
      const priorUses = await prisma.couponRedemption.count({ where: { couponId: coupon.id, customerKey } });
      const cartLines: CartLineForCoupon[] = resolved.map((l) => ({ productId: l.productId, categoryId: l.categoryId ?? '', lineTotal: l.lineTotalConverted }));
      const evaluation = evaluateCoupon(coupon, cartLines, context.currency, new Date(), priorUses);
      if (!evaluation.ok) couponError = evaluation.error ?? 'This coupon cannot be applied.';
      else discount = evaluation.discount;
    }
  }

  // M-S2: free shipping applies on the goods subtotal after discounts, before
  // shipping/tax — the same value the shopper sees as the order subtotal.
  const goodsSubtotal = resolved.reduce((sum, l) => sum + l.lineTotalConverted, 0) - discount;
  const freeShipping =
    context.freeShippingThreshold !== null
      ? { thresholdMinor: convertFromBase(context.freeShippingThreshold, context.currency), subtotalMinor: goodsSubtotal }
      : undefined;
  // Delivery profiles: group the cart lines by profile and quote each group; the shopper pays the SUM (see getGroupedShippingQuotes).
  const groupIds = [...new Set(resolved.map((l) => l.shippingProfileId ?? context.defaultShippingProfileId))];
  const groups: ShippingGroup[] = groupIds.map((profileId) => ({ profileId, zones: context.zones.filter((z) => z.profileId === profileId) }));
  const quote = getGroupedShippingQuote(groups, input.country, input.shippingMethodId, context.currency, freeShipping);
  const quotes = getGroupedShippingQuotes(groups, input.country, context.currency, freeShipping);

  const taxRate = getTaxRate(context.taxRules, context.defaultTaxRate, input.country, input.region ?? null);
  const totals = calculateTotals({
    lineTotals: resolved.map((l) => l.lineTotalConverted),
    discount,
    shipping: quote?.amount ?? 0,
    taxRate,
    taxInclusive: context.pricesIncludeTax,
  });

  // The slowest line decides when the order can ship (lines without a profile use the default profile).
  const processing = longestRange(resolved.map((l) => l.processing), await defaultProcessingFallback());

  return { context, resolved, stockIssues, quote, quotes, taxRate, totals, couponError, coupon, processing };
}

/** POST /totals: a side-effect-free preview of exactly what placing this cart would charge. */
export async function previewCheckoutTotals(input: CheckoutTotalsInput, buyer: Buyer) {
  const { resolved, stockIssues, quote, quotes, taxRate, totals, couponError, context, processing } = await computePreview(input, customerKeyFor(buyer));

  // Include wallet balance for signed-in customers so the checkout UI can show the wallet option.
  let wallet: WalletPreviewInfo | null = null;
  if (buyer.customerId) {
    const balanceUsdCents = await getBalance(buyer.customerId);
    if (balanceUsdCents > 0) {
      // Convert wallet balance from USD cents to display currency minor units
      const balanceMinor = convertFromBase(balanceUsdCents, context.currency);
      wallet = {
        balanceMinor,
        maxApplicableMinor: Math.min(balanceMinor, totals.total),
      };
    }
  }

  return {
    lines: resolved.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, unitPrice: l.unitPriceConverted, lineTotal: l.lineTotalConverted })),
    shippingQuotes: quotes,
    shippingSupported: !!quote,
    taxRate,
    couponValid: !!input.couponCode && !couponError,
    couponError,
    stockIssues,
    totals,
    wallet,
    /** Processing time of the whole cart in calendar days (the slowest line); the delivery estimate adds it to shipping. */
    processing: { minDays: processing.min, maxDays: processing.max },
  };
}

/** Lightweight coupon check for the bare cart page, which has no destination yet — validates the code,
 *  eligibility and minimum order against the cart contents only (no shipping/tax), returning the
 *  discount in the given currency. The authoritative check still happens again at /totals and /orders. */
export async function validateCheckoutCoupon(input: ValidateCouponInput, buyer: Buyer) {
  const currency = await prisma.currencyConfig.findFirst({ where: { settingsId: 'singleton', code: input.currency, enabled: true } });
  if (!currency) throw badRequest('That currency is not available.', [{ path: 'currency', message: 'Not available.' }]);
  const { resolved } = await resolveLines(input.lines, currency, undefined, { checkPersonalisation: false, customerId: buyer.customerId ?? null });
  const coupon = await prisma.coupon.findUnique({ where: { code: input.code.trim().toUpperCase() } });
  if (!coupon) return { valid: false, error: 'This coupon code does not exist.', discount: 0 };

  const priorUses = await prisma.couponRedemption.count({ where: { couponId: coupon.id, customerKey: customerKeyFor(buyer) } });
  const cartLines: CartLineForCoupon[] = resolved.map((l) => ({ productId: l.productId, categoryId: l.categoryId ?? '', lineTotal: l.lineTotalConverted }));
  const evaluation = evaluateCoupon(coupon, cartLines, currency, new Date(), priorUses);
  return evaluation.ok ? { valid: true, error: null, discount: evaluation.discount } : { valid: false, error: evaluation.error, discount: 0 };
}
