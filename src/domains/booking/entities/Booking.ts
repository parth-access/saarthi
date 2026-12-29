import { FirebaseTimestamp, BookingStatus, PaymentStatus, RescheduleRecord, ArraySafeTimestamp } from '@/types';
import { toArraySafeTimestamp } from '@/shared/utils/firestoreSafe';
import { BookingStateMachine, TransitionOptions } from '../state/BookingStateMachine';

export class Booking {
  id!: string;
  therapistId!: string;
  name!: string;
  email!: string;
  userId?: string;
  phone!: string;
  gender!: string;
  age?: number;
  date!: string;
  time!: string;
  /** Session length; absent on older bookings, which are all 45 minutes. */
  durationMinutes?: number;
  /** Every slot start the session fills, when it is longer than one slot. Absent: just `time`. */
  slotTimes?: string[];
  sessionType!: string;
  message!: string;
  status!: BookingStatus;
  paymentStatus?: PaymentStatus;
  paymentId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paymentAmount?: number;
  paymentCurrency?: string;
  holdExpiresAt?: FirebaseTimestamp | Date | string | null | unknown;
  paymentVerifiedAt?: FirebaseTimestamp | Date | string | null | unknown;
  paymentLinkSentAt?: FirebaseTimestamp | Date | string | null | unknown;
  createdAt!: FirebaseTimestamp | Date | string | null | unknown;
  updatedAt?: FirebaseTimestamp | Date | string | null | unknown;
  bookingToken?: string;
  sessionMode?: string;
  rescheduledAt?: FirebaseTimestamp | Date | string | null | unknown;
  originalDate?: string;
  originalTime?: string;
  rescheduleHistory?: RescheduleRecord[];
  emailStatus?: 'pending' | 'sent' | 'failed' | 'retrying';
  emailAttempts?: number;
  lastEmailAttemptAt?: FirebaseTimestamp | Date | string | null | unknown;
  lastEmailError?: string;
  cancellationOrRejectionReason?: string;
  declineReason?: string;
  declineCustomNote?: string;
  noShowReason?: string;
  declinedAt?: FirebaseTimestamp | Date | string | null | unknown;
  declinedBy?: string;
  invalidToken?: boolean;
  utcDateTime?: string;
  orderCreationInProgress?: boolean;
  orderCreationStartedAt?: FirebaseTimestamp | Date | number | string | null | unknown;
  googleCalendarEventId?: string;
  meetingUrl?: string;
  calendarStatus?: 'PENDING' | 'CREATED' | 'FAILED' | 'RETRY_REQUIRED' | 'CANCELLED';
  calendarCreatedAt?: FirebaseTimestamp | Date | string | null | unknown;
  calendarError?: string;
  reminderStatus?: 'PENDING' | 'SENT' | 'FAILED' | 'SKIPPED';
  reminderSentAt?: FirebaseTimestamp | Date | string | null | unknown;
  reminderScheduledFor?: FirebaseTimestamp | Date | string | null | unknown;
  /** Slot key (`date_time`) the pending/sent reminder was scheduled against — used to detect reschedules. */
  reminderSlotKey?: string;
  reminderError?: string;
  studentReminderSentAt?: FirebaseTimestamp | Date | string | null | unknown;
  therapistReminderSentAt?: FirebaseTimestamp | Date | string | null | unknown;
  reviewRating?: number;
  reviewComment?: string;
  reviewedAt?: FirebaseTimestamp | Date | string | null | unknown;
  reviewId?: string;
  /** Therapist's post-session scheduling/continuity decision (not a clinical conclusion). */
  followUpStatus?: 'recommended' | 'scheduled' | 'deferred' | 'none';
  followUpStatusUpdatedAt?: FirebaseTimestamp | Date | string | null | unknown;
  followUpStatusUpdatedBy?: string;
  /** For follow-up bookings: the completed session this booking follows. */
  previousBookingId?: string;
  /** Booking-level pointer set by the therapist-notes service (no note content here). */
  hasSessionNotes?: boolean;
  /** Whether the therapist explicitly shared the client-facing summary. */
  clientSummaryShared?: boolean;
  refundStatus?: 'refunded' | 'partial' | 'failed';
  refundId?: string;
  refundedAt?: FirebaseTimestamp | Date | string | null | unknown;
  /** Refunded amount in paise (booking-level visibility; the `refunds` collection is source of truth). */
  refundAmount?: number;

  constructor(data: Partial<Booking>) {
    Object.assign(this, data);
    if (!this.status) {
      this.status = 'pending';
    }
  }

