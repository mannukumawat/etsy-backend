import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  process.env.DATABASE_URL ??= 'mysql://test:test@localhost:3306/test';
  process.env.JWT_SECRET ??= 'test-only-jwt-secret-0123456789';
  return {
    prisma: {
      customer: { findUnique: vi.fn() },
      customerAuthOtp: { count: vi.fn(), findFirst: vi.fn(), create: vi.fn() },
    },
    sendMail: vi.fn(),
  };
});

vi.mock('../../../shared/database/prisma.js', () => ({ prisma: mocks.prisma, assertDatabaseReachable: vi.fn() }));
vi.mock('../../../shared/mail/mailer.js', () => ({ sendMail: mocks.sendMail }));
vi.mock('../../../shared/mail/template-store.js', () => ({
  renderEmailTemplate: vi.fn(async (_key: string, values: Record<string, string>) => ({
    subject: 'Verification code',
    text: `Your verification code is ${values.code}`,
    html: `<p>${values.code}</p>`,
  })),
}));

import { requestCustomerOtp } from '../customer-auth.service.js';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.prisma.customer.findUnique.mockResolvedValue(null);
  mocks.prisma.customerAuthOtp.count.mockResolvedValue(0);
  mocks.prisma.customerAuthOtp.findFirst.mockResolvedValue(null);
  mocks.prisma.customerAuthOtp.create.mockResolvedValue({ id: 'otp-1' });
  mocks.sendMail.mockResolvedValue({ delivered: true });
});

describe('customer email OTP sending', () => {
  it('stores only a hash, emails a six-digit code, and starts with a 30-second cooldown', async () => {
    const result = await requestCustomerOtp(' New@Example.com ', 'register');
    expect(result).toEqual({ retryAfterSeconds: 30 });
    const data = mocks.prisma.customerAuthOtp.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ email: 'new@example.com', purpose: 'register' });
    expect(data.codeHash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(data)).not.toMatch(/"\d{6}"/);
    expect(mocks.sendMail.mock.calls[0][2]).toMatch(/\b\d{6}\b/);
  });

  it('enforces the first 30-second resend cooldown', async () => {
    mocks.prisma.customerAuthOtp.count.mockResolvedValue(1);
    mocks.prisma.customerAuthOtp.findFirst.mockResolvedValue({ createdAt: new Date(Date.now() - 5_000) });
    await expect(requestCustomerOtp('new@example.com', 'register')).rejects.toMatchObject({ status: 429, code: 'otp_cooldown' });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });

  it('enforces ten OTP emails per address and purpose in 24 hours', async () => {
    mocks.prisma.customerAuthOtp.count.mockResolvedValue(10);
    await expect(requestCustomerOtp('new@example.com', 'register')).rejects.toMatchObject({ status: 429, code: 'otp_daily_limit' });
    expect(mocks.sendMail).not.toHaveBeenCalled();
  });
});
