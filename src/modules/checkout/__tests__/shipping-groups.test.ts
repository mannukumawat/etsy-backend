import { describe, expect, it } from 'vitest';
import { getGroupedShippingQuote, getGroupedShippingQuotes, getShippingQuotes, type ShippingGroup, type ShippingZoneLike } from '../pricing.service.js';

const currency = { code: 'USD', rate: 1, fractionDigits: 2, roundingIncrement: 1 };

const zone = (over: Partial<ShippingZoneLike> = {}): ShippingZoneLike => ({
  id: 'z', nameEn: 'Zone', countries: JSON.stringify(['US', 'IN']),
  standardEnabled: true, standardRate: 500, standardMinDays: 3, standardMaxDays: 6,
  expressEnabled: true, expressRate: 1500, expressMinDays: 1, expressMaxDays: 3,
  ...over,
});

const group = (profileId: string, zones: ShippingZoneLike[]): ShippingGroup => ({ profileId, zones });

describe('getGroupedShippingQuotes (delivery profiles)', () => {
  it('one group is identical to the old single-zone-set quote (default-profile backward compatibility)', () => {
    const zones = [zone()];
    expect(getGroupedShippingQuotes([group('default', zones)], 'US', currency)).toEqual(getShippingQuotes(zones, 'US', currency));
  });

  it('sums each group quote and takes the slowest delivery window', () => {
    const a = group('a', [zone({ standardRate: 500, standardMinDays: 3, standardMaxDays: 6 })]);
    const b = group('b', [zone({ standardRate: 700, standardMinDays: 5, standardMaxDays: 9 })]);
    const standard = getGroupedShippingQuote([a, b], 'US', 'standard', currency);
    expect(standard).toMatchObject({ id: 'standard', amount: 1200, minDays: 5, maxDays: 9 });
  });

  it('offers a method only when every group offers it', () => {
    const a = group('a', [zone()]);
    const b = group('b', [zone({ expressEnabled: false })]);
    const methods = getGroupedShippingQuotes([a, b], 'US', currency).map((q) => q.id);
    expect(methods).toEqual(['standard']);
    expect(getGroupedShippingQuote([a, b], 'US', 'express', currency)).toBeNull();
  });

  it('is unsupported when any group has no zone for the destination', () => {
    const a = group('a', [zone()]);
    const b = group('b', [zone({ countries: JSON.stringify(['FR']) })]);
    expect(getGroupedShippingQuotes([a, b], 'US', currency)).toEqual([]);
    expect(getGroupedShippingQuotes([], 'US', currency)).toEqual([]);
  });

  it('free shipping zeroes every group', () => {
    const a = group('a', [zone()]);
    const b = group('b', [zone({ standardRate: 900 })]);
    const free = getGroupedShippingQuote([a, b], 'US', 'standard', currency, { thresholdMinor: 5000, subtotalMinor: 6000 });
    expect(free?.amount).toBe(0);
    const paid = getGroupedShippingQuote([a, b], 'US', 'standard', currency, { thresholdMinor: 5000, subtotalMinor: 4000 });
    expect(paid?.amount).toBe(1400);
  });
});
