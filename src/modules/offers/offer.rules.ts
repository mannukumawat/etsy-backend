// Pure offer rules. Everything about "is this offer allowed / still usable" lives here so the service,
// checkout and the tests share one definition. Amounts are USD minor units PER UNIT.

/** An offer must be at least this share of the current price (50%). */
export const MIN_OFFER_RATIO = 0.5;
/** How long the owner has to answer a new offer, and how long the buyer has to use an accepted one. */
export const OFFER_TTL_MS = 48 * 60 * 60 * 1000;
export const MAX_OFFER_QUANTITY = 10;
export const MAX_OFFER_MESSAGE = 300;

export type OfferStatus = 'pending' | 'countered' | 'accepted' | 'declined' | 'withdrawn' | 'used';
export type OfferDisplayStatus = OfferStatus | 'expired';

/** Statuses that still occupy the buyer's "one open offer per product" slot (before expiry is applied). */
const OPEN: readonly OfferStatus[] = ['pending', 'countered', 'accepted'];

/** Value of `Offer.openKey` while an offer is open; the unique index on it allows one open offer per customer+product. */
export const offerOpenKey = (customerId: string, productId: string): string => `${customerId}:${productId}`;

export function offerExpiry(now: Date = new Date()): Date {
  return new Date(now.getTime() + OFFER_TTL_MS);
}

/** Status as the apps see it: an open offer past `expiresAt` reads as 'expired'. No cron needed. */
export function effectiveStatus(offer: { status: string; expiresAt: Date }, now: Date = new Date()): OfferDisplayStatus {
  if ((OPEN as readonly string[]).includes(offer.status) && offer.expiresAt.getTime() <= now.getTime()) return 'expired';
  return offer.status as OfferStatus;
}

export function isOpen(offer: { status: string; expiresAt: Date }, now: Date = new Date()): boolean {
  const status = effectiveStatus(offer, now);
  return status === 'pending' || status === 'countered' || status === 'accepted';
}

/** Lowest allowed offer for a given current unit price (rounded up so 50% of 999 is 500, never 499). */
export function minOfferFor(currentUnitPrice: number): number {
  return Math.ceil(currentUnitPrice * MIN_OFFER_RATIO);
}

/** Returns an error message, or null when `amount` is a valid offer against `currentUnitPrice`. */
export function validateOfferAmount(amount: number, currentUnitPrice: number): string | null {
  if (!Number.isInteger(amount) || amount <= 0) return 'Enter a valid offer amount.';
  if (amount >= currentUnitPrice) return 'Your offer must be lower than the current price. You can buy at the current price instead.';
  if (amount < minOfferFor(currentUnitPrice)) return 'Your offer is too low. Offers must be at least half of the current price.';
  return null;
}

/** A counter must sit strictly between the buyer's offer and the current price. */
export function validateCounterAmount(counter: number, offerAmount: number, currentUnitPrice: number): string | null {
  if (!Number.isInteger(counter) || counter <= 0) return 'Enter a valid counter amount.';
  if (counter <= offerAmount) return 'A counter offer must be higher than the buyer\u2019s offer.';
  if (counter >= currentUnitPrice) return 'A counter offer must be lower than the current price.';
  return null;
}

/** Price one unit costs this buyer thanks to an agreed offer (never above the normal price). */
export function priceWithOffer(normalUnitPrice: number, agreedAmount: number | null | undefined): number {
  return agreedAmount != null && agreedAmount > 0 && agreedAmount < normalUnitPrice ? agreedAmount : normalUnitPrice;
}
