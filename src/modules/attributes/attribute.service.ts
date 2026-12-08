import { randomBytes } from 'node:crypto';
import { prisma } from '../../shared/database/prisma.js';
import { badRequest, conflict, notFound } from '../../shared/errors/http-error.js';
import {
  validateProductAttributes,
  type AttributeInputType,
  type AttributeRuleDef,
} from './attribute.rules.js';
import type { AttributeInput } from './attribute.schema.js';

const DEF_INCLUDE = {
  values: { orderBy: { position: 'asc' as const } },
  categories: { select: { categoryId: true } },
  _count: { select: { productValues: true } },
};

function valueIdFor(attributeId: string, label: string, taken: Set<string>): string {
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'value';
  let id = `${attributeId}__${slug}`;
  while (taken.has(id)) id = `${attributeId}__${slug}-${randomBytes(2).toString('hex')}`;
  taken.add(id);
  return id;
}

type DefRow = {
  id: string; key: string; nameEn: string; inputType: string; maxSelect: number | null; position: number; isActive: boolean;
  values: Array<{ id: string; labelEn: string; position: number }>;
  categories: Array<{ categoryId: string }>;
  _count?: { productValues: number };
};

export function toAdminAttribute(d: DefRow) {
  return {
    id: d.id,
    key: d.key,
    name: d.nameEn,
    inputType: d.inputType as AttributeInputType,
    maxSelect: d.maxSelect,
    position: d.position,
    isActive: d.isActive,
    values: d.values.map((v) => ({ id: v.id, label: v.labelEn })),
    categoryIds: d.categories.map((c) => c.categoryId),
    productCount: d._count?.productValues ?? 0,
  };
}

export async function listAdminAttributes() {
  const rows = await prisma.attributeDef.findMany({ orderBy: [{ position: 'asc' }, { nameEn: 'asc' }], include: DEF_INCLUDE });
  return rows.map(toAdminAttribute);
}

async function assertCategoriesExist(ids: string[]) {
  if (!ids.length) return;
  const found = await prisma.category.findMany({ where: { id: { in: ids } }, select: { id: true } });
  const have = new Set(found.map((c) => c.id));
  const missing = ids.find((id) => !have.has(id));
  if (missing) throw badRequest('Choose existing categories.', [{ path: 'categoryIds', message: `Category not found: ${missing}.` }]);
}

export async function createAttribute(input: AttributeInput) {
  await assertCategoriesExist(input.categoryIds);
  const id = `attr-${input.key}`;
  if (await prisma.attributeDef.findFirst({ where: { OR: [{ id }, { key: input.key }] }, select: { id: true } })) {
    throw conflict('That key is already in use.', [{ path: 'key', message: 'Already in use.' }]);
  }
  const taken = new Set<string>();
  const row = await prisma.$transaction(async (tx) => {
    await tx.attributeDef.create({
      data: { id, key: input.key, nameEn: input.name, inputType: input.inputType, maxSelect: input.inputType === 'multi' ? input.maxSelect : null, position: input.position, isActive: input.isActive },
    });
    await tx.attributeValue.createMany({
      data: input.values.map((v, position) => ({ id: valueIdFor(id, v.label, taken), attributeId: id, labelEn: v.label, position })),
    });
    if (input.categoryIds.length) await tx.categoryAttribute.createMany({ data: input.categoryIds.map((categoryId) => ({ categoryId, attributeId: id })) });
    return tx.attributeDef.findUniqueOrThrow({ where: { id }, include: DEF_INCLUDE });
  });
  return toAdminAttribute(row);
}

export async function updateAttribute(id: string, input: AttributeInput) {
  const current = await prisma.attributeDef.findUnique({ where: { id }, include: { values: true } });
  if (!current) throw notFound('Attribute not found.');
  if (input.key !== current.key) throw badRequest('The key cannot be changed.', [{ path: 'key', message: 'The key is fixed once created.' }]);
  await assertCategoriesExist(input.categoryIds);
  const existingIds = new Set(current.values.map((v) => v.id));
  const unknown = input.values.find((v) => v.id && !existingIds.has(v.id));
  if (unknown) throw badRequest('Unknown value id.', [{ path: 'values', message: `Unknown value: ${unknown.id}.` }]);
  const taken = new Set(existingIds);
  const row = await prisma.$transaction(async (tx) => {
    await tx.attributeDef.update({
      where: { id },
      data: { nameEn: input.name, inputType: input.inputType, maxSelect: input.inputType === 'multi' ? input.maxSelect : null, position: input.position, isActive: input.isActive },
    });
    const keep = new Set(input.values.map((v) => v.id).filter((x): x is string => !!x));
    // Removed values cascade away from the products that used them.
    await tx.attributeValue.deleteMany({ where: { attributeId: id, id: { notIn: [...keep] } } });
    for (const [position, v] of input.values.entries()) {
      if (v.id) await tx.attributeValue.update({ where: { id: v.id }, data: { labelEn: v.label, position } });
      else await tx.attributeValue.create({ data: { id: valueIdFor(id, v.label, taken), attributeId: id, labelEn: v.label, position } });
    }
    await tx.categoryAttribute.deleteMany({ where: { attributeId: id } });
    if (input.categoryIds.length) await tx.categoryAttribute.createMany({ data: input.categoryIds.map((categoryId) => ({ categoryId, attributeId: id })) });
    return tx.attributeDef.findUniqueOrThrow({ where: { id }, include: DEF_INCLUDE });
  });
  return toAdminAttribute(row);
}

