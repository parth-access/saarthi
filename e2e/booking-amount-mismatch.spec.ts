import { test, expect } from '@playwright/test';
import { bookingsFor, clearFirestore, emulatorDb, seedTherapist, THERAPIST } from './support/firestore';
import { fakeRazorpay, sendWebhook, installFakeCheckout } from './support/razorpay';
import { fillDetails, newClient, payWithTestCard, pickSlot } from './support/booking';

const EXPECTED_PAISE = THERAPIST.sessionPrice * 100;

// Differs from the 149900 paise order by the smallest amount possible. Other
// wrong amounts are covered by src/domains/payment/capturedAmount.test.ts.
const paise = EXPECTED_PAISE - 1;

test.beforeEach(async () => {
  await clearFirestore();
  await fakeRazorpay.reset();
  await seedTherapist();
});

test('refuses a captured amount that is one paisa short', async ({ page }) => {
  await installFakeCheckout(page, { capturedAmountPaise: paise });
  const client = newClient('mismatch');
  await pickSlot(page, '10:00');
  await fillDetails(page, client);
  await payWithTestCard(page);

  await expect(page.getByText(`Payment amount mismatch: expected ${EXPECTED_PAISE} paise, got ${paise}`)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Booking Confirmed' })).toHaveCount(0);

  // The webhook carries the same short payment; it must not confirm either.
  const [booking] = await bookingsFor(client.email);
  const payment = (await fakeRazorpay.state()).payments.find((p) => p.order_id === booking.razorpayOrderId)!;
  expect(payment.amount).toBe(paise);
  expect((await sendWebhook('payment.captured', payment)).status).not.toBe(200);

  const [after] = await bookingsFor(client.email);
  expect(after.status).not.toBe('confirmed');
  expect(after.paymentStatus).not.toBe('paid');
  const stored = await emulatorDb().collection('payments').doc(booking.razorpayOrderId!).get();
  expect(stored.data()?.status).toBe('pending');
});
