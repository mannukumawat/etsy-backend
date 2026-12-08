import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import { saleStatus, toAdminSale, type SaleRow } from './sale.mapper.js';
import type { SaleInput } from './sale.schema.js';

const INCLUDE = { products: { select: { productId: true } } } as const;

// ---------------------------------------------------------------------------------------------
// Read-time resolution (no cron): a sale is live while isActive && startsAt <= now < endsAt.
// ---------------------------------------------------------------------------------------------

/** What storefront pricing needs to know about the sale that applies to a product. */
export interface ProductSale {
  id: string;
  percentOff: number;
  endsAt: Date;
}

export interface SaleResolver {
  /**
   * The best live sale for a product. Without `country` only worldwide ("everywhere") sales match, which is
   * what the catalogue shows; checkout passes the shipping country so country-limited sales apply there.
   */
  forProduct(productId: string, country?: string | null): ProductSale | null;
}

interface LiveSaleRow {
  id: string;
  percentOff: number;
  endsAt: Date;
  scope: string;
  countryScope: string;
  productIds: Set<string>;
}

/** Pure resolver over already-loaded live sales (unit-testable). */
export function buildSaleResolver(live: LiveSaleRow[]): SaleResolver {
  return {
    forProduct(productId, country) {
      let best: LiveSaleRow | null = null;
      for (const s of live) {
        if (s.scope !== 'all' && !s.productIds.has(productId)) continue;
        if (s.countryScope !== 'everywhere' && s.countryScope !== (country ?? '').toUpperCase()) continue;
        if (!best || s.percentOff > best.percentOff) best = s;
      }
      return best ? { id: best.id, percentOff: best.percentOff, endsAt: best.endsAt } : null;
    },
  };
}

export async function loadSaleResolver(now: Date = new Date()): Promise<SaleResolver> {
  const rows = await prisma.sale.findMany({
    where: { isActive: true, startsAt: { lte: now }, endsAt: { gt: now } },
    include: INCLUDE,
  });
  return buildSaleResolver(
    rows.map((r) => ({ id: r.id, percentOff: r.percentOff, endsAt: r.endsAt, scope: r.scope, countryScope: r.countryScope, productIds: new Set(r.products.map((p) => p.productId)) })),
  );
}

// ---------------------------------------------------------------------------------------------
// Overlap rule: a product may be in at most one sale at any moment.
// ---------------------------------------------------------------------------------------------

export interface OverlapCandidate {
  id?: string;
  startsAt: Date;
  endsAt: Date;
  scope: string;
  productIds: string[];
}
export interface OverlapExisting extends OverlapCandidate {
  id: string;
  name: string;
  isActive: boolean;
}

/** The first existing sale whose window and listings overlap the candidate, or null. Pure. */
export function findOverlap(candidate: OverlapCandidate, existing: OverlapExisting[], now: Date = new Date()): OverlapExisting | null {
  for (const e of existing) {
    if (e.id === candidate.id || !e.isActive) continue;
    if (e.endsAt <= now) continue; // ended sales never block
    const windowsOverlap = candidate.startsAt < e.endsAt && e.startsAt < candidate.endsAt;
    if (!windowsOverlap) continue;
    if (candidate.scope === 'all' || e.scope === 'all') return e;
    const theirs = new Set(e.productIds);
    if (candidate.productIds.some((id) => theirs.has(id))) return e;
  }
  return null;
}

async function assertNoOverlap(candidate: OverlapCandidate) {
  const rows = await prisma.sale.findMany({ where: { isActive: true, endsAt: { gt: new Date() } }, include: INCLUDE });
  const hit = findOverlap(
    candidate,
    rows.map((r) => ({ id: r.id, name: r.name, isActive: r.isActive, startsAt: r.startsAt, endsAt: r.endsAt, scope: r.scope, productIds: r.products.map((p) => p.productId) })),
  );
  if (hit) {
    throw conflict(`The sale “${hit.name}” already covers some of these listings in this period. A listing can only be in one sale at a time.`, [
      { path: 'startsAt', message: `Overlaps the sale “${hit.name}”.` },
    ]);
  }
}

async function assertProductsExist(ids: string[]) {
  if (!ids.length) return;
  const found = await prisma.product.findMany({ where: { id: { in: ids } }, select: { id: true } });
  if (found.length !== new Set(ids).size) {
    throw badRequest('Some of the chosen listings no longer exist.', [{ path: 'productIds', message: 'Unknown listing.' }]);
  }
}

// ---------------------------------------------------------------------------------------------
// Admin CRUD
// ---------------------------------------------------------------------------------------------

export async function listSales(now: Date = new Date()) {
  const rows = await prisma.sale.findMany({ include: INCLUDE, orderBy: [{ startsAt: 'desc' }] });
  return rows.map((r) => toAdminSale(r, now));
}

export async function getSaleOr404(id: string): Promise<SaleRow> {
  const row = await prisma.sale.findUnique({ where: { id }, include: INCLUDE });
  if (!row) throw notFound('Sale not found.');
  return row;
}

async function assertNameFree(name: string, selfId: string | null) {
  const clash = await prisma.sale.findFirst({ where: { name }, select: { id: true } });
  if (clash && clash.id !== selfId) throw conflict('Another sale already uses this name.', [{ path: 'name', message: 'Already in use.' }]);
}

export async function createSale(input: SaleInput) {
  const productIds = input.scope === 'selected' ? [...new Set(input.productIds)] : [];
  await assertNameFree(input.name, null);
  await assertProductsExist(productIds);
  await assertNoOverlap({ startsAt: input.startsAt, endsAt: input.endsAt, scope: input.scope, productIds });
  const row = await prisma.sale.create({
    data: {
      name: input.name,
      percentOff: input.percentOff,
      startsAt: input.startsAt,
      endsAt: input.endsAt,
      countryScope: input.countryScope,
      terms: input.terms,
      scope: input.scope,
      isActive: input.isActive,
      products: { create: productIds.map((productId) => ({ productId })) },
    },
    include: INCLUDE,
  });
  return toAdminSale(row);
}

export async function updateSale(id: string, input: SaleInput) {
  await getSaleOr404(id);
  const productIds = input.scope === 'selected' ? [...new Set(input.productIds)] : [];
  await assertNameFree(input.name, id);
  await assertProductsExist(productIds);
  await assertNoOverlap({ id, startsAt: input.startsAt, endsAt: input.endsAt, scope: input.scope, productIds });
  const row = await prisma.$transaction(async (tx) => {
    await tx.saleProduct.deleteMany({ where: { saleId: id } });
    return tx.sale.update({
      where: { id },
      data: {
        name: input.name,
        percentOff: input.percentOff,
        startsAt: input.startsAt,
        endsAt: input.endsAt,
        countryScope: input.countryScope,
        terms: input.terms,
        scope: input.scope,
        isActive: input.isActive,
        products: { create: productIds.map((productId) => ({ productId })) },
      },
      include: INCLUDE,
    });
  });
  return toAdminSale(row);
}

/** Ends a running (or scheduled) sale right now; the row is kept for history. */
export async function endSale(id: string) {
  const current = await getSaleOr404(id);
  const now = new Date();
  if (saleStatus(current, now) === 'ended') return toAdminSale(current, now);
  const row = await prisma.sale.update({
    where: { id },
    data: current.startsAt > now ? { isActive: false } : { endsAt: now },
    include: INCLUDE,
  });
  return toAdminSale(row, now);
}

export async function deleteSale(id: string) {
  await getSaleOr404(id);
  await prisma.sale.delete({ where: { id } });
  return { ok: true };
}
