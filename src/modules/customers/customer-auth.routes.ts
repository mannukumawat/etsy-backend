import { Router } from 'express';
import { env } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { notFound, unauthorized } from '../../shared/errors/http-error.js';
import { route } from '../../shared/http/async-route.js';
import { requireCustomer } from '../../shared/middleware/customer-auth.middleware.js';
import { CUSTOMER_CSRF_COOKIE, issueCsrfCookie } from '../../shared/middleware/csrf.middleware.js';
import {
  customerLoginAccountLimiter,
  customerLoginIpLimiter,
  customerOtpRequestIpLimiter,
  passwordResetConfirmLimiter,
  registerLimiter,
} from '../../shared/middleware/rate-limit.middleware.js';
import {
  clearCustomerSession,
  confirmPasswordResetWithOtp,
  hasPendingPasswordReset,
  issueCustomerSession,
  registerCustomerWithOtp,
  requestCustomerOtp,
  verifyCustomerCredentials,
} from './customer-auth.service.js';
import { toCustomerPublic } from './customer.mapper.js';
import { customerLoginSchema, customerRegisterSchema, passwordResetConfirmSchema, passwordResetRequestSchema, registrationOtpRequestSchema } from './customer.schema.js';

// Customer-facing auth (public). Independent of owner auth (modules/admin-auth) — a separate cookie, a
// separate account table, no interaction between the two.

export const customerAuthRouter = Router();

customerAuthRouter.post(
  '/register/request-otp',
  customerOtpRequestIpLimiter,
  route(async (req, res) => {
    const { email } = registrationOtpRequestSchema.parse(req.body);
    const result = await requestCustomerOtp(email, 'register');
    res.json({ ok: true, ...result });
  }),
);

customerAuthRouter.post(
  '/register',
  registerLimiter,
  route(async (req, res) => {
    const input = customerRegisterSchema.parse(req.body);
    const customer = await registerCustomerWithOtp(input);
    const csrfToken = issueCustomerSession(res, customer);
    res.status(201).json({ customer: toCustomerPublic(customer), csrfToken });
  }),
);

customerAuthRouter.post(
  '/login',
  customerLoginIpLimiter,
  customerLoginAccountLimiter,
  route(async (req, res) => {
    const { email, password, timezone, prefCurrency, loginCountry } = customerLoginSchema.parse(req.body);
    const customer = await verifyCustomerCredentials(email, password);
    if (!customer) throw unauthorized('Email or password is incorrect.');
    await prisma.customer.update({
      where: { id: customer.id },
      data: {
        lastLoginAt: new Date(),
        ...(timezone && { timezone }),
        ...(prefCurrency && { prefCurrency }),
        ...(loginCountry && { loginCountry }),
      },
    });
    const csrfToken = issueCustomerSession(res, customer);
    res.json({ customer: toCustomerPublic(customer), csrfToken });
  }),
);

customerAuthRouter.post('/logout', (req, res) => {
  clearCustomerSession(res, req.cookies?.ys_customer_session);
  res.json({ ok: true });
});

customerAuthRouter.get('/me', requireCustomer, async (req, res, next) => {
  try {
    const customer = await prisma.customer.findUnique({ where: { id: req.customer!.sub } });
    if (!customer) throw unauthorized();
    const existingToken = (req.cookies as Record<string, string> | undefined)?.[CUSTOMER_CSRF_COOKIE];
    const csrfToken = existingToken || issueCsrfCookie(res, env.CUSTOMER_SESSION_TTL_HOURS * 60 * 60 * 1000, CUSTOMER_CSRF_COOKIE);
    res.json({ customer: toCustomerPublic(customer), csrfToken });
  } catch (e) {
    next(e);
  }
});

// Always responds { ok: true } regardless of whether the email exists, so the endpoint cannot be used
// to discover which emails have accounts.
customerAuthRouter.post(
  '/password-reset/request',
  customerOtpRequestIpLimiter,
  route(async (req, res) => {
    const { email } = passwordResetRequestSchema.parse(req.body);
    const result = await requestCustomerOtp(email, 'password_reset');
    res.json({ ok: true, ...result });
  }),
);

customerAuthRouter.post(
  '/password-reset/confirm',
  passwordResetConfirmLimiter,
  route(async (req, res) => {
    const { email, otp, password } = passwordResetConfirmSchema.parse(req.body);
    await confirmPasswordResetWithOtp(email, otp, password, req.cookies?.ys_customer_session);
    res.json({ ok: true });
  }),
);

// Development convenience only: with no email provider configured there is nowhere else to see the
// reset link while testing. Returns 404 in production so it can never be used to bypass email.
customerAuthRouter.get(
  '/dev/reset-link',
  route(async (req, res) => {
    if (env.isProd) throw notFound();
    const email = String(req.query.email ?? '').trim().toLowerCase();
    const hasPendingReset = await hasPendingPasswordReset(email);
    if (hasPendingReset === null) return res.json({ resetUrl: null });
    res.json({ hasPendingReset });
  }),
);
