import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/database/prisma.js', () => ({ prisma: {}, assertDatabaseReachable: vi.fn() }));

import { toAdminProduct, toStorefrontProduct } from '../product.mapper.js';
import { EMPTY_CATALOG_CONTEXT, type CatalogContext } from '../catalog-context.js';
import { productRow } from './product.fixtures.js';

const ctx = (over: Partial<CatalogContext['defaults']> = {}): CatalogContext => ({
  ...EMPTY_CATALOG_CONTEXT,
  defaults: { returnPolicy: { returnsAccepted: true, exchangesAccepted: false, windowDays: 14 }, processing: { kind: 'ready_to_dispatch', minDays: 1, maxDays: 2, unit: 'days' }, ...over },
});

describe('product DTOs read returns/exchanges and processing time through the policy and profile', () => {
  it("storefront: the product's own policy wins and exposes the legacy flags", () => {
    const p = toStorefrontProduct(productRow({ returnPolicy: { returnsAccepted: false, exchangesAccepted: true, windowDays: 7 } }) as never, undefined, ctx());
    expect(p).toMatchObject({ returnsAllowed: false, exchangeAllowed: true, returnDays: 7 });
  });

  it('storefront: a product without a policy gets the default policy', () => {
    const p = toStorefrontProduct(productRow({ returnPolicy: null }) as never, undefined, ctx());
    expect(p).toMatchObject({ returnsAllowed: true, exchangeAllowed: false, returnDays: 14 });
  });

  it('storefront: processing is in calendar days (weeks x 7) from the product profile, else the default', () => {
    const own = toStorefrontProduct(productRow({ processingProfile: { kind: 'made_to_order', minDays: 1, maxDays: 2, unit: 'weeks' } }) as never, undefined, ctx());
    expect(own.processing).toEqual({ kind: 'made_to_order', minDays: 7, maxDays: 14 });
    const fallback = toStorefrontProduct(productRow({ processingProfile: null }) as never, undefined, ctx());
    expect(fallback.processing).toEqual({ kind: 'ready_to_dispatch', minDays: 1, maxDays: 2 });
    const none = toStorefrontProduct(productRow({ processingProfile: null }) as never, undefined, ctx({ processing: null }));
    expect(none).not.toHaveProperty('processing');
  });

  it('admin: exposes the ids and derived flags', () => {
    const a = toAdminProduct(productRow({ returnPolicyId: 'rp1', processingProfileId: 'pp1', returnPolicy: { returnsAccepted: true, exchangesAccepted: true, windowDays: 45 } }) as never);
    expect(a).toMatchObject({ returnPolicyId: 'rp1', processingProfileId: 'pp1', returnsAllowed: true, exchangeAllowed: true, returnDays: 45 });
  });
});
