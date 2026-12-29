import { Command, CommandHandler } from './types';
import { adminDb } from '@/lib/firebase/admin';
import { FieldValue } from 'firebase-admin/firestore';
import { firestoreBookingRepository } from '../repository/FirestoreBookingRepository';
import { BookingDomainService } from '../services/BookingDomainService';
import { ConfirmPaymentCommand, ConfirmPaymentCommandHandler, razorpayGateway, firestoreRefundRepository, refundService } from '@/domains/payment';
import { logger } from '@/app/api/_lib/logger';
import { sendEmailAction } from '@/app/api/email/emailSender';
import { OutboxProcessor, generateDeterministicEventId } from '@/shared/events/outbox';
import { SlotReservationService } from '../services/SlotReservationService';
import { BookingStateMachine } from '../state/BookingStateMachine';
import { SlotAlreadyBookedError } from '../errors/SlotAlreadyBookedError';

export class ConfirmBookingCommand implements Command {
  readonly name = 'ConfirmBookingCommand';
  constructor(
    public readonly razorpayPaymentId: string,
    public readonly razorpayOrderId: string,
    public readonly razorpaySignature?: string,
    public readonly source: string = 'direct',
    public readonly expectedBookingId?: string
  ) {}
}

export class ConfirmBookingCommandHandler implements CommandHandler<ConfirmBookingCommand, { success: boolean }> {
  private readonly bookingDomainService = new BookingDomainService(firestoreBookingRepository);

