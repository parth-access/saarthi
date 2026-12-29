/**
 * Unifies the session pricing calculations across the application.
 *
 * Prices come from the offer list (`shared/booking/sessionOffers`). A therapist
 * may carry their own prices for an Individual session (`sessionPrice` online,
 * `inPersonPrice` in person), set from the admin console; when one is missing or
 * invalid the platform default applies.
 */
import { findSessionOffer, SESSION_OFFERS, type SessionOffer } from '@/shared/booking/sessionOffers';

export const DEFAULT_ONLINE_PRICE = findSessionOffer('Individual')!.price;
export const DEFAULT_IN_PERSON_PRICE = 2000;

export interface TherapistPricing {
  sessionPrice?: unknown;
  inPersonPrice?: unknown;
}

function validPrice(value: unknown): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 100000 ? value : null;
}

/** The price of an Individual session. */
export function calculateBookingPrice(sessionMode?: string, therapist?: TherapistPricing | null): number {
  const rawSessionMode = sessionMode?.toLowerCase();
  const isInPerson = rawSessionMode === 'in_person';
  if (isInPerson) return validPrice(therapist?.inPersonPrice) ?? DEFAULT_IN_PERSON_PRICE;
  return validPrice(therapist?.sessionPrice) ?? DEFAULT_ONLINE_PRICE;
}

/** What a given offer costs with this therapist. */
export function priceForOffer(offer: SessionOffer, sessionMode?: string, therapist?: TherapistPricing | null): number {
  return offer.type === 'Individual' ? calculateBookingPrice(sessionMode, therapist) : offer.price;
}

/** The cheapest full session (not a discovery call) with this therapist, for "From ₹…". */
export function startingPrice(therapist?: TherapistPricing | null): number {
  return Math.min(
    ...SESSION_OFFERS.filter((o) => o.type !== 'Discovery Call').map((o) => priceForOffer(o, 'online', therapist))
  );
}
