import { z } from 'zod';

export const MAX_SALE_DAYS = 30;
export const SALE_NAME_RE = /^[A-Za-z0-9]+$/;

const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Use a valid date.').transform((v) => new Date(v));

export const saleInputSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the sale a name.').max(60).regex(SALE_NAME_RE, 'Use only letters and numbers.'),
    percentOff: z.number().int('Use a whole number.').min(1, 'At least 1%.').max(99, 'At most 99%.'),
    startsAt: isoDate,
    endsAt: isoDate,
    countryScope: z
      .string()
      .trim()
      .transform((v) => (v.toLowerCase() === 'everywhere' ? 'everywhere' : v.toUpperCase()))
      .refine((v) => v === 'everywhere' || /^[A-Z]{2}$/.test(v), 'Use "everywhere" or a 2-letter country code.')
      .default('everywhere'),
    terms: z.string().trim().max(500, 'At most 500 characters.').default(''),
    scope: z.enum(['all', 'selected']).default('all'),
    productIds: z.array(z.string().min(1)).max(1000).default([]),
    isActive: z.boolean().default(true),
  })
  .superRefine((s, ctx) => {
    if (s.endsAt <= s.startsAt) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endsAt'], message: 'The sale must end after it starts.' });
    else if (s.endsAt.getTime() - s.startsAt.getTime() > MAX_SALE_DAYS * 24 * 3600 * 1000) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['endsAt'], message: `Sales can run up to ${MAX_SALE_DAYS} days.` });
    }
    if (s.scope === 'selected' && s.productIds.length === 0) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['productIds'], message: 'Choose at least one listing.' });
    }
  });

export type SaleInput = z.infer<typeof saleInputSchema>;
