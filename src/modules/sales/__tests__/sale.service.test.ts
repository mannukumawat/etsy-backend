import { describe, expect, it } from 'vitest';
import { saleStatus } from '../sale.mapper.js';
import { saleInputSchema } from '../sale.schema.js';
import { buildSaleResolver, findOverlap, type OverlapExisting } from '../sale.service.js';

const d = (iso: string) => new Date(iso);
const NOW = d('2026-12-10T12:00:00Z');

const existing = (o: Partial<OverlapExisting> = {}): OverlapExisting => ({
  id: 's1', name: 'BIGOFFER', isActive: true, startsAt: d('2026-12-07T00:00:00Z'), endsAt: d('2026-12-20T00:00:00Z'), scope: 'selected', productIds: ['p1', 'p2'], ...o,
});

describe('findOverlap (one sale per product at a time)', () => {
  const cand = { startsAt: d('2026-12-15T00:00:00Z'), endsAt: d('2026-12-25T00:00:00Z'), scope: 'selected', productIds: ['p2', 'p3'] };

  it('detects the same product in overlapping windows', () => {
    expect(findOverlap(cand, [existing()], NOW)?.name).toBe('BIGOFFER');
  });
  it('allows different products in the same window', () => {
    expect(findOverlap({ ...cand, productIds: ['p3'] }, [existing()], NOW)).toBeNull();
  });
  it('allows the same product when the windows do not overlap (touching ends are fine)', () => {
    expect(findOverlap({ ...cand, startsAt: d('2026-12-20T00:00:00Z'), endsAt: d('2026-12-27T00:00:00Z') }, [existing()], NOW)).toBeNull();
  });
  it('an "all listings" sale overlaps any sale in the window, and vice versa', () => {
    expect(findOverlap({ ...cand, scope: 'all', productIds: [] }, [existing()], NOW)).not.toBeNull();
    expect(findOverlap({ ...cand, productIds: ['p9'] }, [existing({ scope: 'all', productIds: [] })], NOW)).not.toBeNull();
  });
  it('ignores itself (edit), inactive sales and ended sales', () => {
    expect(findOverlap({ ...cand, id: 's1' }, [existing()], NOW)).toBeNull();
    expect(findOverlap(cand, [existing({ isActive: false })], NOW)).toBeNull();
    expect(findOverlap(cand, [existing({ endsAt: d('2026-12-09T00:00:00Z') })], NOW)).toBeNull();
  });
});

describe('buildSaleResolver', () => {
  const live = [
    { id: 'a', percentOff: 20, endsAt: d('2026-12-20T00:00:00Z'), scope: 'all', countryScope: 'everywhere', productIds: new Set<string>() },
    { id: 'b', percentOff: 40, endsAt: d('2026-12-18T00:00:00Z'), scope: 'selected', countryScope: 'everywhere', productIds: new Set(['p1']) },
    { id: 'c', percentOff: 60, endsAt: d('2026-12-18T00:00:00Z'), scope: 'all', countryScope: 'IN', productIds: new Set<string>() },
  ];
  const r = buildSaleResolver(live);

  it('picks the best applicable sale for a product', () => {
    expect(r.forProduct('p1')?.percentOff).toBe(40);
    expect(r.forProduct('p9')?.percentOff).toBe(20);
  });
  it('country-limited sales only apply when that country is known (checkout)', () => {
    expect(r.forProduct('p9', 'IN')?.percentOff).toBe(60);
    expect(r.forProduct('p9', 'in')?.percentOff).toBe(60);
    expect(r.forProduct('p9', 'US')?.percentOff).toBe(20);
  });
  it('returns null with no live sales', () => {
    expect(buildSaleResolver([]).forProduct('p1')).toBeNull();
  });
});

describe('saleStatus (expiry is computed at read time)', () => {
  const base = { isActive: true, startsAt: d('2026-12-07T00:00:00Z'), endsAt: d('2026-12-20T00:00:00Z') };
  it('scheduled / live / ended / inactive', () => {
    expect(saleStatus(base, d('2026-12-01T00:00:00Z'))).toBe('scheduled');
    expect(saleStatus(base, NOW)).toBe('live');
    expect(saleStatus(base, d('2026-12-20T00:00:00Z'))).toBe('ended');
    expect(saleStatus({ ...base, isActive: false }, NOW)).toBe('inactive');
  });
});

describe('saleInputSchema', () => {
  const ok = { name: 'BIGOFFER', percentOff: 72, startsAt: '2026-12-07T00:00:00Z', endsAt: '2026-12-08T23:59:59Z', countryScope: 'everywhere', terms: '', scope: 'all' };
  const issues = (body: unknown) => { const r = saleInputSchema.safeParse(body); return r.success ? [] : r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`); };

  it('accepts a valid sale', () => { expect(issues(ok)).toEqual([]); });
  it('name: letters and numbers only', () => { expect(issues({ ...ok, name: 'Big Offer!' })).toContain('name: Use only letters and numbers.'); });
  it('percent: 1..99 whole number', () => {
    expect(issues({ ...ok, percentOff: 0 }).length).toBe(1);
    expect(issues({ ...ok, percentOff: 100 }).length).toBe(1);
    expect(issues({ ...ok, percentOff: 12.5 }).length).toBe(1);
  });
  it('duration: must end after start and run at most 30 days', () => {
    expect(issues({ ...ok, endsAt: '2026-12-07T00:00:00Z' })).toContain('endsAt: The sale must end after it starts.');
    expect(issues({ ...ok, endsAt: '2027-01-20T00:00:00Z' })).toContain('endsAt: Sales can run up to 30 days.');
    expect(issues({ ...ok, endsAt: '2027-01-06T00:00:00Z' })).toEqual([]); // exactly 30 days
  });
  it('terms: at most 500 characters', () => { expect(issues({ ...ok, terms: 'x'.repeat(501) }).length).toBe(1); });
  it('selected scope needs at least one listing', () => { expect(issues({ ...ok, scope: 'selected', productIds: [] })).toContain('productIds: Choose at least one listing.'); });
  it('country: everywhere or a 2-letter code (normalised)', () => {
    expect(saleInputSchema.parse({ ...ok, countryScope: 'in' }).countryScope).toBe('IN');
    expect(saleInputSchema.parse({ ...ok, countryScope: 'Everywhere' }).countryScope).toBe('everywhere');
    expect(issues({ ...ok, countryScope: 'India' }).length).toBe(1);
  });
});
