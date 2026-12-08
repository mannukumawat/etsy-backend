import { describe, expect, it } from 'vitest';
import { applySale, effectiveUnitPrice, salePriceFor } from '../sale.pricing.js';

describe('salePriceFor', () => {
  it('rounds to whole cents, half up', () => {
    expect(salePriceFor(10000, 25)).toBe(7500);
    expect(salePriceFor(999, 10)).toBe(899); // 899.1
    expect(salePriceFor(995, 50)).toBe(498); // 497.5 -> 498
    expect(salePriceFor(1, 99)).toBe(1); // never free
    expect(salePriceFor(0, 50)).toBe(0);
  });
});

describe('applySale', () => {
  it('returns the list price untouched with no sale and no manual price', () => {
    expect(applySale(5000, null, null)).toEqual({ price: 5000, salePrice: null, percentOff: null, viaSale: false });
  });

  it('applies the automatic sale', () => {
    expect(applySale(10000, null, { percentOff: 30 })).toEqual({ price: 10000, salePrice: 7000, percentOff: 30, viaSale: true });
  });

  it('keeps a manual sale price when no sale runs', () => {
    expect(applySale(10000, 8000, null)).toEqual({ price: 10000, salePrice: 8000, percentOff: 20, viaSale: false });
  });

  it('stacking rule: the LOWER of manual price and sale price wins', () => {
    expect(applySale(10000, 8000, { percentOff: 30 }).salePrice).toBe(7000); // sale lower
    expect(applySale(10000, 6000, { percentOff: 30 })).toMatchObject({ salePrice: 6000, viaSale: false }); // manual lower
    expect(applySale(10000, 7000, { percentOff: 30 })).toMatchObject({ salePrice: 7000, viaSale: true }); // tie -> sale (countdown shown)
  });

  it('ignores a manual price that is not below the list price', () => {
    expect(applySale(10000, 12000, null).salePrice).toBeNull();
    expect(applySale(10000, 10000, null).salePrice).toBeNull();
  });

  it('reports a whole-number percent off derived from the final price', () => {
    expect(applySale(2951, null, { percentOff: 73 }).percentOff).toBe(73);
    expect(applySale(10000, 6667, null).percentOff).toBe(33);
  });
});

describe('effectiveUnitPrice (what checkout charges)', () => {
  it('equals the storefront salePrice when discounted, else the list price', () => {
    const v = { price: 10000, salePrice: null };
    expect(effectiveUnitPrice(v, { percentOff: 25 })).toBe(7500);
    expect(effectiveUnitPrice(v, null)).toBe(10000);
    expect(effectiveUnitPrice({ price: 10000, salePrice: 9000 }, null)).toBe(9000);
  });
});
