import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  const tx = {
    shippingProfile: { findMany: vi.fn(), updateMany: vi.fn(), create: vi.fn(), findUniqueOrThrow: vi.fn() },
    shippingZone: { findMany: vi.fn(), createMany: vi.fn() },
  };
  return {
    tx,
    prisma: {
      shippingProfile: { findUnique: vi.fn(), findMany: vi.fn(), findFirst: vi.fn(), delete: vi.fn() },
      product: { count: vi.fn(), groupBy: vi.fn() },
      $transaction: vi.fn(),
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));

import { createShippingProfile, deleteShippingProfile, regionsSummary, resolveShippingProfileId } from '../shipping-profile.service.js';

describe('shipping profile service', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.prisma.$transaction.mockImplementation(async (fn: (tx: unknown) => unknown) => fn(mocks.tx));
  });

  it('summarises regions (first three countries, then a count)', () => {
    expect(regionsSummary([])).toBe('No regions yet');
    expect(regionsSummary([{ countries: '["IN","US"]' }])).toBe('IN, US');
    expect(regionsSummary([{ countries: '["IN","US","GB"]' }, { countries: '["FR","DE","IN"]' }])).toBe('IN, US, GB +2');
  });

  it('cannot delete the default profile (409)', async () => {
    mocks.prisma.shippingProfile.findUnique.mockResolvedValue({ id: 'p1', isDefault: true });
    await expect(deleteShippingProfile('p1')).rejects.toMatchObject({ status: 409 });
    expect(mocks.prisma.shippingProfile.delete).not.toHaveBeenCalled();
  });

  it('cannot delete a profile that products still use (409)', async () => {
    mocks.prisma.shippingProfile.findUnique.mockResolvedValue({ id: 'p2', isDefault: false });
    mocks.prisma.product.count.mockResolvedValue(3);
    await expect(deleteShippingProfile('p2')).rejects.toMatchObject({ status: 409 });
    expect(mocks.prisma.shippingProfile.delete).not.toHaveBeenCalled();
  });

  it('deletes an unused non-default profile', async () => {
    mocks.prisma.shippingProfile.findUnique.mockResolvedValue({ id: 'p2', isDefault: false });
    mocks.prisma.product.count.mockResolvedValue(0);
    await expect(deleteShippingProfile('p2')).resolves.toEqual({ ok: true });
    expect(mocks.prisma.shippingProfile.delete).toHaveBeenCalledWith({ where: { id: 'p2' } });
  });

  it('a new profile copies the default profile zones and rejects duplicate names', async () => {
    mocks.tx.shippingProfile.findMany.mockResolvedValue([{ id: 'def', name: 'Standard delivery', isDefault: true }]);
    await expect(createShippingProfile({ name: ' standard DELIVERY ', isDefault: false })).rejects.toMatchObject({ status: 409 });

    mocks.tx.shippingProfile.create.mockResolvedValue({ id: 'new' });
    mocks.tx.shippingZone.findMany.mockResolvedValue([{ settingsId: 'singleton', nameEn: 'World', countries: '["US"]', standardEnabled: true, standardRate: 100, standardMinDays: 1, standardMaxDays: 2, expressEnabled: false, expressRate: 0, expressMinDays: 1, expressMaxDays: 3, position: 0 }]);
    mocks.tx.shippingProfile.findUniqueOrThrow.mockResolvedValue({ id: 'new', name: 'Heavy items', isDefault: false, position: 1, createdAt: new Date(), updatedAt: new Date(), zones: [{ countries: '["US"]' }] });
    const created = await createShippingProfile({ name: 'Heavy items', isDefault: false });
    expect(created).toMatchObject({ id: 'new', name: 'Heavy items', isDefault: false, regions: 'US' });
    expect(mocks.tx.shippingZone.createMany.mock.calls[0][0].data[0]).toMatchObject({ profileId: 'new', nameEn: 'World', standardRate: 100 });
  });

  it('resolveShippingProfileId: explicit id must exist, otherwise the default profile is used', async () => {
    mocks.prisma.shippingProfile.findUnique.mockResolvedValue(null);
    await expect(resolveShippingProfileId('nope')).rejects.toMatchObject({ status: 404 });
    mocks.prisma.shippingProfile.findFirst.mockResolvedValue({ id: 'def' });
    await expect(resolveShippingProfileId(undefined)).resolves.toBe('def');
  });
});
