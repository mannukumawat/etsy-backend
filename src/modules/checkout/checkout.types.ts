import type { PersonalisationEntry } from '../personalisation/personalisation.rules.js';
import type { OrderRow } from '../orders/order.mapper.js';

/** Who is buying. Drives the per-customer coupon limit key: `acct:<customerId>` for a signed-in account,
 *  otherwise `guest:<email>`. */
export interface Buyer {
  customerId: string | null;
  email: string;
}

/** Wallet info included in the checkout totals preview for signed-in customers. Amounts in display currency minor units. */
export interface WalletPreviewInfo {
  balanceMinor: number;
  /** Largest amount the customer can pay from their wallet for this specific order (min of balance and order total). */
  maxApplicableMinor: number;
}

export interface ResolvedLine {
  productId: string;
  variantId: string;
  categoryId: string | null;
  quantity: number;
  unitPriceConverted: number;
  lineTotalConverted: number;
  sku: string;
  nameEn: string;
  nameHi: string;
  slug: string;
  variantLabelEn: string;
  variantLabelHi: string;
  imageUrl: string;
  availableStock: number;
  /** Validated personalisation snapshot (blank optional fields dropped); saved on the order line. */
  personalisation: PersonalisationEntry[];
  /** The product's processing profile (null = default profile); the slowest line sets the order's dispatch-by date. */
  processing: { minDays: number; maxDays: number; unit: string } | null;
  /** Set when an accepted buyer offer set this line's price; consumed in the order transaction. */
  offerId?: string;
  /** The product's delivery profile (null = default profile); lines are grouped by it for the shipping quote. */
  shippingProfileId?: string | null;
}

export interface StockIssue {
  productId: string;
  variantId: string;
  requested: number;
  available: number;
}

/** `replayed` is an idempotent retry of an already-placed order (answered 200); otherwise the order was
 *  just created (201) and, for guests, `guestToken` is the one-time raw access token. */
export type PlaceOrderResult =
  | { replayed: true; order: OrderRow }
  | { replayed: false; order: OrderRow; guestToken: string | null };
