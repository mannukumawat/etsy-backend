import { prisma } from '../../shared/database/prisma.js';
import type { LineExtras } from './order.mapper.js';

/**
 * `cancelled_qty` / `returned_qty` live on order_lines as real Prisma model fields
 * (OrderLine.cancelledQty / returnedQty, migration 20261121010000), but the
 * storefront mapper reads them with a small raw query and attaches them to the
 * storefront order lines.
 */
export async function loadLineExtras(orderIds: string[]): Promise<LineExtras> {
  const extras: LineExtras = new Map();
  if (!orderIds.length) return extras;
  const marks = orderIds.map(() => '?').join(',');
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ id: string; cancelled_qty: number | bigint; returned_qty: number | bigint; exchanged_qty: number | bigint }>>(
      `SELECT id, cancelled_qty, returned_qty, exchanged_qty FROM order_lines WHERE orderId IN (${marks})`,
      ...orderIds,
    );
    for (const r of rows) extras.set(r.id, { cancelledQty: Number(r.cancelled_qty) || 0, returnedQty: Number(r.returned_qty) || 0, exchangedQty: Number(r.exchanged_qty) || 0 });
  } catch {
    // Columns missing (migration not run yet): fall back to zeros rather than breaking order pages.
  }

  // Attach return references: find the latest non-withdrawn return per order line.
  if (extras.size > 0) {
    try {
      const lineIds = [...extras.keys()];
      const lineMks = lineIds.map(() => '?').join(',');
      const retRows = await prisma.$queryRawUnsafe<Array<{
        order_line_id: string;
        reference: string;
        status: string;
        refund_amount: number | bigint | null;
      }>>(
        `SELECT order_line_id, reference, status, refund_amount FROM return_requests WHERE order_line_id IN (${lineMks}) AND status NOT IN ('withdrawn','rejected') ORDER BY requested_at DESC`,
        ...lineIds,
      );
      const retSeen = new Set<string>();
      for (const r of retRows) {
        if (retSeen.has(r.order_line_id)) continue;
        retSeen.add(r.order_line_id);
        const e = extras.get(r.order_line_id);
        if (e) {
          e.returnRef = r.reference;
          e.returnStatus = r.status;
          e.returnRefundAmount = r.refund_amount != null ? Number(r.refund_amount) : null;
        }
      }
    } catch { /* return_requests table missing — skip */ }
  }

  // Attach exchange references: find the latest non-withdrawn exchange per order line.
  if (extras.size > 0) {
    try {
      const lineIds = [...extras.keys()];
      const lineMks = lineIds.map(() => '?').join(',');
      const exchRows = await prisma.$queryRawUnsafe<Array<{
        order_line_id: string;
        reference: string;
        price_difference: number | bigint;
        requested_qty: number | bigint;
        status: string;
        replacement_variant_id: string;
      }>>(
        `SELECT order_line_id, reference, price_difference, requested_qty, status, replacement_variant_id FROM exchange_requests WHERE order_line_id IN (${lineMks}) AND status NOT IN ('withdrawn','rejected') ORDER BY requested_at DESC`,
        ...lineIds,
      );
      const seen = new Set<string>();
      for (const ex of exchRows) {
        if (seen.has(ex.order_line_id)) continue;
        seen.add(ex.order_line_id);
        const e = extras.get(ex.order_line_id);
        if (e) {
          const requestedQty = Number(ex.requested_qty) || 1;
          const priceDifference = Number(ex.price_difference) || 0;
          e.exchangeRef = ex.reference;
          e.exchangePriceDifference = priceDifference;
          e.exchangeStatus = ex.status;
          e.exchangeReplacementVariantId = ex.replacement_variant_id;
          // Store the per-unit difference; the mapper adds the original unit price.
          e.exchangeReplacementUnitPrice = Math.round(priceDifference / requestedQty);
        }
      }
    } catch { /* exchange_requests table missing or columns differ — skip */ }
  }

  return extras;
}
