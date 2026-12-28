import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { FakeFirestore } from '@/shared/firestore/testing/fakeFirestore';
import { OutboxProcessor } from '@/shared/events/outbox';
import { SlotReservationService } from '../services/SlotReservationService';
import { RescheduleBookingCommand, RescheduleBookingCommandHandler } from './RescheduleBookingCommand';

/**
 * Repeated reschedules of one booking against an in-memory Firestore whose
 * `create` fails on an existing document, as the live one does. The domain
 * service, repository, slot swap and outbox writer all run for real.
 */

const h = vi.hoisted(() => ({ db: null as unknown as FakeFirestore }));

vi.mock('@/lib/firebase/admin', () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id?: string) => ({
        ...h.db.collection(name).doc(id),
        // The fake has no subcollections; the command writes bookings/{id}/audit_logs.
        collection: (sub: string) => h.db.collection(sub),
      }),
    }),
    runTransaction: (fn: Parameters<FakeFirestore['runTransaction']>[0]) => h.db.runTransaction(fn),
  },
  adminAuth: {},
}));

const NOW = new Date('2026-09-02T12:00:00.000Z');
const A = { date: '2026-09-07', time: '09:00' };
const B = { date: '2026-09-08', time: '10:00' };
const C = { date: '2026-09-09', time: '11:00' };

const move = (to: { date: string; time: string }) =>
  new RescheduleBookingCommandHandler().execute(
    new RescheduleBookingCommand('bk_1', to.date, to.time, { uid: 'admin_1', role: 'admin' })
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  vi.spyOn(OutboxProcessor, 'processEvent').mockResolvedValue(undefined as never);
  // Availability rules are a collection query, which the fake does not model.
  vi.spyOn(SlotReservationService, 'isSlotInTherapistAvailability').mockResolvedValue(true);
  h.db = new FakeFirestore(
    {
      'bookings/bk_1': { therapistId: 'th_1', status: 'confirmed', paymentStatus: 'paid', ...A },
      [`locked_slots/th_1_${A.date}_${A.time}`]: { bookingId: 'bk_1', therapistId: 'th_1' },
    },
    NOW
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('RescheduleBookingCommand, repeated moves', () => {
  it('moves back to a slot the booking was already rescheduled to (A→B→C→B)', async () => {
    await move(B);
    await move(C);
    await move(B);

    expect(h.db.docs.get('bookings/bk_1')).toMatchObject(B);

    // One event per move, each with its own id, and each nudged by that same id.
    const events = h.db.writesTo('outbox_events');
    expect(events.map((e) => e.data.payload)).toMatchObject([
      { previousDate: A.date, date: B.date },
      { previousDate: B.date, date: C.date },
      { previousDate: C.date, date: B.date },
    ]);
    const ids = events.map((e) => e.data.id);
    expect(new Set(ids).size).toBe(3);
    expect(vi.mocked(OutboxProcessor.processEvent).mock.calls.map(([id]) => id)).toEqual(ids);
  });
});
