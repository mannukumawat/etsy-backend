import { describe, expect, it } from 'vitest';
import { getShippingQuotes } from '../pricing.service.js';

const zone = (countries: string[], rate: number) => ({
  id: countries.join(),
  countries: JSON.stringify(countries),
  standardEnabled: true,
  standardRate: rate,
  standardMinDays: 3,
  standardMaxDays: 5,
  expressEnabled: false,
  expressRate: 0,
  expressMinDays: 1,
  expressMaxDays: 2,
});
const usd = { code: 'USD', rate: 1, fractionDigits: 2, roundingIncrement: 1 };

describe('"Everyone else" shipping zone (countries ["*"])', () => {
  it('a specific country zone wins over the catch-all', () => {
    const q = getShippingQuotes([zone(['*'], 1000), zone(['IN'], 200)] as never, 'IN', usd as never);
    expect(q[0]?.amount).toBe(200);
  });

  it('any other country falls back to the catch-all zone', () => {
    const q = getShippingQuotes([zone(['IN'], 200), zone(['*'], 1000)] as never, 'FR', usd as never);
    expect(q[0]?.amount).toBe(1000);
  });

  it('without a catch-all zone an unlisted country has no quote', () => {
    expect(getShippingQuotes([zone(['IN'], 200)] as never, 'FR', usd as never)).toEqual([]);
  });
});
