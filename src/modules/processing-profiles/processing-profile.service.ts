import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import { rangeLabel, type DayRange } from './processing.rules.js';
import type { ProcessingProfileInput } from './processing-profile.schema.js';

type ProfileRow = {
  id: string; name: string; kind: string; minDays: number; maxDays: number; unit: string; isDefault: boolean;
  createdAt: Date; updatedAt: Date;
};

export function toAdminProcessingProfile(p: ProfileRow, productCount?: number) {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind as 'made_to_order' | 'ready_to_dispatch',
    minDays: p.minDays,
    maxDays: p.maxDays,
    unit: p.unit as 'days' | 'weeks',
    isDefault: p.isDefault,
    label: rangeLabel(p),
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
    ...(productCount === undefined ? {} : { productCount }),
  };
}

/** "Made to order 3-5 days" — used when the owner leaves the name blank. */
export function defaultProfileName(input: Pick<ProcessingProfileInput, 'kind' | 'minDays' | 'maxDays' | 'unit'>): string {
  return `${input.kind === 'made_to_order' ? 'Made to order' : 'Ready to dispatch'} ${rangeLabel(input)}`;
}

export async function listProcessingProfiles() {
  const rows = await prisma.processingProfile.findMany({
    orderBy: [{ isDefault: 'desc' }, { kind: 'asc' }, { maxDays: 'asc' }],
    include: { _count: { select: { products: true } } },
  });
  return rows.map((r) => toAdminProcessingProfile(r, r._count.products));
}

/** The store default profile, or null when none is marked (callers then use the store handling days). */
export async function loadDefaultProcessingProfile() {
  return prisma.processingProfile.findFirst({ where: { isDefault: true } });
}

/** The default profile's range in calendar days, or the store handling days as the last resort. */
export async function defaultProcessingFallback(): Promise<DayRange> {
  const [profile, settings] = await Promise.all([
    loadDefaultProcessingProfile(),
    prisma.storeSettings.findUnique({ where: { id: 'singleton' }, select: { handlingMinDays: true, handlingMaxDays: true } }),
  ]);
  if (profile) return { min: profile.unit === 'weeks' ? profile.minDays * 7 : profile.minDays, max: profile.unit === 'weeks' ? profile.maxDays * 7 : profile.maxDays };
  return { min: settings?.handlingMinDays ?? 1, max: settings?.handlingMaxDays ?? 2 };
}

export async function createProcessingProfile(input: ProcessingProfileInput) {
  const name = input.name || defaultProfileName(input);
  return prisma.$transaction(async (tx) => {
    // The first profile ever created becomes the default so products always have something to fall back on.
    const hasDefault = (await tx.processingProfile.count({ where: { isDefault: true } })) > 0;
    const makeDefault = input.isDefault || !hasDefault;
    if (makeDefault) await tx.processingProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const row = await tx.processingProfile.create({
      data: { name, kind: input.kind, minDays: input.minDays, maxDays: input.maxDays, unit: input.unit, isDefault: makeDefault },
    });
    return toAdminProcessingProfile(row, 0);
  });
}

export async function updateProcessingProfile(id: string, input: ProcessingProfileInput) {
  const existing = await prisma.processingProfile.findUnique({ where: { id } });
  if (!existing) throw notFound('Processing profile not found.');
  if (existing.isDefault && !input.isDefault) {
    throw badRequest('This is the default profile. Make another profile the default instead.', [{ path: 'isDefault', message: 'Choose a different default first.' }]);
  }
  const name = input.name || defaultProfileName(input);
  return prisma.$transaction(async (tx) => {
    if (input.isDefault && !existing.isDefault) await tx.processingProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const row = await tx.processingProfile.update({
      where: { id },
      data: { name, kind: input.kind, minDays: input.minDays, maxDays: input.maxDays, unit: input.unit, isDefault: input.isDefault || existing.isDefault },
      include: { _count: { select: { products: true } } },
    });
    return toAdminProcessingProfile(row, row._count.products);
  });
}

export async function deleteProcessingProfile(id: string, reassignTo?: string) {
  const existing = await prisma.processingProfile.findUnique({ where: { id } });
  if (!existing) throw notFound('Processing profile not found.');
  if (existing.isDefault) throw conflict('This is the default profile. Make another profile the default before deleting it.', [{ path: 'id', message: 'Default profile.' }]);
  const used = await prisma.product.count({ where: { processingProfileId: id } });
  if (used > 0) {
    if (!reassignTo) {
      throw conflict(`${used} product(s) use this profile. Choose another profile for them first.`, [{ path: 'reassignTo', message: 'Reassignment profile required.' }]);
    }
    if (reassignTo === id) throw badRequest('Cannot reassign to the profile being deleted.', [{ path: 'reassignTo', message: 'Choose a different profile.' }]);
    const target = await prisma.processingProfile.findUnique({ where: { id: reassignTo }, select: { id: true } });
    if (!target) throw badRequest('Reassignment profile not found.', [{ path: 'reassignTo', message: 'Choose an existing profile.' }]);
  }
  return prisma.$transaction(async (tx) => {
    if (used > 0 && reassignTo) await tx.product.updateMany({ where: { processingProfileId: id }, data: { processingProfileId: reassignTo } });
    await tx.processingProfile.delete({ where: { id } });
    return { ok: true, moved: used };
  });
}
