import { APP_URL } from './env';

/**
 * `next dev` compiles a route on its first request. Without this, the first
 * test paid for all of them, 45 seconds or more on CI, and sometimes ran out
 * of time. Any answer will do here, even a 405: the route is compiled by then.
 */
const ROUTES = [
  '/book',
  '/api/availability',
  '/api/bookings/lock-slot',
  '/api/bookings/create',
  '/api/bookings/update-status',
  '/api/manage-booking',
  '/api/payment/verify',
  '/api/payment/fail',
  '/api/payment/webhook',
];

export default async function warmRoutes() {
  await Promise.all(ROUTES.map((route) => fetch(`${APP_URL}${route}`).then((res) => res.arrayBuffer())));
}
