/**
 * What a client can book: each session type with its length and price in rupees.
 *
 * The single price list. The wizard shows it and the server charges from it, so
 * the browser only ever names an offer, never an amount.
 */
export type SessionType = 'Discovery Call' | 'Individual' | 'Teen' | 'Career' | 'Relationship';

export interface SessionOffer {
  type: SessionType;
  minutes: number;
  price: number;
}

export const STANDARD_SESSION_MINUTES = 45;

export const SESSION_OFFERS: readonly SessionOffer[] = [
  { type: 'Discovery Call', minutes: 15, price: 0 },
  { type: 'Discovery Call', minutes: 30, price: 99 },
  { type: 'Individual', minutes: 45, price: 1499 },
  { type: 'Teen', minutes: 45, price: 999 },
  { type: 'Career', minutes: 45, price: 1100 },
  { type: 'Relationship', minutes: 45, price: 3000 },
  { type: 'Relationship', minutes: 90, price: 5000 },
];

export const FREE_CALL_USED_MESSAGE =
  'You have already used your free discovery call. Please choose another session.';

const TITLES: Record<SessionType, string> = {
  'Discovery Call': 'Discovery Call',
  Individual: 'Individual Therapy',
  Teen: 'Teen Therapy',
  Career: 'Career Guidance',
  Relationship: 'Relationship Guidance',
};

/** Types older bookings carry; following one up books its present-day equivalent. */
const RETIRED_TYPES: Record<string, SessionType> = { couple: 'Relationship', family: 'Relationship' };

/** The offer a request names, or null when there is no such type and length. */
export function findSessionOffer(type?: string | null, minutes?: number | null): SessionOffer | null {
  const key = (type || 'Individual').trim().toLowerCase();
  const wanted = RETIRED_TYPES[key]?.toLowerCase() ?? key;
  const length = minutes ?? STANDARD_SESSION_MINUTES;
  return SESSION_OFFERS.find((o) => o.type.toLowerCase() === wanted && o.minutes === length) ?? null;
}

/** "Career Guidance" for a known type; older stored types read "Couple Therapy". */
export function sessionTitle(type?: string | null): string {
  if (!type) return 'Individual Therapy';
  return TITLES[type as SessionType] ?? `${type} Therapy`;
}

/** A booking's length. Bookings made before lengths varied carry none: 45 minutes. */
export function sessionMinutes(booking?: { durationMinutes?: unknown } | null): number {
  const minutes = booking?.durationMinutes;
  return typeof minutes === 'number' && minutes > 0 ? minutes : STANDARD_SESSION_MINUTES;
}
