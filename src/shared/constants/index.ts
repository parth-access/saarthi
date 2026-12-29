export const BOOKING_LIFETIME_MS = 15 * 60 * 1000; // 15 minutes to pay
export const MAX_RETRY_ATTEMPTS = 3;
export const BOOKING_WINDOW_DAYS = 14; // Maximum advance booking window in days

/** How long a new booking holds its slot while the customer pays. */
export const SLOT_HOLD_MS = 10 * 60 * 1000;

/**
 * Razorpay Checkout closes itself after this many seconds. It must close before
 * the slot hold lapses: a payment made after that can land on a slot someone
 * else has taken, and is then refunded instead of booked. The minute of slack
 * covers network time and the confirm round trip.
 */
export const CHECKOUT_TIMEOUT_SECONDS = SLOT_HOLD_MS / 1000 - 60;

/**
 * Standard counselling session length in minutes. Offers can be shorter or
 * longer (`shared/booking/sessionOffers`); read a booking's own length with
 * `sessionMinutes(booking)`. The Google Calendar event builder uses
 * the same 45-minute block (googleCalendarService.ts) — this constant is the
 * shared source for user-facing "start–end" and duration display. It is NOT the
 * slot-generation interval (that is configured per therapist and is separate);
 * Saarthi's 45-minute sessions are booked on the matching 45-minute cadence, so
 * a 09:00 session occupies 09:00–09:45 and a 09:45 session occupies 09:45–10:30.
 */
export const SESSION_DURATION_MINUTES = 45;

/**
 * Client intake age bounds.
 *
 * These are read off the existing product, not invented: the "Teen" session type
 * is described in `SessionTypeStep` as "adolescents (13–19)", which sets the
 * floor, and the intake input already carried `max={120}`.
 *
 * They exist as constants because there was previously NO age validation on the
 * server at all — `bookingSchema` accepted `z.union([z.string(), z.number()])`,
 * so any value (1, 0, -5, 1e9, 'abc') was persisted verbatim and then rendered
 * to admins. See `src/shared/validation/age.ts` for the parser these bound.
 */
export const MIN_CLIENT_AGE = 13;
export const MAX_CLIENT_AGE = 120;


