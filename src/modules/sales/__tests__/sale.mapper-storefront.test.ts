import { describe, expect, it } from 'vitest';
import { EMPTY_CATALOG_CONTEXT, type CatalogContext } from '../../products/catalog-context.js';
import { toStorefrontProduct } from '../../products/product.mapper.js';
import { productRow } from '../../products/__tests__/product.fixtures.js';
import { effectiveUnitPrice } from '../sale.pricing.js';
import { buildSaleResolver } from '../sale.service.js';

const ends = new Date('2026-12-20T00:00:00Z');
const ctx = (percentOff: number, lowStockThreshold = 5): CatalogContext => ({
  sales: buildSaleResolver([{ id: 's', percentOff, endsAt: ends, scope: 'all', countryScope: 'everywhere', productIds: new Set() }]),
  lowStockThreshold,
  defaults: EMPTY_CATALOG_CONTEXT.defaults,
});

describe('storefront product with a live sale', () => {
  const row = productRow({ stock: 3 });

  it('shows the sale price, % off and countdown end; the list price is unchanged', () => {
    const p = toStorefrontProduct(row, undefined, ctx(25));
    const first = row.variants[0];
    expect(p.variants[0].price).toBe(first.price);
    expect(p.variants[0].salePrice).toBe(Math.round(first.price * 0.75));
    expect(p.percentOff).toBe(25);
    expect(p.saleEndsAt).toBe(ends.toISOString());
  });

  it('CHECKOUT PARITY: the storefront sale price is exactly what checkout charges per unit', () => {
    const p = toStorefrontProduct(row, undefined, ctx(37));
    for (const sv of p.variants) {
      const src = row.variants.find((v) => v.id === sv.id)!;
      expect(sv.salePrice ?? sv.price).toBe(effectiveUnitPrice(src, { percentOff: 37 }));
    }
  });

  it('without a sale nothing changes (no percentOff / saleEndsAt)', () => {
    const p = toStorefrontProduct(row, undefined, { ...EMPTY_CATALOG_CONTEXT, lowStockThreshold: 0 });
    expect(p.percentOff).toBeUndefined();
    expect(p.saleEndsAt).toBeUndefined();
  });

  it("'Only N left': stockLeft only when 0 < stock <= threshold", () => {
    expect(toStorefrontProduct(productRow({ stock: 3 }), undefined, ctx(10, 5)).stockLeft).toBe(3);
    expect(toStorefrontProduct(productRow({ stock: 5 }), undefined, ctx(10, 5)).stockLeft).toBe(5);
    expect(toStorefrontProduct(productRow({ stock: 6 }), undefined, ctx(10, 5)).stockLeft).toBeUndefined();
    expect(toStorefrontProduct(productRow({ stock: 0 }), undefined, ctx(10, 5)).stockLeft).toBeUndefined();
  });
});
