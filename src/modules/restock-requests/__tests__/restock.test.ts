import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return {
    prisma: {
      owner: { findUnique: vi.fn() },
      revokedSession: { findUnique: vi.fn().mockResolvedValue(null) },
      product: { findUnique: vi.fn() },
      restockRequest: { findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), updateMany: vi.fn(), findMany: vi.fn() },
    },
    sendMail: vi.fn().mockResolvedValue({ delivered: true }),
    render: vi.fn().mockResolvedValue({ subject: 'S', text: 'T', html: '<p>T</p>' }),
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));
vi.mock('../../../shared/mail/mailer.js', () => ({ sendMail: mocks.sendMail }));
vi.mock('../../../shared/mail/template-store.js', () => ({ renderEmailTemplate: mocks.render, EMAIL_TEMPLATE_DEFINITIONS: {} }));

import { createApp } from '../../../app.js';
import { RESTOCK_CHECK_DELAY_MS, createRestockRequest, emitRestockIfBackInStock, notifyRestockSubscribers } from '../restock-request.service.js';

const app = createApp();
const product = { id: 'p1', slug: 'mug', nameEn: 'Mug', status: 'active', allowRestockRequests: true, stock: 0 };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.product.findUnique.mockResolvedValue(product);
  mocks.prisma.restockRequest.findUnique.mockResolvedValue(null);
  mocks.prisma.restockRequest.create.mockResolvedValue({});
});

describe('POST /api/products/:slug/restock-requests', () => {
  it('rejects an invalid email with 400 before touching the database', async () => {
    const res = await request(app).post('/api/products/mug/restock-requests').send({ email: 'nope' });
    expect(res.status).toBe(400);
    expect(mocks.prisma.restockRequest.create).not.toHaveBeenCalled();
  });

  it('stores a lower-cased email and answers 204', async () => {
    const res = await request(app).post('/api/products/mug/restock-requests').send({ email: ' Buyer@Example.COM ' });
    expect(res.status).toBe(204);
    expect(mocks.prisma.restockRequest.create).toHaveBeenCalledWith({ data: { productId: 'p1', email: 'buyer@example.com', customerId: null } });
  });

  it('answers 204 for an unknown product or one that does not accept requests, without writing (no probing)', async () => {
    mocks.prisma.product.findUnique.mockResolvedValueOnce(null);
    expect((await request(app).post('/api/products/none/restock-requests').send({ email: 'a@b.co' })).status).toBe(204);
    mocks.prisma.product.findUnique.mockResolvedValueOnce({ ...product, allowRestockRequests: false });
    expect((await request(app).post('/api/products/mug/restock-requests').send({ email: 'a@b.co' })).status).toBe(204);
    expect(mocks.prisma.restockRequest.create).not.toHaveBeenCalled();
  });
});

describe('createRestockRequest', () => {
  it('is idempotent: an existing request is not duplicated; one already notified is re-armed', async () => {
    mocks.prisma.restockRequest.findUnique.mockResolvedValue({ id: 'r1', notifiedAt: new Date() });
    await createRestockRequest('mug', 'a@b.co', null);
    expect(mocks.prisma.restockRequest.create).not.toHaveBeenCalled();
    expect(mocks.prisma.restockRequest.update).toHaveBeenCalledWith({ where: { id: 'r1' }, data: { notifiedAt: null } });
  });

  it('swallows the unique-key race (P2002) of two identical requests', async () => {
    mocks.prisma.restockRequest.create.mockRejectedValue(Object.assign(new Error('dup'), { code: 'P2002' }));
    await expect(createRestockRequest('mug', 'a@b.co', null)).resolves.toBeUndefined();
  });
});

describe('restock alert trigger', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('schedules exactly one check, only for a 0 -> positive transition', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, stock: 5 });
    mocks.prisma.restockRequest.findMany.mockResolvedValue([]);
    emitRestockIfBackInStock('p1', 3, 8); // already in stock
    emitRestockIfBackInStock('p1', 5, 2); // decrease
    emitRestockIfBackInStock('p1', 0, 0); // still empty
    await vi.advanceTimersByTimeAsync(RESTOCK_CHECK_DELAY_MS + 10);
    expect(mocks.prisma.restockRequest.findMany).not.toHaveBeenCalled();
    emitRestockIfBackInStock('p1', 0, 5);
    await vi.advanceTimersByTimeAsync(RESTOCK_CHECK_DELAY_MS + 10);
    expect(mocks.prisma.restockRequest.findMany).toHaveBeenCalledTimes(1);
  });

  it('claims each pending request atomically, then mails it once', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, stock: 4 });
    mocks.prisma.restockRequest.findMany.mockResolvedValue([{ id: 'r1', email: 'a@b.co' }, { id: 'r2', email: 'c@d.co' }]);
    mocks.prisma.restockRequest.updateMany.mockResolvedValue({ count: 1 });
    const sent = await notifyRestockSubscribers('p1');
    expect(sent).toBe(2);
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
    expect(mocks.prisma.restockRequest.updateMany).toHaveBeenCalledWith({ where: { id: 'r1', notifiedAt: null }, data: { notifiedAt: expect.any(Date) } });
  });

  it('two overlapping runs mail a subscriber only once: the loser of the claim skips it', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, stock: 4 });
    mocks.prisma.restockRequest.findMany.mockResolvedValue([{ id: 'r1', email: 'a@b.co' }]);
    // the database lets exactly one conditional update through
    mocks.prisma.restockRequest.updateMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const [first, second] = await Promise.all([notifyRestockSubscribers('p1'), notifyRestockSubscribers('p1')]);
    expect(first + second).toBe(1);
    expect(mocks.sendMail).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the stock is still 0 (e.g. the transaction rolled back)', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, stock: 0 });
    expect(await notifyRestockSubscribers('p1')).toBe(0);
    expect(mocks.sendMail).not.toHaveBeenCalled();
    expect(mocks.prisma.restockRequest.updateMany).not.toHaveBeenCalled();
  });

  it('a failed mail releases the claim so the next restock retries it', async () => {
    mocks.prisma.product.findUnique.mockResolvedValue({ ...product, stock: 3 });
    mocks.prisma.restockRequest.findMany.mockResolvedValue([{ id: 'r1', email: 'a@b.co' }]);
    mocks.prisma.restockRequest.updateMany.mockResolvedValue({ count: 1 });
    mocks.sendMail.mockRejectedValueOnce(new Error('smtp down'));
    expect(await notifyRestockSubscribers('p1')).toBe(0);
    expect(mocks.prisma.restockRequest.updateMany).toHaveBeenLastCalledWith({ where: { id: 'r1' }, data: { notifiedAt: null } });
  });
});
