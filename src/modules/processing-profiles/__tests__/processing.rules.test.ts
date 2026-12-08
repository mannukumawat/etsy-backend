import { describe, expect, it } from 'vitest';
import { dispatchByDate, longestRange, profileRange, rangeLabel, toCalendarDays } from '../processing.rules.js';

describe('processing rules', () => {
  it('counts weeks as 7 calendar days', () => {
    expect(toCalendarDays(3, 'days')).toBe(3);
    expect(toCalendarDays(2, 'weeks')).toBe(14);
    expect(profileRange({ minDays: 1, maxDays: 2, unit: 'weeks' })).toEqual({ min: 7, max: 14 });
  });

  it('the longest line decides the order range; lines without a profile use the fallback', () => {
    const fallback = { min: 1, max: 2 };
    expect(longestRange([], fallback)).toEqual(fallback);
    expect(longestRange([null], fallback)).toEqual(fallback);
    expect(
      longestRange(
        [{ minDays: 3, maxDays: 5, unit: 'days' }, { minDays: 1, maxDays: 2, unit: 'weeks' }, null],
        fallback,
      ),
    ).toEqual({ min: 7, max: 14 });
    // min and max are taken independently: the slowest min and the slowest max across lines.
    expect(longestRange([{ minDays: 1, maxDays: 10, unit: 'days' }, { minDays: 5, maxDays: 6, unit: 'days' }], fallback)).toEqual({ min: 5, max: 10 });
  });

  it('dispatch-by is placement time plus the max calendar days', () => {
    const placed = new Date('2026-12-06T10:00:00.000Z');
    expect(dispatchByDate(placed, 5).toISOString()).toBe('2026-12-11T10:00:00.000Z');
    expect(dispatchByDate(placed, 14).toISOString()).toBe('2026-12-20T10:00:00.000Z');
    expect(dispatchByDate(placed, 0).toISOString()).toBe(placed.toISOString());
  });

  it('labels ranges', () => {
    expect(rangeLabel({ minDays: 1, maxDays: 1, unit: 'days' })).toBe('1 day');
    expect(rangeLabel({ minDays: 1, maxDays: 2, unit: 'days' })).toBe('1-2 days');
    expect(rangeLabel({ minDays: 2, maxDays: 3, unit: 'weeks' })).toBe('2-3 weeks');
    expect(rangeLabel({ minDays: 1, maxDays: 1, unit: 'weeks' })).toBe('1 week');
  });
});
