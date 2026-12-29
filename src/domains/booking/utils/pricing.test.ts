import { describe, it, expect } from 'vitest';
import { calculateBookingPrice, DEFAULT_IN_PERSON_PRICE, DEFAULT_ONLINE_PRICE, priceForOffer } from './pricing';
import { findSessionOffer } from '@/shared/booking/sessionOffers';

describe('calculateBookingPrice', () => {
  it('uses platform defaults when the therapist has no prices', () => {
    expect(calculateBookingPrice('online')).toBe(DEFAULT_ONLINE_PRICE);
    expect(calculateBookingPrice('in_person')).toBe(DEFAULT_IN_PERSON_PRICE);
    expect(calculateBookingPrice(undefined, {})).toBe(DEFAULT_ONLINE_PRICE);
  });

  it("uses the therapist's own prices when set", () => {
    const t = { sessionPrice: 1800, inPersonPrice: 2500 };
    expect(calculateBookingPrice('online', t)).toBe(1800);
    expect(calculateBookingPrice('IN_PERSON', t)).toBe(2500);
  });

  it('ignores invalid stored prices', () => {
    for (const bad of [0, -5, 12.5, '1800', null, 1_000_000]) {
      expect(calculateBookingPrice('online', { sessionPrice: bad })).toBe(DEFAULT_ONLINE_PRICE);
    }
  });
});

describe('priceForOffer', () => {
  const price = (type?: string, minutes?: number, therapist?: { sessionPrice?: number }) =>
    priceForOffer(findSessionOffer(type, minutes)!, 'online', therapist);

  it('charges the founders’ price list', () => {
    expect(price('Discovery Call', 15)).toBe(0);
    expect(price('Discovery Call', 30)).toBe(99);
    expect(price('Teen')).toBe(999);
    expect(price('Individual')).toBe(1499);
    expect(price('Career')).toBe(1100);
    expect(price('Relationship', 45)).toBe(3000);
    expect(price('Relationship', 90)).toBe(5000);
  });

  it('applies a therapist’s own price to Individual sessions only', () => {
    expect(price('Individual', 45, { sessionPrice: 1800 })).toBe(1800);
    expect(price('Teen', 45, { sessionPrice: 1800 })).toBe(999);
  });

  it('cannot be undercut by claiming another mode', () => {
    expect(priceForOffer(findSessionOffer('Relationship', 90)!, 'in_person')).toBe(5000);
  });

  it('refuses combinations that are not offered', () => {
    expect(findSessionOffer('Individual', 90)).toBeNull();
    expect(findSessionOffer('Discovery Call')).toBeNull();
    expect(findSessionOffer('Something else')).toBeNull();
  });

  it('books a retired type as its present-day equivalent', () => {
    expect(findSessionOffer('Couple')?.type).toBe('Relationship');
  });
});
