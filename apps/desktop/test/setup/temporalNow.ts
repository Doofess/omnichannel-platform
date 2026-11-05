import { Temporal } from 'temporal-polyfill';

// Issue #70: on Node 26 `temporal-polyfill` returns the native Temporal, whose Now ignores a faked Date. Make every
// Temporal.Now clock read Date.now(), so `vi.setSystemTime` pins it. Object.defineProperty (not vi.spyOn) so that
// vi.restoreAllMocks() in a test file cannot remove the replacements.
const now = Temporal.Now as unknown as Record<string, unknown>;
const zoneOrDefault = (zone?: Parameters<typeof Temporal.Now.zonedDateTimeISO>[0]) => zone ?? Temporal.Now.timeZoneId();
const instant = () => Temporal.Instant.fromEpochMilliseconds(Date.now());

const replacements: Record<string, unknown> = {
  instant,
  zonedDateTimeISO: (zone?: Parameters<typeof Temporal.Now.zonedDateTimeISO>[0]) =>
    instant().toZonedDateTimeISO(zoneOrDefault(zone)),
  plainDateISO: (zone?: Parameters<typeof Temporal.Now.zonedDateTimeISO>[0]) =>
    instant().toZonedDateTimeISO(zoneOrDefault(zone)).toPlainDate(),
  plainDateTimeISO: (zone?: Parameters<typeof Temporal.Now.zonedDateTimeISO>[0]) =>
    instant().toZonedDateTimeISO(zoneOrDefault(zone)).toPlainDateTime(),
  plainTimeISO: (zone?: Parameters<typeof Temporal.Now.zonedDateTimeISO>[0]) =>
    instant().toZonedDateTimeISO(zoneOrDefault(zone)).toPlainTime(),
};

for (const [name, value] of Object.entries(replacements)) {
  Object.defineProperty(now, name, { value, writable: true, configurable: true, enumerable: true });
}
