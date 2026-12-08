import type { Prisma } from '@prisma/client';
import { env, mediaUrl } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import { emitNotificationEvent } from '../../shared/events/notification-events.js';
import { sendMail } from '../../shared/mail/mailer.js';
import { renderEmailTemplate } from '../../shared/mail/template-store.js';
import { errorMessage, logger } from '../../shared/observability/logger.js';
import { effectiveUnitPrice } from '../sales/sale.pricing.js';
import { loadSaleResolver } from '../sales/sale.service.js';
import type { CreateOfferInput, DecideOfferInput } from './offer.schema.js';
import { effectiveStatus, isOpen, offerExpiry, offerOpenKey, priceWithOffer, validateCounterAmount, validateOfferAmount } from './offer.rules.js';

// Offers (Phase 7a). A signed-in buyer proposes a lower per-unit price; the owner accepts, declines or counters.
// An accepted offer is a private price for that buyer: checkout looks it up (findUsableOffer) and the order
// transaction consumes it (consumeOffer). Expiry is derived from `expiresAt` at read time, no cron.

const OFFER_INCLUDE = {
  product: {
    select: {
      id: true, slug: true, nameEn: true, status: true, allowOffers: true, stock: true,
      images: { orderBy: { position: 'asc' as const }, take: 1, select: { mediaId: true } },
      options: { orderBy: { position: 'asc' as const }, include: { values: true } },
      variants: { select: { id: true, price: true, salePrice: true, options: true, isVisible: true } },
    },
  },
  customer: { select: { id: true, name: true, email: true } },
} satisfies Prisma.OfferInclude;

type OfferRow = Prisma.OfferGetPayload<{ include: typeof OFFER_INCLUDE }>;

function variantLabelOf(row: OfferRow): string {
  const variant = row.product.variants.find((v) => v.id === row.variantId);
  if (!variant) return '';
  let chosen: Record<string, string> = {};
  try { chosen = JSON.parse(variant.options || '{}'); } catch { chosen = {}; }
  return row.product.options.map((o) => o.values.find((v) => v.id === chosen[o.id])?.labelEn).filter((v): v is string => !!v).join(' / ');
}

/** DTO shared by the customer and admin APIs (admin adds `customer`). Prices are USD minor units per unit. */
function toDto(row: OfferRow, currentPrice: number | null, now: Date) {
  return {
    id: row.id,
    status: effectiveStatus(row, now),
    productId: row.productId,
    productSlug: row.product.slug,
    productName: row.product.nameEn,
    imageUrl: row.product.images[0] ? mediaUrl(row.product.images[0].mediaId) : '',
    variantId: row.variantId,
    variantLabel: variantLabelOf(row),
    quantity: row.quantity,
    amount: row.amount,
    counterAmount: row.counterAmount,
    agreedAmount: row.agreedAmount,
    message: row.message,
    currentPrice,
    percentOfPrice: currentPrice ? Math.round((row.amount / currentPrice) * 100) : null,
    expiresAt: row.expiresAt.toISOString(),
    decidedAt: row.decidedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    customer: { id: row.customer.id, name: row.customer.name, email: row.customer.email },
  };
}

async function currentPriceMap(rows: OfferRow[], now: Date): Promise<Map<string, number>> {
  const sales = await loadSaleResolver(now);
  const map = new Map<string, number>();
  for (const row of rows) {
    const variant = row.product.variants.find((v) => v.id === row.variantId);
    if (variant) map.set(row.id, effectiveUnitPrice(variant, sales.forProduct(row.productId)));
  }
  return map;
}

async function toDtos(rows: OfferRow[], now: Date) {
  const prices = await currentPriceMap(rows, now);
  return rows.map((row) => toDto(row, prices.get(row.id) ?? null, now));
}

// --- buyer side ------------------------------------------------------------------------------------

