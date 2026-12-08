// Pure processing-time rules. A profile says how long an item takes to prepare; the longest profile
// in an order decides its dispatch-by date. Weeks count as 7 calendar days (no business-day calendar).

export const PROCESSING_KINDS = ['made_to_order', 'ready_to_dispatch'] as const;
export const PROCESSING_UNITS = ['days', 'weeks'] as const;
export type ProcessingKind = (typeof PROCESSING_KINDS)[number];
export type ProcessingUnit = (typeof PROCESSING_UNITS)[number];

export interface ProcessingInfo {
  kind: string;
  minDays: number;
  maxDays: number;
  unit: string;
}

export interface DayRange {
  min: number;
  max: number;
}

/** Calendar days for `value` expressed in `unit` (weeks x 7). */
export function toCalendarDays(value: number, unit: string): number {
  return unit === 'weeks' ? value * 7 : value;
}

/** A profile's range in calendar days. */
export function profileRange(p: Pick<ProcessingInfo, 'minDays' | 'maxDays' | 'unit'>): DayRange {
  return { min: toCalendarDays(p.minDays, p.unit), max: toCalendarDays(p.maxDays, p.unit) };
}

/**
 * The longest processing range among `profiles` (null entries use `fallback`, the default profile or the
 * store's handling days). An order ships when its slowest line is ready.
 */
export function longestRange(profiles: Array<Pick<ProcessingInfo, 'minDays' | 'maxDays' | 'unit'> | null | undefined>, fallback: DayRange): DayRange {
  if (!profiles.length) return fallback;
  let min = 0;
  let max = 0;
  for (const profile of profiles) {
    const range = profile ? profileRange(profile) : fallback;
    min = Math.max(min, range.min);
    max = Math.max(max, range.max);
  }
  return { min, max };
}

/** Dispatch-by date: placement time + `maxDays` calendar days. */
export function dispatchByDate(placedAt: Date, maxDays: number): Date {
  return new Date(placedAt.getTime() + maxDays * 24 * 60 * 60 * 1000);
}

/** "1-2 days", "1 day", "2-3 weeks". */
export function rangeLabel(p: Pick<ProcessingInfo, 'minDays' | 'maxDays' | 'unit'>): string {
  const unit = p.unit === 'weeks' ? (p.maxDays === 1 ? 'week' : 'weeks') : p.maxDays === 1 ? 'day' : 'days';
  return p.minDays === p.maxDays ? `${p.maxDays} ${unit}` : `${p.minDays}-${p.maxDays} ${unit}`;
}
