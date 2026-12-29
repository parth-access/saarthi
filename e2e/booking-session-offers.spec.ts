import { test, expect } from '@playwright/test';
import { bookingDate, bookingsFor, clearFirestore, emulatorDb, seedTherapist, slotId } from './support/firestore';
import { fakeRazorpay, installFakeCheckout } from './support/razorpay';
import { expectConfirmed, fillDetails, newClient, openSlots, payWithTestCard, pickSlot } from './support/booking';

test.beforeEach(async ({ page }) => {
  await clearFirestore();
  await fakeRazorpay.reset();
  await seedTherapist();
  await installFakeCheckout(page);
});

for (const [session, paise] of [
  [/^Discovery Call, 30 minutes/, 9_900],
  [/^Teen Therapy/, 99_900],
  [/^Career Guidance/, 110_000],
  [/^Relationship Guidance, 45 minutes/, 300_000],
] as const) {
  test(`charges ${paise / 100} rupees for ${session.source.slice(1)}`, async ({ page }) => {
    const client = newClient('offer');
    await pickSlot(page, '10:00', session);
    await fillDetails(page, client);
    await payWithTestCard(page);
    await expectConfirmed(page);
    const [booking] = await bookingsFor(client.email);
    const { orders } = await fakeRazorpay.state();
    expect(orders.find((o) => o.id === booking.razorpayOrderId)?.amount).toBe(paise);
  });
}

test('books the free discovery call without checkout, once per person', async ({ page }) => {
  const client = newClient('free');
  const bookFree = async (time: string) => {
    await pickSlot(page, time, /^Discovery Call, 15 minutes/);
    await fillDetails(page, client);
    await page.getByRole('button', { name: 'Confirm Free Call' }).click();
  };

  await bookFree('10:00');
  await expectConfirmed(page);

  const [booking] = await bookingsFor(client.email);
  expect(booking).toMatchObject({ status: 'confirmed', durationMinutes: 15, paymentAmount: 0 });
  expect((await fakeRazorpay.state()).orders).toHaveLength(0);
  const slot = await emulatorDb().collection('locked_slots').doc(slotId('10:00')).get();
  expect(slot.data()).toMatchObject({ bookingId: booking.id, isPermanent: true });

  await bookFree('10:45');
  await expect(page.getByText(/already used your free discovery call/).first()).toBeVisible();
  expect(await bookingsFor(client.email)).toHaveLength(1);
});

test('a 90-minute session takes both slots it runs into', async ({ page }) => {
  const client = newClient('ninety');
  const ninety = /^Relationship Guidance, 90 minutes/;
  await openSlots(page, ninety);
  // 12:15 would run past the 1 PM close, so it is not offered at this length.
  await expect(page.getByRole('button', { name: 'Select 11:30 AM' })).toBeVisible();
  await expect(page.getByRole('button', { name: /12:15 PM/ })).toHaveCount(0);

  await pickSlot(page, '10:45', ninety);
  await fillDetails(page, client);
  await payWithTestCard(page);
  await expectConfirmed(page);

  const [booking] = await bookingsFor(client.email);
  expect(booking).toMatchObject({ durationMinutes: 90, paymentAmount: 5000, slotTimes: ['10:45', '11:30'] });
  for (const time of ['10:45', '11:30']) {
    const pin = await emulatorDb().collection('locked_slots').doc(slotId(time)).get();
    expect(pin.data()).toMatchObject({ bookingId: booking.id, isPermanent: true });
  }

  await openSlots(page, /^Individual Therapy/);
  await expect(page.getByRole('button', { name: 'Select 10:00 AM' })).toBeVisible();
  await expect(page.getByRole('button', { name: /^11:30 AM/ })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Select 12:15 PM' })).toBeVisible();
});

test('rescheduling a 90-minute session moves both of its slots', async ({ page }) => {
  const client = newClient('move');
  await pickSlot(page, '10:00', /^Relationship Guidance, 90 minutes/);
  await fillDetails(page, client);
  await payWithTestCard(page);
  await expectConfirmed(page);
  const [booking] = await bookingsFor(client.email);

  // 10:45 is one of its own two slots, so this also covers an overlapping move.
  const moved = await page.request.post('/api/manage-booking', {
    data: { token: booking.bookingToken, newDate: bookingDate().iso, newTime: '10:45' },
  });
  expect(moved.ok(), await moved.text()).toBe(true);

  const pinnedTo = async (time: string) =>
    (await emulatorDb().collection('locked_slots').doc(slotId(time)).get()).data()?.bookingId;
  expect(await pinnedTo('10:00')).toBeUndefined();
  expect(await pinnedTo('10:45')).toBe(booking.id);
  expect(await pinnedTo('11:30')).toBe(booking.id);
  expect((await bookingsFor(client.email))[0].slotTimes).toEqual(['10:45', '11:30']);
});
