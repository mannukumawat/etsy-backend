import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Hermetic tests for /api/admin/sales: Prisma is mocked, no database is touched.

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return {
    prisma: {
      owner: { findUnique: vi.fn() },
      revokedSession: { findUnique: vi.fn().mockResolvedValue(null) },
      sale: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
      product: { findMany: vi.fn() },
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { createApp } from '../../../app.js';
import { findOwner, loginAsOwner, type Session } from '../../../__tests__/support/owner-session.js';

const app = createApp();
const FUTURE_START = new Date(Date.now() + 2 * 24 * 3600 * 1000);
const FUTURE_END = new Date(Date.now() + 5 * 24 * 3600 * 1000);

const body = { name: 'BIGOFFER', percentOff: 72, startsAt: FUTURE_START.toISOString(), endsAt: FUTURE_END.toISOString(), countryScope: 'everywhere', terms: '', scope: 'all' };
const row = (o: Record<string, unknown> = {}) => ({
  id: 's1', name: 'BIGOFFER', percentOff: 72, startsAt: FUTURE_START, endsAt: FUTURE_END, countryScope: 'everywhere', terms: '', scope: 'all', isActive: true,
  createdAt: new Date(), updatedAt: new Date(), products: [], ...o,
});

describe('admin sales (/api/admin/sales)', () => {
  let session: Session;
  beforeAll(async () => {
    mocks.prisma.owner.findUnique.mockImplementation(findOwner);
    session = await loginAsOwner(app);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.owner.findUnique.mockImplementation(findOwner);
    mocks.prisma.revokedSession.findUnique.mockResolvedValue(null);
    mocks.prisma.sale.findFirst.mockResolvedValue(null);
    mocks.prisma.sale.findMany.mockResolvedValue([]);
  });
  const post = (b: unknown) => request(app).post('/api/admin/sales').set('Cookie', session.cookie).set('x-csrf-token', session.csrf).send(b as object);

  it('requires the owner', async () => {
    expect((await request(app).get('/api/admin/sales')).status).toBe(401);
  });

  it('lists sales with a computed status', async () => {
    mocks.prisma.sale.findMany.mockResolvedValue([row()]);
    const res = await request(app).get('/api/admin/sales').set('Cookie', session.cookie);
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toMatchObject({ name: 'BIGOFFER', percentOff: 72, status: 'scheduled', scope: 'all', productIds: [] });
  });

  it('creates a sale', async () => {
    mocks.prisma.sale.create.mockResolvedValue(row());
    const res = await post(body);
    expect(res.status).toBe(201);
    expect(mocks.prisma.sale.create.mock.calls[0][0].data).toMatchObject({ name: 'BIGOFFER', percentOff: 72, scope: 'all', countryScope: 'everywhere' });
  });

  it('rejects an invalid body with field issues', async () => {
    const res = await post({ ...body, name: 'no spaces', percentOff: 120 });
    expect(res.status).toBe(400);
    expect(res.body.error.issues.map((i: { path: string }) => i.path)).toEqual(expect.arrayContaining(['name', 'percentOff']));
    expect(mocks.prisma.sale.create).not.toHaveBeenCalled();
  });

  it('409s when the name is taken', async () => {
    mocks.prisma.sale.findFirst.mockResolvedValue({ id: 'other' });
    const res = await post(body);
    expect(res.status).toBe(409);
    expect(res.body.error.issues).toEqual([{ path: 'name', message: 'Already in use.' }]);
  });

  it('409s when a listing is already in an overlapping sale', async () => {
    mocks.prisma.product.findMany.mockResolvedValue([{ id: 'p1' }]);
    mocks.prisma.sale.findMany.mockResolvedValue([row({ id: 'old', name: 'WINTER', scope: 'selected', products: [{ productId: 'p1' }] })]);
    const res = await post({ ...body, scope: 'selected', productIds: ['p1'] });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toContain('WINTER');
    expect(mocks.prisma.sale.create).not.toHaveBeenCalled();
  });

  it('ends a running sale now', async () => {
    const running = row({ startsAt: new Date(Date.now() - 3600_000), endsAt: new Date(Date.now() + 3600_000) });
    mocks.prisma.sale.findUnique.mockResolvedValue(running);
    mocks.prisma.sale.update.mockImplementation(async ({ data }: { data: { endsAt: Date } }) => ({ ...running, endsAt: data.endsAt }));
    const res = await request(app).post('/api/admin/sales/s1/end').set('Cookie', session.cookie).set('x-csrf-token', session.csrf);
    expect(res.status).toBe(200);
    expect(mocks.prisma.sale.update.mock.calls[0][0].data.endsAt).toBeInstanceOf(Date);
  });

  it('404s for an unknown sale', async () => {
    mocks.prisma.sale.findUnique.mockResolvedValue(null);
    const res = await request(app).delete('/api/admin/sales/nope').set('Cookie', session.cookie).set('x-csrf-token', session.csrf);
    expect(res.status).toBe(404);
  });
});
