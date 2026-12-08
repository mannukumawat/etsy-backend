import { z } from 'zod';
import {
  ATTRIBUTE_KEY_RE,
  ATTRIBUTE_MAX_SELECT_CAP,
  ATTRIBUTE_NAME_MAX,
  ATTRIBUTE_VALUE_MAX,
  MAX_ATTRIBUTE_VALUES,
} from './attribute.rules.js';

export const attributeInputSchema = z
  .object({
    key: z.string().trim().max(40).regex(ATTRIBUTE_KEY_RE, 'Use lowercase letters, numbers and single hyphens.'),
    name: z.string().trim().min(1, 'Name is required.').max(ATTRIBUTE_NAME_MAX),
    inputType: z.enum(['single', 'multi']).default('single'),
    maxSelect: z.number().int().min(1).max(ATTRIBUTE_MAX_SELECT_CAP).nullable().default(null),
    position: z.number().int().min(0).max(100000).default(0),
    isActive: z.boolean().default(true),
    /** Existing value ids are kept (so products keep their selection); new values omit the id. */
    values: z
      .array(z.object({ id: z.string().trim().min(1).optional(), label: z.string().trim().min(1, 'Value is required.').max(ATTRIBUTE_VALUE_MAX) }))
      .min(1, 'Add at least one value.')
      .max(MAX_ATTRIBUTE_VALUES, `Use at most ${MAX_ATTRIBUTE_VALUES} values.`),
    /** Empty = applies to every category. */
    categoryIds: z.array(z.string().min(1)).max(500).default([]),
  })
  .superRefine((a, ctx) => {
    const labels = new Set<string>();
    for (const [i, v] of a.values.entries()) {
      const key = v.label.toLowerCase();
      if (labels.has(key)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['values', i, 'label'], message: 'Duplicate value.' });
      labels.add(key);
    }
    if (a.inputType === 'multi' && a.maxSelect !== null && a.maxSelect > a.values.length) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['maxSelect'], message: 'Cannot be more than the number of values.' });
    }
  });

export type AttributeInput = z.infer<typeof attributeInputSchema>;

/** `{ attributeId: valueId[] }` as sent with a product. */
export const productAttributesSchema = z.record(z.string().min(1), z.array(z.string().min(1)).max(ATTRIBUTE_MAX_SELECT_CAP)).default({});
