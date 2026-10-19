import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import { PILOT_TIME_ZONE, localInstant, localDateOf, weekdaySun0, DomainError } from '../src/index.js';

const d = (s: string) => Temporal.PlainDate.from(s);
const t = (s: string) => Temporal.PlainTime.from(s);

describe('time helpers', () => {
  it('converts a local wall time to the instant', () => {
    expect(localInstant(d('2026-11-01'), t('10:00'), PILOT_TIME_ZONE).equals(Temporal.Instant.from('2026-11-01T08:00Z'))).toBe(true);
  });
  it('rejects a nonexistent spring-forward wall time', () => {
    expect(() => localInstant(d('2027-03-26'), t('02:30'), PILOT_TIME_ZONE)).toThrowError(
      expect.objectContaining({ code: 'INVALID_LOCAL_TIME' }),
    );
  });
  it('rejects an ambiguous fall-back wall time', () => {
    const run = () => localInstant(d('2026-10-25'), t('01:30'), PILOT_TIME_ZONE);
    expect(run).toThrow(DomainError);
    expect(run).toThrowError(expect.objectContaining({ code: 'INVALID_LOCAL_TIME' }));
  });
  it('weekdaySun0 is 0 for Sunday and 6 for Saturday', () => {
    expect(weekdaySun0(d('2026-11-01'))).toBe(0);
    expect(weekdaySun0(d('2026-11-07'))).toBe(6);
  });
  it('localDateOf uses the zone', () => {
    expect(localDateOf(Temporal.Instant.from('2026-11-01T22:30Z'), PILOT_TIME_ZONE).toString()).toBe('2026-11-02');
  });
});
