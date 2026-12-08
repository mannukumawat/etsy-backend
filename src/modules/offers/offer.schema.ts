import { z } from 'zod';
import { MAX_OFFER_MESSAGE, MAX_OFFER_QUANTITY } from './offer.rules.js';

/** Buyer creates an offer. `amount` is USD minor units per unit (the apps convert from the display currency). */
export const createOfferSchema = z.object({
  productId: z.string().min(1),
  variantId: z.string().min(1),
  quantity: z.number().int().min(1).max(MAX_OFFER_QUANTITY).default(1),
  amount: z.number().int().positive(),
  message: z.string().trim().max(MAX_OFFER_MESSAGE).default(''),
});
export type CreateOfferInput = z.infer<typeof createOfferSchema>;

/** Owner decision. `counterAmount` is required for 'counter' only. */
export const decideOfferSchema = z.object({
  action: z.enum(['accept', 'decline', 'counter']),
  counterAmount: z.number().int().positive().optional(),
});
export type DecideOfferInput = z.infer<typeof decideOfferSchema>;
