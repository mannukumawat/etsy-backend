import { beforeEach, describe, expect, it, vi } from 'vitest';

// Checkout enforces a product's personalisation fields server-side (required, max length, list options,
// unknown fields) while resolving cart lines, and hands the validated snapshot on to the order line.
// Prisma is mocked: no database, no gateway.

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return {
    prisma: {
      currencyConfig: { findMany: vi.fn() },
      shippingSettings: { findUniqueOrThrow: vi.fn() },
      taxSettings: { findUniqueOrThrow: vi.fn() },
      storeSettings: { findUnique: vi.fn() },
      currencySettings: { findUnique: vi.fn() },
      productVariant: { findMany: vi.fn() },
      stockHold: { groupBy: vi.fn().mockResolvedValue([]) },
      sale: { findMany: vi.fn().mockResolvedValue([]) },
      processingProfile: { findFirst: vi.fn().mockResolvedValue(null) },
      shippingProfile: { findFirst: vi.fn().mockResolvedValue(null) },
      coupon: { findUnique: vi.fn() },
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { computePreview } from '../checkout.service.js';
import { orderLinePersonalisationCreate } from '../../personalisation/personalisation.rules.js';
import { toAdminOrder, toStorefrontOrder, type OrderRow } from '../../orders/order.mapper.js';

const variantRow = (personalisations: unknown[]) => ({
  id: 'v1', productId: 'p1', sku: 'SKU-1', options: '{}', price: 2000, salePrice: null, isVisible: true,
  product: {
    id: 'p1', slug: 'rug', nameEn: 'Rug', nameHi: '', categoryId: null, status: 'active', stock: 10, category: null,
    images: [], options: [], personalisations,
  },
});
const textField = { id: 'p1__pers__size', title: 'Custom size', type: 'text', required: true, maxLength: 20, options: [] };
const listField = { id: 'p1__pers__col', title: 'Colour', type: 'list', required: false, maxLength: 256, options: [{ id: 'o1', label: 'Red' }, { id: 'o2', label: 'Blue' }] };

const preview = (personalisation?: Record<string, string>) =>
  computePreview(
    { lines: [{ productId: 'p1', variantId: 'v1', quantity: 2, personalisation }], currency: 'USD', country: 'US', shippingMethodId: 'standard' },
    'guest:a@b.c',
  );

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.currencyConfig.findMany.mockResolvedValue([{ code: 'USD', enabled: true, rate: 1, autoRate: false, fractionDigits: 2, roundingIncrement: 1 }]);
  mocks.prisma.shippingSettings.findUniqueOrThrow.mockResolvedValue({ zones: [], freeShippingThreshold: null });
  mocks.prisma.taxSettings.findUniqueOrThrow.mockResolvedValue({ rules: [], defaultRate: 0, pricesIncludeTax: false });
  mocks.prisma.storeSettings.findUnique.mockResolvedValue({ maxQtyPerLine: 10, handlingMinDays: 1, handlingMaxDays: 2 });
  mocks.prisma.currencySettings.findUnique.mockResolvedValue({ ratesUpdatedAt: new Date() });
  mocks.prisma.stockHold.groupBy.mockResolvedValue([]);
  mocks.prisma.sale.findMany.mockResolvedValue([]);
  mocks.prisma.productVariant.findMany.mockResolvedValue([variantRow([textField, listField])]);
});

describe('checkout personalisation validation', () => {
  it('accepts valid values and returns the trimmed snapshot on the resolved line', async () => {
    const { resolved } = await preview({ [textField.id]: '  3x5 ft  ', [listField.id]: 'o2' });
    expect(resolved[0].personalisation).toEqual([
      { personalisationId: textField.id, title: 'Custom size', value: '3x5 ft' },
      { personalisationId: listField.id, title: 'Colour', value: 'Blue' },
    ]);
  });

  it('rejects a missing required field with a line-scoped issue path', async () => {
    await expect(preview({})).rejects.toMatchObject({
      status: 400,
      issues: [{ path: `lines.0.personalisation.${textField.id}`, message: 'Custom size is required.' }],
    });
  });

  it('rejects text above the field max length', async () => {
    await expect(preview({ [textField.id]: 'x'.repeat(21) })).rejects.toMatchObject({
      status: 400,
      issues: [{ path: `lines.0.personalisation.${textField.id}`, message: 'Custom size can have at most 20 characters.' }],
    });
  });

  it('rejects a list value that is not one of the options', async () => {
    await expect(preview({ [textField.id]: 'ok', [listField.id]: 'Green' })).rejects.toMatchObject({
      status: 400,
      issues: [{ path: `lines.0.personalisation.${listField.id}` }],
    });
  });

  it('rejects field ids the product does not have', async () => {
    await expect(preview({ [textField.id]: 'ok', ghost: 'x' })).rejects.toMatchObject({
      status: 400,
      issues: [{ path: 'lines.0.personalisation.ghost', message: 'This personalisation field does not exist.' }],
    });
  });

  it('a product without personalisation fields rejects any submitted value and accepts none', async () => {
    mocks.prisma.productVariant.findMany.mockResolvedValue([variantRow([])]);
    const ok = await preview();
    expect(ok.resolved[0].personalisation).toEqual([]);
    await expect(preview({ x: 'y' })).rejects.toMatchObject({ status: 400 });
  });
});

