import bcrypt from 'bcryptjs';
import type { Response } from 'express';
import jwt from 'jsonwebtoken';
import { createHmac, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { env } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, HttpError } from '../../shared/errors/http-error.js';
import { sendMail } from '../../shared/mail/mailer.js';
import { logger } from '../../shared/observability/logger.js';
import { renderEmailTemplate } from '../../shared/mail/template-store.js';
import { CUSTOMER_ISSUER, TOKEN_AUDIENCE, revokeToken, sweepExpiredRevocations } from '../../shared/auth/revocation.js';
import { clearCsrfCookie, CUSTOMER_CSRF_COOKIE, issueCsrfCookie } from '../../shared/middleware/csrf.middleware.js';
import { CUSTOMER_SESSION_COOKIE, type CustomerClaims } from '../../shared/middleware/customer-auth.middleware.js';
import { RESET_TOKEN_TTL_MS, newResetToken, sha256Hex } from '../../shared/utils/crypto.js';
import type { CustomerRegisterInput } from './customer.schema.js';

export const hashPassword = (plain: string) => bcrypt.hash(plain, 10);

export type CustomerOtpPurpose = 'register' | 'password_reset';
const OTP_TTL_MS = 10 * 60_000;
const OTP_DAY_MS = 24 * 60 * 60_000;
const OTP_DAILY_LIMIT = 10;

const normalizeEmail = (email: string) => email.trim().toLowerCase();
const otpHash = (email: string, purpose: CustomerOtpPurpose, code: string) =>
  createHmac('sha256', env.JWT_SECRET).update(`${purpose}:${normalizeEmail(email)}:${code}`).digest('hex');

