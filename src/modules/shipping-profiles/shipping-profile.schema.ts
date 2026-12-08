import { z } from 'zod';

export const MAX_SHIPPING_PROFILES = 20;

export const shippingProfileInputSchema = z.object({
  name: z.string().trim().min(1, 'Give the profile a name.').max(80, 'At most 80 characters.'),
  isDefault: z.boolean().default(false),
});
export type ShippingProfileInput = z.infer<typeof shippingProfileInputSchema>;
