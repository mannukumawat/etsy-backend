// Pure sale pricing. ONE place decides what a variant costs while a sale runs: the storefront mappers
// (what the buyer sees) and checkout (what the buyer pays) both call it, so the two can never disagree.

/** The part of a live sale that pricing needs. */
export interface SalePricing {
  percentOff: number;
}

/** Price after `percentOff`, rounded to whole cents (half up) and never below 1 cent for a priced item. */
export function salePriceFor(price: number, percentOff: number): number {
  if (price <= 0) return price;
  return Math.max(1, Math.round((price * (100 - percentOff)) / 100));
}

export interface AppliedPrice {
  /** The list price (never changes). */
  price: number;
  /** The price the buyer pays when it is lower than `price`; null when there is no discount. */
  salePrice: number | null;
  /** Whole-number % off the list price, null when there is no discount. */
  percentOff: number | null;
  /** True when the automatic sale (not the manual sale price) produced `salePrice`. */
  viaSale: boolean;
}

/**
 * Combines the product's manual sale price with an automatic sale: the LOWER price wins.
 * `manualSalePrice` is the variant's own salePrice (already below `price` when set).
 */
export function applySale(price: number, manualSalePrice: number | null | undefined, sale: SalePricing | null | undefined): AppliedPrice {
  const manual = manualSalePrice != null && manualSalePrice < price ? manualSalePrice : null;
  const fromSale = sale ? salePriceFor(price, sale.percentOff) : null;
  const saleWins = fromSale !== null && fromSale < price && (manual === null || fromSale <= manual);
  const final = saleWins ? fromSale : manual;
  if (final === null || final >= price) return { price, salePrice: null, percentOff: null, viaSale: false };
  return { price, salePrice: final, percentOff: Math.round(((price - final) / price) * 100), viaSale: saleWins };
}

/** What one unit costs right now (USD minor units). Checkout uses this for the order line. */
export function effectiveUnitPrice(variant: { price: number; salePrice: number | null }, sale: SalePricing | null | undefined): number {
  return applySale(variant.price, variant.salePrice, sale).salePrice ?? variant.price;
}
