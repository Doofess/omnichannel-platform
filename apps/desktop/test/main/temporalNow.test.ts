import { Temporal } from 'temporal-polyfill';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Issue #70: native Temporal.Now ignores a faked Date; test/setup/temporalNow.ts makes it read Date.now().
const PINNED = '2026-11-10T22:30:00Z'; // 00:30 on 11 Nov in Asia/Jerusalem

describe('Temporal.Now follows the faked Date', () => {
  afterEach(() => vi.useRealTimers());

  function pin() {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(PINNED));
  }

  function check() {
    expect(Temporal.Now.instant().epochMilliseconds).toBe(Date.parse(PINNED));
    expect(Temporal.Now.zonedDateTimeISO('Asia/Jerusalem').toString()).toContain('2026-11-11T00:30:00');
    expect(Temporal.Now.zonedDateTimeISO('America/New_York').toString()).toContain('2026-11-10T17:30:00');
    expect(Temporal.Now.plainDateISO('Asia/Jerusalem').toString()).toBe('2026-11-11');
    expect(Temporal.Now.plainDateTimeISO('Asia/Jerusalem').toString()).toBe('2026-11-11T00:30:00');
    expect(Temporal.Now.plainTimeISO('Asia/Jerusalem').toString()).toBe('00:30:00');
    // default zone is Temporal.Now.timeZoneId()
    const zone = Temporal.Now.timeZoneId();
    expect(Temporal.Now.zonedDateTimeISO().epochMilliseconds).toBe(Date.parse(PINNED));
    expect(Temporal.Now.plainDateISO().toString()).toBe(
      Temporal.Instant.from(PINNED).toZonedDateTimeISO(zone).toPlainDate().toString(),
    );
    expect(Temporal.Now.plainTimeISO().toString()).toBe(
      Temporal.Instant.from(PINNED).toZonedDateTimeISO(zone).toPlainTime().toString(),
    );
    expect(Temporal.Now.plainDateTimeISO().toString()).toBe(
      Temporal.Instant.from(PINNED).toZonedDateTimeISO(zone).toPlainDateTime().toString(),
    );
  }

  it('reads Date.now() for instant, zoned, plain date, date-time and time', () => {
    pin();
    check();
  });

  it('keeps reading Date.now() after vi.restoreAllMocks()', () => {
    vi.restoreAllMocks();
    pin();
    check();
  });
});
