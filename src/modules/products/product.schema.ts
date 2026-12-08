import { MAX_PRODUCT_VIDEOS } from '../media/video.rules.js';
import { z } from 'zod';
import { validateRegionPrices } from '../pricing/regional-price.js';
import { localized, SLUG_RE } from '../../shared/validation/common.schema.js';
import { MAX_STOCK_PER_VARIANT } from '../inventory/inventory.schema.js';
import {
  MAX_PERSONALISATION_OPTIONS,
  MAX_PERSONALISATIONS,
  PERSONALISATION_DEFAULT_MAX_LENGTH,
  PERSONALISATION_INSTRUCTIONS_MAX,
  PERSONALISATION_MAX_TEXT_LENGTH,
  PERSONALISATION_OPTION_MAX,
  PERSONALISATION_TITLE_MAX,
} from '../personalisation/personalisation.rules.js';

import { productAttributesSchema } from '../attributes/attribute.schema.js';

export const SKU_RE = /^[A-Z0-9][A-Z0-9-]{1,39}$/;

/** Non-negative integer minor units. */
const money = z.number().int('Use whole minor units.').min(0, 'Cannot be negative.');
const optionalMoney = z.number().int().positive('Must be above zero, or null.').nullable().default(null);
const measure = z.number().min(0, 'Cannot be negative.').nullable().default(null);

