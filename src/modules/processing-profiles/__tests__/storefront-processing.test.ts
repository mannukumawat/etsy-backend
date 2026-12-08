import { describe, expect, it } from 'vitest';
import { EMPTY_CATALOG_CONTEXT, type CatalogContext } from '../../products/catalog-context.js';
import { toStorefrontProduct } from '../../products/product.mapper.js';
import { productRow } from '../../products/__tests__/product.fixtures.js';

const ctx = (over: Partial<CatalogContext['defaults']> = {}): CatalogContext => ({
  ...EMPTY_CATALOG_CONTEXT,
  defaults: { ...EMPTY_CATALOG_CONTEXT.defaults, ...over },
});

describe('storefront product: processing time and return policy (Phase 5)', () => {
  it("uses the product's own processing profile, weeks converted to calendar days", () => {
    const row = productRow({ processingProfile: { kind: 'made_to_order', minDays: 1, maxDays: 2, unit: 'weeks' }, processingProfileId: 'pp' });
    const p = toStorefrontProduct(row, undefined, ctx({ processing: { kind: 'ready_to_dispatch', minDays: 1, maxDays: 2, unit: 'days' } }));
    expect(p.processing).toEqual({ kind: 'made_to_order', minDays: 7, maxDays: 14 });
  });

  it('falls back to the store default profile when the product has none', () => {
    const row = productRow({ processingProfile: null, processingProfileId: null });
    const p = toStorefrontProduct(row, undefined, ctx({ processing: { kind: 'ready_to_dispatch', minDays: 1, maxDays: 3, unit: 'days' } }));
    expect(p.processing).toEqual({ kind: 'ready_to_dispatch', minDays: 1, maxDays: 3 });
  });

  it('omits processing when neither the product nor the store has a profile', () => {
    const row = productRow({ processingProfile: null, processingProfileId: null });
    expect(toStorefrontProduct(row, undefined, ctx()).processing).toBeUndefined();
  });

  it("derives returnsAllowed / exchangeAllowed / returnDays from the product's policy", () => {
    const row = productRow({ returnPolicy: { returnsAccepted: true, exchangesAccepted: false, windowDays: 14 }, returnPolicyId: 'rp' });
    const p = toStorefrontProduct(row, undefined, ctx());
    expect([p.returnsAllowed, p.exchangeAllowed, p.returnDays]).toEqual([true, false, 14]);
  });

  it('uses the default policy when the product has none', () => {
    const row = productRow({ returnPolicy: null, returnPolicyId: null });
    const p = toStorefrontProduct(row, undefined, ctx({ returnPolicy: { returnsAccepted: false, exchangesAccepted: false, windowDays: 7 } }));
    expect([p.returnsAllowed, p.exchangeAllowed, p.returnDays]).toEqual([false, false, 7]);
  });
});