  async execute(command: ConfirmBookingCommand): Promise<{ success: boolean }> {
    const { razorpayPaymentId, razorpayOrderId, razorpaySignature, source, expectedBookingId } = command;

    let shouldSendEmail = false;
    let therapistId = '';
    let bookingId = '';

    // 1. Ground truth Razorpay payment verification if available
    if (razorpayPaymentId && !razorpayGateway.isMockPaymentId(razorpayPaymentId)) {
      const rzpPayment = await razorpayGateway.fetchPayment(razorpayPaymentId);
      // Fail closed: with live keys, a payment Razorpay cannot vouch for is
      // never confirmed; the webhook (or a retry) confirms it once the gateway
      // answers. Unconfigured dev mode has no gateway to ask.
      if (!rzpPayment && razorpayGateway.isConfigured()) {
        throw new Error('Could not verify the payment with Razorpay');
      }
      if (rzpPayment) {
        if (rzpPayment.order_id !== razorpayOrderId) {
          throw new Error('Razorpay payment order ID does not match expected order');
        }
        if (rzpPayment.status !== 'captured' && rzpPayment.status !== 'authorized') {
          throw new Error(`Razorpay payment status is ${rzpPayment.status}, expected captured or authorized`);
        }
      }
    }

    // 2. Confirm and verify payment in the Payment Domain first to get trusted bookingId
    const confirmPaymentCommand = new ConfirmPaymentCommand(
      razorpayOrderId,
      razorpayPaymentId,
      razorpaySignature,
      source,
      expectedBookingId
    );
    const confirmPaymentHandler = new ConfirmPaymentCommandHandler();
    const result = await confirmPaymentHandler.execute(confirmPaymentCommand); 
    bookingId = result.bookingId;

    if (expectedBookingId && bookingId !== expectedBookingId) {
      throw new Error('Confirmed payment booking ID does not match requested booking ID');
    }

    try {
      await adminDb.runTransaction(async (transaction) => {
        const data = await firestoreBookingRepository.findById(bookingId, transaction);
        if (!data) throw new Error('Booking not found');

        if (expectedBookingId && data.id !== expectedBookingId) {
          throw new Error('Booking ID mismatch');
        }

        if (data.razorpayOrderId !== razorpayOrderId) {
          throw new Error('razorpayOrderId mismatch');
        }

        // Read the permanent slot pin UP-FRONT — before any write in this
        // transaction — so that (a) Firestore's read-before-write ordering is
        // satisfied and (b) concurrent confirmations for the same slot conflict
        // at the Firestore level (the slot ref is now part of the tx read set).
        const slotId = SlotReservationService.getSlotId(data.therapistId, data.date, data.time);
        const slotRef = adminDb.collection('locked_slots').doc(slotId);
        // A longer session fills several slots; all of them must be ours to confirm.
        const slots = [{ ref: slotRef, time: data.time, snap: await transaction.get(slotRef) }];
        for (const time of (data.slotTimes ?? []).filter((slot) => slot !== data.time)) {
          const ref = adminDb.collection('locked_slots').doc(SlotReservationService.getSlotId(data.therapistId, data.date, time));
          slots.push({ ref, time, snap: await transaction.get(ref) });
        }

        // Idempotent exit: if already paid, return silently without raising error or re-dispatching side-effects
        if (data.paymentStatus === 'paid') {
          return;
        }

        if (data.status === 'confirmed') {
          data.paymentStatus = 'paid';
          data.razorpayPaymentId = razorpayPaymentId;
          const verifiedAt = FieldValue.serverTimestamp();
          data.paymentVerifiedAt = verifiedAt;
          data.updatedAt = verifiedAt;
          await firestoreBookingRepository.save(data, transaction);
          shouldSendEmail = false;
          return;
        }

        // Cancelled only because a payment attempt was reported failed (e.g. the
        // customer closed checkout while a UPI request was still pending, then
        // approved it): the money is real, so take the slot back if nobody else
        // has it. The double-booking guard below still refuses a taken slot.
        if (data.status === 'cancelled' && data.paymentStatus === 'failed') {
          BookingStateMachine.transition(data, 'awaiting_payment', { skipEventBus: true });
        }

        if (data.status === 'cancelled' || data.status === 'expired' || data.status === 'rejected') {
          throw new SlotAlreadyBookedError(
            `Booking is in terminal '${data.status}' state (lock expired or cancelled before payment completed)`,
            { bookingId, status: data.status, slotId }
          );
        }

        if (data.paymentStatus !== 'pending' && data.status !== 'awaiting_payment' && data.status !== 'slot_locked') {
          throw new Error('Booking is not in a payable state');
        }

        therapistId = data.therapistId;
        shouldSendEmail = true;

        // Double-booking guard: refuse to confirm onto a slot that is already
        // permanently pinned to a DIFFERENT booking or actively held by another user.
        for (const { snap } of slots) {
          if (!snap?.exists) continue;
          const existingSlot = snap.data() || {};
          const isBookedByOther =
            (existingSlot.isPermanent === true || existingSlot.status === 'booked') &&
            existingSlot.bookingId &&
            existingSlot.bookingId !== bookingId;

          let isActivelyHeldByOther = false;
          if (!isBookedByOther) {
            const expiresDate = existingSlot.expiresAt
              ? (typeof existingSlot.expiresAt.toDate === 'function' ? existingSlot.expiresAt.toDate() : new Date(existingSlot.expiresAt))
              : null;
            const isHoldActive = Boolean(expiresDate && expiresDate > new Date());
            // A hold tagged with a booking id belongs to that booking, full stop.
            // Only an untagged hold (a bare lock-slot pin) falls back to the
            // holder: booking creation stores `userId || email`, so it is ours
            // when it matches EITHER. (Requiring it to match both rejected every
            // signed-in customer's own hold: a uid never equals an email.)
            const holdBelongsToOther = existingSlot.bookingId
              ? existingSlot.bookingId !== bookingId
              : Boolean(
                  existingSlot.userId &&
                  existingSlot.userId !== data.userId &&
                  existingSlot.userId !== data.email
                );

            if (isHoldActive && holdBelongsToOther) {
              isActivelyHeldByOther = true;
            }
          }

          if (isBookedByOther || isActivelyHeldByOther) {
            throw new SlotAlreadyBookedError(
              isBookedByOther
                ? 'Slot already confirmed for another booking'
                : 'Slot hold expired and was acquired by another user',
              {
                bookingId,
                conflictingBookingId: existingSlot.bookingId,
                slotId,
                isActivelyHeldByOther,
              }
            );
          }
        }

        const verifiedAt = FieldValue.serverTimestamp();
        await this.bookingDomainService.confirmPayment(data, verifiedAt, razorpayPaymentId, transaction, { source });
        data.updatedAt = FieldValue.serverTimestamp();

        // Permanently record slot as booked to prevent any race condition
        slots.forEach(({ ref, time }) => transaction.set(ref, {
          therapistId: data.therapistId,
          date: data.date,
          time,
          userId: data.userId || data.email,
          bookingId: bookingId,
          status: 'booked',
          isPermanent: true,
          confirmedAt: verifiedAt,
          updatedAt: verifiedAt
        }));

        await firestoreBookingRepository.save(data, transaction);

        const auditPayRef = adminDb.collection('audit_logs').doc();
        transaction.set(auditPayRef, {
          eventType: 'PAYMENT_SUCCEEDED',
          bookingId,
          therapistId: data.therapistId,
          razorpayPaymentId,
          razorpayOrderId,
          source,
          timestamp: FieldValue.serverTimestamp(),
          details: `Payment confirmed via ${source} for booking ${bookingId}`
        });

        const auditBookRef = adminDb.collection('audit_logs').doc();
        transaction.set(auditBookRef, {
          eventType: 'BOOKING_CONFIRMED',
          bookingId,
          therapistId: data.therapistId,
          date: data.date,
          time: data.time,
          source,
          timestamp: FieldValue.serverTimestamp(),
          details: `Booking ${bookingId} confirmed successfully`
        });
      });
    } catch (bookingTxErr) {
      // A slot conflict means the payment was captured but the slot is already
      // owned by another confirmed booking. Do NOT confirm (that would double-book);
      // instead flag this captured payment as owing a refund so it is discoverable
      // by ops and, once implemented, the automated refund flow (see P1-1).
      if (bookingTxErr instanceof SlotAlreadyBookedError) {
        logger.error('PAYMENT', 'CRITICAL: double-booking prevented at confirm — captured payment requires refund', bookingTxErr, {
          bookingId,
          razorpayOrderId,
          razorpayPaymentId,
          source,
          conflictingBookingId: (bookingTxErr.metadata?.conflictingBookingId as string | undefined)
        });
        try {
          await adminDb.collection('audit_logs').add({
            eventType: 'REFUND_REQUIRED',
            reason: 'double_booking_prevented',
            bookingId,
            razorpayOrderId,
            razorpayPaymentId,
            conflictingBookingId: (bookingTxErr.metadata?.conflictingBookingId as string | undefined) || null,
            source,
            timestamp: FieldValue.serverTimestamp(),
            details: `Payment captured for booking ${bookingId} but slot was already confirmed for another booking — refund required`
          });
        } catch (auditErr) {
          logger.error('PAYMENT', 'Failed to record REFUND_REQUIRED audit marker after double-booking prevention', auditErr, { bookingId });
        }

        // Enqueue an idempotent, retryable FULL refund for this stranded capture.
        // A double-booking capture must always be returned 100% (agreed policy). The
        // deterministic `refund_<paymentId>` doc id guarantees at most one refund per
        // payment. The refund is issued right away so the customer is not left
        // waiting on the cron (GitHub's schedule has run hours apart); a refund
        // that fails here stays FAILED and the process-refunds cron retries it.
        // processRefund reconciles against Razorpay first, so a concurrent
        // confirm (verify + webhook) or cron run cannot refund twice.
        if (razorpayPaymentId && !razorpayGateway.isMockPaymentId(razorpayPaymentId)) {
          const refundDocId = firestoreRefundRepository.refundIdForPayment(razorpayPaymentId);
          let refundQueuedHere = false;
          try {
            refundQueuedHere = await firestoreRefundRepository.enqueue({
              id: refundDocId,
              bookingId,
              razorpayPaymentId,
              razorpayOrderId,
              refundPercent: 100,
              reason: 'double_booking',
            });
            await refundService.processRefund(refundDocId);
          } catch (refundErr) {
            logger.error('PAYMENT', 'Failed to enqueue or issue refund after double-booking prevention', refundErr, { bookingId, razorpayPaymentId });
          }

          // Tell the customer their money is coming back. Only the confirm that
          // queued the refund sends it, so verify + webhook refusing the same
          // payment produce one email, not two.
          if (refundQueuedHere) {
            try {
              // sendEmailAction loads the booking itself and takes the therapist from it.
              await sendEmailAction({
                type: 'payment-refunded',
                bookingId,
                therapistId: therapistId || '',
                paymentDetails: { paymentId: razorpayPaymentId, orderId: razorpayOrderId },
              });
            } catch (emailErr) {
              logger.error('EMAIL', 'Failed to send refund email after double-booking prevention', emailErr, { bookingId });
            }
          }
        }
        throw bookingTxErr;
      }

      logger.error('PAYMENT', 'CRITICAL: payment captured but booking confirm failed — webhook recovery required', bookingTxErr, {
        bookingId,
        razorpayOrderId,
        razorpayPaymentId,
        source
      });
      throw bookingTxErr;
    }

    // Post-commit outbox processing and payment receipt email dispatch
    const outboxEventId = generateDeterministicEventId('booking', bookingId, 'confirmed');

    const tasks: Promise<unknown>[] = [];

    // 1. Process Outbox Event (triggers EmailListener -> confirmation email, CalendarListener, etc.)
    tasks.push(
      OutboxProcessor.processEvent(outboxEventId)
        .then((result) => {
          if (!result.success) {
            logger.warn('BOOKING', `Outbox event processing status: ${result.status}`, { bookingId, outboxEventId, error: result.error });
          }
        })
        .catch((err) => {
          logger.error('BOOKING', 'Outbox processing error after confirmation', { bookingId, error: err });
        })
    );

    // 2. Send Payment Receipt Email
    if (shouldSendEmail && therapistId) {
      tasks.push(
        sendEmailAction({
          type: 'payment-receipt',
          bookingId: bookingId,
          therapistId: therapistId,
          paymentDetails: {
            paymentId: razorpayPaymentId,
            orderId: razorpayOrderId,
          }
        })
          .then(() => {
            logger.info('EMAIL', 'Payment receipt email sent/queued successfully', { bookingId });
          })
          .catch((err) => {
            logger.error('EMAIL', 'Failed to send payment receipt email', { error: err, bookingId });
          })
      );
    }

    // Await all post-commit tasks so the serverless execution context stays active until delivery completes,
    // while guaranteeing that email/outbox issues never roll back or fail the confirmed booking response.
    await Promise.allSettled(tasks);

    logger.success('PAYMENT', `Payment verified completely via ${source}`, { 
      bookingId, 
      razorpayPaymentId,
      razorpayOrderId,
      therapistId 
    });
    return { success: true };
  }
}