export async function createOffer(customerId: string, input: CreateOfferInput) {
  const now = new Date();
  const product = await prisma.product.findUnique({
    where: { id: input.productId },
    select: { id: true, nameEn: true, status: true, allowOffers: true, stock: true, category: { select: { isActive: true } }, variants: { where: { id: input.variantId }, select: { id: true, price: true, salePrice: true, isVisible: true } } },
  });
  if (!product || product.status !== 'active' || (product.category && !product.category.isActive)) throw notFound('This product is not available.');
  if (!product.allowOffers) throw badRequest('This product does not accept offers.');
  const variant = product.variants[0];
  if (!variant || !variant.isVisible) throw badRequest('Choose an available variant.', [{ path: 'variantId', message: 'Variant not available.' }]);
  if (product.stock < input.quantity) throw conflict('Not enough stock for this quantity.', [{ path: 'quantity', message: 'Not enough stock.' }]);

  const sales = await loadSaleResolver(now);
  const unitPrice = effectiveUnitPrice(variant, sales.forProduct(product.id));
  const problem = validateOfferAmount(input.amount, unitPrice);
  if (problem) throw badRequest(problem, [{ path: 'amount', message: problem }]);

  // Free the slot of offers that ran out of time (they still carry the open key), then insert. The unique `openKey`
  // makes "one open offer per customer per product" race-safe: a concurrent second insert violates it -> 409.
  const openKey = offerOpenKey(customerId, product.id);
  await prisma.offer.updateMany({ where: { openKey, expiresAt: { lte: now } }, data: { openKey: null, status: 'expired' } });
  const customer = await prisma.customer.findUniqueOrThrow({ where: { id: customerId }, select: { name: true } });
  let row: OfferRow;
  try {
    row = await prisma.offer.create({
      data: { productId: product.id, variantId: variant.id, customerId, quantity: input.quantity, amount: input.amount, message: input.message, expiresAt: offerExpiry(now), openKey },
      include: OFFER_INCLUDE,
    });
  } catch (error) {
    if ((error as { code?: string }).code === 'P2002') {
      throw conflict('You already have an open offer on this product. Withdraw it before sending a new one.', [{ path: 'productId', message: 'Open offer exists.' }]);
    }
    throw error;
  }
  void emitNotificationEvent({ type: 'offer.received', offerId: row.id, productName: product.nameEn, customerName: customer.name, amountMinor: input.amount });
  return (await toDtos([row], now))[0];
}

export async function listCustomerOffers(customerId: string) {
  const now = new Date();
  const rows = await prisma.offer.findMany({ where: { customerId }, include: OFFER_INCLUDE, orderBy: { createdAt: 'desc' }, take: 100 });
  return toDtos(rows, now);
}

async function ownOfferOr404(customerId: string, id: string) {
  const row = await prisma.offer.findFirst({ where: { id, customerId }, include: OFFER_INCLUDE });
  if (!row) throw notFound('Offer not found.');
  return row;
}

export async function withdrawOffer(customerId: string, id: string) {
  const now = new Date();
  const row = await ownOfferOr404(customerId, id);
  if (!isOpen(row, now)) throw conflict('This offer can no longer be withdrawn.');
  const updated = await prisma.offer.updateMany({ where: { id, status: row.status }, data: { status: 'withdrawn', decidedAt: now, openKey: null } });
  if (updated.count === 0) throw conflict('This offer just changed. Refresh and try again.');
  return (await toDtos([{ ...row, status: 'withdrawn' }], now))[0];
}

/** The buyer accepts the owner's counter: it becomes the agreed price and the 48h purchase window starts. */
export async function acceptCounterOffer(customerId: string, id: string) {
  const now = new Date();
  const row = await ownOfferOr404(customerId, id);
  if (effectiveStatus(row, now) !== 'countered' || row.counterAmount == null) throw conflict('There is no counter offer to accept.');
  const expiresAt = offerExpiry(now);
  const updated = await prisma.offer.updateMany({ where: { id, status: 'countered' }, data: { status: 'accepted', agreedAmount: row.counterAmount, decidedAt: now, expiresAt } });
  if (updated.count === 0) throw conflict('This offer just changed. Refresh and try again.');
  return (await toDtos([{ ...row, status: 'accepted', agreedAmount: row.counterAmount, decidedAt: now, expiresAt }], now))[0];
}

