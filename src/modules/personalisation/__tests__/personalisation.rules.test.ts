import { describe, expect, it } from 'vitest';
import { productInputSchema } from '../../products/product.schema.js';
import { validProductBody } from '../../products/__tests__/product.fixtures.js';
import { checkoutLineSchema } from '../../checkout/checkout.schema.js';
import {
  MAX_PERSONALISATIONS,
  assertPersonalisation,
  personalisationKey,
  validatePersonalisation,
  type PersonalisationFieldDef,
} from '../personalisation.rules.js';

const text: PersonalisationFieldDef = { id: 'f-text', title: 'Custom size', type: 'text', required: false, maxLength: 10, options: [] };
const required: PersonalisationFieldDef = { id: 'f-req', title: 'Name', type: 'text', required: true, maxLength: 256, options: [] };
const list: PersonalisationFieldDef = {
  id: 'f-list', title: 'Colour', type: 'list', required: true, maxLength: 256,
  options: [{ id: 'o1', label: 'Red' }, { id: 'o2', label: 'Blue' }],
};

describe('validatePersonalisation', () => {
  it('returns entries with a title snapshot, trimmed, and drops blank optional fields', () => {
    const { entries, issues } = validatePersonalisation([text, required], { 'f-text': '   ', 'f-req': '  Asha  ' });
    expect(issues).toEqual([]);
    expect(entries).toEqual([{ personalisationId: 'f-req', title: 'Name', value: 'Asha' }]);
  });

  it('rejects a missing required field (also when only whitespace)', () => {
    expect(validatePersonalisation([required], {}).issues).toEqual([{ fieldId: 'f-req', message: 'Name is required.' }]);
    expect(validatePersonalisation([required], { 'f-req': '   ' }).issues).toHaveLength(1);
    expect(validatePersonalisation([required], undefined).issues).toHaveLength(1);
  });

  it('rejects text longer than the field max length (after trimming)', () => {
    expect(validatePersonalisation([text], { 'f-text': 'x'.repeat(10) }).issues).toEqual([]);
    expect(validatePersonalisation([text], { 'f-text': 'x'.repeat(11) }).issues).toEqual([
      { fieldId: 'f-text', message: 'Custom size can have at most 10 characters.' },
    ]);
  });

  it('list fields accept an option id or label and store the label; anything else is rejected', () => {
    expect(validatePersonalisation([list], { 'f-list': 'o2' }).entries).toEqual([{ personalisationId: 'f-list', title: 'Colour', value: 'Blue' }]);
    expect(validatePersonalisation([list], { 'f-list': 'Red' }).entries[0].value).toBe('Red');
    expect(validatePersonalisation([list], { 'f-list': 'Green' }).issues).toEqual([
      { fieldId: 'f-list', message: 'Choose one of the available options for Colour.' },
    ]);
  });

  it('rejects field ids the product does not have', () => {
    const { issues } = validatePersonalisation([text], { 'f-text': 'ok', ghost: 'x' });
    expect(issues).toEqual([{ fieldId: 'ghost', message: 'This personalisation field does not exist.' }]);
  });

  it('strips control characters but keeps newlines', () => {
    const { entries } = validatePersonalisation([required], { 'f-req': 'a\u0000b\u0007c\nd' });
    expect(entries[0].value).toBe('abc\nd');
  });

  it('a product without fields accepts only an empty payload', () => {
    expect(validatePersonalisation([], {}).issues).toEqual([]);
    expect(validatePersonalisation([], { x: 'y' }).issues).toHaveLength(1);
  });
});

describe('assertPersonalisation', () => {
  it('throws a 400 whose issue paths point at the cart line and field', () => {
    try {
      assertPersonalisation(2, [required, list], { 'f-list': 'Green' });
      throw new Error('expected to throw');
    } catch (e) {
      const err = e as { status?: number; issues?: Array<{ path: string; message: string }> };
      expect(err.status).toBe(400);
      expect(err.issues?.map((i) => i.path)).toEqual(['lines.2.personalisation.f-req', 'lines.2.personalisation.f-list']);
    }
  });

  it('returns the entries when valid', () => {
    expect(assertPersonalisation(0, [required], { 'f-req': 'Asha' })).toHaveLength(1);
  });
});