export async function deleteAttribute(id: string) {
  const current = await prisma.attributeDef.findUnique({ where: { id }, select: { id: true, _count: { select: { productValues: true } } } });
  if (!current) throw notFound('Attribute not found.');
  // Product values cascade; the count is returned so the admin can say how many listings lost the attribute.
  await prisma.attributeDef.delete({ where: { id } });
  return { ok: true, productValuesRemoved: current._count.productValues };
}

/** Public list for the storefront filter UI: active attributes with their values (no counts). */
export async function listPublicAttributes() {
  const rows = await prisma.attributeDef.findMany({
    where: { isActive: true },
    orderBy: [{ position: 'asc' }, { nameEn: 'asc' }],
    include: { values: { orderBy: { position: 'asc' } }, categories: { select: { categoryId: true } } },
  });
  return rows.map((d) => ({
    id: d.id,
    name: d.nameEn,
    inputType: d.inputType as AttributeInputType,
    maxSelect: d.maxSelect,
    values: d.values.map((v) => ({ id: v.id, label: v.labelEn })),
  }));
}

// ---------------------------------------------------------------------------------------------
// Product integration
// ---------------------------------------------------------------------------------------------

export async function loadRuleDefs(): Promise<AttributeRuleDef[]> {
  const rows = await prisma.attributeDef.findMany({ include: { values: { select: { id: true } }, categories: { select: { categoryId: true } } } });
  return rows.map((d) => ({
    id: d.id, key: d.key, name: d.nameEn, inputType: d.inputType as AttributeInputType, maxSelect: d.maxSelect, isActive: d.isActive,
    categoryIds: d.categories.map((c) => c.categoryId), valueIds: d.values.map((v) => v.id),
  }));
}

/** Rule defs plus value labels (Excel import matches typed labels to value ids). */
export async function loadRuleDefsWithLabels() {
  const rows = await prisma.attributeDef.findMany({ include: { values: { orderBy: { position: 'asc' } }, categories: { select: { categoryId: true } } } });
  return rows.map((d) => ({
    id: d.id, key: d.key, name: d.nameEn, inputType: d.inputType as AttributeInputType, maxSelect: d.maxSelect, isActive: d.isActive,
    categoryIds: d.categories.map((c) => c.categoryId), valueIds: d.values.map((v) => v.id),
    valueLabels: d.values.map((v) => ({ id: v.id, label: v.labelEn })),
  }));
}

/** The category and its parent (leaf first). Empty when the product has no category. */
export async function categoryChain(categoryId: string | null | undefined): Promise<string[]> {
  if (!categoryId) return [];
  const cat = await prisma.category.findUnique({ where: { id: categoryId }, select: { id: true, parentId: true } });
  if (!cat) return [categoryId];
  return cat.parentId ? [cat.id, cat.parentId] : [cat.id];
}

/** Validates a product's attribute map; returns the cleaned map or throws 400 with `attributes.<id>` issue paths. */
export async function assertProductAttributes(categoryId: string | null | undefined, input: Record<string, string[]> | undefined) {
  if (!input || Object.values(input).every((v) => !v.length)) return {} as Record<string, string[]>;
  const [defs, chain] = await Promise.all([loadRuleDefs(), categoryChain(categoryId)]);
  const { clean, issues } = validateProductAttributes(input, defs, chain);
  if (issues.length) {
    throw badRequest('Please fix the attributes.', issues.map((i) => ({ path: `attributes.${i.attributeId}`, message: i.message })));
  }
  return clean;
}

type ProductAttrRow = { attributeId: string; valueId: string };

/** Admin shape: `{ attributeId: valueId[] }`. */
export function toAdminAttributeMap(rows: ProductAttrRow[] | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const r of rows ?? []) (out[r.attributeId] ??= []).push(r.valueId);
  return out;
}

type ProductAttrDetailRow = {
  attributeId: string; valueId: string;
  attribute: { id: string; nameEn: string; position: number; isActive: boolean };
  value: { id: string; labelEn: string; position: number };
};

/** Storefront shape: ordered `[{ id, name, values: [{ id, label }] }]`, active attributes only. */
export function toStorefrontAttributes(rows: ProductAttrDetailRow[] | undefined) {
  const byAttr = new Map<string, { id: string; name: string; position: number; values: Array<{ id: string; label: string; position: number }> }>();
  for (const r of rows ?? []) {
    if (!r.attribute.isActive) continue;
    const entry = byAttr.get(r.attributeId) ?? { id: r.attribute.id, name: r.attribute.nameEn, position: r.attribute.position, values: [] };
    entry.values.push({ id: r.value.id, label: r.value.labelEn, position: r.value.position });
    byAttr.set(r.attributeId, entry);
  }
  return [...byAttr.values()]
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
    .map((a) => ({ id: a.id, name: a.name, values: a.values.sort((x, y) => x.position - y.position).map((v) => ({ id: v.id, label: v.label })) }));
}

/** Replaces a product's attribute values inside the caller's transaction. */
export async function saveProductAttributes(
  tx: { productAttributeValue: { deleteMany(args: unknown): Promise<unknown>; createMany(args: unknown): Promise<unknown> } },
  productId: string,
  map: Record<string, string[]>,
) {
  await tx.productAttributeValue.deleteMany({ where: { productId } });
  const data = Object.entries(map).flatMap(([attributeId, valueIds]) => valueIds.map((valueId) => ({ productId, attributeId, valueId })));
  if (data.length) await tx.productAttributeValue.createMany({ data });
}
