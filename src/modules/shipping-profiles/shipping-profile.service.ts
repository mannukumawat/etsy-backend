import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import { parseStringArray } from '../../shared/utils/json.js';
import { MAX_SHIPPING_PROFILES, type ShippingProfileInput } from './shipping-profile.schema.js';

// Delivery profiles: named sets of shipping zones/rates. Products without a profile use the DEFAULT
// profile (so single-profile stores behave exactly as before). Zones belong to exactly one profile; they
// are edited through PUT /api/admin/settings/shipping with a `profileId`.

export const DEFAULT_SHIPPING_PROFILE_ID = 'default-shipping-profile';

type ProfileRow = { id: string; name: string; isDefault: boolean; position: number; createdAt: Date; updatedAt: Date; zones?: Array<{ countries: string }> };

/** "IN, US, GB +3" — a short regions summary for the profile list (first three countries, then a count). */
export function regionsSummary(zones: Array<{ countries: string }>): string {
  const all = [...new Set(zones.flatMap((z) => parseStringArray(z.countries)))];
  const everywhere = all.includes('*');
  const countries = all.filter((c) => c !== '*');
  if (!countries.length) return everywhere ? 'Everyone' : 'No regions yet';
  if (everywhere) return `${countries.slice(0, 3).join(', ')}${countries.length > 3 ? ` +${countries.length - 3}` : ''} + everyone else`;
  const head = countries.slice(0, 3).join(', ');
  return countries.length > 3 ? `${head} +${countries.length - 3}` : head;
}

export function toAdminShippingProfile(p: ProfileRow, activeListings: number, productCount: number) {
  return {
    id: p.id,
    name: p.name,
    isDefault: p.isDefault,
    zoneCount: p.zones?.length ?? 0,
    regions: regionsSummary(p.zones ?? []),
    activeListings,
    productCount,
    createdAt: p.createdAt.toISOString(),
    updatedAt: p.updatedAt.toISOString(),
  };
}

/** Product counts per profile. Products with no profile count toward the default one. */
async function usage(defaultId: string | undefined) {
  const [all, active] = await Promise.all([
    prisma.product.groupBy({ by: ['shippingProfileId'], _count: { _all: true } }),
    prisma.product.groupBy({ by: ['shippingProfileId'], where: { status: 'active' }, _count: { _all: true } }),
  ]);
  const fold = (rows: Array<{ shippingProfileId: string | null; _count: { _all: number } }>) => {
    const map = new Map<string, number>();
    for (const r of rows) {
      const key = r.shippingProfileId ?? defaultId;
      if (key) map.set(key, (map.get(key) ?? 0) + r._count._all);
    }
    return map;
  };
  return { all: fold(all), active: fold(active) };
}

export async function listShippingProfiles() {
  const rows = await prisma.shippingProfile.findMany({ orderBy: [{ isDefault: 'desc' }, { position: 'asc' }, { name: 'asc' }], include: { zones: { select: { countries: true } } } });
  const defaultId = rows.find((r) => r.isDefault)?.id;
  const { all, active } = await usage(defaultId);
  return rows.map((r) => toAdminShippingProfile(r, active.get(r.id) ?? 0, all.get(r.id) ?? 0));
}

/** Resolves an explicit profile id or the default profile; 404 when it does not exist. */
export async function resolveShippingProfileId(profileId: string | undefined | null): Promise<string> {
  if (profileId) {
    const found = await prisma.shippingProfile.findUnique({ where: { id: profileId }, select: { id: true } });
    if (!found) throw notFound('Delivery profile not found.');
    return found.id;
  }
  const def = await prisma.shippingProfile.findFirst({ where: { isDefault: true }, select: { id: true } });
  return def?.id ?? DEFAULT_SHIPPING_PROFILE_ID;
}

