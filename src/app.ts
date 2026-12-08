import compression from 'compression';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express from 'express';
import helmet from 'helmet';
import { assertRequiredTables } from './shared/database/schema-check.js';
import { registerNotificationEventHandler } from './shared/events/notification-events.js';
import { handleNotificationEvent } from './modules/notifications/notification.service.js';
import { attachOwner, requireOwner } from './shared/middleware/auth.middleware.js';
import { requireCsrf } from './shared/middleware/csrf.middleware.js';
import { attachCustomer } from './shared/middleware/customer-auth.middleware.js';
import { assertDatabaseReachable } from './shared/database/prisma.js';
import { env } from './shared/config/env.js';
import { errorHandler } from './shared/http/error-handler.js';
import { notFound } from './shared/errors/http-error.js';
import { route } from './shared/http/async-route.js';
import { createHealthRouter } from './shared/observability/health.js';
import { requestId, requestLogger } from './shared/observability/request-logging.js';
import { publicApiLimiter } from './shared/middleware/rate-limit.middleware.js';
import { adminAuthRouter } from './modules/admin-auth/admin-auth.routes.js';
import { categoryRouter } from './modules/categories/category.routes.js';
import { productRouter } from './modules/products/product.routes.js';
import { contentRouter } from './modules/content/admin-content.routes.js';
import { publicContentRouter } from './modules/content/content.routes.js';
import { adminCustomersRouter } from './modules/customers/admin-customer.routes.js';
import { adminDashboardRouter } from './modules/dashboard/dashboard.routes.js';
import { adminOrdersRouter } from './modules/orders/admin-order.routes.js';
import { paymentRecoveryRouter } from './modules/orders/payment-recovery.routes.js';
import { checkoutRouter } from './modules/checkout/checkout.routes.js';
import { orderTrackRouter } from './modules/orders/order.routes.js';
import { collectionsRouter } from './modules/collections/admin-collection.routes.js';
import { publicCollectionsRouter } from './modules/collections/collection.routes.js';
import { couponsRouter } from './modules/coupons/coupon.routes.js';
import { salesRouter } from './modules/sales/sale.routes.js';
import { attributesRouter, publicAttributesRouter } from './modules/attributes/attribute.routes.js';
import { processingProfilesRouter } from './modules/processing-profiles/processing-profile.routes.js';
import { shippingProfilesRouter } from './modules/shipping-profiles/shipping-profile.routes.js';
import { returnPoliciesRouter } from './modules/return-policies/return-policy.routes.js';
import { navLinksRouter } from './modules/navigation/admin-nav.routes.js';
import { publicNavLinksRouter } from './modules/navigation/nav.routes.js';
import { customerAuthRouter } from './modules/customers/customer-auth.routes.js';
import { customerRouter } from './modules/customers/customer.routes.js';
import { customerOffersRouter } from './modules/offers/customer-offer.routes.js';
import { adminOffersRouter } from './modules/offers/admin-offer.routes.js';
import { adminRestockRouter, publicRestockRouter } from './modules/restock-requests/restock-request.routes.js';
import { inventoryRouter } from './modules/inventory/inventory.routes.js';
import { adminMediaRouter } from './modules/media/admin-media.routes.js';
import { mediaRouter } from './modules/media/media.routes.js';
import { storefrontCategoryRouter } from './modules/categories/storefront-category.routes.js';
import { storefrontProductRouter } from './modules/products/storefront-product.routes.js';
import { contactRouter } from './modules/contacts/contact.routes.js';
import { newsletterRouter } from './modules/newsletter/newsletter.routes.js';
import { publicReviewsRouter } from './modules/reviews/review.routes.js';
import { customerReviewsRouter } from './modules/reviews/customer-review.routes.js';
import { adminReviewsRouter } from './modules/reviews/admin-review.routes.js';
import { adminReturnsRouter } from './modules/returns/admin-return.routes.js';
import { adminContactsRouter } from './modules/contacts/admin-contact.routes.js';
import { adminEmailTemplateRouter } from './modules/email-templates/admin-email-template.routes.js';
import { adminHelpRouter } from './modules/help/admin-help.routes.js';
import { publicHelpRouter } from './modules/help/help.routes.js';
import { importExportRouter } from './modules/import-export/import-export.routes.js';
import { customerCancelRouter } from './modules/returns/customer-cancel.routes.js';
import { customerReturnsRouter } from './modules/returns/customer-return.routes.js';
import { customerExchangesRouter } from './modules/exchanges/customer-exchange.routes.js';
import { customerBankAccountsRouter } from './modules/bank-accounts/bank-account.routes.js';
import { customerUpiRouter } from './modules/bank-accounts/upi.routes.js';
import { adminExchangesRouter } from './modules/exchanges/admin-exchange.routes.js';
import { translationsRouter } from './modules/translations/translation.routes.js';
import { uiI18nPublicRouter } from './modules/ui-i18n/ui-i18n.routes.js';
import { stripHindiResponses, translateResponses } from './modules/translations/translation.middleware.js';
import { settingsRouter } from './modules/settings/admin-settings.routes.js';
import { publicSettingsRouter } from './modules/settings/settings.routes.js';
import { customerNotificationsRouter } from './modules/notifications/notification.routes.js';
import { adminNotificationsRouter } from './modules/notifications/admin-notification.routes.js';
import { cronNotificationsRouter } from './modules/notifications/cron-notification.routes.js';
import { walletRouter } from './modules/wallet/wallet.routes.js';
import { adminWalletRouter } from './modules/wallet/admin-wallet.routes.js';
import { handleWalletRazorpayWebhook } from './modules/wallet/webhook.handler.js';
import { handleOrderRazorpayWebhook } from './modules/checkout/order-webhook.handler.js';

