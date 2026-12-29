import { Command, CommandHandler } from './types';
import { z } from 'zod';
import { bookingSchema } from '@/server/validators/bookingValidators';
import { adminDb } from '@/lib/firebase/admin';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import crypto from 'crypto';
import { CreatePaymentOrderCommand, CreatePaymentOrderCommandHandler } from '@/domains/payment';
import { firestoreBookingRepository } from '../repository/FirestoreBookingRepository';
import { Booking } from '../entities/Booking';
import { BookingDomainService } from '../services/BookingDomainService';
import { OutboxProcessor, generateDeterministicEventId } from '@/shared/events/outbox';
import { istToUtcIsoString } from '@/shared/utils/dateTime';
import { slotTemporalReason } from '@/shared/scheduling/slots';
import { BOOKING_WINDOW_DAYS, SLOT_HOLD_MS } from '@/shared/constants';
import { logger } from '@/app/api/_lib/logger';
import { priceForOffer } from '../utils/pricing';
import { findSessionOffer, FREE_CALL_USED_MESSAGE } from '@/shared/booking/sessionOffers';
import { SlotReservationService } from '../services/SlotReservationService';

export class CreateBookingCommand implements Command {
  readonly name = 'CreateBookingCommand';
  constructor(
    public readonly bookingData: z.infer<typeof bookingSchema>,
    public readonly userId: string,
    public readonly email: string
  ) {}
}

export interface CreateBookingResult {
  bookingId: string;
  /** Empty when there is nothing to pay. */
  orderId: string;
  amount: number;
  currency: string;
  /** True when the booking is already confirmed because it is free. */
  confirmed?: boolean;
}

/** Statuses in which a free call did not go ahead, so the client may book another. */
const UNUSED_CALL_STATUSES = ['cancelled', 'rejected', 'expired'];

export class CreateBookingCommandHandler implements CommandHandler<CreateBookingCommand, CreateBookingResult> {
  private readonly bookingDomainService = new BookingDomainService(firestoreBookingRepository);