  // Transitions & state mutations
  lockSlot(options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'slot_locked', options);
    return this;
  }

  awaitPayment(options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'awaiting_payment', options);
    return this;
  }

  initiatePayment(options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'payment_initiated', options);
    return this;
  }

  confirmPayment(
    verifiedAt: Date | string | FirebaseTimestamp | unknown,
    razorpayPaymentId?: string,
    options?: TransitionOptions
  ): this {
    // Check if conflicting payment ID is provided against an already confirmed booking
    if (razorpayPaymentId && this.razorpayPaymentId && this.razorpayPaymentId !== razorpayPaymentId) {
      throw new Error(`Booking already confirmed with payment ${this.razorpayPaymentId}`);
    }

    if (this.status === 'confirmed') {
      this.paymentStatus = 'paid';
      if (!this.razorpayPaymentId && razorpayPaymentId) {
        this.razorpayPaymentId = razorpayPaymentId;
      }
      if (!this.paymentVerifiedAt) {
        this.paymentVerifiedAt = verifiedAt;
      }
      return this;
    }

    // Must transition via state machine (will reject illegal states like cancelled/rejected/completed)
    BookingStateMachine.transition(this, 'confirmed', options);

    this.paymentStatus = 'paid';
    if (razorpayPaymentId) {
      this.razorpayPaymentId = razorpayPaymentId;
    }
    this.paymentVerifiedAt = verifiedAt;
    return this;
  }

  complete(options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'completed', options);
    return this;
  }

  cancel(reason?: string, options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'cancelled', options);
    if (reason) {
      this.cancellationOrRejectionReason = reason;
      this.declineReason = reason;
    }
    return this;
  }

  decline(reason: string, declinedBy?: string, customNote?: string, timestamp?: unknown, options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'rejected', options);
    this.cancellationOrRejectionReason = reason;
    this.declineReason = reason;
    this.declineCustomNote = customNote || '';
    if (declinedBy) {
      this.declinedBy = declinedBy;
    }
    this.declinedAt = timestamp || new Date();
    return this;
  }

  expire(options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'expired', options);
    return this;
  }

  failPayment(reason?: string, options?: TransitionOptions): this {
    this.paymentStatus = 'failed';
    if (this.status !== 'cancelled') {
      BookingStateMachine.transition(this, 'cancelled', options);
    }
    if (reason) {
      this.cancellationOrRejectionReason = reason;
      this.declineReason = reason;
    }
    return this;
  }

  markNoShow(reason?: string, options?: TransitionOptions): this {
    BookingStateMachine.transition(this, 'no_show', options);
    if (reason) {
      this.noShowReason = reason;
      this.cancellationOrRejectionReason = reason;
      this.declineReason = reason; // For backward compatibility with older UI queries
    }
    return this;
  }

  /**
   * Moves the appointment to a new date/time and appends a history record.
   *
   * `rescheduledAt` must be a CONCRETE instant (`Date`, Firestore `Timestamp`,
   * ISO string or epoch millis) — not a `FieldValue.serverTimestamp()` sentinel.
   * `rescheduleHistory` is a Firestore array, and Firestore rejects sentinels
   * anywhere inside an array; passing one produced the production failure
   * `FieldValue.serverTimestamp() cannot be used inside an array (found in
   * field "rescheduleHistory.0.rescheduledAt")`, which aborted the entire
   * reschedule transaction (slot swap, booking update, outbox event and calendar
   * sync all rolled back together).
   *
   * The parameter type now rejects sentinels at compile time;
   * `toArraySafeTimestamp` is the runtime backstop for untyped callers.
   */
  reschedule(
    newDate: string,
    newTime: string,
    rescheduledAt?: ArraySafeTimestamp,
    newUtcDateTime?: string,
    reason?: string
  ): this {
    if (this.status === 'cancelled' || this.status === 'rejected' || this.status === 'completed') {
      throw new Error(`Cannot reschedule a ${this.status} booking`);
    }

    // Preserve the original appointment date/time audit trail permanently
    if (!this.originalDate) {
      this.originalDate = this.date;
    }
    if (!this.originalTime) {
      this.originalTime = this.time;
    }

    const rescheduledAtSafe = toArraySafeTimestamp(rescheduledAt) as ArraySafeTimestamp;

    const historyRecord: RescheduleRecord = {
      previousDate: this.date,
      previousTime: this.time,
      newDate,
      newTime,
      rescheduledAt: rescheduledAtSafe,
    };
    // `reason` is optional in the domain model, so when no reason exists the key
    // is omitted entirely — this project never enables `ignoreUndefinedProperties`,
    // and a `reason: undefined` here made the Firestore client reject the whole
    // write (`Cannot use "undefined" as a Firestore value (found in field
    // "rescheduleHistory.`0`.reason")`), aborting the entire reschedule
    // transaction on production `/api/bookings/reschedule-self`.
    if (reason) {
      historyRecord.reason = reason;
    }
    // A new array, not a push, so a caller can roll back by restoring the old one.
    this.rescheduleHistory = [...(this.rescheduleHistory ?? []), historyRecord];

    this.date = newDate;
    this.time = newTime;
    if (newUtcDateTime) {
      this.utcDateTime = newUtcDateTime;
    }
    this.rescheduledAt = rescheduledAtSafe;
    return this;
  }
}

