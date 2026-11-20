import { describe, expect, it } from 'vitest';
import { PILOT_REGULAR_HOURS } from '../../booking-domain/test/cases/branch-hours-cases.js';
import { LANDMARK, STAGING } from '../src/spec.js';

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

describe('STAGING', () => {
  it('keeps the ids, timezone and opening hours of LANDMARK', () => {
    expect(STAGING.orgId).toBe(LANDMARK.orgId);
    expect(STAGING.branchId).toBe(LANDMARK.branchId);
    expect(STAGING.timezone).toBe(LANDMARK.timezone);
    expect(STAGING.hours).toEqual(LANDMARK.hours);
  });

  it('has the made-up public details', () => {
    expect(STAGING.orgName).toBe('Example Gym');
    expect(STAGING.nameHe).toBe('סניף לדוגמה');
    expect(STAGING.nameEn).toBe('Example Branch');
    expect(STAGING.whatsapp).toBe('+12025550123');
    expect(STAGING.addressHe).toBe('רחוב הדוגמה 1, עיר לדוגמה');
    expect(STAGING.addressEn).toBe('1 Example Street, Example City');
  });

  it.each(['orgName', 'nameHe', 'nameEn', 'whatsapp', 'addressHe', 'addressEn'] as const)('differs from LANDMARK in %s', (key) => {
    expect(STAGING[key]).not.toBe(LANDMARK[key]);
  });
});

describe('madeUp', () => {
  it('marks STAGING and not LANDMARK, so a run on made-up details never prints the record it compares with', () => {
    expect(STAGING.madeUp).toBe(true);
    expect(LANDMARK.madeUp).toBeUndefined();
  });
});
