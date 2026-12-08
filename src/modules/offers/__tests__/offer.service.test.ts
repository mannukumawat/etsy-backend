import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return {
    prisma: {
      product: { findUnique: vi.fn() },
      customer: { findUniqueOrThrow: vi.fn() },
      sale: { findMany: vi.fn().mockResolvedValue([]) },
      offer: { findMany: vi.fn(), findUnique: vi.fn(), findFirst: vi.fn(), create: vi.fn(), updateMany: vi.fn(), count: vi.fn() },
    },
    emit: vi.fn().mockResolvedValue(undefined),
    sendMail: vi.fn().mockResolvedValue({ delivered: true }),
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma }));
vi.mock('../../../shared/events/notification-events.js', () => ({ emitNotificationEvent: mocks.emit }));
vi.mock('../../../shared/mail/mailer.js', () => ({ sendMail: mocks.sendMail }));
vi.mock('../../../shared/mail/template-store.js', () => ({ renderEmailTemplate: vi.fn().mockResolvedValue({ subject: 'S', text: 'T', html: '<p>T</p>' }) }));

import { acceptCounterOffer, createOffer, decideOffer, withdrawOffer } from '../offer.service.js';

const future = new Date(Date.now() + 3600_000);
const productRow = (over: Record<string, unknown> = {}) => ({
  id: 'p1', nameEn: 'Mug', status: 'active', allowOffers: true, stock: 10, category: { isActive: true },
  variants: [{ id: 'v1', price: 1000, salePrice: null, isVisible: true }], ...over,
});
const offerRow = (over: Record<string, unknown> = {}) => ({
  id: 'o1', productId: 'p1', variantId: 'v1', customerId: 'c1', quantity: 1, amount: 600, message: '', status: 'pending',
  counterAmount: null, agreedAmount: null, expiresAt: future, decidedAt: null, usedAt: null, orderId: null, createdAt: new Date(), updatedAt: new Date(),
  product: { id: 'p1', slug: 'mug', nameEn: 'Mug', status: 'active', allowOffers: true, stock: 10, images: [], options: [], variants: [{ id: 'v1', price: 1000, salePrice: null, options: '{}', isVisible: true }] },
  customer: { id: 'c1', name: 'Asha', email: 'asha@example.com' },
  ...over,
});
const input = { productId: 'p1', variantId: 'v1', quantity: 1, amount: 600, message: '' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.sale.findMany.mockResolvedValue([]);
  mocks.prisma.product.findUnique.mockResolvedValue(productRow());
  mocks.prisma.offer.findMany.mockResolvedValue([]);
  mocks.prisma.customer.findUniqueOrThrow.mockResolvedValue({ name: 'Asha' });
  mocks.prisma.offer.create.mockResolvedValue(offerRow());
  mocks.prisma.offer.updateMany.mockResolvedValue({ count: 1 });
});

describe('createOffer', () => {
  it('creates a pending offer valid for 48h and notifies the owner', async () => {
    const dto = await createOffer('c1', input);
    expect(dto.status).toBe('pending');
    const data = mocks.prisma.offer.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ productId: 'p1', variantId: 'v1', customerId: 'c1', amount: 600 });
    expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(47 * 3600_000);
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'offer.received', amountMinor: 600 }));
  });

  it('refuses when the product does not accept offers, is unavailable, or stock is too low', async () => {
    mocks.prisma.product.findUnique.mockResolvedValueOnce(productRow({ allowOffers: false }));
    await expect(createOffer('c1', input)).rejects.toMatchObject({ status: 400 });
    mocks.prisma.product.findUnique.mockResolvedValueOnce(null);
    await expect(createOffer('c1', input)).rejects.toMatchObject({ status: 404 });
    mocks.prisma.product.findUnique.mockResolvedValueOnce(productRow({ stock: 0 }));
    await expect(createOffer('c1', input)).rejects.toMatchObject({ status: 409 });
    expect(mocks.prisma.offer.create).not.toHaveBeenCalled();
  });

  it('enforces the 50% floor and "below the price" rules against the LIVE price (sale included)', async () => {
    await expect(createOffer('c1', { ...input, amount: 400 })).rejects.toMatchObject({ status: 400 });
    await expect(createOffer('c1', { ...input, amount: 1000 })).rejects.toMatchObject({ status: 400 });
    // a 50% sale makes the live price 500, so 600 is no longer a valid (lower) offer
    mocks.prisma.sale.findMany.mockResolvedValue([{ id: 's', percentOff: 50, endsAt: future, scope: 'all', countryScope: 'everywhere', products: [] }]);
    await expect(createOffer('c1', input)).rejects.toMatchObject({ status: 400 });
  });

  it('one open offer per customer+product is enforced by the unique openKey: a violation is the friendly 409', async () => {
    mocks.prisma.offer.create.mockRejectedValueOnce(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));
    await expect(createOffer('c1', input)).rejects.toMatchObject({ status: 409, issues: [{ path: 'productId', message: 'Open offer exists.' }] });
  });

  it('creates the offer with the open key and first frees the slot of an expired open offer', async () => {
    await createOffer('c1', input);
    expect(mocks.prisma.offer.create.mock.calls[0][0].data.openKey).toBe('c1:p1');
    expect(mocks.prisma.offer.updateMany).toHaveBeenCalledWith({ where: { openKey: 'c1:p1', expiresAt: { lte: expect.any(Date) } }, data: { openKey: null, status: 'expired' } });
  });

  it('other database errors are not swallowed', async () => {
    mocks.prisma.offer.create.mockRejectedValueOnce(new Error('db down'));
    await expect(createOffer('c1', input)).rejects.toThrow('db down');
  });
});

