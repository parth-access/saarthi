/**
 * How long one request to an outside provider may take before we give up on it.
 * Without these, a provider that accepts the connection but never answers holds
 * the request open until the platform kills it.
 *
 * A timed-out write may still have gone through at the provider, so every
 * caller that retries must be able to recognise work that already happened.
 *
 * Order creation makes two Razorpay calls in a row, which must fit inside the
 * 60s payment-link lock.
 */
export const RAZORPAY_TIMEOUT_MS = 15_000;
export const GOOGLE_API_TIMEOUT_MS = 10_000;
export const EMAIL_API_TIMEOUT_MS = 10_000;