  async execute(command: CreateBookingCommand): Promise<CreateBookingResult> {
    const { bookingData, userId, email } = command;
    const { lockId, ...data } = bookingData;

    const offer = findSessionOffer(data.sessionType, data.durationMinutes);
    if (!offer) {
      throw new Error('Validation failed: this session type and length is not offered.');
    }

    const therapistDoc = await adminDb.collection('therapists').doc(data.therapistId).get();
    if (!therapistDoc.exists) {
      throw new Error('Therapist not found');
    }
    // Bookability is explicit and server-enforced: `active: false` refuses NEW
    // bookings here, at the door. Existing bookings are untouched — reschedule,
    // confirm and every other management path never reads this field. A missing
    // field means bookable, matching the mapper's default everywhere else.
    if (therapistDoc.data()?.active === false) {
      throw new Error('This therapist is not currently bookable.');
    }

    const utcDateTime = istToUtcIsoString(data.date, data.time);

    // The slot must be a real, offerable slot — the same three checks
    // `RescheduleBookingCommand` applies. Until now this path validated only that
    // the therapist existed and the pin was free, so a request that skipped the
    // wizard could book a time that had already passed, a time months away, or a
    // time outside the therapist's working hours; the reschedule path refused all
    // three. The pin is not a substitute for these checks: pinning an arbitrary
    // slot id always succeeds because nobody else is holding it.
    if (!utcDateTime) {
      // Shape is validated by `bookingSchema`; this catches impossible calendar
      // days (2026-02-30) and stops an empty `utcDateTime` from being persisted,
      // which the reminder and completion crons read.
      throw new Error('Invalid booking date/time.');
    }

    const temporalReason = slotTemporalReason(data.date, data.time);
    if (temporalReason === 'past') {
      throw new Error('Cannot book a slot in the past.');
    }
    if (temporalReason === 'beyond_window') {
      throw new Error(`Cannot book further than ${BOOKING_WINDOW_DAYS} days in advance.`);
    }

    const slotTimes = await SlotReservationService.planSessionSlots(
      data.therapistId,
      data.date,
      data.time,
      offer.minutes
    );
    if (!slotTimes) {
      throw new Error("The selected slot is outside the therapist's scheduled hours or overrides.");
    }

    const slotId = SlotReservationService.getSlotId(data.therapistId, data.date, data.time);
    const slotRef = adminDb.collection('locked_slots').doc(slotId);

    const rawSessionMode = data.sessionMode?.toLowerCase();
    const normalizedSessionMode = rawSessionMode === 'in_person' ? 'in_person' : 'online';
    const amount = priceForOffer(offer, data.sessionMode, therapistDoc.data());
    const currency = 'INR';
    const isFree = amount === 0;

    if (isFree) {
      const earlier = await firestoreBookingRepository.findByClient({
        uid: userId && userId !== 'guest' ? userId : undefined,
        email,
      });
      if (earlier.some((b) => b.sessionType === offer.type && b.paymentAmount === 0 && !UNUSED_CALL_STATUSES.includes(b.status))) {
        throw new Error(FREE_CALL_USED_MESSAGE);
      }
    }

    const furtherSlots = slotTimes.filter((time) => time !== data.time).map((time) => ({
      time,
      ref: adminDb.collection('locked_slots').doc(SlotReservationService.getSlotId(data.therapistId, data.date, time)),
    }));

    const holdExpiresAtDate = new Date(Date.now() + SLOT_HOLD_MS);
    const newBookingId = firestoreBookingRepository.generateId();
    const bookingToken = crypto.randomUUID() + crypto.randomUUID();

    let existingBookingResult: { bookingId: string; orderId: string; amount: number; currency: string } | null = null;

    await adminDb.runTransaction(async (t) => {
      const doc = await t.get(slotRef);
      const furtherDocs = [];
      for (const slot of furtherSlots) furtherDocs.push(await t.get(slot.ref));

      if (doc.exists) {
        const slotData = doc.data();
        let isExpired = false;
        
        if (slotData?.status === 'booked' || slotData?.isPermanent) {
          throw new Error('This slot is already booked and confirmed.');
        }

        if (slotData?.expiresAt) {
          const expiresDate = typeof slotData.expiresAt.toDate === 'function' 
            ? slotData.expiresAt.toDate() 
            : new Date(slotData.expiresAt);
          if (expiresDate < new Date()) {
            isExpired = true;
          }
        }
        
        if (isExpired) {
          t.delete(slotRef);
        } else if (slotData?.bookingId) {
          // Check if this is an idempotent retry for the same lock/intent
          if (lockId && slotData.lockId === lockId) {
            const existingDoc = await t.get(adminDb.collection('bookings').doc(slotData.bookingId));
            if (existingDoc.exists) {
              const ebData = existingDoc.data();
              if (ebData?.status === 'confirmed') {
                throw new Error('This slot is already booked and confirmed.');
              }
              if (ebData?.razorpayOrderId) {
                logger.info('BOOKING', `Idempotent duplicate create-booking request recognized for booking ${slotData.bookingId}`, {
                  slotId,
                  lockId,
                  bookingId: slotData.bookingId,
                  orderId: ebData.razorpayOrderId
                });
                const extendedHold = new Date(Date.now() + SLOT_HOLD_MS);
                t.update(slotRef, {
                  expiresAt: Timestamp.fromDate(extendedHold),
                  updatedAt: FieldValue.serverTimestamp()
                });
                furtherDocs
                  .filter((further) => further.data()?.bookingId === slotData.bookingId)
                  .forEach((further) => t.update(further.ref, {
                    expiresAt: Timestamp.fromDate(extendedHold),
                    updatedAt: FieldValue.serverTimestamp()
                  }));
                t.update(existingDoc.ref, {
                  holdExpiresAt: extendedHold,
                  updatedAt: FieldValue.serverTimestamp()
                });
                existingBookingResult = {
                  bookingId: slotData.bookingId,
                  orderId: ebData.razorpayOrderId,
                  amount: ebData.paymentAmount || amount,
                  currency: ebData.paymentCurrency || currency
                };
                return;
              }
            }
          }
          throw new Error('This slot is already booked.');
        } else if (slotData?.lockId && lockId && slotData.lockId !== lockId) {
          throw new Error('This slot is currently reserved by another user.');
        }
      } else {
        // Double-check if a confirmed booking already exists in bookings collection
        const existingConfirmedQuery = await t.get(
          adminDb.collection('bookings')
            .where('therapistId', '==', data.therapistId)
            .where('date', '==', data.date)
            .where('status', '==', 'confirmed')
        );
        const matchingDoc = (existingConfirmedQuery?.docs || []).find(d => typeof d.data === 'function' && (d.data().slotTimes ?? [d.data().time]).includes(data.time));
        if (matchingDoc) {
          t.set(slotRef, {
            therapistId: data.therapistId,
            date: data.date,
            time: data.time,
            bookingId: matchingDoc.id,
            status: 'booked',
            isPermanent: true,
            updatedAt: FieldValue.serverTimestamp()
          });
          throw new Error('This slot is already booked and confirmed.');
        }
      }

      for (const further of furtherDocs) {
        if (!further.exists) continue;
        const held = further.data() || {};
        const expires = held.expiresAt?.toDate?.() ?? (held.expiresAt ? new Date(held.expiresAt) : null);
        if (held.status === 'booked' || held.isPermanent) {
          throw new Error('This slot is already booked and confirmed.');
        }
        if (expires && expires < new Date()) continue;
        if (held.bookingId) throw new Error('This slot is already booked.');
        if (held.lockId && lockId && held.lockId !== lockId) {
          throw new Error('This slot is currently reserved by another user.');
        }
      }

      const activeLockId = lockId || crypto.randomUUID();
      for (const slot of [{ ref: slotRef, time: data.time }, ...furtherSlots]) {
        t.set(slot.ref, {
          therapistId: data.therapistId,
          date: data.date,
          time: slot.time,
          userId: userId || email,
          lockId: activeLockId,
          bookingId: newBookingId,
          // Nothing to wait for on a free call: its slot is booked straight away.
          ...(isFree ? { status: 'booked', isPermanent: true } : { expiresAt: holdExpiresAtDate }),
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      }

      // `data.age` arrives already parsed and range-checked by `bookingSchema.age`
      // (an out-of-range or non-integer age fails the request at the boundary), so
      // the `...data` spread below carries the final `number | undefined`. This used
      // to be a bare `parseInt` here, which is how 'abc' reached Firestore as NaN
      // and how an unvalidated 1 was stored for an 18-year-old.
      const booking = new Booking({
        ...data,
        id: newBookingId,
        email,
        userId,
        utcDateTime,
        // Follow-up linkage: validated + authorized upstream (therapist-owned,
        // completed source session) before the command is constructed.
        ...(data.previousBookingId ? { previousBookingId: data.previousBookingId } : {}),
        sessionType: offer.type,
        durationMinutes: offer.minutes,
        ...(slotTimes.length > 1 ? { slotTimes } : {}),
        status: 'draft',
        paymentStatus: 'pending',
        paymentAmount: amount,
        paymentCurrency: currency,
        ...(isFree ? {} : { holdExpiresAt: holdExpiresAtDate }),
        bookingToken,
        sessionMode: normalizedSessionMode,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp()
      });

      if (isFree) {
        booking.awaitPayment({ skipEventBus: true });
        await this.bookingDomainService.confirmPayment(booking, FieldValue.serverTimestamp(), undefined, t, { source: 'free' });
        t.set(adminDb.collection('audit_logs').doc(), {
          eventType: 'BOOKING_CONFIRMED',
          bookingId: newBookingId,
          therapistId: data.therapistId,
          date: data.date,
          time: data.time,
          source: 'free',
          timestamp: FieldValue.serverTimestamp(),
          details: `Free discovery call ${newBookingId} confirmed without payment`
        });
        return;
      }

      await this.bookingDomainService.awaitPayment(booking, t);

      const auditRef = adminDb.collection('audit_logs').doc();
      t.set(auditRef, {
        eventType: 'SLOT_HELD',
        bookingId: newBookingId,
        therapistId: data.therapistId,
        date: data.date,
        time: data.time,
        userId: userId || email,
        lockId: activeLockId,
        expiresAt: new Date(Date.now() + SLOT_HOLD_MS),
        timestamp: FieldValue.serverTimestamp(),
        details: `Slot reserved for 10 minutes for booking ${newBookingId}`
      });

      const auditPaymentRef = adminDb.collection('audit_logs').doc();
      t.set(auditPaymentRef, {
        eventType: 'PAYMENT_INITIATED',
        bookingId: newBookingId,
        therapistId: data.therapistId,
        amount,
        currency,
        userId: userId || email,
        timestamp: FieldValue.serverTimestamp(),
        details: `Payment initiated for booking ${newBookingId}`
      });
    });

    if (existingBookingResult) {
      return existingBookingResult;
    }

    if (isFree) {
      // Creates the calendar event, which sends the confirmation email. Awaited so
      // the function stays alive for it; the outbox cron retries a failure.
      await OutboxProcessor.processEvent(generateDeterministicEventId('booking', newBookingId, 'confirmed')).catch((err) => {
        logger.error('BOOKING', 'Outbox processing error after free booking', err, { bookingId: newBookingId });
      });
      return { bookingId: newBookingId, orderId: '', amount, currency, confirmed: true };
    }

    let orderId = '';
    try {
      const createPaymentOrderCommand = new CreatePaymentOrderCommand(
        newBookingId,
        data.therapistId,
        amount,
        currency,
        email
      );
      const createPaymentOrderHandler = new CreatePaymentOrderCommandHandler();
      const order = await createPaymentOrderHandler.execute(createPaymentOrderCommand);
      orderId = order.orderId;
      
      await adminDb.collection('bookings').doc(newBookingId).update({
        razorpayOrderId: orderId
      });

      // Process outbox event post-commit ONLY after order creation and update succeed
      const outboxEventId = generateDeterministicEventId('booking', newBookingId, 'awaiting_payment');
      OutboxProcessor.processEvent(outboxEventId).catch((err) => {
        logger.error('BOOKING', 'Async outbox processing error', err, { bookingId: newBookingId });
      });
    } catch {
      // Compensating transaction (perform all reads before writes)
      await adminDb.runTransaction(async (t) => {
        const doc = await t.get(slotRef);
        
        const bookingRef = adminDb.collection('bookings').doc(newBookingId);
        t.delete(bookingRef);
        
        if (doc.exists && doc.data()?.bookingId === newBookingId) {
          t.delete(slotRef);
        }

        const outboxRef = adminDb.collection('outbox_events').doc(generateDeterministicEventId('booking', newBookingId, 'awaiting_payment'));
        t.delete(outboxRef);
        
        const auditRef = adminDb.collection('audit_logs').doc();
        t.set(auditRef, {
          eventType: 'BOOKING_CREATION_FAILED',
          bookingId: newBookingId,
          details: 'Razorpay order creation failed. Compensating transaction executed.',
          timestamp: FieldValue.serverTimestamp()
        });
      });
      throw new Error('Failed to initialize payment gateway.');
    }

    logger.info('BOOKING', `Booking successfully created: ${newBookingId}`, {
      slotId,
      lockId,
      bookingId: newBookingId,
      orderId
    });

    return { 
      bookingId: newBookingId,
      orderId,
      amount,
      currency
    };
  }
}

