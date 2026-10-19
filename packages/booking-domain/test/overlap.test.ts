import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { intervalsOverlap, memberConflicts, type TimedAppointment } from '../src/index.js';

const z = (hhmm: string) => Temporal.Instant.from(`2026-11-10T${hhmm}:00Z`);

describe('overlap', () => {
  it('is half-open', () => {
    expect(intervalsOverlap(z('10:00'), z('11:00'), z('11:00'), z('12:00'))).toBe(false);
    expect(intervalsOverlap(z('10:00'), z('11:00'), z('10:30'), z('11:30'))).toBe(true);
  });
  it('memberConflicts ignores cancelled and returns confirmed overlaps in input order', () => {
    const rows: TimedAppointment[] = [
      { id: 'a', startsAt: z('09:00'), endsAt: z('10:00'), status: 'confirmed' },
      { id: 'b', startsAt: z('10:00'), endsAt: z('11:00'), status: 'cancelled' },
      { id: 'c', startsAt: z('10:30'), endsAt: z('11:30'), status: 'confirmed' },
      { id: 'd', startsAt: z('10:00'), endsAt: z('10:45'), status: 'confirmed' },
    ];
    expect(memberConflicts(rows, z('10:00'), z('11:00'))).toEqual(['c', 'd']);
  });
});
