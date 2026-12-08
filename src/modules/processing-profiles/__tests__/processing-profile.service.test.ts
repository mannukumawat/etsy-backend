import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  const tx = {
    processingProfile: { count: vi.fn(), updateMany: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() },
    product: { updateMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      processingProfile: { findUnique: vi.fn(), findFirst: vi.fn() },
      product: { count: vi.fn() },
      storeSettings: { findUnique: vi.fn() },
      $transaction: vi.fn(async (fn: (t: unknown) => Promise<unknown>) => fn(tx)),
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import {
  createProcessingProfile,
  defaultProcessingFallback,
  defaultProfileName,
  deleteProcessingProfile,
  updateProcessingProfile,
} from '../processing-profile.service.js';

const NOW = new Date('2026-12-06T10:00:00.000Z');
const row = (o: Record<string, unknown> = {}) => ({ id: 'pp1', name: 'Made to order 3-5 days', kind: 'made_to_order', minDays: 3, maxDays: 5, unit: 'days', isDefault: false, createdAt: NOW, updatedAt: NOW, ...o });
const input = { name: '', kind: 'made_to_order' as const, minDays: 3, maxDays: 5, unit: 'days' as const, isDefault: false };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.$transaction.mockImplementation(async (fn: (t: unknown) => Promise<unknown>) => fn(mocks.tx));
});

describe('processing profiles', () => {
  it('names a profile from its kind and range when the name is blank', () => {
    expect(defaultProfileName(input)).toBe('Made to order 3-5 days');
    expect(defaultProfileName({ kind: 'ready_to_dispatch', minDays: 1, maxDays: 1, unit: 'weeks' })).toBe('Ready to dispatch 1 week');
  });

  it('the first profile ever created becomes the default', async () => {
    mocks.tx.processingProfile.count.mockResolvedValue(0);
    mocks.tx.processingProfile.create.mockResolvedValue(row({ isDefault: true }));
    const created = await createProcessingProfile(input);
    expect(mocks.tx.processingProfile.updateMany).toHaveBeenCalledWith({ where: { isDefault: true }, data: { isDefault: false } });
    expect(mocks.tx.processingProfile.create.mock.calls[0][0].data).toMatchObject({ name: 'Made to order 3-5 days', isDefault: true });
    expect(created.isDefault).toBe(true);
  });

  it('refuses to un-default the default profile', async () => {
    mocks.prisma.processingProfile.findUnique.mockResolvedValue(row({ isDefault: true }));
    await expect(updateProcessingProfile('pp1', input)).rejects.toMatchObject({ status: 400 });
    expect(mocks.tx.processingProfile.update).not.toHaveBeenCalled();
  });

  it('delete answers 409 for the default profile', async () => {
    mocks.prisma.processingProfile.findUnique.mockResolvedValue(row({ isDefault: true }));
    await expect(deleteProcessingProfile('pp1')).rejects.toMatchObject({ status: 409 });
    expect(mocks.tx.processingProfile.delete).not.toHaveBeenCalled();
  });

  it('delete answers 409 while products use the profile and no reassignment is given', async () => {
    mocks.prisma.processingProfile.findUnique.mockResolvedValue(row());
    mocks.prisma.product.count.mockResolvedValue(3);
    await expect(deleteProcessingProfile('pp1')).rejects.toMatchObject({ status: 409 });
    expect(mocks.tx.processingProfile.delete).not.toHaveBeenCalled();
  });

  it('delete moves the products to the reassignment profile, then deletes', async () => {
    mocks.prisma.processingProfile.findUnique.mockResolvedValueOnce(row()).mockResolvedValueOnce({ id: 'pp2' });
    mocks.prisma.product.count.mockResolvedValue(3);
    const out = await deleteProcessingProfile('pp1', 'pp2');
    expect(mocks.tx.product.updateMany).toHaveBeenCalledWith({ where: { processingProfileId: 'pp1' }, data: { processingProfileId: 'pp2' } });
    expect(mocks.tx.processingProfile.delete).toHaveBeenCalledWith({ where: { id: 'pp1' } });
    expect(out).toEqual({ ok: true, moved: 3 });
  });

  it('delete rejects reassigning to itself', async () => {
    mocks.prisma.processingProfile.findUnique.mockResolvedValue(row());
    mocks.prisma.product.count.mockResolvedValue(1);
    await expect(deleteProcessingProfile('pp1', 'pp1')).rejects.toMatchObject({ status: 400 });
  });

  it('the fallback range is the default profile in calendar days, else the store handling days', async () => {
    mocks.prisma.storeSettings.findUnique.mockResolvedValue({ handlingMinDays: 2, handlingMaxDays: 4 });
    mocks.prisma.processingProfile.findFirst.mockResolvedValue(row({ minDays: 1, maxDays: 2, unit: 'weeks' }));
    expect(await defaultProcessingFallback()).toEqual({ min: 7, max: 14 });
    mocks.prisma.processingProfile.findFirst.mockResolvedValue(null);
    expect(await defaultProcessingFallback()).toEqual({ min: 2, max: 4 });
  });
});
