import { describe, expect, it } from 'vitest';
import { generateDaySlots, slotTimesForSession } from './slots';
import type { TherapistOverride } from '@/types';

const day = (o: Partial<TherapistOverride>) =>
  generateDaySlots('2026-12-30', [], {
    id: 'o', therapistId: 't', date: '2026-12-30', type: 'available',
    startTime: '09:00', endTime: '17:00', slotDuration: 60, cooldownGap: 0, breaks: [], ...o,
  } as TherapistOverride);

describe('slotTimesForSession', () => {
  it('fills one slot for a standard session or a short call', () => {
    expect(slotTimesForSession(day({}), '10:00', 45)).toEqual(['10:00']);
    expect(slotTimesForSession(day({}), '10:00', 15)).toEqual(['10:00']);
  });

  it('fills both hourly slots a 90-minute session runs into', () => {
    expect(slotTimesForSession(day({}), '10:00', 90)).toEqual(['10:00', '11:00']);
  });

  it('fills two back-to-back 45-minute slots', () => {
    expect(slotTimesForSession(day({ slotDuration: 45 }), '09:45', 90)).toEqual(['09:45', '10:30']);
  });

  it('runs through the gap between slots', () => {
    expect(slotTimesForSession(day({ slotDuration: 45, cooldownGap: 15 }), '10:00', 90)).toEqual(['10:00', '11:00']);
  });

  it('refuses a 90-minute session past closing or into a break', () => {
    expect(slotTimesForSession(day({}), '16:00', 90)).toBeNull();
    const withLunch = day({ breaks: [{ startTime: '13:00', endTime: '14:00' }] } as Partial<TherapistOverride>);
    expect(slotTimesForSession(withLunch, '12:00', 90)).toBeNull();
    expect(slotTimesForSession(withLunch, '11:00', 90)).toEqual(['11:00', '12:00']);
  });

  it('refuses a time that is not a slot start', () => {
    expect(slotTimesForSession(day({}), '10:30', 45)).toBeNull();
  });
});