function otpMatches(expectedHex: string, actualHex: string) {
  const expected = Buffer.from(expectedHex, 'hex');
  const actual = Buffer.from(actualHex, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

/** Sends a six-digit code. First resend unlocks after 30 seconds; later sends after 60 seconds.
 * The database-backed 10-per-24-hour ceiling survives process restarts and multiple instances. */
export async function requestCustomerOtp(emailInput: string, purpose: CustomerOtpPurpose) {
  const email = normalizeEmail(emailInput);
  const customer = await prisma.customer.findUnique({ where: { email } });
  if (purpose === 'register' && customer) {
    throw conflict('An account with this email already exists.', [{ path: 'email', message: 'Already registered.' }]);
  }

  const since = new Date(Date.now() - OTP_DAY_MS);
  const [sendCount, latest] = await Promise.all([
    prisma.customerAuthOtp.count({ where: { email, purpose, createdAt: { gte: since } } }),
    prisma.customerAuthOtp.findFirst({ where: { email, purpose, createdAt: { gte: since } }, orderBy: { createdAt: 'desc' } }),
  ]);
  if (sendCount >= OTP_DAILY_LIMIT) {
    throw new HttpError(429, 'otp_daily_limit', 'OTP limit reached. Please try again after 24 hours.');
  }
  if (latest) {
    const cooldownSeconds = sendCount === 1 ? 30 : 60;
    const remaining = Math.ceil((latest.createdAt.getTime() + cooldownSeconds * 1000 - Date.now()) / 1000);
    if (remaining > 0) {
      throw new HttpError(429, 'otp_cooldown', `Please wait ${remaining} seconds before requesting another code.`, [
        { path: 'retryAfter', message: String(remaining) },
      ]);
    }
  }

  // Password recovery deliberately stays silent for unknown addresses to prevent account discovery.
  if (purpose === 'password_reset' && !customer) return { retryAfterSeconds: sendCount === 0 ? 30 : 60 };

  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  const template = await renderEmailTemplate(
    purpose === 'register' ? 'registration_otp' : 'password_reset_otp',
    { code, expiresMinutes: '10', name: customer?.name ?? '' },
  );
  const otpRow = await prisma.customerAuthOtp.create({
    data: { email, purpose, codeHash: otpHash(email, purpose, code), expiresAt: new Date(Date.now() + OTP_TTL_MS) },
  });
  try {
    const delivery = await sendMail(
      email,
      template.subject,
      template.text,
      { html: template.html },
    );
    if (!delivery.delivered && env.isProd) throw new Error('Email provider did not accept the OTP email.');
    if (!delivery.delivered) logger.warn('OTP code for %s: %s (email not delivered — no SMTP configured)', email, code);
  } catch (error) {
    // A failed delivery must not consume the user's cooldown/daily quota.
    await prisma.customerAuthOtp.delete({ where: { id: otpRow.id } }).catch(() => {});
    throw error;
  }
  return { retryAfterSeconds: sendCount === 0 ? 30 : 60 };
}

async function consumeCustomerOtp(emailInput: string, purpose: CustomerOtpPurpose, code: string) {
  const email = normalizeEmail(emailInput);
  const row = await prisma.customerAuthOtp.findFirst({
    where: { email, purpose, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  if (!row || !otpMatches(row.codeHash, otpHash(email, purpose, code))) {
    throw badRequest('The verification code is incorrect or has expired.', [{ path: 'otp', message: 'Invalid or expired code.' }]);
  }
  return row;
}

export function issueCustomerSession(res: Response, customer: { id: string; email: string; name: string }) {
  const token = jwt.sign({ sub: customer.id, email: customer.email, name: customer.name } satisfies CustomerClaims, env.JWT_SECRET, {
    expiresIn: `${env.CUSTOMER_SESSION_TTL_HOURS}h`,
    // M15: per-realm issuer/audience plus a per-token id, so this token can be
    // individually revoked (see revocation.ts) and can never replay as an owner token.
    issuer: CUSTOMER_ISSUER,
    audience: TOKEN_AUDIENCE,
    jwtid: randomUUID(),
  });
  res.cookie(CUSTOMER_SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: env.isProd ? 'none' : 'lax',
    secure: env.isProd,
    maxAge: env.CUSTOMER_SESSION_TTL_HOURS * 60 * 60 * 1000,
    path: '/',
    domain: env.cookieDomain,
  });
  return issueCsrfCookie(res, env.CUSTOMER_SESSION_TTL_HOURS * 60 * 60 * 1000, CUSTOMER_CSRF_COOKIE);
}

/**
 * Clears the customer session cookie. When the caller passes the raw session token (the
 * `ys_customer_session` cookie value — see the logout route), the token is revoked
 * server-side so it cannot be replayed after logout, and expired revocation rows are
 * swept opportunistically. Revocation is best-effort: a failure never blocks logout.
 */
export function clearCustomerSession(res: Response, rawToken?: string) {
  if (rawToken) void revokeToken(rawToken, 'customer').catch(() => {});
  void sweepExpiredRevocations().catch(() => {});
  res.clearCookie(CUSTOMER_SESSION_COOKIE, {
    httpOnly: true,
    sameSite: env.isProd ? 'none' : 'lax',
    secure: env.isProd,
    path: '/',
    domain: env.cookieDomain,
  });
  clearCsrfCookie(res, CUSTOMER_CSRF_COOKIE);
}

export async function verifyCustomerCredentials(email: string, password: string) {
  const customer = await prisma.customer.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!customer) return null;
  // Account in 14-day grace period → reactivate on successful login
  if (customer.deletedAt && customer.deletedAt > new Date()) {
    const ok = await bcrypt.compare(password, customer.passwordHash);
    if (!ok) return null;
    return prisma.customer.update({ where: { id: customer.id }, data: { deletedAt: null } });
  }
  // Past grace period → permanently inaccessible
  if (customer.deletedAt) return null;
  const ok = await bcrypt.compare(password, customer.passwordHash);
  return ok ? customer : null;
}

export async function registerCustomer(input: CustomerRegisterInput) {
  const email = input.email.trim().toLowerCase();
  const existing = await prisma.customer.findUnique({ where: { email } });
  if (existing) throw conflict('An account with this email already exists.', [{ path: 'email', message: 'Already registered.' }]);
  return prisma.customer.create({
    data: { name: input.name.trim(), email, phone: input.phone ?? '', passwordHash: await hashPassword(input.password) },
  });
}

export async function registerCustomerWithOtp(input: CustomerRegisterInput) {
  const email = normalizeEmail(input.email);
  const row = await consumeCustomerOtp(email, 'register', input.otp);
  const existing = await prisma.customer.findUnique({ where: { email } });
  if (existing) throw conflict('An account with this email already exists.', [{ path: 'email', message: 'Already registered.' }]);
  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    const consumed = await tx.customerAuthOtp.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (consumed.count !== 1) throw badRequest('This verification code has already been used.');
    return tx.customer.create({ data: { name: input.name.trim(), email, phone: input.phone ?? '', passwordHash } });
  });
}

export async function confirmPasswordResetWithOtp(emailInput: string, code: string, password: string, currentSessionToken?: string) {
  const email = normalizeEmail(emailInput);
  const customer = await prisma.customer.findUnique({ where: { email } });
  // Same generic error as a bad code: do not reveal whether an account exists.
  if (!customer) throw badRequest('The verification code is incorrect or has expired.', [{ path: 'otp', message: 'Invalid or expired code.' }]);
  const row = await consumeCustomerOtp(email, 'password_reset', code);
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const consumed = await tx.customerAuthOtp.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (consumed.count !== 1) throw badRequest('This verification code has already been used.');
    await tx.customer.update({ where: { id: customer.id }, data: { passwordHash } });
    await tx.customerAuthOtp.updateMany({
      where: { email, purpose: 'password_reset', id: { not: row.id }, usedAt: null },
      data: { usedAt: new Date() },
    });
  });
  if (currentSessionToken) await revokeToken(currentSessionToken, 'customer').catch(() => {});
}

