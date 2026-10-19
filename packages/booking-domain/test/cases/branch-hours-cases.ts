import { Temporal } from 'temporal-polyfill';
import type { RegularHoursRow } from '../../src/branch-hours.js';

const t = (s: string) => Temporal.PlainTime.from(s);

// D150: Sunday-Thursday 06:00-23:00, Friday 07:00-17:00, Saturday 08:00-13:00 and 17:00-22:00.
export const PILOT_REGULAR_HOURS: readonly RegularHoursRow[] = [
  ...[0, 1, 2, 3, 4].map((weekday) => ({ weekday, start: t('06:00'), end: t('23:00') })),
  { weekday: 5, start: t('07:00'), end: t('17:00') },
  { weekday: 6, start: t('08:00'), end: t('13:00') },
  { weekday: 6, start: t('17:00'), end: t('22:00') },
];

export type BranchHoursCase = {
  name: string;
  startsAt: string;
  endsAt: string;
  special?: { date: string; closed: boolean; windows: [string, string][] };
  expected: boolean;
};

export const BRANCH_HOURS_CASES: readonly BranchHoursCase[] = [
  { name: 'sun 06:00-07:00 fits', startsAt: '2026-11-01T06:00+02:00', endsAt: '2026-11-01T07:00+02:00', expected: true },
  { name: 'sun 22:00-23:00 fits exactly at close', startsAt: '2026-11-01T22:00+02:00', endsAt: '2026-11-01T23:00+02:00', expected: true },
  { name: 'sun 22:30-23:30 overruns close', startsAt: '2026-11-01T22:30+02:00', endsAt: '2026-11-01T23:30+02:00', expected: false },
  { name: 'sun 05:30-06:30 starts before open', startsAt: '2026-11-01T05:30+02:00', endsAt: '2026-11-01T06:30+02:00', expected: false },
  { name: 'sat 12:00-13:00 fits morning window', startsAt: '2026-11-07T12:00+02:00', endsAt: '2026-11-07T13:00+02:00', expected: true },
  { name: 'sat 12:30-13:30 spans the gap', startsAt: '2026-11-07T12:30+02:00', endsAt: '2026-11-07T13:30+02:00', expected: false },
  { name: 'sat 14:00-15:00 inside the gap', startsAt: '2026-11-07T14:00+02:00', endsAt: '2026-11-07T15:00+02:00', expected: false },
  { name: 'sat 17:00-18:00 fits evening window', startsAt: '2026-11-07T17:00+02:00', endsAt: '2026-11-07T18:00+02:00', expected: true },
  { name: 'fri 16:30-17:30 overruns friday close', startsAt: '2026-11-06T16:30+02:00', endsAt: '2026-11-06T17:30+02:00', expected: false },
  { name: 'crosses local midnight', startsAt: '2026-11-01T23:30+02:00', endsAt: '2026-11-02T00:30+02:00', expected: false },
  {
    name: 'closed special date',
    startsAt: '2026-11-02T10:00+02:00',
    endsAt: '2026-11-02T11:00+02:00',
    special: { date: '2026-11-02', closed: true, windows: [] },
    expected: false,
  },
  {
    name: 'special date replaces regular: before its window',
    startsAt: '2026-11-03T07:00+02:00',
    endsAt: '2026-11-03T08:00+02:00',
    special: { date: '2026-11-03', closed: false, windows: [['10:00', '14:00']] },
    expected: false,
  },
  {
    name: 'special date replaces regular: inside its window',
    startsAt: '2026-11-03T10:00+02:00',
    endsAt: '2026-11-03T11:00+02:00',
    special: { date: '2026-11-03', closed: false, windows: [['10:00', '14:00']] },
    expected: true,
  },
  { name: 'fall-back day', startsAt: '2026-10-25T09:00+02:00', endsAt: '2026-10-25T10:00+02:00', expected: true },
  { name: 'day before fall-back', startsAt: '2026-10-24T08:00+03:00', endsAt: '2026-10-24T09:00+03:00', expected: true },
  { name: 'spring-forward friday 07:00-08:00 fits at open', startsAt: '2027-03-26T07:00+03:00', endsAt: '2027-03-26T08:00+03:00', expected: true },
  { name: 'spring-forward friday 06:30-07:30 starts before open', startsAt: '2027-03-26T06:30+03:00', endsAt: '2027-03-26T07:30+03:00', expected: false },
];