export const productInputSchema = z
  .object({
    slug: z.string().trim().regex(SLUG_RE, 'Use lowercase letters, numbers and single hyphens.'),
    status: z.enum(['draft', 'active', 'archived']).default('draft'),
    name: localized(140, true),
    shortDescription: localized(300),
    description: localized(5000),
    categoryId: z.string().min(1, 'Choose a category.').optional().nullable(),
    navLinkId: z.string().nullable().optional(),
    /** M-P1: optional collection assignment (a collections router exists, but products
     *  could not be assigned to one). */
    collectionId: z.string().nullable().optional(),
    /** M-P1: optional barcode (EAN/UPC) for stock-taking. */
    barcode: z.string().trim().max(64).nullable().default(null),
    /** M-P1: internal cost price in USD minor units. Admin-only — the storefront
     *  mapper never returns it. */
    costPrice: z.number().int().min(0, 'Cost price cannot be negative.').nullable().default(null),
    tags: z.array(z.string().trim().min(1).max(30)).max(20).default([]),
    basePrice: money,
    baseSalePrice: optionalMoney,
    images: z
      .array(z.object({ mediaId: z.string().min(1), alt: localized(200) }))
      .max(20)
      .default([]),
    /** Up to 2 videos. `position` = slot in the combined gallery order (photos + videos); `posterMediaId` an optional still frame. */
    videos: z
      .array(z.object({ mediaId: z.string().min(1), position: z.number().int().min(0).max(100).default(0), posterMediaId: z.string().nullable().default(null) }))
      .max(MAX_PRODUCT_VIDEOS, `A product can have at most ${MAX_PRODUCT_VIDEOS} videos.`)
      .default([]),
    options: z
      .array(
        z.object({
          id: z.string().min(1),
          name: localized(40, true),
          type: z.enum(['swatch', 'button']).default('button'),
          values: z
            .array(
              z.object({
                id: z.string().min(1),
                label: localized(40, true),
                swatch: z
                  .string()
                  .regex(/^#[0-9a-fA-F]{6}$/, 'Use a hex colour like #C04A17.')
                  .nullable()
                  .default(null),
              }),
            )
            .min(1, 'Add at least one value.')
            .max(70, 'A variation can have at most 70 options.'),
        }),
      )
      .max(3, 'Use at most 3 options.')
      .default([]),
    /** One shared stock pool for the whole product; every variant sells from it. */
    // Omitted on an update = keep the current stock (the editor only sends it when the owner changed it).
    stock: z.number().int('Whole numbers only.').min(0, 'Stock cannot be negative.').max(MAX_STOCK_PER_VARIANT).optional(),
    /** The stock the editor loaded; when given, the change applies only if stock still equals it (no stale overwrite). */
    stockExpected: z.number().int().min(0).optional(),
    variants: z
      .array(
        z.object({
          id: z.string().min(1),
          sku: z.string().trim().transform((s) => s.toUpperCase()).pipe(z.string().regex(SKU_RE, 'SKU: 2–40 characters, A–Z, 0–9 and hyphens.')),
          options: z.record(z.string()).default({}),
          price: money,
          salePrice: optionalMoney,
          imageIds: z.array(z.string()).default([]),
          isVisible: z.boolean().default(true),
          /** Per-region USD price overrides ({ IN: 120000, ROW: 150000 }); only used when `regionalPricingEnabled`. */
          regionPrices: z.record(z.string(), z.number()).default({}),
        }),
      )
      .min(1, 'At least one variant is required.')
      .max(250, 'A product can have at most 250 variants. Reduce the number of option values.'),
    personalisations: z
      .array(
        z.object({
          id: z.string().min(1),
          title: z.string().trim().min(1, 'Give your personalisation field a title.').max(PERSONALISATION_TITLE_MAX, `At most ${PERSONALISATION_TITLE_MAX} characters.`),
          type: z.enum(['text', 'list']).default('text'),
          required: z.boolean().default(false),
          maxLength: z.number().int('Whole numbers only.').min(1).max(PERSONALISATION_MAX_TEXT_LENGTH).default(PERSONALISATION_DEFAULT_MAX_LENGTH),
          instructions: z.string().trim().max(PERSONALISATION_INSTRUCTIONS_MAX).default(''),
          options: z
            .array(z.object({ id: z.string().min(1), label: z.string().trim().min(1, 'Option cannot be empty.').max(PERSONALISATION_OPTION_MAX) }))
            .max(MAX_PERSONALISATION_OPTIONS, `At most ${MAX_PERSONALISATION_OPTIONS} options.`)
            .default([]),
        }),
      )
      .max(MAX_PERSONALISATIONS, `Use at most ${MAX_PERSONALISATIONS} personalisation fields.`)
      .default([]),
    weight: z.object({ value: measure, unit: z.enum(['g', 'kg']).default('g') }).default({ value: null, unit: 'g' }),
    dimensions: z
      .object({ length: measure, width: measure, height: measure, unit: z.enum(['cm', 'in']).default('cm') })
      .default({ length: null, width: null, height: null, unit: 'cm' }),
    specs: z.array(z.object({ id: z.string().min(1), label: localized(40, true), value: localized(80, true) })).max(30).default([]),
    materials: localized(500),
    care: localized(1000),
    /** Structured attributes `{ attributeId: valueId[] }` (validated against the category in the service). */
    attributes: productAttributesSchema,
    /** Return/exchange policy (null = the default policy). */
    returnPolicyId: z.string().trim().min(1).nullable().optional(),
    /** Processing profile (null = the default profile). */
    processingProfileId: z.string().trim().min(1).nullable().optional(),
    /** Delivery profile (null = the default profile). */
    shippingProfileId: z.string().trim().min(1).nullable().optional(),
    /** Domestic and global pricing: per-variant region price overrides apply. */
    regionalPricingEnabled: z.boolean().default(false),
    /** Sold-out product page offers 'notify me when it's back' / signed-in buyers may send price offers. */
    allowRestockRequests: z.boolean().default(false),
    allowOffers: z.boolean().default(false),
    isFeatured: z.boolean().default(false),
    isBestseller: z.boolean().default(false),
    isNew: z.boolean().default(false),
    displayOrder: z.number().int().min(0).max(100000).default(100),
    seo: z.object({ title: localized(70), description: localized(160) }).default({ title: { en: '', hi: '' }, description: { en: '', hi: '' } }),
  })
  .superRefine((p, ctx) => {
    const add = (path: (string | number)[], message: string) => ctx.addIssue({ code: z.ZodIssueCode.custom, path, message });

    if (p.baseSalePrice !== null && p.baseSalePrice >= p.basePrice) add(['baseSalePrice'], 'Sale price must be lower than the base price.');

    // Regional prices: valid region keys (country code or ROW) and positive whole prices.
    if (p.regionalPricingEnabled) {
      p.variants.forEach((v, vi) => {
        const problem = validateRegionPrices(v.regionPrices);
        if (problem) add(['variants', vi, 'regionPrices'], problem);
      });
    }

    // Images referenced by variants must belong to the product.
    const imageIds = new Set(p.images.map((i) => i.mediaId));
    if (imageIds.size !== p.images.length) add(['images'], 'The same image is added twice.');
    if (new Set(p.videos.map((v) => v.mediaId)).size !== p.videos.length) add(['videos'], 'The same video is added twice.');

    // Option/value ids must be unique and variants must match a real combination.
    const optionIds = new Set<string>();
    for (const [oi, o] of p.options.entries()) {
      if (optionIds.has(o.id)) add(['options', oi, 'id'], 'Duplicate option id.');
      optionIds.add(o.id);
      const valueIds = new Set<string>();
      const labels = new Set<string>();
      for (const [vi, v] of o.values.entries()) {
        if (valueIds.has(v.id)) add(['options', oi, 'values', vi, 'id'], 'Duplicate value id.');
        valueIds.add(v.id);
        const label = v.label.en.trim().toLowerCase();
        if (labels.has(label)) add(['options', oi, 'values', vi, 'label', 'en'], 'Duplicate value in this option.');
        labels.add(label);
      }
    }

    // Personalisation: unique ids, a list field needs at least one (unique) option.
    const personalisationIds = new Set<string>();
    for (const [pi, f] of p.personalisations.entries()) {
      if (personalisationIds.has(f.id)) add(['personalisations', pi, 'id'], 'Duplicate personalisation id.');
      personalisationIds.add(f.id);
      if (f.type === 'list') {
        if (f.options.length === 0) add(['personalisations', pi, 'options'], 'Add at least one option to a list field.');
        const labels = new Set<string>();
        for (const [oi, o] of f.options.entries()) {
          const label = o.label.trim().toLowerCase();
          if (labels.has(label)) add(['personalisations', pi, 'options', oi, 'label'], 'Duplicate option in this field.');
          labels.add(label);
        }
      }
    }

    const expected = p.options.reduce<number>((n, o) => n * o.values.length, 1);
    const seenSkus = new Set<string>();
    const seenCombos = new Set<string>();
    for (const [i, v] of p.variants.entries()) {
      if (seenSkus.has(v.sku)) add(['variants', i, 'sku'], 'SKU is used twice in this product.');
      seenSkus.add(v.sku);

      if (v.salePrice !== null && v.salePrice >= v.price) add(['variants', i, 'salePrice'], 'Sale price must be lower than the price.');
      if (v.imageIds.some((id) => !imageIds.has(id))) add(['variants', i, 'imageIds'], 'Variant images must be chosen from the product images.');

      const combo = p.options.map((o) => v.options[o.id] ?? '').join('|');
      if (p.options.length) {
        for (const o of p.options) {
          const chosen = v.options[o.id];
          if (!chosen || !o.values.some((x) => x.id === chosen)) add(['variants', i, 'options'], `Variant does not have a valid ${o.name.en || 'option'} value.`);
        }
        if (seenCombos.has(combo)) add(['variants', i], 'Duplicate variant combination.');
        seenCombos.add(combo);
      }

      if (p.status === 'active' && v.price <= 0) add(['variants', i, 'price'], 'Active products need a price above zero.');
    }
    if (p.options.length && p.variants.length !== expected) {
      add(['variants'], `Expected ${expected} variants for the chosen options, got ${p.variants.length}.`);
    }

    // Extra requirements to be publicly visible.
    if (p.status === 'active') {
      if (!p.images.length) add(['images'], 'Add at least one image before activating.');
      if (!p.shortDescription.en.trim()) add(['shortDescription', 'en'], 'Short description is required to activate.');
      if (!p.description.en.trim()) add(['description', 'en'], 'Description is required to activate.');
      if (p.basePrice <= 0) add(['basePrice'], 'Active products need a price above zero.');
    }
  });

export const statusSchema = z.object({ status: z.enum(['draft', 'active', 'archived']) });