/** Issues a one-hour reset link for the account, if there is one. Silent for unknown emails so the
 *  endpoint cannot be used to discover which emails have accounts. */
export async function requestPasswordReset(email: string): Promise<void> {
  const customer = await prisma.customer.findUnique({ where: { email: email.trim().toLowerCase() } });
  if (!customer) return;
  const { token, tokenHash } = newResetToken();
  await prisma.passwordResetToken.create({
    data: { customerId: customer.id, tokenHash, expiresAt: new Date(Date.now() + RESET_TOKEN_TTL_MS) },
  });
  const resetUrl = `${env.STOREFRONT_PUBLIC_URL.replace(/\/$/, '')}/reset-password?token=${token}`;
  await sendMail(customer.email, 'Reset your password', `Reset your password: ${resetUrl}\n\nThis link expires in 1 hour. If you didn't request this, ignore this email.`);
}

/**
 * Consumes a reset token and sets the new password. When the caller passes the current
 * session token (`currentSessionToken`, the `ys_customer_session` cookie value — see the
 * reset-confirm route), that token is revoked so the pre-change session cannot be reused.
 * Only the CURRENT token can be revoked this way: a jti identifies one token, and there
 * is no way to enumerate the user's other live sessions from here. A full "revoke all
 * sessions" needs a per-user session-version column — a follow-up, not this function.
 * Revocation failure never fails the password change.
 */
export async function confirmPasswordReset(token: string, password: string, currentSessionToken?: string): Promise<void> {
  const row = await prisma.passwordResetToken.findUnique({ where: { tokenHash: sha256Hex(token) } });
  if (!row || row.usedAt || row.expiresAt < new Date()) {
    throw badRequest('This reset link is invalid or has expired. Request a new one.', [{ path: 'token', message: 'Invalid or expired.' }]);
  }
  await prisma.$transaction([
    prisma.customer.update({ where: { id: row.customerId }, data: { passwordHash: await hashPassword(password) } }),
    prisma.passwordResetToken.update({ where: { id: row.id }, data: { usedAt: new Date() } }),
    // Any other outstanding reset links for this account are invalidated by the password change.
    prisma.passwordResetToken.deleteMany({ where: { customerId: row.customerId, id: { not: row.id }, usedAt: null } }),
  ]);
  if (currentSessionToken) {
    await revokeToken(currentSessionToken, 'customer').catch(() => {});
  }
}

/** Development convenience only (the route answers 404 in production). `null` when no account has this
 *  email, otherwise whether a live (unused, unexpired) reset request exists. The raw token was never
 *  stored (only its hash), so this can only confirm that a request exists — it cannot resurrect the
 *  link after the fact. Tests should read the link from the server console output, which prints it in
 *  full when SMTP is not configured. */
export async function hasPendingPasswordReset(email: string): Promise<boolean | null> {
  const customer = email ? await prisma.customer.findUnique({ where: { email } }) : null;
  if (!customer) return null;
  const row = await prisma.passwordResetToken.findFirst({
    where: { customerId: customer.id, usedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { createdAt: 'desc' },
  });
  return !!row;
}
