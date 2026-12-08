import { prisma } from '../../shared/database/prisma.js';
import { loadSaleResolver, type SaleResolver } from '../sales/sale.service.js';
import { FALLBACK_POLICY, type PolicyInfo } from '../return-policies/return-policy.rules.js';
import type { ProcessingInfo } from '../processing-profiles/processing.rules.js';

/** Request-scoped facts the storefront mappers need besides the product row itself. */
export interface CatalogContext {
  /** Live automatic sales (resolved at read time). */
  sales: SaleResolver;
  /** `stockLeft` is exposed when 0 < stock <= this (the owner's low-stock threshold). 0 disables it. */
  lowStockThreshold: number;
  /** Used when a product has no policy / processing profile of its own. */
  defaults: { returnPolicy: PolicyInfo; processing: Pick<ProcessingInfo, 'kind' | 'minDays' | 'maxDays' | 'unit'> | null };
  /** The buyer's country (ISO-2): picks regional list prices. Undefined = rest-of-world / base prices. */
  country?: string | null;
}

export const EMPTY_CATALOG_CONTEXT: CatalogContext = { sales: { forProduct: () => null }, lowStockThreshold: 0, defaults: { returnPolicy: FALLBACK_POLICY, processing: null } };

export async function loadCatalogContext(now: Date = new Date(), country?: string | null): Promise<CatalogContext> {
  const [sales, settings, policy, profile] = await Promise.all([
    loadSaleResolver(now),
    prisma.storeSettings.findUnique({ where: { id: 'singleton' }, select: { lowStockThreshold: true, handlingMinDays: true, handlingMaxDays: true } }),
    prisma.returnPolicy.findFirst({ where: { isDefault: true }, select: { returnsAccepted: true, exchangesAccepted: true, windowDays: true } }),
    prisma.processingProfile.findFirst({ where: { isDefault: true }, select: { kind: true, minDays: true, maxDays: true, unit: true } }),
  ]);
  return {
    sales,
    country: country ?? null,
    lowStockThreshold: settings?.lowStockThreshold ?? 5,
    defaults: {
      returnPolicy: policy ?? FALLBACK_POLICY,
      // No default profile: fall back to the store's handling days so estimates never disappear.
      processing: profile ?? { kind: 'ready_to_dispatch', minDays: settings?.handlingMinDays ?? 1, maxDays: settings?.handlingMaxDays ?? 2, unit: 'days' },
    },
  };
}
