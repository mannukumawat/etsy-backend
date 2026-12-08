import { createHmac, randomInt } from 'node:crypto';
import request from 'supertest';
import type { Express } from 'express';
import { env } from '../shared/config/env.js';
import { prisma } from '../shared/database/prisma.js';

export type TestOtpPurpose = 'register' | 'password_reset';

const normalizeEmail = (email: string) => email.trim().toLowerCase();

// Mirrors otpHash() in modules/customers/customer-auth.service.ts (HMAC-SHA256 keyed by JWT_SECRET).
const otpHash = (email: string, purpose: TestOtpPurpose, code: string) =>
  createHmac('sha256', env.JWT_SECRET).update(`${purpose}:${normalizeEmail(email)}:${code}`).digest('hex');

/** Inserts a live OTP row with a known code (the real flow only emails/logs it) and returns the code. */
export async function seedCustomerOtp(email: string, purpose: TestOtpPurpose = 'register'): Promise<string> {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const normalized = normalizeEmail(email);
  await prisma.customerAuthOtp.create({
    data: { email: normalized, purpose, codeHash: otpHash(normalized, purpose, code), expiresAt: new Date(Date.now() + 10 * 60_000) },
  });
  return code;
}

export interface TestRegisterInput {
  name: string;
  email: string;
  password: string;
  phone?: string;
}

/** Registers a customer through POST /api/customer/auth/register using a freshly seeded OTP. */
export async function registerCustomerViaApi(app: Express, input: TestRegisterInput) {
  const otp = await seedCustomerOtp(input.email, 'register');
  return request(app).post('/api/customer/auth/register').send({ ...input, otp });
}

/** Removes OTP rows created for the given emails; call from afterAll. */
export async function cleanupCustomerOtps(emails: string[]) {
  await prisma.customerAuthOtp.deleteMany({ where: { email: { in: emails.map(normalizeEmail) } } });
}
