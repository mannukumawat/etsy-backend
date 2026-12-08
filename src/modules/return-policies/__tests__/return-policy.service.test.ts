import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  const tx = {
    returnPolicy: { count: vi.fn(), updateMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    product: { updateMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      returnPolicy: { findUnique: vi.fn(), findFirst: vi.fn() },
      product: { count: vi.fn() },
      $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { createReturnPolicy, defaultPolicyName, defaultReturnPolicyId, deleteReturnPolicy, loadDefaultPolicyInfo, updateReturnPolicy } from '../return-policy.service.js';
import { returnPolicyInputSchema } from '../return-policy.schema.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const row = (o: Record<string, unknown> = {}) => ({ id: 'rp1', name: 'Returns only 14 days', returnsAccepted: true, exchangesAccepted: false, windowDays: 14, isDefault: false, createdAt: NOW, updatedAt: NOW, ...o });
const input = { name: '', returnsAccepted: true, exchangesAccepted: false, windowDays: 14, isDefault: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.$transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(mocks.tx));
});

describe('return policies', () => {
  it('only the documented windows validate', () => {
    expect(returnPolicyInputSchema.safeParse({ ...input, windowDays: 30 }).success).toBe(true);
    expect(returnPolicyInputSchema.safeParse({ ...input, windowDays: 31 }).success).toBe(false);
    expect(returnPolicyInputSchema.safeParse({ ...input, windowDays: 365 }).success).toBe(false);
  });

  it('names a policy from its flags when the name is blank', () => {
    expect(defaultPolicyName({ returnsAccepted: true, exchangesAccepted: true, windowDays: 30 })).toBe('Returns and exchanges 30 days');
    expect(defaultPolicyName(input)).toBe('Returns only 14 days');
    expect(defaultPolicyName({ returnsAccepted: false, exchangesAccepted: true, windowDays: 7 })).toBe('Exchanges only 7 days');
    expect(defaultPolicyName({ returnsAccepted: false, exchangesAccepted: false, windowDays: 7 })).toBe('No returns or exchanges');
  });

  it('create generates the conditions and becomes the default when none exists', async () => {
    mocks.tx.returnPolicy.count.mockResolvedValue(0);
    mocks.tx.returnPolicy.create.mockResolvedValue(row({ isDefault: true }));
    const created = await createReturnPolicy(input);
    expect(created.isDefault).toBe(true);
    expect(created.conditions[0]).toBe('Buyer can return this item');
  });

  it('refuses to un-default the default policy', async () => {
    mocks.prisma.returnPolicy.findUnique.mockResolvedValue(row({ isDefault: true }));
    await expect(updateReturnPolicy('rp1', input)).rejects.toMatchObject({ status: 400 });
  });

  it('delete answers 409 for the default policy and while products use it', async () => {
    mocks.prisma.returnPolicy.findUnique.mockResolvedValue(row({ isDefault: true }));
    await expect(deleteReturnPolicy('rp1')).rejects.toMatchObject({ status: 409 });
    mocks.prisma.returnPolicy.findUnique.mockResolvedValue(row());
    mocks.prisma.product.count.mockResolvedValue(2);
    await expect(deleteReturnPolicy('rp1')).rejects.toMatchObject({ status: 409 });
    expect(mocks.tx.returnPolicy.delete).not.toHaveBeenCalled();
  });

  it('delete moves products to the reassignment policy first', async () => {
    mocks.prisma.returnPolicy.findUnique.mockResolvedValueOnce(row()).mockResolvedValueOnce({ id: 'rp2' });
    mocks.prisma.product.count.mockResolvedValue(2);
    expect(await deleteReturnPolicy('rp1', 'rp2')).toEqual({ ok: true, moved: 2 });
    expect(mocks.tx.product.updateMany).toHaveBeenCalledWith({ where: { returnPolicyId: 'rp1' }, data: { returnPolicyId: 'rp2' } });
  });

  it('looks up the default policy id and rules', async () => {
    mocks.prisma.returnPolicy.findFirst.mockResolvedValue({ id: 'rpol_11_30', returnsAccepted: true, exchangesAccepted: true, windowDays: 30 });
    expect(await defaultReturnPolicyId()).toBe('rpol_11_30');
    expect(await loadDefaultPolicyInfo()).toMatchObject({ windowDays: 30 });
    mocks.prisma.returnPolicy.findFirst.mockResolvedValue(null);
    expect(await defaultReturnPolicyId()).toBeNull();
  });
});
