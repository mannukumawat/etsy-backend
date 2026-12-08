import { describe, expect, it } from 'vitest';
import { applySale } from '../../sales/sale.pricing.js';
import { ROW_REGION, normalizeRegionKey, regionalListPrice, validateRegionPrices } from '../regional-price.js';

const prices = [
  { regionKey: 'IN', price: 1000 },
  { regionKey: 'US', price: 2500 },
  { regionKey: ROW_REGION, price: 3000 },
];

describe('regionalListPrice', () => {
  it('uses the base price when regional pricing is off, even if overrides exist', () => {
    expect(regionalListPrice(2000, prices, false, 'IN')).toBe(2000);
  });
  it('uses the base price when there are no overrides', () => {
    expect(regionalListPrice(2000, [], true, 'IN')).toBe(2000);
    expect(regionalListPrice(2000, undefined, true, 'IN')).toBe(2000);
  });
  it('prefers the country override, case-insensitively', () => {
    expect(regionalListPrice(2000, prices, true, 'IN')).toBe(1000);
    expect(regionalListPrice(2000, prices, true, 'us')).toBe(2500);
  });
  it('falls back to ROW for other or unknown countries', () => {
    expect(regionalListPrice(2000, prices, true, 'FR')).toBe(3000);
    expect(regionalListPrice(2000, prices, true, undefined)).toBe(3000);
  });
  it('falls back to the base price when there is no ROW override either', () => {
    expect(regionalListPrice(2000, [{ regionKey: 'IN', price: 1000 }], true, 'FR')).toBe(2000);
  });
});

describe('stacking with sales', () => {
  it('a sale percentage applies to the regional price, not the base price', () => {
    const list = regionalListPrice(2000, prices, true, 'IN'); // 1000
    const applied = applySale(list, null, { percentOff: 20 });
    expect(applied.price).toBe(1000);
    expect(applied.salePrice).toBe(800);
  });
});

describe('region keys', () => {
  it('normalises and validates keys', () => {
    expect(normalizeRegionKey(' in ')).toBe('IN');
    expect(normalizeRegionKey('row')).toBe('ROW');
    expect(normalizeRegionKey('USA')).toBeNull();
    expect(normalizeRegionKey('')).toBeNull();
  });
  it('rejects bad keys and non-positive prices', () => {
    expect(validateRegionPrices({ IN: 100, ROW: 200 })).toBeNull();
    expect(validateRegionPrices({ XYZ: 100 })).toMatch(/not a valid region/);
    expect(validateRegionPrices({ IN: 0 })).toMatch(/above zero/);
    expect(validateRegionPrices({ IN: 1.5 })).toMatch(/above zero/);
  });
});
