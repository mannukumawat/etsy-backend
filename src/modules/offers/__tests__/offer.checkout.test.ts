import { describe, expect, it, vi } from 'vitest';

vi.mock('../../../shared/database/prisma.js', () => ({ prisma: {} }));

import { applyOfferToLine, consumeOffer, offerCapError, type UsableOffer } from '../offer.service.js';

const offer = (over: Partial<UsableOffer> = {}): UsableOffer => ({ id: 'o1', productId: 'p1', variantId: 'v1', quantity: 2, agreedAmount: 800, ...over });
const map = (...offers: UsableOffer[]) => new Map(offers.map((o) => [`${o.productId}|${o.variantId ?? ''}`, o]));

describe('applyOfferToLine (checkout price override)', () => {
  it('uses the agreed amount for the matching product + variant and reports the offer', () => {
    const r = applyOfferToLine(1000, { productId: 'p1', variantId: 'v1' }, map(offer()));
    expect(r.unitPrice).toBe(800);
    expect(r.offer?.id).toBe('o1');
  });

  it('leaves other variants, other products and guests alone', () => {
    expect(applyOfferToLine(1000, { productId: 'p1', variantId: 'v2' }, map(offer())).unitPrice).toBe(1000);
    expect(applyOfferToLine(1000, { productId: 'p2', variantId: 'v1' }, map(offer())).offer).toBeNull();
    expect(applyOfferToLine(1000, { productId: 'p1', variantId: 'v1' }, new Map()).unitPrice).toBe(1000);
  });

  it('an offer for any variant (variantId null) applies to every variant of the product', () => {
    expect(applyOfferToLine(1000, { productId: 'p1', variantId: 'v9' }, map(offer({ variantId: null }))).unitPrice).toBe(800);
  });

  it('never raises the price: an agreed amount at or above the live price is ignored (e.g. a bigger sale started)', () => {
    const r = applyOfferToLine(700, { productId: 'p1', variantId: 'v1' }, map(offer()));
    expect(r.unitPrice).toBe(700);
    expect(r.offer).toBeNull();
  });
});

describe('consumeOffer (order transaction)', () => {
  it('marks the offer used with the order id; a second use is a 409', async () => {
    const updateMany = vi.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    const tx = { offer: { updateMany } } as never;
    await consumeOffer(tx, 'o1', 'order-1');
    expect(updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'o1', status: 'accepted', usedAt: null },
      data: { status: 'used', orderId: 'order-1', openKey: null },
    });
    await expect(consumeOffer(tx, 'o1', 'order-2')).rejects.toMatchObject({ status: 409 });
  });
});

describe('offerCapError (offer quantity is a TOTAL across cart lines)', () => {
  it('two lines of the same variant share one cap: 1 + 1 against an offer for 1 is rejected on the second line', () => {
    const units = new Map<string, number>();
    expect(offerCapError(units, offer({ quantity: 1 }), 1)).toBeNull();
    expect(offerCapError(units, offer({ quantity: 1 }), 1)).toMatch(/1 item\(s\) in total/);
  });

  it('lines that together fit the cap are all accepted', () => {
    const units = new Map<string, number>();
    expect(offerCapError(units, offer({ quantity: 3 }), 1)).toBeNull();
    expect(offerCapError(units, offer({ quantity: 3 }), 2)).toBeNull();
    expect(offerCapError(units, offer({ quantity: 3 }), 1)).not.toBeNull();
  });

  it('different offers are counted separately', () => {
    const units = new Map<string, number>();
    expect(offerCapError(units, offer({ id: 'a', quantity: 1 }), 1)).toBeNull();
    expect(offerCapError(units, offer({ id: 'b', quantity: 1 }), 1)).toBeNull();
  });
});
