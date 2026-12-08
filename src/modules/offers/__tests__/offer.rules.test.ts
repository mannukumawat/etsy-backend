import { describe, expect, it } from 'vitest';
import { MIN_OFFER_RATIO, OFFER_TTL_MS, effectiveStatus, isOpen, minOfferFor, offerExpiry, priceWithOffer, validateCounterAmount, validateOfferAmount } from '../offer.rules.js';

describe('offer amount rules', () => {
  it('the minimum is 50% of the current price, rounded up', () => {
    expect(MIN_OFFER_RATIO).toBe(0.5);
    expect(minOfferFor(1000)).toBe(500);
    expect(minOfferFor(999)).toBe(500);
  });

  it('accepts an offer between 50% and just below the price', () => {
    expect(validateOfferAmount(500, 1000)).toBeNull();
    expect(validateOfferAmount(999, 1000)).toBeNull();
  });

  it('rejects an offer at or above the price, below half, or not a positive whole number', () => {
    expect(validateOfferAmount(1000, 1000)).toMatch(/lower than the current price/);
    expect(validateOfferAmount(1200, 1000)).toMatch(/lower than the current price/);
    expect(validateOfferAmount(499, 1000)).toMatch(/at least half/);
    expect(validateOfferAmount(0, 1000)).toMatch(/valid offer/);
    expect(validateOfferAmount(5.5, 1000)).toMatch(/valid offer/);
  });

  it('a counter must be strictly between the offer and the price', () => {
    expect(validateCounterAmount(800, 600, 1000)).toBeNull();
    expect(validateCounterAmount(600, 600, 1000)).toMatch(/higher than/);
    expect(validateCounterAmount(1000, 600, 1000)).toMatch(/lower than the current price/);
    expect(validateCounterAmount(-1, 600, 1000)).toMatch(/valid counter/);
  });
});

describe('offer lifetime', () => {
  const now = new Date('2026-12-07T10:00:00Z');

  it('expires 48 hours after it is created or accepted', () => {
    expect(OFFER_TTL_MS).toBe(48 * 3600 * 1000);
    expect(offerExpiry(now).toISOString()).toBe('2026-12-09T10:00:00.000Z');
  });

  it('an open offer past expiresAt reads as expired; closed ones keep their status', () => {
    const past = new Date(now.getTime() - 1000);
    const future = new Date(now.getTime() + 1000);
    expect(effectiveStatus({ status: 'pending', expiresAt: past }, now)).toBe('expired');
    expect(effectiveStatus({ status: 'accepted', expiresAt: past }, now)).toBe('expired');
    expect(effectiveStatus({ status: 'countered', expiresAt: past }, now)).toBe('expired');
    expect(effectiveStatus({ status: 'pending', expiresAt: future }, now)).toBe('pending');
    expect(effectiveStatus({ status: 'declined', expiresAt: past }, now)).toBe('declined');
    expect(effectiveStatus({ status: 'used', expiresAt: past }, now)).toBe('used');
  });

  it('isOpen is true only for live pending / countered / accepted offers', () => {
    const future = new Date(now.getTime() + 1000);
    expect(isOpen({ status: 'pending', expiresAt: future }, now)).toBe(true);
    expect(isOpen({ status: 'accepted', expiresAt: future }, now)).toBe(true);
    expect(isOpen({ status: 'withdrawn', expiresAt: future }, now)).toBe(false);
    expect(isOpen({ status: 'pending', expiresAt: new Date(now.getTime() - 1) }, now)).toBe(false);
  });
});

describe('priceWithOffer', () => {
  it('uses the agreed amount only when it is below the normal price', () => {
    expect(priceWithOffer(1000, 800)).toBe(800);
    expect(priceWithOffer(1000, 1000)).toBe(1000);
    expect(priceWithOffer(1000, 1200)).toBe(1000);
    expect(priceWithOffer(1000, null)).toBe(1000);
  });
});
