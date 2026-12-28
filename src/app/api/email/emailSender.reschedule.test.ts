import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

/**
 * Reschedule and reminder emails repeat over a booking's life, so "already sent"
 * has to mean "already sent for this move / this slot". Unlike the per-call mocks
 * in emailSender.security.test.ts, the `emails` collection here keeps its
 * documents between calls, which is what the duplicate check depends on.
 */

const { emails, sendMock } = vi.hoisted(() => ({
  emails: new Map<string, Record<string, unknown>>(),
  sendMock: vi.fn(),
}));

vi.mock('@/lib/firebase/admin', () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id: string) => {
        if (name === 'therapists') {
          return { get: async () => ({ exists: true, data: () => ({ name: 'Dr Priya', email: 'priya@saarthi.com' }) }) };
        }
        return {
          get: async () => ({ exists: emails.has(id), data: () => emails.get(id) }),
          set: async (data: Record<string, unknown>) => void emails.set(id, data),
          update: async (data: Record<string, unknown>) => void emails.set(id, { ...emails.get(id), ...data }),
        };
      },
    }),
  },
}));

vi.mock('@/domains/booking/repository/FirestoreBookingRepository', () => ({
  firestoreBookingRepository: { findById: vi.fn(), save: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('@/shared/events/EventBus', () => ({
  EventBus: { publish: vi.fn().mockResolvedValue(undefined) },
}));

vi.mock('../_lib/resendClient', () => ({
  getResendClient: () => ({ emails: { send: sendMock } }),
}));

import { sendEmailAction, resendSavedEmailAction } from './emailSender';
import { firestoreBookingRepository } from '@/domains/booking/repository/FirestoreBookingRepository';
import { Booking } from '@/domains/booking/entities/Booking';

let booking: Booking;

const send = (type: 'booking-rescheduled' | 'session-reminder') =>
  sendEmailAction({ type, bookingId: 'bk_1', therapistId: 'th_priya' });

/** Recipients of everything handed to Resend since the last call, and clears it. */
function takeSent(): { to: string[]; text: string } {
  const calls = sendMock.mock.calls.map(([options]) => options);
  sendMock.mockClear();
  return { to: calls.map((c) => c.to).sort(), text: calls.map((c) => c.text).join('\n') };
}

const BOTH = ['ananya@example.com', 'priya@saarthi.com'];

beforeEach(() => {
  emails.clear();
  sendMock.mockReset().mockResolvedValue({ data: { id: 're_1' }, error: null });
  vi.stubEnv('RESEND_API_KEY', 're_test_key');
  booking = new Booking({
    id: 'bk_1',
    status: 'confirmed',
    paymentStatus: 'paid',
    name: 'Ananya Sharma',
    email: 'ananya@example.com',
    therapistId: 'th_priya',
    date: '2026-10-10',
    time: '10:00 AM',
    meetingUrl: 'https://meet.google.com/abc-defg-hij',
    bookingToken: 'a'.repeat(72),
  });
  vi.mocked(firestoreBookingRepository.findById).mockImplementation(async () => booking);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('booking-rescheduled emails', () => {
  it('tells both people about the first reschedule', async () => {
    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('booking-rescheduled');

    const sent = takeSent();
    expect(sent.to).toEqual(BOTH);
    expect(sent.text).toContain('2026-10-12 at 11:00 AM');
  });

  it('tells both people about a second reschedule', async () => {
    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('booking-rescheduled');
    takeSent();

    booking.reschedule('2026-10-14', '04:00 PM', new Date());
    await send('booking-rescheduled');

    const sent = takeSent();
    expect(sent.to).toEqual(BOTH);
    expect(sent.text).toContain('2026-10-14 at 04:00 PM');
  });

  it('tells both people when a later reschedule returns to an earlier slot', async () => {
    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('booking-rescheduled');
    booking.reschedule('2026-10-14', '04:00 PM', new Date());
    await send('booking-rescheduled');
    takeSent();

    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('booking-rescheduled');

    expect(takeSent().to).toEqual(BOTH);
  });

  it('does not send again when the same reschedule is retried', async () => {
    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('booking-rescheduled');
    takeSent();

    await send('booking-rescheduled');
    expect(takeSent().to).toEqual([]);

    booking.reschedule('2026-10-14', '04:00 PM', new Date());
    await send('booking-rescheduled');
    takeSent();

    await send('booking-rescheduled');
    expect(takeSent().to).toEqual([]);
  });

  it('keeps ids readable by the admin email log, and a saved email resends under its own id', async () => {
    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('booking-rescheduled');
    takeSent();

    const ids = [...emails.keys()];
    expect(ids).toHaveLength(2);
    // The pattern GET /api/admin/emails/[emailId] accepts.
    for (const id of ids) expect(id).toMatch(/^[A-Za-z0-9_-]{1,256}$/);
    expect([...emails.values()].map((e) => e.type).sort()).toEqual([
      'booking-rescheduled-patient',
      'booking-rescheduled-therapist',
    ]);

    emails.set(ids[0], { ...emails.get(ids[0]), status: 'failed' });
    await resendSavedEmailAction(ids[0]);
    expect(takeSent().to).toHaveLength(1);
    expect([...emails.keys()]).toEqual(ids);
  });
});

describe('session-reminder emails', () => {
  it('reminds both people once for a slot', async () => {
    await send('session-reminder');
    expect(takeSent().to).toEqual(BOTH);

    await send('session-reminder');
    expect(takeSent().to).toEqual([]);
  });

  it('reminds both people again when the session moves after its reminder went out', async () => {
    await send('session-reminder');
    takeSent();

    booking.reschedule('2026-10-12', '11:00 AM', new Date());
    await send('session-reminder');

    const sent = takeSent();
    expect(sent.to).toEqual(BOTH);
    expect(sent.text).toContain('11:00 AM');

    await send('session-reminder');
    expect(takeSent().to).toEqual([]);
  });
});