describe('order line snapshot', () => {
  it('turns the validated entries into a nested create (and nothing when empty)', () => {
    expect(orderLinePersonalisationCreate([{ personalisationId: 'f1', title: 'Name', value: 'Asha' }])).toEqual({
      personalisations: { create: [{ personalisationId: 'f1', title: 'Name', value: 'Asha' }] },
    });
    expect(orderLinePersonalisationCreate([])).toEqual({});
  });

  const orderRow = (personalisations: Array<{ personalisationId: string; title: string; value: string }> | undefined) => ({
    id: 'o1', number: 'YS-1', createdAt: new Date(), updatedAt: new Date(), customerKind: 'guest', customerId: null, customerName: 'A', customerEmail: 'a@b.c', customerPhone: '1',
    shippingAddressJson: '{}', currency: 'USD', rateSnapshotJson: JSON.stringify({ base: 'USD', rates: { USD: 1 }, asOf: new Date().toISOString() }),
    lines: [{ id: 'l1', productId: 'p1', variantId: 'v1', slug: 'rug', sku: 'S', nameEn: 'Rug', nameHi: '', variantLabelEn: '', variantLabelHi: '', imageUrl: '', unitPrice: 2000, quantity: 1, lineTotal: 2000, personalisations }],
    events: [], notes: [], subtotal: 2000, discount: 0, couponCode: null, shipping: 0, tax: 0, taxRate: 0, taxInclusive: false, total: 2000, refundedTotal: 0,
    shippingMethodId: 'standard', shippingMethodLabel: 'Standard', shippingMinDays: 1, shippingMaxDays: 2, paymentMethod: 'card', paymentStatus: 'paid', fulfilmentStatus: 'unfulfilled',
  }) as unknown as OrderRow;

  it('shows the saved personalisation on admin and storefront order lines', () => {
    const row = orderRow([{ personalisationId: 'p1__pers__size', title: 'Custom size', value: '3x5 ft' }]);
    expect(toAdminOrder(row).lines[0].personalisation).toEqual([{ title: 'Custom size', value: '3x5 ft' }]);
    // The storefront copy also carries the field id (buy again pre-fills it).
    expect(toStorefrontOrder(row).lines[0].personalisation).toEqual([{ id: 'p1__pers__size', title: 'Custom size', value: '3x5 ft' }]);
  });

  it('old order lines without the relation map to an empty list', () => {
    const row = orderRow(undefined);
    expect(toAdminOrder(row).lines[0].personalisation).toEqual([]);
    expect(toStorefrontOrder(row).lines[0].personalisation).toEqual([]);
  });
});

describe('checkout processing time (dispatch-by)', () => {
  const withProfile = (id: string, processingProfile: unknown) => ({
    ...variantRow([]),
    id, productId: `p-${id}`, sku: `SKU-${id}`,
    product: { ...variantRow([]).product, id: `p-${id}`, processingProfile },
  });
  const lines = (...ids: string[]) => ids.map((id) => ({ productId: `p-${id}`, variantId: id, quantity: 1 }));
  const run = (ids: string[]) => computePreview({ lines: lines(...ids), currency: 'USD', country: 'US', shippingMethodId: 'standard' }, 'guest:a@b.c');

  it('the slowest line sets the order processing range (weeks count as 7 days)', async () => {
    mocks.prisma.productVariant.findMany.mockResolvedValue([
      withProfile('a', { minDays: 1, maxDays: 2, unit: 'days' }),
      withProfile('b', { minDays: 1, maxDays: 2, unit: 'weeks' }),
    ]);
    const { processing } = await run(['a', 'b']);
    expect(processing).toEqual({ min: 7, max: 14 });
  });

  it('lines without a profile use the default profile', async () => {
    mocks.prisma.processingProfile.findFirst.mockResolvedValue({ minDays: 3, maxDays: 5, unit: 'days' });
    mocks.prisma.productVariant.findMany.mockResolvedValue([withProfile('a', null)]);
    const { processing } = await run(['a']);
    expect(processing).toEqual({ min: 3, max: 5 });
  });

  it('falls back to the store handling days when there is no default profile at all', async () => {
    mocks.prisma.processingProfile.findFirst.mockResolvedValue(null);
    mocks.prisma.productVariant.findMany.mockResolvedValue([withProfile('a', null)]);
    const { processing } = await run(['a']);
    expect(processing).toEqual({ min: 1, max: 2 });
  });
});
