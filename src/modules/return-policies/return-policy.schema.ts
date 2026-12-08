import { z } from 'zod';
import { RETURN_WINDOW_OPTIONS } from './return-policy.rules.js';

export const returnPolicyInputSchema = z
  .object({
    name: z.string().trim().max(80, 'At most 80 characters.').default(''),
    returnsAccepted: z.boolean(),
    exchangesAccepted: z.boolean(),
    windowDays: z
      .number({ invalid_type_error: 'Choose a time-frame.' })
      .int()
      .refine((d) => (RETURN_WINDOW_OPTIONS as readonly number[]).includes(d), `Choose one of ${RETURN_WINDOW_OPTIONS.join(', ')} days.`),
    isDefault: z.boolean().default(false),
  });

export type ReturnPolicyInput = z.infer<typeof returnPolicyInputSchema>;
