import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import { conditionsOfReturn, type PolicyInfo } from './return-policy.rules.js';
import type { ReturnPolicyInput } from './return-policy.schema.js';

type PolicyRow = {
  id: string; name: string; returnsAccepted: boolean; exchangesAccepted: boolean; windowDays: number; isDefault: boolean;
  createdAt: Date; updatedAt: Date;
};

export function toAdminReturnPolicy(p: PolicyRow, productCount?: number) {
  return {
    id: p.id,
    name: p.name,
    returnsAccepted: p.returnsAccepted,
    exchangesAccepted: p.exchangesAccepted,
    windowDays: p.windowDays,
    isDefault: p.isDefault,
    conditions: conditionsOfReturn(p),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    ...(productCount === undefined ? {} : { productCount }),
  };
}

/** "Returns and exchanges 30 days" — used when the owner leaves the name blank. */
export function defaultPolicyName(input: Pick<ReturnPolicyInput, 'returnsAccepted' | 'exchangesAccepted' | 'windowDays'>): string {
  if (input.returnsAccepted && input.exchangesAccepted) return `Returns and exchanges ${input.windowDays} days`;
  if (input.returnsAccepted) return `Returns only ${input.windowDays} days`;
  if (input.exchangesAccepted) return `Exchanges only ${input.windowDays} days`;
  return 'No returns or exchanges';
}

export async function listReturnPolicies() {
  const rows = await prisma.returnPolicy.findMany({
    orderBy: [{ isDefault: 'desc' }, { windowDays: 'asc' }, { name: 'asc' }],
    include: { _count: { select: { products: true } } },
  });
  return rows.map((r) => toAdminReturnPolicy(r, r._count.products));
}

/** The default policy id (products saved without a choice get it), or null when none exists. */
export async function defaultReturnPolicyId(): Promise<string | null> {
  const row = await prisma.returnPolicy.findFirst({ where: { isDefault: true }, select: { id: true } });
  return row?.id ?? null;
}

export async function createReturnPolicy(input: ReturnPolicyInput) {
  const name = input.name || defaultPolicyName(input);
  return prisma.$transaction(async (tx) => {
    const hasDefault = (await tx.returnPolicy.count({ where: { isDefault: true } })) > 0;
    const makeDefault = input.isDefault || !hasDefault;
    if (makeDefault) await tx.returnPolicy.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const row = await tx.returnPolicy.create({
      data: { name, returnsAccepted: input.returnsAccepted, exchangesAccepted: input.exchangesAccepted, windowDays: input.windowDays, isDefault: makeDefault },
    });
    return toAdminReturnPolicy(row, 0);
  });
}

export async function updateReturnPolicy(id: string, input: ReturnPolicyInput) {
  const existing = await prisma.returnPolicy.findUnique({ where: { id } });
  if (!existing) throw notFound('Return policy not found.');
  if (existing.isDefault && !input.isDefault) {
    throw badRequest('This is the default policy. Make another policy the default instead.', [{ path: 'isDefault', message: 'Choose a different default first.' }]);
  }
  const name = input.name || defaultPolicyName(input);
  return prisma.$transaction(async (tx) => {
    if (input.isDefault && !existing.isDefault) await tx.returnPolicy.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const row = await tx.returnPolicy.update({
      where: { id },
      data: { name, returnsAccepted: input.returnsAccepted, exchangesAccepted: input.exchangesAccepted, windowDays: input.windowDays, isDefault: input.isDefault || existing.isDefault },
      include: { _count: { select: { products: true } } },
    });
    return toAdminReturnPolicy(row, row._count.products);
  });
}

export async function deleteReturnPolicy(id: string, reassignTo?: string) {
  const existing = await prisma.returnPolicy.findUnique({ where: { id } });
  if (!existing) throw notFound('Return policy not found.');
  if (existing.isDefault) throw conflict('This is the default policy. Make another policy the default before deleting it.', [{ path: 'id', message: 'Default policy.' }]);
  const used = await prisma.product.count({ where: { returnPolicyId: id } });
  if (used > 0) {
    if (!reassignTo) {
      throw conflict(`${used} product(s) use this policy. Choose another policy for them first.`, [{ path: 'reassignTo', message: 'Reassignment policy required.' }]);
    }
    if (reassignTo === id) throw badRequest('Cannot reassign to the policy being deleted.', [{ path: 'reassignTo', message: 'Choose a different policy.' }]);
    const target = await prisma.returnPolicy.findUnique({ where: { id: reassignTo }, select: { id: true } });
    if (!target) throw badRequest('Reassignment policy not found.', [{ path: 'reassignTo', message: 'Choose an existing policy.' }]);
  }
  return prisma.$transaction(async (tx) => {
    if (used > 0 && reassignTo) await tx.product.updateMany({ where: { returnPolicyId: id }, data: { returnPolicyId: reassignTo } });
    await tx.returnPolicy.delete({ where: { id } });
    return { ok: true, moved: used };
  });
}

/** The default policy's rules (used when a product has no policy of its own); null when none exists. */
export async function loadDefaultPolicyInfo(): Promise<PolicyInfo | null> {
  return prisma.returnPolicy.findFirst({ where: { isDefault: true }, select: { returnsAccepted: true, exchangesAccepted: true, windowDays: true } });
}
