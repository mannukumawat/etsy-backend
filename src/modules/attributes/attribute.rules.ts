// Attributes = structured, filterable product fields (Shape, Pattern, Room ...), defined by the owner.
// These pure helpers are shared by product save (validation), the storefront filter and the Excel import,
// so the rules live in one place and are unit-testable without a database.

export const MAX_ATTRIBUTE_VALUES = 100;
export const ATTRIBUTE_KEY_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const ATTRIBUTE_NAME_MAX = 60;
export const ATTRIBUTE_VALUE_MAX = 60;
export const ATTRIBUTE_MAX_SELECT_CAP = 20;

export type AttributeInputType = 'single' | 'multi';

/** An attribute definition as the rules need it (ids only, no labels). */
export interface AttributeRuleDef {
  id: string;
  key: string;
  name: string;
  inputType: AttributeInputType;
  maxSelect: number | null;
  isActive: boolean;
  /** Categories the attribute is limited to. Empty = applies to every category. */
  categoryIds: string[];
  valueIds: string[];
}

export interface AttributeIssue {
  /** Attribute id (or the unknown key) the issue belongs to. */
  attributeId: string;
  message: string;
}

/** How many values a product may pick for this attribute (single = 1). */
export function attributeLimit(def: Pick<AttributeRuleDef, 'inputType' | 'maxSelect'>): number {
  if (def.inputType === 'single') return 1;
  return Math.max(1, def.maxSelect ?? 1);
}

/**
 * Whether an attribute applies to a product whose category chain is `chain` (leaf first, then its parent).
 * An attribute with no category rows applies everywhere; otherwise any category in the chain must be listed,
 * which is how a sub-category inherits what was assigned to its parent.
 */
export function isAttributeApplicable(def: Pick<AttributeRuleDef, 'isActive' | 'categoryIds'>, chain: string[]): boolean {
  if (!def.isActive) return false;
  if (def.categoryIds.length === 0) return true;
  return chain.some((id) => def.categoryIds.includes(id));
}

/**
 * Validates `{ attributeId: valueId[] }` from a product against the definitions and the product's category chain.
 * Unknown / inactive / inapplicable attributes, values from another attribute, duplicates and too many values
 * are rejected. Returns the cleaned map (empty arrays dropped, order kept) and the issues.
 */
export function validateProductAttributes(
  input: Record<string, string[]> | undefined,
  defs: AttributeRuleDef[],
  chain: string[],
): { clean: Record<string, string[]>; issues: AttributeIssue[] } {
  const issues: AttributeIssue[] = [];
  const clean: Record<string, string[]> = {};
  const byId = new Map(defs.map((d) => [d.id, d]));
  for (const [attributeId, rawValues] of Object.entries(input ?? {})) {
    const values = Array.isArray(rawValues) ? rawValues : [];
    if (values.length === 0) continue;
    const def = byId.get(attributeId);
    if (!def) {
      issues.push({ attributeId, message: 'Unknown attribute.' });
      continue;
    }
    if (!isAttributeApplicable(def, chain)) {
      issues.push({ attributeId, message: `${def.name} does not apply to this category.` });
      continue;
    }
    if (new Set(values).size !== values.length) {
      issues.push({ attributeId, message: `${def.name}: the same value is selected twice.` });
      continue;
    }
    const valid = new Set(def.valueIds);
    const bad = values.find((v) => !valid.has(v));
    if (bad !== undefined) {
      issues.push({ attributeId, message: `${def.name}: unknown value.` });
      continue;
    }
    const limit = attributeLimit(def);
    if (values.length > limit) {
      issues.push({ attributeId, message: limit === 1 ? `${def.name}: choose one value.` : `${def.name}: choose up to ${limit} values.` });
      continue;
    }
    clean[attributeId] = values;
  }
  return { clean, issues };
}

/** Drops values for attributes that no longer apply (used by the editor and import when the category changes). */
export function pruneInapplicable(
  input: Record<string, string[]>,
  defs: Array<Pick<AttributeRuleDef, 'id' | 'isActive' | 'categoryIds'>>,
  chain: string[],
): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const def of defs) {
    if (input[def.id]?.length && isAttributeApplicable(def, chain)) out[def.id] = input[def.id];
  }
  return out;
}

/**
 * Parses the storefront `attr` query param: `attrId:valueId,attrId:valueId2,other:valueX`.
 * Values of the same attribute are OR-ed, different attributes are AND-ed. Malformed pairs are ignored.
 */
export function parseAttributeFilter(raw: string | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const part of String(raw ?? '').split(',')) {
    const trimmed = part.trim();
    const at = trimmed.indexOf(':');
    if (at <= 0 || at === trimmed.length - 1) continue;
    const attributeId = trimmed.slice(0, at).trim();
    const valueId = trimmed.slice(at + 1).trim();
    if (!attributeId || !valueId) continue;
    (out[attributeId] ??= []);
    if (!out[attributeId].includes(valueId)) out[attributeId].push(valueId);
  }
  return out;
}

/** Prisma `where` fragments for an attribute filter: one `AND` entry per attribute, OR across its values. */
export function attributeFilterWhere(filter: Record<string, string[]>) {
  return Object.entries(filter).map(([attributeId, valueIds]) => ({
    attributeValues: { some: { attributeId, valueId: { in: valueIds } } },
  }));
}

/** Matches a typed label (Excel import, case/space-insensitive) to a value id of the attribute. */
export function matchValueLabel(def: { valueLabels: Array<{ id: string; label: string }> }, label: string): string | null {
  const wanted = label.trim().toLowerCase();
  if (!wanted) return null;
  return def.valueLabels.find((v) => v.label.trim().toLowerCase() === wanted)?.id ?? null;
}