// --- owner side ------------------------------------------------------------------------------------

export type OfferTab = 'pending' | 'accepted' | 'declined' | 'all';

export async function listAdminOffers(tab: OfferTab) {
  const now = new Date();
  const where: Prisma.OfferWhereInput =
    tab === 'pending' ? { status: { in: ['pending', 'countered'] }, expiresAt: { gt: now } }
    : tab === 'accepted' ? { status: { in: ['accepted', 'used'] } }
    : tab === 'declined' ? { status: { in: ['declined', 'withdrawn'] } }
    : {};
  const rows = await prisma.offer.findMany({ where, include: OFFER_INCLUDE, orderBy: { createdAt: 'desc' }, take: 200 });
  const pendingCount = await prisma.offer.count({ where: { status: 'pending', expiresAt: { gt: now } } });
  return { items: await toDtos(rows, now), pendingCount };
}

export async function pendingOfferCount(): Promise<number> {
  return prisma.offer.count({ where: { status: 'pending', expiresAt: { gt: new Date() } } });
}

function money(minor: number): string {
  return `$${(minor / 100).toFixed(2)}`;
}

async function sendDecisionMail(row: OfferRow, decision: 'accepted' | 'declined' | 'countered', counterAmount: number | null) {
  try {
    const base = env.STOREFRONT_PUBLIC_URL.replace(/\/$/, '');
    const message = decision === 'accepted'
      ? 'Good news: your offer was accepted.'
      : decision === 'declined'
        ? 'Thanks for your offer. Unfortunately the seller declined it this time.'
        : 'The seller sent you a counter offer.';
    const details = decision === 'accepted'
      ? `Buy it at ${money(row.amount)} per item within 48 hours. The price is applied automatically when you check out.`
      : decision === 'countered' && counterAmount != null
        ? `Counter offer: ${money(counterAmount)} per item. Accept it from your offers page within 48 hours.`
        : '';
    const template = await renderEmailTemplate('offer_decision', {
      name: row.customer.name, productName: row.product.nameEn, offerAmount: money(row.amount), message, details, offersUrl: `${base}/account/offers`,
    });
    await sendMail(row.customer.email, template.subject, template.text, { html: template.html });
  } catch (error) {
    logger.warn('offer decision email failed', { offerId: row.id, error: errorMessage(error) });
  }
}

export async function decideOffer(id: string, input: DecideOfferInput) {
  const now = new Date();
  const row = await prisma.offer.findUnique({ where: { id }, include: OFFER_INCLUDE });
  if (!row) throw notFound('Offer not found.');
  if (effectiveStatus(row, now) !== 'pending') throw conflict('Only pending offers can be answered.');

  let data: Prisma.OfferUpdateManyMutationInput;
  let decision: 'accepted' | 'declined' | 'countered';
  let patch: Partial<OfferRow>;
  if (input.action === 'accept') {
    const expiresAt = offerExpiry(now);
    data = { status: 'accepted', agreedAmount: row.amount, decidedAt: now, expiresAt };
    patch = { status: 'accepted', agreedAmount: row.amount, decidedAt: now, expiresAt };
    decision = 'accepted';
  } else if (input.action === 'decline') {
    data = { status: 'declined', decidedAt: now, openKey: null };
    patch = { status: 'declined', decidedAt: now };
    decision = 'declined';
  } else {
    const variant = row.product.variants.find((v) => v.id === row.variantId);
    const sales = await loadSaleResolver(now);
    const unitPrice = variant ? effectiveUnitPrice(variant, sales.forProduct(row.productId)) : null;
    if (input.counterAmount == null || unitPrice == null) throw badRequest('Enter a counter amount.', [{ path: 'counterAmount', message: 'Required.' }]);
    const problem = validateCounterAmount(input.counterAmount, row.amount, unitPrice);
    if (problem) throw badRequest(problem, [{ path: 'counterAmount', message: problem }]);
    const expiresAt = offerExpiry(now);
    data = { status: 'countered', counterAmount: input.counterAmount, decidedAt: now, expiresAt };
    patch = { status: 'countered', counterAmount: input.counterAmount, decidedAt: now, expiresAt };
    decision = 'countered';
  }

  const updated = await prisma.offer.updateMany({ where: { id, status: 'pending' }, data });
  if (updated.count === 0) throw conflict('This offer was just changed. Refresh and try again.');
  const next = { ...row, ...patch } as OfferRow;
  void emitNotificationEvent({ type: 'offer.decided', offerId: id, customerId: row.customerId, productName: row.product.nameEn, decision });
  void sendDecisionMail(next, decision, next.counterAmount);
  return (await toDtos([next], now))[0];
}

