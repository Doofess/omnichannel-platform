import { describe, expect, it } from 'vitest';
import { PILOT_REGULAR_HOURS } from '../../booking-domain/test/cases/branch-hours-cases.js';
import { LANDMARK } from '../src/spec.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

describe('LANDMARK', () => {
  it('has the pilot regular hours', () => {
    const expected = PILOT_REGULAR_HOURS.map((r) => ({
      weekday: r.weekday,
      start: r.start.toString().slice(0, 5),
      end: r.end.toString().slice(0, 5),
    }));
    expect(LANDMARK.hours).toEqual(expected);
  });

  it('has no overlapping windows on one weekday', () => {
    for (const a of LANDMARK.hours) {
      for (const b of LANDMARK.hours) {
        if (a === b || a.weekday !== b.weekday) continue;
        expect(a.end <= b.start || b.end <= a.start).toBe(true);
      }
    }
  });

  it('has an E.164 WhatsApp number', () => {
    expect(LANDMARK.whatsapp).toMatch(/^\+[1-9][0-9]{1,14}$/);
  });

  it('has fixed uuid ids', () => {
    expect(LANDMARK.orgId).toMatch(UUID);
    expect(LANDMARK.branchId).toMatch(UUID);
  });
});