/** Minimum response size worth compressing (M17). The `compression` package only
 *  gzips JSON responses above this size when the client sends Accept-Encoding: gzip. */
const COMPRESSION_MIN_BYTES = 1024;

/** The boot schema check runs once per instance: /health stays a cheap probe afterwards. */
let schemaChecked = false;

export function createApp() {
  const app = express();

  // M19: request IDs + structured request logging go first, so every request —
  // including ones rejected later by auth or rate limiting — is logged once with
  // its ID. The health probes are mounted before the public-API rate limiter for
  // the same reason: a probe must never be throttled by what it is probing.
  app.use(requestId);
  app.use(requestLogger);
  app.use('/api/health', createHealthRouter({ checkDatabase: assertDatabaseReachable }));

  // Only meaningful when actually deployed behind a reverse proxy/load balancer — see the TRUST_PROXY
  // comment in env.ts. Must be set deliberately: trusting X-Forwarded-For with no real proxy in front
  // lets any client spoof their apparent IP and dodge the per-IP rate limiters below.
  app.set('trust proxy', env.trustProxy);
  // L5: Express defaults to weak ETags; stating it here makes the caching contract explicit
  // instead of relying on a framework default nobody remembers.
  app.set('etag', 'weak');

  // C7: the notification event handler must live in createApp, not only in server.ts —
  // the Vercel entrypoint (api/index.ts) only calls createApp(), so without this every
  // emitted notification event was silently dropped in production (no inbox, no push).
  registerNotificationEventHandler(handleNotificationEvent);

  app.use(
    helmet({
      // This is a JSON API (plus raw image bytes under /media), never HTML — a content-security-policy
      // response header has no script/style surface to protect here, and a default-source policy would
      // be actively wrong for the many data: and cross-origin image loads the storefront/admin do.
      contentSecurityPolicy: false,
      // The storefront and admin run on different ports than this API and load product/media images
      // and fetch JSON cross-origin. Helmet's default ('same-origin') would make browsers that enforce
      // Cross-Origin-Resource-Policy block exactly that. CORS (below) already governs which origins may
      // read responses via fetch/XHR; this only affects the separate no-cors path (`<img src>` etc.).
      crossOriginResourcePolicy: { policy: 'cross-origin' },
      // HSTS only makes sense once this is actually served over HTTPS (true in production; local dev is
      // plain http://localhost, where the header would be inert at best and confusing at worst).
      hsts: env.isProd,
      referrerPolicy: { policy: 'no-referrer' },
    }),
  );

  app.use(
    cors({
      origin(origin, cb) {
        // Same-origin/curl requests have no Origin header; browsers always send one.
        if (!origin || env.corsOrigins.includes(origin)) return cb(null, true);
        cb(new Error(`Origin ${origin} is not allowed. Add it to CORS_ORIGINS.`));
      },
      credentials: true,
    }),
  );
  // M17: gzip JSON responses over 1 KB. (Vercel's edge may also compress, but that is
  // not verified from source — the app compresses its own responses either way.)
  app.use(compression({ threshold: COMPRESSION_MIN_BYTES }));
  // Keep Admin-managed storefront JSON out of browser/edge caches. Immutable media uses
  // a separate long-lived caching policy because a changed asset receives a new media ID.
  // M20: the currency cron path is excluded (a cron response must never be served from the
  // edge cache), and the window is short (30 s cache, 60 s stale-while-revalidate).
  // NOTE: there is no edge purge on product/settings save — purging needs a Vercel API
  // token, which this project does not have, so app code cannot invalidate the edge
  // cache; serving these responses with no-store makes a manual refresh deterministic.
  app.use((req, res, next) => {
    const cacheablePublicGet =
      req.method === 'GET' &&
      !req.path.startsWith('/api/settings/cron/') &&
      /^\/api\/(products|categories|settings|content|help|i18n|nav-links|collections|attributes)(\/|$)/.test(req.path);
    // These responses are changed by Admin and there is no edge-purge integration.
    // A storefront refresh must therefore reach the current database state.
    if (cacheablePublicGet) res.set('Cache-Control', 'no-store');
    next();
  });
  // Raw-body webhooks MUST be mounted before express.json() — once express.json() runs the Buffer
  // is gone and signature verification against the raw body is impossible.
  app.post('/api/webhooks/wallet/razorpay', express.raw({ type: 'application/json' }), route(handleWalletRazorpayWebhook));
  app.post('/api/webhooks/orders/razorpay', express.raw({ type: 'application/json' }), route(handleOrderRazorpayWebhook));

  // Image uploads arrive as base64 JSON, so allow a larger body than the default 100kb.
  app.use(express.json({ limit: '12mb' }));
  app.use(cookieParser());
  app.use(attachOwner);
  app.use(attachCustomer);
  // After attachOwner/attachCustomer (needs req.owner/req.customer) and before every router.
  app.use(requireCsrf);
  app.use('/api', publicApiLimiter);

  app.use(stripHindiResponses);
  app.use(translateResponses);

  app.get(
    '/health',
    route(async (_req, res) => {
      await assertDatabaseReachable();
      // Boot schema check (C9): fail loudly if a required table is missing, but only
      // once per instance — /health is probed often and must stay cheap.
      if (!schemaChecked) {
        await assertRequiredTables();
        schemaChecked = true;
      }
      res.json({ ok: true, service: 'your-store-backend', env: env.NODE_ENV, time: new Date().toISOString() });
    }),
  );

  app.use('/media', mediaRouter);
  // Owner login/logout/me must be mounted before the owner gate below. In particular, importExportRouter
  // installs requireOwner at router level and would otherwise reject /auth/login.
  app.use('/api/admin/auth', adminAuthRouter);
  app.use('/api/notifications/cron', cronNotificationsRouter);
  // Everything under /api/admin from here on requires a valid owner session — including paths no router
  // below handles (those answer 401, not 404, to anonymous callers).
  app.use('/api/admin', requireOwner);
  app.use('/api/admin/categories', categoryRouter);
  // Import/export mounts BEFORE productRouter: its GET /products/template and /products/export
  // would otherwise be swallowed by productRouter.get('/:id') (id='template'/'export' -> 404).
  app.use('/api/admin', importExportRouter);
  app.use('/api/admin/products', productRouter);
  app.use('/api/admin/media', adminMediaRouter);
  app.use('/api/admin/settings', settingsRouter);
  app.use('/api/admin/inventory', inventoryRouter);
  app.use('/api/admin/content', contentRouter);
  app.use('/api/admin/coupons', couponsRouter);
  app.use('/api/admin/sales', salesRouter);
  app.use('/api/admin/attributes', attributesRouter);
  app.use('/api/admin/processing-profiles', processingProfilesRouter);
  app.use('/api/admin/shipping-profiles', shippingProfilesRouter);
  app.use('/api/admin/return-policies', returnPoliciesRouter);
  app.use('/api/admin/orders', adminOrdersRouter);
  app.use('/api/admin/payment-recoveries', paymentRecoveryRouter);
  app.use('/api/admin/customers', adminCustomersRouter);
  app.use('/api/admin/offers', adminOffersRouter);
  app.use('/api/admin/restock-requests', adminRestockRouter);
  app.use('/api/admin/dashboard', adminDashboardRouter);
  app.use('/api/admin/nav-links', navLinksRouter);
  app.use('/api/admin/collections', collectionsRouter);
  app.use('/api/admin/reviews', adminReviewsRouter);
  app.use('/api/admin/returns', adminReturnsRouter);
  app.use('/api/admin/notifications', adminNotificationsRouter);
  app.use('/api/admin/wallet', adminWalletRouter);
  app.use('/api/admin/exchanges', adminExchangesRouter);
  app.use('/api/admin/contacts', adminContactsRouter);
  app.use('/api/admin/email-templates', adminEmailTemplateRouter);
  app.use('/api/admin/help', adminHelpRouter);
  app.use('/api/help', publicHelpRouter);
  app.use('/api/admin/translations', translationsRouter);
  app.use('/api/settings', publicSettingsRouter);
  app.use('/api/content', publicContentRouter);
  app.use('/api/customer/auth', customerAuthRouter);
  app.use('/api/customer/reviews', customerReviewsRouter);
  app.use('/api/customer/returns', customerReturnsRouter);
  app.use('/api/customer/exchanges', customerExchangesRouter);
  app.use('/api/customer/notifications', customerNotificationsRouter);
  app.use('/api/customer/wallet', walletRouter);
  app.use('/api/customer/bank-accounts', customerBankAccountsRouter);
  app.use('/api/customer/upi-ids', customerUpiRouter);
  app.use('/api/customer/orders', customerCancelRouter);
  app.use('/api/customer/offers', customerOffersRouter);
  app.use('/api/customer', customerRouter);
  app.use('/api/checkout', checkoutRouter);
  app.use('/api/orders', orderTrackRouter);
  app.use('/api/i18n', uiI18nPublicRouter);
  app.use('/api/nav-links', publicNavLinksRouter);
  app.use('/api/collections', publicCollectionsRouter);
  app.use('/api', publicReviewsRouter);
  app.use('/api', storefrontCategoryRouter);
  app.use('/api/attributes', publicAttributesRouter);
  app.use('/api', publicRestockRouter);
  app.use('/api', storefrontProductRouter);
  app.use('/api', contactRouter);
  app.use('/api', newsletterRouter);

  app.use((_req, _res, next) => next(notFound('No such endpoint.')));
  app.use(errorHandler);

  return app;
}
