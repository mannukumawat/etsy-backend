import { describe, expect, it } from 'vitest';
import {
  attributeFilterWhere,
  attributeLimit,
  isAttributeApplicable,
  matchValueLabel,
  parseAttributeFilter,
  pruneInapplicable,
  validateProductAttributes,
  type AttributeRuleDef,
} from '../attribute.rules.js';

const def = (over: Partial<AttributeRuleDef> = {}): AttributeRuleDef => ({
  id: 'attr-room', key: 'room', name: 'Room', inputType: 'multi', maxSelect: 2, isActive: true,
  categoryIds: [], valueIds: ['r1', 'r2', 'r3'], ...over,
});

describe('attributeLimit', () => {
  it('single is always 1, multi uses maxSelect (min 1)', () => {
    expect(attributeLimit({ inputType: 'single', maxSelect: 9 })).toBe(1);
    expect(attributeLimit({ inputType: 'multi', maxSelect: 5 })).toBe(5);
    expect(attributeLimit({ inputType: 'multi', maxSelect: null })).toBe(1);
  });
});

describe('isAttributeApplicable (category inheritance)', () => {
  it('applies everywhere when no categories are assigned, but never when inactive', () => {
    expect(isAttributeApplicable({ isActive: true, categoryIds: [] }, ['runner', 'rugs'])).toBe(true);
    expect(isAttributeApplicable({ isActive: false, categoryIds: [] }, ['runner', 'rugs'])).toBe(false);
  });
  it('a sub-category inherits what was assigned to its parent', () => {
    expect(isAttributeApplicable({ isActive: true, categoryIds: ['rugs'] }, ['runner', 'rugs'])).toBe(true);
    expect(isAttributeApplicable({ isActive: true, categoryIds: ['runner'] }, ['runner', 'rugs'])).toBe(true);
    expect(isAttributeApplicable({ isActive: true, categoryIds: ['mats'] }, ['runner', 'rugs'])).toBe(false);
  });
  it('a product without a category only gets global attributes', () => {
    expect(isAttributeApplicable({ isActive: true, categoryIds: ['rugs'] }, [])).toBe(false);
    expect(isAttributeApplicable({ isActive: true, categoryIds: [] }, [])).toBe(true);
  });
});

describe('validateProductAttributes', () => {
  const chain = ['runner', 'rugs'];
  it('accepts valid values and drops empty arrays', () => {
    const { clean, issues } = validateProductAttributes({ 'attr-room': ['r1', 'r2'], 'attr-x': [] }, [def()], chain);
    expect(issues).toEqual([]);
    expect(clean).toEqual({ 'attr-room': ['r1', 'r2'] });
  });
  it('rejects unknown attributes, inapplicable ones, foreign values, duplicates and too many values', () => {
    const defs = [def(), def({ id: 'attr-shape', key: 'shape', name: 'Shape', inputType: 'single', maxSelect: null, valueIds: ['s1', 's2'], categoryIds: ['mats'] })];
    const res = validateProductAttributes(
      { nope: ['x'], 'attr-shape': ['s1'], 'attr-room': ['r1', 'r2', 'r3'] },
      defs,
      chain,
    );
    expect(res.issues.map((i) => i.message)).toEqual(['Unknown attribute.', 'Shape does not apply to this category.', 'Room: choose up to 2 values.']);
    expect(validateProductAttributes({ 'attr-room': ['r1', 'zzz'] }, [def()], chain).issues[0].message).toBe('Room: unknown value.');
    expect(validateProductAttributes({ 'attr-room': ['r1', 'r1'] }, [def()], chain).issues[0].message).toBe('Room: the same value is selected twice.');
  });
  it('single attributes accept exactly one value', () => {
    const shape = def({ id: 'attr-shape', name: 'Shape', inputType: 'single', maxSelect: null, valueIds: ['s1', 's2'] });
    expect(validateProductAttributes({ 'attr-shape': ['s1', 's2'] }, [shape], []).issues[0].message).toBe('Shape: choose one value.');
    expect(validateProductAttributes({ 'attr-shape': ['s2'] }, [shape], []).clean).toEqual({ 'attr-shape': ['s2'] });
  });
  it('rejects values of an inactive attribute', () => {
    expect(validateProductAttributes({ 'attr-room': ['r1'] }, [def({ isActive: false })], chain).issues[0].message).toBe('Room does not apply to this category.');
  });
});

describe('pruneInapplicable', () => {
  it('removes values for attributes that no longer apply after a category change', () => {
    const defs = [
      { id: 'a', isActive: true, categoryIds: ['rugs'] },
      { id: 'b', isActive: true, categoryIds: ['mats'] },
      { id: 'c', isActive: true, categoryIds: [] },
    ];
    expect(pruneInapplicable({ a: ['1'], b: ['2'], c: ['3'] }, defs, ['runner', 'rugs'])).toEqual({ a: ['1'], c: ['3'] });
  });
});

describe('parseAttributeFilter / attributeFilterWhere', () => {
  it('groups values per attribute, ignores malformed pairs and duplicates', () => {
    expect(parseAttributeFilter('attr-shape:v1,attr-shape:v2, attr-room:r1,bad,:x,y:,attr-shape:v1')).toEqual({
      'attr-shape': ['v1', 'v2'],
      'attr-room': ['r1'],
    });
    expect(parseAttributeFilter(undefined)).toEqual({});
  });
  it('builds one AND entry per attribute with OR across its values', () => {
    expect(attributeFilterWhere({ a: ['1', '2'], b: ['3'] })).toEqual([
      { attributeValues: { some: { attributeId: 'a', valueId: { in: ['1', '2'] } } } },
      { attributeValues: { some: { attributeId: 'b', valueId: { in: ['3'] } } } },
    ]);
  });
});

describe('matchValueLabel', () => {
  const d = { valueLabels: [{ id: 'v1', label: 'Living room' }, { id: 'v2', label: 'Kids' }] };
  it('matches case/space-insensitively and returns null for unknown or blank', () => {
    expect(matchValueLabel(d, '  living ROOM ')).toBe('v1');
    expect(matchValueLabel(d, 'garage')).toBeNull();
    expect(matchValueLabel(d, '   ')).toBeNull();
  });
});
