import type { Prisma } from '@prisma/client';

export type SaleRow = Prisma.SaleGetPayload<{ include: { products: { select: { productId: true } } } }>;
export type SaleStatus = 'scheduled' | 'live' | 'ended' | 'inactive';

export function saleStatus(s: { isActive: boolean; startsAt: Date; endsAt: Date }, now: Date): SaleStatus {
  if (!s.isActive) return 'inactive';
  if (now < s.startsAt) return 'scheduled';
  if (now >= s.endsAt) return 'ended';
  return 'live';
}

export function toAdminSale(s: SaleRow, now: Date = new Date()) {
  return {
    id: s.id,
    name: s.name,
    percentOff: s.percentOff,
    startsAt: s.startsAt.toISOString(),
    endsAt: s.endsAt.toISOString(),
    countryScope: s.countryScope,
    terms: s.terms,
    scope: s.scope as 'all' | 'selected',
    isActive: s.isActive,
    productIds: s.products.map((p) => p.productId),
    status: saleStatus(s, now),
    createdAt: s.createdAt.toISOString(),
  };
}