describe('decideOffer (owner)', () => {
  beforeEach(() => mocks.prisma.offer.findUnique.mockResolvedValue(offerRow()));

  it('accept: agreed amount = the offer, a fresh 48h window, buyer notified and mailed', async () => {
    const dto = await decideOffer('o1', { action: 'accept' });
    expect(dto.status).toBe('accepted');
    expect(dto.agreedAmount).toBe(600);
    const call = mocks.prisma.offer.updateMany.mock.calls[0][0];
    expect(call.where).toEqual({ id: 'o1', status: 'pending' });
    expect(call.data).toMatchObject({ status: 'accepted', agreedAmount: 600 });
    expect(call.data.openKey).toBeUndefined(); // accepted stays open
    expect(mocks.emit).toHaveBeenCalledWith(expect.objectContaining({ type: 'offer.decided', decision: 'accepted', customerId: 'c1' }));
    await vi.waitFor(() => expect(mocks.sendMail).toHaveBeenCalled());
  });

  it('decline closes the offer', async () => {
    expect((await decideOffer('o1', { action: 'decline' })).status).toBe('declined');
    expect(mocks.prisma.offer.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'declined', openKey: null });
  });

  it('counter must sit between the offer and the price', async () => {
    await expect(decideOffer('o1', { action: 'counter' })).rejects.toMatchObject({ status: 400 });
    await expect(decideOffer('o1', { action: 'counter', counterAmount: 600 })).rejects.toMatchObject({ status: 400 });
    await expect(decideOffer('o1', { action: 'counter', counterAmount: 1000 })).rejects.toMatchObject({ status: 400 });
    const dto = await decideOffer('o1', { action: 'counter', counterAmount: 800 });
    expect(dto.status).toBe('countered');
    expect(dto.counterAmount).toBe(800);
  });

  it('only pending offers can be answered, and a lost race is a 409', async () => {
    mocks.prisma.offer.findUnique.mockResolvedValue(offerRow({ status: 'declined' }));
    await expect(decideOffer('o1', { action: 'accept' })).rejects.toMatchObject({ status: 409 });
    mocks.prisma.offer.findUnique.mockResolvedValue(offerRow({ expiresAt: new Date(Date.now() - 1000) }));
    await expect(decideOffer('o1', { action: 'accept' })).rejects.toMatchObject({ status: 409 });
    mocks.prisma.offer.findUnique.mockResolvedValue(offerRow());
    mocks.prisma.offer.updateMany.mockResolvedValue({ count: 0 });
    await expect(decideOffer('o1', { action: 'decline' })).rejects.toMatchObject({ status: 409 });
  });
});

describe('buyer actions', () => {
  it('accepting a counter makes it the agreed amount with a fresh window', async () => {
    mocks.prisma.offer.findFirst.mockResolvedValue(offerRow({ status: 'countered', counterAmount: 800 }));
    const dto = await acceptCounterOffer('c1', 'o1');
    expect(dto.status).toBe('accepted');
    expect(dto.agreedAmount).toBe(800);
    expect(mocks.prisma.offer.updateMany.mock.calls[0][0].where).toEqual({ id: 'o1', status: 'countered' });
  });

  it('cannot accept when there is no live counter, and can only act on their own offers', async () => {
    mocks.prisma.offer.findFirst.mockResolvedValue(offerRow());
    await expect(acceptCounterOffer('c1', 'o1')).rejects.toMatchObject({ status: 409 });
    mocks.prisma.offer.findFirst.mockResolvedValue(null);
    await expect(withdrawOffer('other', 'o1')).rejects.toMatchObject({ status: 404 });
  });

  it('withdraw closes an open offer but not a used one', async () => {
    mocks.prisma.offer.findFirst.mockResolvedValue(offerRow({ status: 'accepted' }));
    expect((await withdrawOffer('c1', 'o1')).status).toBe('withdrawn');
    expect(mocks.prisma.offer.updateMany.mock.calls[0][0].data).toMatchObject({ status: 'withdrawn', openKey: null });
    mocks.prisma.offer.findFirst.mockResolvedValue(offerRow({ status: 'used' }));
    await expect(withdrawOffer('c1', 'o1')).rejects.toMatchObject({ status: 409 });
  });
});
