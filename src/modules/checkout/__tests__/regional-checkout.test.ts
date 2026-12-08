import { beforeEach, describe, expect, it, vi } from 'vitest';

// Checkout prices a line with the REGIONAL list price for the shipping country (then the live sale on top) and
// quotes shipping per delivery profile (sum of groups). Prisma is mocked: no database, no gateway.

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return {
    prisma: {
      currencyConfig: { findMany: vi.fn() },
      shippingSettings: { findUniqueOrThrow: vi.fn() },
      shippingProfile: { findFirst: vi.fn() },
      taxSettings: { findUniqueOrThrow: vi.fn() },
      storeSettings: { findUnique: vi.fn() },
      currencySettings: { findUnique: vi.fn() },
      productVariant: { findMany: vi.fn() },
      stockHold: { groupBy: vi.fn().mockResolvedValue([]) },
      sale: { findMany: vi.fn().mockResolvedValue([]) },
      processingProfile: { findFirst: vi.fn().mockResolvedValue(null) },
      coupon: { findUnique: vi.fn() },
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { computePreview } from '../checkout.service.js';

const zone = (profileId: string, rate: number, over: Record<string, unknown> = {}) => ({
  id: `z-${profileId}`, profileId, nameEn: 'World', countries: JSON.stringify(['US', 'IN', 'FR']),
  standardEnabled: true, standardRate: rate, standardMinDays: 3, standardMaxDays: 6,
  expressEnabled: false, expressRate: 0, expressMinDays: 1, expressMaxDays: 3, position: 0, ...over,
});

const variant = (id: string, productId: string, over: { regional?: boolean; shippingProfileId?: string | null; regionPrices?: Array<{ regionKey: string; price: number }> } = {}) => ({
  id, productId, sku: `SKU-${id}`, options: '{}', price: 2000, salePrice: null, isVisible: true,
  regionPrices: over.regionPrices ?? [{ regionKey: 'IN', price: 1000 }, { regionKey: 'ROW', price: 3000 }],
  product: {
    id: productId, slug: productId, nameEn: productId, nameHi: '', categoryId: null, status: 'active', stock: 50, category: null,
    regionalPricingEnabled: over.regional ?? true, shippingProfileId: over.shippingProfileId ?? null,
    images: [], options: [], personalisations: [],
  },
});

const preview = (lines: Array<{ productId: string; variantId: string; quantity: number }>, country = 'US') =>
  computePreview({ lines, currency: 'USD', country, shippingMethodId: 'standard' }, 'guest:a@b.c');

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.currencyConfig.findMany.mockResolvedValue([{ code: 'USD', enabled: true, rate: 1, autoRate: false, fractionDigits: 2, roundingIncrement: 1 }]);
  mocks.prisma.shippingSettings.findUniqueOrThrow.mockResolvedValue({ zones: [zone('def', 500)], freeShippingThreshold: null });
  mocks.prisma.shippingProfile.findFirst.mockResolvedValue({ id: 'def' });
  mocks.prisma.taxSettings.findUniqueOrThrow.mockResolvedValue({ rules: [], defaultRate: 0, pricesIncludeTax: false });
  mocks.prisma.storeSettings.findUnique.mockResolvedValue({ maxQtyPerLine: 10, handlingMinDays: 1, handlingMaxDays: 2 });
  mocks.prisma.currencySettings.findUnique.mockResolvedValue({ ratesUpdatedAt: new Date() });
  mocks.prisma.stockHold.groupBy.mockResolvedValue([]);
  mocks.prisma.sale.findMany.mockResolvedValue([]);
});

describe('regional pricing at checkout', () => {
  it('uses the buyer country override, then ROW, then the base price', async () => {
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1')]);
    const line = [{ productId: 'p1', variantId: 'v1', quantity: 1 }];
    expect((await preview(line, 'IN')).resolved[0].unitPriceConverted).toBe(1000);
    expect((await preview(line, 'FR')).resolved[0].unitPriceConverted).toBe(3000); // ROW
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1', { regionPrices: [{ regionKey: 'IN', price: 1000 }] })]);
    expect((await preview(line, 'FR')).resolved[0].unitPriceConverted).toBe(2000); // no ROW -> base
  });

  it('ignores overrides when regional pricing is off for the product', async () => {
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1', { regional: false })]);
    const r = await preview([{ productId: 'p1', variantId: 'v1', quantity: 1 }], 'IN');
    expect(r.resolved[0].unitPriceConverted).toBe(2000);
  });

  it('applies a live sale percentage on top of the regional price', async () => {
    mocks.prisma.sale.findMany.mockResolvedValue([{ id: 's1', percentOff: 20, countryScope: 'everywhere', scope: 'all', startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() + 3600_000), isActive: true, products: [] }]);
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1')]);
    const r = await preview([{ productId: 'p1', variantId: 'v1', quantity: 2 }], 'IN');
    expect(r.resolved[0].unitPriceConverted).toBe(800); // 1000 regional - 20%
    expect(r.totals.subtotal).toBe(1600);
  });
});

describe('delivery profiles at checkout', () => {
  it('a cart from one profile pays that profile quote (default profile = old behaviour)', async () => {
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1')]);
    const r = await preview([{ productId: 'p1', variantId: 'v1', quantity: 1 }]);
    expect(r.quote?.amount).toBe(500);
  });

  it('lines from two profiles pay the SUM of both profile quotes, with the slowest window', async () => {
    mocks.prisma.shippingSettings.findUniqueOrThrow.mockResolvedValue({ zones: [zone('def', 500), zone('heavy', 900, { standardMinDays: 5, standardMaxDays: 9 })], freeShippingThreshold: null });
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1'), variant('v2', 'p2', { shippingProfileId: 'heavy' })]);
    const r = await preview([{ productId: 'p1', variantId: 'v1', quantity: 1 }, { productId: 'p2', variantId: 'v2', quantity: 1 }]);
    expect(r.quote).toMatchObject({ amount: 1400, minDays: 5, maxDays: 9 });
    expect(r.totals.shipping).toBe(1400);
  });

  it('two lines on the SAME profile are quoted once (not per line)', async () => {
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1', { shippingProfileId: 'def' }), variant('v2', 'p2')]);
    const r = await preview([{ productId: 'p1', variantId: 'v1', quantity: 1 }, { productId: 'p2', variantId: 'v2', quantity: 1 }]);
    expect(r.quote?.amount).toBe(500);
  });

  it('is unsupported when one profile has no zone for the destination', async () => {
    mocks.prisma.shippingSettings.findUniqueOrThrow.mockResolvedValue({ zones: [zone('def', 500), zone('heavy', 900, { countries: JSON.stringify(['FR']) })], freeShippingThreshold: null });
    mocks.prisma.productVariant.findMany.mockResolvedValue([variant('v1', 'p1'), variant('v2', 'p2', { shippingProfileId: 'heavy' })]);
    const r = await preview([{ productId: 'p1', variantId: 'v1', quantity: 1 }, { productId: 'p2', variantId: 'v2', quantity: 1 }], 'US');
    expect(r.quote).toBeNull();
    expect(r.quotes).toEqual([]);
  });
});
