import { describe, expect, it } from 'vitest';
import { FALLBACK_POLICY, conditionsOfReturn, nearestReturnWindow, policyFlags } from '../return-policy.rules.js';

describe('return policy rules', () => {
  it('derives the legacy product flags from a policy', () => {
    expect(policyFlags({ returnsAccepted: false, exchangesAccepted: true, windowDays: 14 })).toEqual({ returnsAllowed: false, exchangeAllowed: true, returnDays: 14 });
    expect(policyFlags(null)).toEqual({ returnsAllowed: true, exchangeAllowed: true, returnDays: FALLBACK_POLICY.windowDays });
  });

  it('snaps any day count to the nearest allowed window ', () => {
    expect(nearestReturnWindow(1)).toBe(7);
    expect(nearestReturnWindow(10)).toBe(7);
    expect(nearestReturnWindow(11)).toBe(14);
    expect(nearestReturnWindow(30)).toBe(30);
    expect(nearestReturnWindow(37)).toBe(30);
    expect(nearestReturnWindow(38)).toBe(45);
    expect(nearestReturnWindow(76)).toBe(90);
    expect(nearestReturnWindow(365)).toBe(90);
  });

  it('generates the buyer-facing conditions of return', () => {
    expect(conditionsOfReturn({ returnsAccepted: true, exchangesAccepted: true, windowDays: 30 })).toEqual([
      'Buyer can return or exchange this item',
      'Buyer must return item within 30 days of delivery',
      'Buyer is responsible for return postage costs',
      "Buyer is responsible for loss in value (as agreed upon with seller) if an item isn't returned in original condition",
    ]);
    expect(conditionsOfReturn({ returnsAccepted: true, exchangesAccepted: false, windowDays: 7 })[0]).toBe('Buyer can return this item');
    expect(conditionsOfReturn({ returnsAccepted: false, exchangesAccepted: true, windowDays: 7 })[0]).toBe('Buyer can exchange this item');
    expect(conditionsOfReturn({ returnsAccepted: false, exchangesAccepted: false, windowDays: 7 })).toEqual(['Returns and exchanges are not accepted for this item']);
  });
});
