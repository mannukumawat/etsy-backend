import rateLimit, { type Options } from 'express-rate-limit';
import type { Request } from 'express';

// In-memory limiters: correct for a single backend process (this store's deployment model — see
// README). Running more than one backend instance behind a load balancer would give each instance its
// own counters, effectively multiplying the limits by the instance count — if this ever moves to a
// multi-instance deployment, swap the `store` option here for a shared one (e.g. `rate-limit-redis`).
//
// Every route below is protected by TWO independent limiters where an account identifier is available:
// a per-IP limiter (stops one source hammering many accounts) and a per-account limiter (stops
// credential stuffing / targeted abuse of one account from many rotating IPs — a single combined
// IP+email key would let an attacker reset either half to bypass it, so the two are tracked and
// enforced separately, both must pass).

function emailKey(req: Request): string {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  return email || 'no-email';
}

/** `windowMs` is the limiter's own window — used as the Retry-After estimate. express-rate-limit also
 *  sets the precise `RateLimit-Reset` response header itself (via `standardHeaders: true` below), so a
 *  client that wants the exact reset time already has it; this is a reasonable, simpler upper bound for
 *  `Retry-After`, which only needs to be "a sensible number of seconds", not exact. */
function jsonHandler(message: string, windowMs: number): Options['handler'] {
  return (_req, res) => {
    const retryAfterSeconds = Math.max(1, Math.ceil(windowMs / 1000));
    res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
      error: {
        code: 'rate_limited',
        message,
        issues: [{ path: 'retryAfter', message: `Try again in about ${retryAfterSeconds} seconds.` }],
      },
    });
  };
}

const base = {
  standardHeaders: true, // RateLimit-*
  legacyHeaders: false,
  skipSuccessfulRequests: false,
} as const;

/** Owner and customer login: 30/min per IP, 20/min per attempted account. */
const LOGIN_WINDOW_MS = 60_000;
const createLoginIpLimiter = () => rateLimit({
  ...base,
  windowMs: LOGIN_WINDOW_MS,
  limit: 30,
  handler: jsonHandler('Too many sign-in attempts from this network. Please wait a moment and try again.', LOGIN_WINDOW_MS),
});
const createLoginAccountLimiter = () => rateLimit({
  ...base,
  windowMs: LOGIN_WINDOW_MS,
  limit: 20,
  keyGenerator: emailKey,
  handler: jsonHandler('Too many sign-in attempts for this account. Please wait a moment and try again.', LOGIN_WINDOW_MS),
});

// Owner and customer authentication are separate security realms. Independent stores prevent failed
// attempts in one realm from throttling the other when the same email address is used in both.
export const ownerLoginIpLimiter = createLoginIpLimiter();
export const ownerLoginAccountLimiter = createLoginAccountLimiter();
export const customerLoginIpLimiter = createLoginIpLimiter();
export const customerLoginAccountLimiter = createLoginAccountLimiter();

/** Registration: 10/hour per IP — slows mass account creation without blocking a shared office IP. */
const REGISTER_WINDOW_MS = 60 * 60_000;
export const registerLimiter = rateLimit({
  ...base,
  windowMs: REGISTER_WINDOW_MS,
  limit: 10,
  handler: jsonHandler('Too many accounts created from this network recently. Please try again later.', REGISTER_WINDOW_MS),
});

/** OTP email requests: the exact per-email cooldown and 10/24h ceiling are persisted in MySQL.
 * This coarser IP guard only stops one network from spraying codes across many addresses. */
const OTP_REQUEST_IP_WINDOW_MS = 60 * 60_000;
export const customerOtpRequestIpLimiter = rateLimit({
  ...base,
  windowMs: OTP_REQUEST_IP_WINDOW_MS,
  limit: 30,
  handler: jsonHandler('Too many verification-code requests from this network. Please try again later.', OTP_REQUEST_IP_WINDOW_MS),
});

/** Password-reset request: 5/hour per IP, 3/hour per target email (independent of whether the account
 *  exists — the route itself never reveals that either way). */
const RESET_REQUEST_WINDOW_MS = 60 * 60_000;
export const passwordResetIpLimiter = rateLimit({
  ...base,
  windowMs: RESET_REQUEST_WINDOW_MS,
  limit: 5,
  handler: jsonHandler('Too many password reset requests from this network. Please try again later.', RESET_REQUEST_WINDOW_MS),
});
export const passwordResetAccountLimiter = rateLimit({
  ...base,
  windowMs: RESET_REQUEST_WINDOW_MS,
  limit: 3,
  keyGenerator: emailKey,
  handler: jsonHandler('Too many password reset requests for this account. Please try again later.', RESET_REQUEST_WINDOW_MS),
});

/** Password-reset token verification (confirm): 10/hour per IP. The token itself is unguessable
 *  (32 random bytes), but still throttled as defense in depth. */
