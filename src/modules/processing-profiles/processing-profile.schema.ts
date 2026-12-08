import { z } from 'zod';
import { PROCESSING_KINDS, PROCESSING_UNITS } from './processing.rules.js';

export const MAX_PROCESSING_DAYS = 90;
export const MAX_PROCESSING_WEEKS = 12;

export const processingProfileInputSchema = z
  .object({
    name: z.string().trim().max(80, 'At most 80 characters.').default(''),
    kind: z.enum(PROCESSING_KINDS, { errorMap: () => ({ message: 'Choose made to order or ready to dispatch.' }) }),
    minDays: z.number({ invalid_type_error: 'Enter a number.' }).int('Use a whole number.').min(1, 'At least 1.'),
    maxDays: z.number({ invalid_type_error: 'Enter a number.' }).int('Use a whole number.').min(1, 'At least 1.'),
    unit: z.enum(PROCESSING_UNITS).default('days'),
    isDefault: z.boolean().default(false),
  })
  .superRefine((p, ctx) => {
    if (p.maxDays < p.minDays) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['maxDays'], message: 'The longest time cannot be shorter than the shortest.' });
    const limit = p.unit === 'weeks' ? MAX_PROCESSING_WEEKS : MAX_PROCESSING_DAYS;
    if (p.maxDays > limit) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['maxDays'], message: `At most ${limit} ${p.unit}.` });
  });

export type ProcessingProfileInput = z.infer<typeof processingProfileInputSchema>;
