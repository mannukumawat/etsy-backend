import { badRequest } from '../../shared/errors/http-error.js';

// Personalisation = custom input fields the owner defines per product (Etsy "Personalisation"):
// a 'text' field (free text up to maxLength) or a 'list' field (buyer picks one of the options).
// These pure helpers are shared by product save (limits) and checkout (validating what the buyer typed),
// so the rules live in one place and are unit-testable without a database.

export const MAX_PERSONALISATIONS = 5;
export const MAX_PERSONALISATION_OPTIONS = 30;
export const PERSONALISATION_TITLE_MAX = 45;
export const PERSONALISATION_OPTION_MAX = 60;
export const PERSONALISATION_INSTRUCTIONS_MAX = 200;
export const PERSONALISATION_DEFAULT_MAX_LENGTH = 256;
/** Upper bound the owner can set for a text field; also the hard cap on any submitted value. */
export const PERSONALISATION_MAX_TEXT_LENGTH = 1000;

export type PersonalisationType = 'text' | 'list';

/** A field as stored on the product (what checkout validates against). */
export interface PersonalisationFieldDef {
  id: string;
  title: string;
  type: PersonalisationType;
  required: boolean;
  maxLength: number;
  options: Array<{ id: string; label: string }>;
}

/** What is saved on an order line: the title is a snapshot, the value is the buyer's text / chosen option label. */
export interface PersonalisationEntry {
  personalisationId: string;
  title: string;
  value: string;
}

export interface PersonalisationIssue {
  /** Field id the issue belongs to, or the offending unknown key. */
  fieldId: string;
  message: string;
}

/** Removes control characters (keeps newlines for text boxes) and trims the ends. */
export function cleanPersonalisationText(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\r\n?/g, '\n').trim();
}

/**
 * Validates the values a buyer submitted for one cart line against the product's fields.
 * Unknown field ids, missing required fields, over-long text and list values that are not one of the
 * options are all rejected. Returns the entries to snapshot on the order line (blank optional fields are dropped).
 */
export function validatePersonalisation(
  fields: PersonalisationFieldDef[],
  values: Record<string, string> | undefined,
): { entries: PersonalisationEntry[]; issues: PersonalisationIssue[] } {
  const submitted = values ?? {};
  const issues: PersonalisationIssue[] = [];
  const known = new Set(fields.map((f) => f.id));
  for (const key of Object.keys(submitted)) {
    if (!known.has(key)) issues.push({ fieldId: key, message: 'This personalisation field does not exist.' });
  }
  const entries: PersonalisationEntry[] = [];
  for (const field of fields) {
    const value = cleanPersonalisationText(typeof submitted[field.id] === 'string' ? submitted[field.id] : '');
    if (!value) {
      if (field.required) issues.push({ fieldId: field.id, message: `${field.title} is required.` });
      continue;
    }
    if (field.type === 'list') {
      const option = field.options.find((o) => o.id === value) ?? field.options.find((o) => o.label === value);
      if (!option) {
        issues.push({ fieldId: field.id, message: `Choose one of the available options for ${field.title}.` });
        continue;
      }
      entries.push({ personalisationId: field.id, title: field.title, value: option.label });
      continue;
    }
    if (value.length > field.maxLength) {
      issues.push({ fieldId: field.id, message: `${field.title} can have at most ${field.maxLength} characters.` });
      continue;
    }
    entries.push({ personalisationId: field.id, title: field.title, value });
  }
  return { entries, issues };
}

/** Like validatePersonalisation but throws the API's 400 with per-field issue paths for cart line `lineIndex`. */
export function assertPersonalisation(
  lineIndex: number,
  fields: PersonalisationFieldDef[],
  values: Record<string, string> | undefined,
): PersonalisationEntry[] {
  const { entries, issues } = validatePersonalisation(fields, values);
  if (issues.length) {
    throw badRequest(
      issues[0].message,
      issues.map((i) => ({ path: `lines.${lineIndex}.personalisation.${i.fieldId}`, message: i.message })),
    );
  }
  return entries;
}

/** Nested Prisma `create` fragment that snapshots a line's personalisation on the order line (empty = nothing to save). */
export function orderLinePersonalisationCreate(entries: PersonalisationEntry[]) {
  if (!entries.length) return {};
  return {
    personalisations: {
      create: entries.map((x) => ({ personalisationId: x.personalisationId, title: x.title, value: x.value })),
    },
  };
}

/** Cart-line identity key: the same variant with different personalisation is a different line. */
export function personalisationKey(values: Record<string, string> | undefined): string {
  const entries = Object.entries(values ?? {})
    .map(([id, v]) => [id, cleanPersonalisationText(v)] as const)
    .filter(([, v]) => v.length > 0)
    .sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify(entries);
}
