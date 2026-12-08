import { beforeEach, describe, expect, it, vi } from 'vitest';

// F-5: Razorpay refund.processed / refund.failed webhooks settle a refund that was still 'processing'.
const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  const tx = {
    refund: { updateMany: vi.fn() },
    order: { updateMany: vi.fn() },
    orderEvent: { create: vi.fn() },
    returnRequest: { updateMany: vi.fn() },
    returnEvent: { create: vi.fn() },
  };
  return {
    tx,
    prisma: {
      refund: { findFirst: vi.fn() },
      order: { findUnique: vi.fn() },
      $transaction: vi.fn(async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx)),
    },
  };
});
vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma }));

import { settleGatewayRefund } from '../refund.service.js';

const order = { id: 'o1', number: 'YS-1', total: 1000, refundedTotal: 0, currency: 'INR' };
const refundRow = (over: Record<string, unknown> = {}) => ({ id: 'r1', orderId: 'o1', returnId: null, amount: 400, method: 'original', status: 'processing', reference: 'rfnd_1', ...over });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.order.findUnique.mockResolvedValue(order);
  mocks.tx.refund.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.order.updateMany.mockResolvedValue({ count: 1 });
  mocks.tx.returnRequest.updateMany.mockResolvedValue({ count: 1 });
});

describe('settleGatewayRefund (F-5)', () => {
  it('processed: completes the row, moves order totals and marks the linked return refunded', async () => {
    mocks.prisma.refund.findFirst.mockResolvedValue(refundRow({ returnId: 'ret1' }));
    const res = await settleGatewayRefund('rfnd_1', 'processed');
    expect(res).toEqual({ matched: true, status: 'completed' });
    expect(mocks.tx.refund.updateMany.mock.calls[0][0].data.status).toBe('completed');
    expect(mocks.tx.order.updateMany.mock.calls[0][0].data).toEqual({ refundedTotal: 400, paymentStatus: 'partially_refunded' });
    expect(mocks.tx.returnRequest.updateMany.mock.calls[0][0].data.status).toBe('refunded');
  });

  it('failed: marks the row failed and leaves order totals alone', async () => {
    mocks.prisma.refund.findFirst.mockResolvedValue(refundRow());
    const res = await settleGatewayRefund('rfnd_1', 'failed');
    expect(res).toEqual({ matched: true, status: 'failed' });
    expect(mocks.tx.refund.updateMany.mock.calls[0][0].data.status).toBe('failed');
    expect(mocks.tx.order.updateMany).not.toHaveBeenCalled();
  });

  it('is idempotent: an already completed refund is not applied twice', async () => {
    mocks.prisma.refund.findFirst.mockResolvedValue(refundRow({ status: 'completed' }));
    const res = await settleGatewayRefund('rfnd_1', 'processed');
    expect(res).toEqual({ matched: true, status: 'completed' });
    expect(mocks.prisma.$transaction).not.toHaveBeenCalled();
  });

  it('unknown refund id: ignored', async () => {
    mocks.prisma.refund.findFirst.mockResolvedValue(null);
    expect(await settleGatewayRefund('rfnd_x', 'processed')).toEqual({ matched: false });
  });
});
