export interface User {
  uid: string;
  email: string;
  emailVerified?: boolean;
  name?: string;
  role: 'admin' | 'therapist' | 'client';
}

export type BookingStatus =
  | 'pending'
  | 'pending_approval'
  | 'awaiting_payment'
  | 'pending_payment'
  | 'confirmed'
  | 'rejected'
  | 'cancelled'
  | 'completed'
  | 'draft'
  | 'locked'
  | 'slot_locked'
  | 'payment_initiated'
  | 'payment_started'
  | 'rescheduled'
  | 'expired'
  | 'no_show';

export type PaymentStatus = 'unpaid' | 'pending' | 'initiated' | 'paid' | 'success' | 'failed' | 'refunded';

export interface FirebaseTimestamp {
  seconds: number;
  nanoseconds: number;
  toDate: () => Date;
  toMillis: () => number;
}

/**
 * A concrete instant that is safe to store *inside a Firestore array*.
 *
 * Firestore rejects `FieldValue` sentinels (`serverTimestamp()` and friends)
 * anywhere inside an array, including inside an object that is an array element.
 * `FieldValue` is structurally incompatible with every member of this union, so
 * typing array-element timestamps as `ArraySafeTimestamp` turns that runtime
 * Firestore rejection into a compile error.
 */
export type ArraySafeTimestamp = FirebaseTimestamp | Date | string | number;

export interface RescheduleRecord {
  previousDate: string;
  previousTime: string;
  newDate: string;
  newTime: string;
  /** Concrete instant — never a Firestore sentinel (see {@link ArraySafeTimestamp}). */
  rescheduledAt: ArraySafeTimestamp;
  reason?: string;
}

export interface Booking {
  id: string;
  therapistId: string;
  therapistName?: string;
  name: string;
  email: string;
  userId?: string;
  phone: string;
  gender: string;
  age?: number;
  date: string;
  time: string;
  /** Session length; absent on older bookings, which are all 45 minutes. */
  durationMinutes?: number;
  sessionType: string;
  message: string;
  status: BookingStatus;
  paymentStatus?: PaymentStatus;
  paymentId?: string;
  razorpayOrderId?: string;
  razorpayPaymentId?: string;
  paymentAmount?: number;
  /** Refunded amount in paise. */
  refundAmount?: number;
  paymentCurrency?: string;
  holdExpiresAt?: FirebaseTimestamp | Date | string | null | unknown;
  paymentVerifiedAt?: FirebaseTimestamp | Date | string | null | unknown;
  paymentLinkSentAt?: FirebaseTimestamp | Date | string | null | unknown;
  createdAt: FirebaseTimestamp | Date | string | null | unknown;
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
  declinedAt?: FirebaseTimestamp | Date | string | null | unknown;
  declinedBy?: string;
  invalidToken?: boolean;
  utcDateTime?: string; // Standard UTC storage architecture
  googleCalendarEventId?: string;
  meetingUrl?: string;
  calendarStatus?: 'PENDING' | 'CREATED' | 'FAILED' | 'RETRY_REQUIRED';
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
}

export interface Review {
  id: string; // review_${bookingId}
  bookingId: string;
  studentId: string;
  studentName?: string;
  studentEmail?: string;
  therapistId: string;
  rating: number; // 1-5 integer
  comment?: string;
  createdAt: FirebaseTimestamp | Date | string | null | unknown;
  updatedAt?: FirebaseTimestamp | Date | string | null | unknown;
}

export interface BreakPreference {
  startTime: string;
  endTime: string;
}

export interface TherapistAvailabilityRule {
  id: string;
  therapistId: string;
  dayOfWeek: number; // 0 = Sunday, 1 = Monday ...
  isActive: boolean;
  startTime: string;
  endTime: string;
  slotDuration: number;
  cooldownGap: number;
  breaks: BreakPreference[];
}

export interface TherapistOverride {
  id: string;
  therapistId: string;
  date: string; // YYYY-MM-DD
  type: 'blocked' | 'available';
  startTime?: string;
  endTime?: string;
  slotDuration?: number;
  cooldownGap?: number;
  breaks?: BreakPreference[];
  reason?: string;
}

export interface Therapist {
  id: string;
  name: string;
  specialization: string;
  experience: string;
  bio: string;
  image: string;
  active: boolean;
  slug?: string;
  authId?: string;
  email?: string;
  /** Online Individual session price in INR; platform default when absent. */
  sessionPrice?: number;
  /** In-person session price in INR; platform default when absent. */
  inPersonPrice?: number;
  /** Removed from the practice; never bookable, hidden from the admin roster by default. */
  archived?: boolean;
  /** Therapist's share of net session revenue, 0–100 (set by the practice). */
  payoutPercent?: number;
}

export type { SessionType } from './shared/booking/sessionOffers';