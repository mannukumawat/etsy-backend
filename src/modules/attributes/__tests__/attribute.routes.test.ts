import request from 'supertest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Hermetic tests for /api/admin/attributes: Prisma is mocked, no database is touched.

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  const tx = {
    attributeDef: { create: vi.fn(), update: vi.fn(), findUniqueOrThrow: vi.fn() },
    attributeValue: { createMany: vi.fn(), deleteMany: vi.fn(), update: vi.fn(), create: vi.fn() },
    categoryAttribute: { createMany: vi.fn(), deleteMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      owner: { findUnique: vi.fn() },
      revokedSession: { findUnique: vi.fn().mockResolvedValue(null) },
      attributeDef: { findMany: vi.fn(), findFirst: vi.fn(), findUnique: vi.fn(), delete: vi.fn() },
      category: { findMany: vi.fn() },
      $transaction: vi.fn(),
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { createApp } from '../../../app.js';
import { findOwner, loginAsOwner, type Session } from '../../../__tests__/support/owner-session.js';

const app = createApp();
const defRow = (over: Record<string, unknown> = {}) => ({
  id: 'attr-fringe', key: 'fringe', nameEn: 'Fringe', inputType: 'single', maxSelect: null, position: 0, isActive: true,
  values: [{ id: 'attr-fringe__yes', labelEn: 'Yes', position: 0 }, { id: 'attr-fringe__no', labelEn: 'No', position: 1 }],
  categories: [], _count: { productValues: 3 }, ...over,
});
const body = { key: 'fringe', name: 'Fringe', inputType: 'single', values: [{ label: 'Yes' }, { label: 'No' }] };

describe('admin attributes (/api/admin/attributes)', () => {
  let session: Session;
  const write = (r: request.Test) => r.set('Cookie', session.cookie).set('x-csrf-token', session.csrf);

  beforeAll(async () => {
    mocks.prisma.owner.findUnique.mockImplementation(findOwner);
    session = await loginAsOwner(app);
  });
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.owner.findUnique.mockImplementation(findOwner);
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => Promise<unknown>) => fn(mocks.tx));
    mocks.prisma.category.findMany.mockResolvedValue([]);
    mocks.prisma.attributeDef.findFirst.mockResolvedValue(null);
    mocks.tx.attributeDef.findUniqueOrThrow.mockResolvedValue(defRow());
  });

  it('requires the owner', async () => {
    expect((await request(app).get('/api/admin/attributes')).status).toBe(401);
  });

  it('lists attributes with values, category ids and the product count', async () => {
    mocks.prisma.attributeDef.findMany.mockResolvedValue([defRow({ categories: [{ categoryId: 'rugs' }] })]);
    const res = await request(app).get('/api/admin/attributes').set('Cookie', session.cookie);
    expect(res.status).toBe(200);
    expect(res.body.items[0]).toEqual({
      id: 'attr-fringe', key: 'fringe', name: 'Fringe', inputType: 'single', maxSelect: null, position: 0, isActive: true,
      values: [{ id: 'attr-fringe__yes', label: 'Yes' }, { id: 'attr-fringe__no', label: 'No' }], categoryIds: ['rugs'], productCount: 3,
    });
  });

  it('creates an attribute with generated value ids (201)', async () => {
    const res = await write(request(app).post('/api/admin/attributes')).send(body);
    expect(res.status).toBe(201);
    expect(mocks.tx.attributeDef.create.mock.calls[0][0].data).toMatchObject({ id: 'attr-fringe', key: 'fringe', inputType: 'single', maxSelect: null });
    expect(mocks.tx.attributeValue.createMany.mock.calls[0][0].data.map((v: { id: string }) => v.id)).toEqual(['attr-fringe__yes', 'attr-fringe__no']);
  });

  it('answers 409 for a duplicate key and 400 for duplicate values / too many selections', async () => {
    mocks.prisma.attributeDef.findFirst.mockResolvedValue({ id: 'attr-fringe' });
    expect((await write(request(app).post('/api/admin/attributes')).send(body)).status).toBe(409);
    const dup = await write(request(app).post('/api/admin/attributes')).send({ ...body, values: [{ label: 'Yes' }, { label: 'yes' }] });
    expect(dup.status).toBe(400);
    const tooMany = await write(request(app).post('/api/admin/attributes')).send({ ...body, inputType: 'multi', maxSelect: 5 });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error.issues).toEqual(expect.arrayContaining([{ path: 'maxSelect', message: 'Cannot be more than the number of values.' }]));
  });

  it('update keeps existing value ids, removes the others and refuses a key change', async () => {
    mocks.prisma.attributeDef.findUnique.mockResolvedValue({ ...defRow(), values: defRow().values });
    const ok = await write(request(app).put('/api/admin/attributes/attr-fringe')).send({
      ...body, values: [{ id: 'attr-fringe__yes', label: 'Yes!' }, { label: 'Maybe' }],
    });
    expect(ok.status).toBe(200);
    expect(mocks.tx.attributeValue.deleteMany).toHaveBeenCalledWith({ where: { attributeId: 'attr-fringe', id: { notIn: ['attr-fringe__yes'] } } });
    expect(mocks.tx.attributeValue.update).toHaveBeenCalledWith({ where: { id: 'attr-fringe__yes' }, data: { labelEn: 'Yes!', position: 0 } });
    expect(mocks.tx.attributeValue.create.mock.calls[0][0].data).toMatchObject({ attributeId: 'attr-fringe', labelEn: 'Maybe', position: 1 });
    const keyChange = await write(request(app).put('/api/admin/attributes/attr-fringe')).send({ ...body, key: 'other' });
    expect(keyChange.status).toBe(400);
  });

  it('delete reports how many product values went with it; 404 when unknown', async () => {
    mocks.prisma.attributeDef.findUnique.mockResolvedValue({ id: 'attr-fringe', _count: { productValues: 3 } });
    const res = await write(request(app).delete('/api/admin/attributes/attr-fringe'));
    expect(res.body).toEqual({ ok: true, productValuesRemoved: 3 });
    mocks.prisma.attributeDef.findUnique.mockResolvedValue(null);
    expect((await write(request(app).delete('/api/admin/attributes/nope'))).status).toBe(404);
  });
});
