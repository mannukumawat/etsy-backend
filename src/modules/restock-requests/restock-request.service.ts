import { env } from '../../shared/config/env.js';
import { prisma } from '../../shared/database/prisma.js';
import { sendMail } from '../../shared/mail/mailer.js';
import { renderEmailTemplate } from '../../shared/mail/template-store.js';
import { errorMessage, logger } from '../../shared/observability/logger.js';

// "Notify me when it's back" (Phase 7a). Anyone can leave an email on a sold-out product that has
// `allowRestockRequests`. When the product's stock pool goes from 0 to above 0, every pending request gets
// ONE mail and `notifiedAt` is set. The check is scheduled slightly after the stock change and re-reads the
// stock, so it works from any pool-increment path (even inside a transaction) and never fires on a rollback.

/**
 * Stores the request. Always resolves the same way whether or not the email is new, the product is
 * sold out, or the product accepts requests, so the endpoint cannot be used to probe anything.
 */
export async function createRestockRequest(slug: string, email: string, customerId: string | null): Promise<void> {
  const product = await prisma.product.findUnique({ where: { slug }, select: { id: true, status: true, allowRestockRequests: true, stock: true } });
  if (!product || product.status !== 'active' || !product.allowRestockRequests) return;
  const normalized = email.trim().toLowerCase();
  const existing = await prisma.restockRequest.findUnique({ where: { productId_email: { productId: product.id, email: normalized } } });
  if (existing) {
    // A repeat request after an earlier alert re-arms it.
    if (existing.notifiedAt) await prisma.restockRequest.update({ where: { id: existing.id }, data: { notifiedAt: null } });
    return;
  }
  try {
    await prisma.restockRequest.create({ data: { productId: product.id, email: normalized, customerId } });
  } catch (error) {
    // Two identical requests racing: the unique key makes the second a harmless no-op.
    if ((error as { code?: string }).code !== 'P2002') throw error;
  }
}

/** Mails every pending request of a product that is in stock. Best-effort: logs failures, never throws. */
export async function notifyRestockSubscribers(productId: string): Promise<number> {
  try {
    const product = await prisma.product.findUnique({ where: { id: productId }, select: { slug: true, nameEn: true, stock: true, status: true } });
    if (!product || product.stock <= 0 || product.status !== 'active') return 0;
    const pending = await prisma.restockRequest.findMany({ where: { productId, notifiedAt: null }, take: 500 });
    let sent = 0;
    for (const request of pending) {
      // Claim the row atomically BEFORE mailing: two timers firing for the same restock cannot both pass this
      // conditional update, so a subscriber is mailed at most once. A failed send releases the claim again.
      const claim = await prisma.restockRequest.updateMany({ where: { id: request.id, notifiedAt: null }, data: { notifiedAt: new Date() } });
      if (claim.count === 0) continue;
      try {
        const template = await renderEmailTemplate('restock_alert', {
          productName: product.nameEn,
          productUrl: `${env.STOREFRONT_PUBLIC_URL.replace(/\/$/, '')}/product/${product.slug}`,
        });
        await sendMail(request.email, template.subject, template.text, { html: template.html });
        sent++;
      } catch (error) {
        logger.warn('restock alert failed', { requestId: request.id, error: errorMessage(error) });
        // Hand the request back so the next restock retries it (best-effort: ignore a failure to release).
        await prisma.restockRequest.updateMany({ where: { id: request.id }, data: { notifiedAt: null } }).catch(() => undefined);
      }
    }
    return sent;
  } catch (error) {
    logger.warn('restock notify failed', { productId, error: errorMessage(error) });
    return 0;
  }
}

/** Delay before the post-change check, long enough for the surrounding transaction to commit. */
export const RESTOCK_CHECK_DELAY_MS = 1500;

/**
 * The ONE hook every stock-pool increment calls with the before/after values it already has.
 * Only a 0 -> positive transition schedules a check; everything else returns immediately.
 */
export function emitRestockIfBackInStock(productId: string, before: number, after: number): void {
  if (!(before <= 0 && after > 0)) return;
  const timer = setTimeout(() => { void notifyRestockSubscribers(productId); }, RESTOCK_CHECK_DELAY_MS);
  timer.unref?.();
}

export async function listRestockRequests(productId: string) {
  const rows = await prisma.restockRequest.findMany({ where: { productId }, orderBy: { createdAt: 'desc' }, take: 200 });
  return {
    pending: rows.filter((r) => !r.notifiedAt).length,
    items: rows.map((r) => ({ id: r.id, email: r.email, createdAt: r.createdAt.toISOString(), notifiedAt: r.notifiedAt?.toISOString() ?? null })),
  };
}