const RESET_CONFIRM_WINDOW_MS = 60 * 60_000;
export const passwordResetConfirmLimiter = rateLimit({
  ...base,
  windowMs: RESET_CONFIRM_WINDOW_MS,
  limit: 10,
  handler: jsonHandler('Too many attempts. Please request a new reset link.', RESET_CONFIRM_WINDOW_MS),
});

/** Guest order lookup — both the number+email "track" endpoint and the token-gated "/:id" endpoint:
 *  20/15min per IP. Generous enough for a customer refreshing their confirmation page, tight enough to
 *  make scripted number/email matching impractical. */
const ORDER_LOOKUP_WINDOW_MS = 15 * 60_000;
export const orderLookupLimiter = rateLimit({
  ...base,
  windowMs: ORDER_LOOKUP_WINDOW_MS,
  limit: 20,
  handler: jsonHandler('Too many order lookups from this network. Please wait a few minutes and try again.', ORDER_LOOKUP_WINDOW_MS),
});

/** Coupon validation: 30/10min per IP — enough for a shopper retyping a code, tight enough to make
 *  brute-forcing active coupon codes impractical. */
const COUPON_WINDOW_MS = 10 * 60_000;
export const couponValidationLimiter = rateLimit({
  ...base,
  windowMs: COUPON_WINDOW_MS,
  limit: 30,
  handler: jsonHandler('Too many coupon checks from this network. Please wait a few minutes and try again.', COUPON_WINDOW_MS),
});

/** Coarse floor over the whole public API surface — catches scraping/listing abuse that doesn't fit a
 *  more specific limiter above, without getting in the way of normal browsing. */
const PUBLIC_API_WINDOW_MS = 60_000;
export const publicApiLimiter = rateLimit({
  ...base,
  windowMs: PUBLIC_API_WINDOW_MS,
  limit: 300,
  handler: jsonHandler('Too many requests from this network. Please slow down.', PUBLIC_API_WINDOW_MS),
});

/** Review create/edit/delete: 20/hour per IP — generous for a real shopper, tight against spam. */
const REVIEW_WRITE_WINDOW_MS = 60 * 60_000;
export const reviewWriteLimiter = rateLimit({
  ...base,
  windowMs: REVIEW_WRITE_WINDOW_MS,
  limit: 20,
  handler: jsonHandler('Too many review changes from this network. Please try again later.', REVIEW_WRITE_WINDOW_MS),
});

/** Checkout money endpoints (POST /checkout/totals, /orders, /razorpay/create-order): 60/min per
 *  IP. Tight enough to slow scripted checkout abuse; the global 300/min floor still applies. */
const CHECKOUT_WINDOW_MS = 60_000;
export const checkoutLimiter = rateLimit({
  ...base,
  windowMs: CHECKOUT_WINDOW_MS,
  limit: 60,
  handler: jsonHandler('Too many checkout requests from this network. Please wait a moment and try again.', CHECKOUT_WINDOW_MS),
});

/** Wallet top-up create/verify: 30/min per IP — top-ups move money, so they get a tighter
 *  limit than plain checkout reads. */
const TOPUP_WINDOW_MS = 60_000;
export const topupLimiter = rateLimit({
  ...base,
  windowMs: TOPUP_WINDOW_MS,
  limit: 30,
  handler: jsonHandler('Too many wallet top-up requests from this network. Please wait a moment and try again.', TOPUP_WINDOW_MS),
});

/** Newsletter subscribe/unsubscribe: 10/min per IP — anonymous endpoints are cheap to spam. */
const NEWSLETTER_WINDOW_MS = 60_000;
export const newsletterLimiter = rateLimit({
  ...base,
  windowMs: NEWSLETTER_WINDOW_MS,
  limit: 10,
  handler: jsonHandler('Too many newsletter requests from this network. Please wait a moment and try again.', NEWSLETTER_WINDOW_MS),
});

/** Contact form: 10/min per IP — anonymous, so it gets its own limiter instead of relying
 *  on the coarse global floor. */
const CONTACT_WINDOW_MS = 60_000;
export const contactLimiter = rateLimit({
  ...base,
  windowMs: CONTACT_WINDOW_MS,
  limit: 10,
  handler: jsonHandler('Too many messages from this network. Please wait a moment and try again.', CONTACT_WINDOW_MS),
});

/** Buyer offers: 20/min per IP. Offers are signed-in only, this just stops scripted spam. */
const OFFER_WINDOW_MS = 60_000;
export const offerLimiter = rateLimit({
  ...base,
  windowMs: OFFER_WINDOW_MS,
  limit: 20,
  handler: jsonHandler('Too many offers from this network. Please wait a moment and try again.', OFFER_WINDOW_MS),
});

/** "Notify me when it's back": 10/min per IP, anonymous endpoint. */
const RESTOCK_WINDOW_MS = 60_000;
export const restockRequestLimiter = rateLimit({
  ...base,
  windowMs: RESTOCK_WINDOW_MS,
  limit: 10,
  handler: jsonHandler('Too many requests from this network. Please wait a moment and try again.', RESTOCK_WINDOW_MS),
});