// --- checkout --------------------------------------------------------------------------------------

export interface UsableOffer {
  id: string;
  productId: string;
  variantId: string | null;
  quantity: number;
  agreedAmount: number;
}

/** Accepted, unexpired, unused offers of this buyer for the given cart lines, keyed by `productId|variantId`. */
export async function findUsableOffers(customerId: string | null, lines: Array<{ productId: string; variantId: string }>, now: Date = new Date()): Promise<Map<string, UsableOffer>> {
  const result = new Map<string, UsableOffer>();
  if (!customerId || !lines.length) return result;
  const rows = await prisma.offer.findMany({
    where: { customerId, status: 'accepted', usedAt: null, expiresAt: { gt: now }, productId: { in: [...new Set(lines.map((l) => l.productId))] } },
    orderBy: { decidedAt: 'desc' },
  });
  for (const row of rows) {
    if (row.agreedAmount == null) continue;
    const key = `${row.productId}|${row.variantId ?? ''}`;
    if (!result.has(key)) result.set(key, { id: row.id, productId: row.productId, variantId: row.variantId, quantity: row.quantity, agreedAmount: row.agreedAmount });
  }
  return result;
}

/** Unit price for a cart line given the buyer's usable offers; also returns the offer when it applied. */
export function applyOfferToLine(normalUnitPrice: number, line: { productId: string; variantId: string }, offers: Map<string, UsableOffer>): { unitPrice: number; offer: UsableOffer | null } {
  const offer = offers.get(`${line.productId}|${line.variantId}`) ?? offers.get(`${line.productId}|`) ?? null;
  if (!offer) return { unitPrice: normalUnitPrice, offer: null };
  const price = priceWithOffer(normalUnitPrice, offer.agreedAmount);
  return price < normalUnitPrice ? { unitPrice: price, offer } : { unitPrice: normalUnitPrice, offer: null };
}

/**
 * Counts the units a cart line puts on an offer and returns an error message when the offer's quantity is exceeded.
 * The cap is on the TOTAL across every line of the product/variant (call once per line with a shared `units` map).
 */
export function offerCapError(units: Map<string, number>, offer: Pick<UsableOffer, 'id' | 'quantity'>, lineQuantity: number): string | null {
  const total = (units.get(offer.id) ?? 0) + lineQuantity;
  units.set(offer.id, total);
  return total > offer.quantity ? `Your accepted offer covers ${offer.quantity} item(s) in total. Reduce the quantity to use it.` : null;
}

/** Marks an offer as used by the order, inside the order transaction. Throws when it was consumed meanwhile. */
export async function consumeOffer(tx: Pick<Prisma.TransactionClient, 'offer'>, offerId: string, orderId: string, now: Date = new Date()): Promise<void> {
  const result = await tx.offer.updateMany({
    where: { id: offerId, status: 'accepted', usedAt: null, expiresAt: { gt: now } },
    data: { status: 'used', usedAt: now, orderId, openKey: null },
  });
  if (result.count === 0) throw conflict('Your accepted offer is no longer available. Review your cart and try again.');
}