describe('personalisationKey (cart line identity)', () => {
  it('is order-independent, trims, and ignores blank values', () => {
    expect(personalisationKey({ b: ' 2 ', a: '1' })).toBe(personalisationKey({ a: '1', b: '2', c: '  ' }));
    expect(personalisationKey({ a: '1' })).not.toBe(personalisationKey({ a: '2' }));
    expect(personalisationKey(undefined)).toBe(personalisationKey({}));
  });
});

describe('checkoutLineSchema personalisation bounds', () => {
  const line = { productId: 'p', variantId: 'v', quantity: 1 };
  it('accepts no personalisation and a small payload', () => {
    expect(checkoutLineSchema.safeParse(line).success).toBe(true);
    expect(checkoutLineSchema.safeParse({ ...line, personalisation: { a: 'x' } }).success).toBe(true);
  });
  it('rejects more than the maximum fields and oversized values', () => {
    const many = Object.fromEntries(Array.from({ length: MAX_PERSONALISATIONS + 1 }, (_, i) => [`f${i}`, 'x']));
    expect(checkoutLineSchema.safeParse({ ...line, personalisation: many }).success).toBe(false);
    expect(checkoutLineSchema.safeParse({ ...line, personalisation: { a: 'x'.repeat(1001) } }).success).toBe(false);
  });
});

describe('productInputSchema personalisations', () => {
  const field = (n: number) => ({ id: `f${n}`, title: `Field ${n}`, type: 'text' as const, required: false, maxLength: 256, instructions: '', options: [] });
  const parse = (personalisations: unknown) => productInputSchema.safeParse({ ...validProductBody(), personalisations });
  const paths = (r: ReturnType<typeof parse>) => (r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));

  it('defaults to no fields', () => {
    const r = productInputSchema.safeParse(validProductBody());
    expect(r.success && r.data.personalisations).toEqual([]);
  });

  it('allows up to 5 fields, not 6', () => {
    expect(parse([1, 2, 3, 4, 5].map(field)).success).toBe(true);
    expect(paths(parse([1, 2, 3, 4, 5, 6].map(field)))).toContain('personalisations: Use at most 5 personalisation fields.');
  });

  it('requires a title of at most 45 characters', () => {
    expect(paths(parse([{ ...field(1), title: '  ' }]))).toContain('personalisations.0.title: Give your personalisation field a title.');
    expect(parse([{ ...field(1), title: 'x'.repeat(45) }]).success).toBe(true);
    expect(parse([{ ...field(1), title: 'x'.repeat(46) }]).success).toBe(false);
  });

  it('a list field needs 1..30 unique options', () => {
    const listField = (options: Array<{ id: string; label: string }>) => ({ ...field(1), type: 'list' as const, options });
    expect(paths(parse([listField([])]))).toContain('personalisations.0.options: Add at least one option to a list field.');
    const thirty = Array.from({ length: 30 }, (_, i) => ({ id: `o${i}`, label: `Opt ${i}` }));
    expect(parse([listField(thirty)]).success).toBe(true);
    expect(parse([listField([...thirty, { id: 'o30', label: 'Opt 30' }])]).success).toBe(false);
    expect(paths(parse([listField([{ id: 'a', label: 'Red' }, { id: 'b', label: ' red ' }])]))).toContain('personalisations.0.options.1.label: Duplicate option in this field.');
  });

  it('rejects duplicate field ids and a text max length above the cap', () => {
    expect(paths(parse([field(1), field(1)]))).toContain('personalisations.1.id: Duplicate personalisation id.');
    expect(parse([{ ...field(1), maxLength: 1001 }]).success).toBe(false);
  });
});
