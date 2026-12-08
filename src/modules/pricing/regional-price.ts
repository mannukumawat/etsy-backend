// Regional ("domestic and global") pricing. ONE pure function decides which LIST price a variant has for a
// buyer in a given country; the storefront mappers (what the buyer sees) and checkout (what the buyer pays)
// both call it, so the two can never disagree. Sales, offers and coupons are applied ON TOP of this price.
//
// Resolution order (server decides, the client never sends a price):
//   1. the product has regional pricing switched on, AND
//   2. an override for the buyer's country (ISO-3166 alpha-2) → that price
//   3. else an override for 'ROW' (rest of world) → that price
//   4. else the variant's normal list price.

/** Region key meaning "everywhere that has no country-specific price". */
export const ROW_REGION = 'ROW';

export interface RegionPriceLike {
  regionKey: string;
  price: number;
}

/** Normalises a region key: ISO-2 country codes upper-cased, 'ROW' kept. Returns null when it is neither. */
export function normalizeRegionKey(raw: string | null | undefined): string | null {
  const key = (raw ?? '').trim().toUpperCase();
  if (key === ROW_REGION) return ROW_REGION;
  return /^[A-Z]{2}$/.test(key) ? key : null;
}

/** The list price (USD minor units) for `country`. `country` undefined/unknown falls through to ROW, then the base price. */
export function regionalListPrice(
  basePrice: number,
  regionPrices: RegionPriceLike[] | null | undefined,
  regionalPricingEnabled: boolean | null | undefined,
  country: string | null | undefined,
): number {
  if (!regionalPricingEnabled || !regionPrices?.length) return basePrice;
  const key = normalizeRegionKey(country);
  const exact = key && key !== ROW_REGION ? regionPrices.find((r) => r.regionKey === key) : undefined;
  if (exact) return exact.price;
  const row = regionPrices.find((r) => r.regionKey === ROW_REGION);
  return row ? row.price : basePrice;
}

/** Validates a variant's region-price map from the admin form. Returns an error message or null. */
export function validateRegionPrices(map: Record<string, number> | undefined): string | null {
  for (const [rawKey, price] of Object.entries(map ?? {})) {
    if (normalizeRegionKey(rawKey) === null) return `"${rawKey}" is not a valid region. Use a 2-letter country code or ROW.`;
    if (!Number.isInteger(price) || price <= 0) return 'Regional prices must be above zero.';
  }
  return null;
}