function assertUniqueName(rows: Array<{ id: string; name: string }>, name: string, selfId?: string) {
  const clash = rows.find((r) => r.id !== selfId && r.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (clash) throw conflict('A delivery profile with this name already exists.', [{ path: 'name', message: 'Name already used.' }]);
}

export async function createShippingProfile(input: ShippingProfileInput) {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.shippingProfile.findMany({ select: { id: true, name: true, isDefault: true } });
    if (existing.length >= MAX_SHIPPING_PROFILES) throw badRequest(`At most ${MAX_SHIPPING_PROFILES} delivery profiles.`);
    assertUniqueName(existing, input.name);
    const makeDefault = input.isDefault || !existing.some((e) => e.isDefault);
    if (makeDefault) await tx.shippingProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const row = await tx.shippingProfile.create({ data: { name: input.name, isDefault: makeDefault, position: existing.length } });
    // A new profile starts as a copy of the default profile's zones, so it is immediately usable and editable.
    const source = existing.find((e) => e.isDefault && !makeDefault);
    if (source) {
      const zones = await tx.shippingZone.findMany({ where: { profileId: source.id }, orderBy: { position: 'asc' } });
      if (zones.length) {
        await tx.shippingZone.createMany({
          data: zones.map((z) => ({
            settingsId: z.settingsId, profileId: row.id, nameEn: z.nameEn, countries: z.countries,
            standardEnabled: z.standardEnabled, standardRate: z.standardRate, standardMinDays: z.standardMinDays, standardMaxDays: z.standardMaxDays,
            expressEnabled: z.expressEnabled, expressRate: z.expressRate, expressMinDays: z.expressMinDays, expressMaxDays: z.expressMaxDays,
            position: z.position,
          })),
        });
      }
    }
    const withZones = await tx.shippingProfile.findUniqueOrThrow({ where: { id: row.id }, include: { zones: { select: { countries: true } } } });
    return toAdminShippingProfile(withZones, 0, 0);
  });
}

export async function updateShippingProfile(id: string, input: ShippingProfileInput) {
  const existing = await prisma.shippingProfile.findUnique({ where: { id } });
  if (!existing) throw notFound('Delivery profile not found.');
  if (existing.isDefault && !input.isDefault) {
    throw badRequest('This is the default profile. Make another profile the default instead.', [{ path: 'isDefault', message: 'Choose a different default first.' }]);
  }
  return prisma.$transaction(async (tx) => {
    assertUniqueName(await tx.shippingProfile.findMany({ select: { id: true, name: true } }), input.name, id);
    if (input.isDefault && !existing.isDefault) await tx.shippingProfile.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const row = await tx.shippingProfile.update({ where: { id }, data: { name: input.name, isDefault: input.isDefault || existing.isDefault }, include: { zones: { select: { countries: true } } } });
    const [all, active] = await Promise.all([
      tx.product.count({ where: row.isDefault ? { OR: [{ shippingProfileId: id }, { shippingProfileId: null }] } : { shippingProfileId: id } }),
      tx.product.count({ where: { status: 'active', ...(row.isDefault ? { OR: [{ shippingProfileId: id }, { shippingProfileId: null }] } : { shippingProfileId: id }) } }),
    ]);
    return toAdminShippingProfile(row, active, all);
  });
}

/** Deleting is blocked for the default profile and for any profile products still use (409). */
export async function deleteShippingProfile(id: string) {
  const existing = await prisma.shippingProfile.findUnique({ where: { id } });
  if (!existing) throw notFound('Delivery profile not found.');
  if (existing.isDefault) throw conflict('The default delivery profile cannot be deleted. Make another profile the default first.');
  const inUse = await prisma.product.count({ where: { shippingProfileId: id } });
  if (inUse > 0) {
    throw conflict(`${inUse} product(s) use this delivery profile. Switch them to another profile first.`, [{ path: 'id', message: 'Profile in use.' }]);
  }
  await prisma.shippingProfile.delete({ where: { id } });
  return { ok: true };
}
