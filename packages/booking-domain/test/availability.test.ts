import { describe, it, expect } from 'vitest';
import { Temporal } from 'temporal-polyfill';
import {
  PILOT_TIME_ZONE,
  effectiveDraftWindows,
  publicationSnapshot,
  freeWindows,
  offeredStarts,
  type SpecialDate,
  type Window,
} from '../src/index.js';
import { PILOT_REGULAR_HOURS } from './cases/branch-hours-cases.js';

const TZ = PILOT_TIME_ZONE;
const t = (s: string) => Temporal.PlainTime.from(s);
const d = (s: string) => Temporal.PlainDate.from(s);
const at = (s: string) => Temporal.Instant.from(s);
const local = (i: Temporal.Instant) => i.toZonedDateTimeISO(TZ).toPlainDateTime().toString({ smallestUnit: 'minute' });
const span = (w: Window) => `${local(w.startsAt)}-${local(w.endsAt).slice(11)}`;

// Sunday 2026-11-01 starts a weekly period (offset 0 = Sunday ... 6 = Saturday).
const NOV_PERIOD = { id: 'p1', version: 3, startsOn: d('2026-11-01'), endsOn: d('2026-11-08') };

function draft(over: Partial<Parameters<typeof effectiveDraftWindows>[0]> = {}): Window[] {
  return effectiveDraftWindows({
    period: { ...NOV_PERIOD, overrideMode: 'inherit' },
    templateWindows: null,
    overrideWindows: [],
    regular: PILOT_REGULAR_HOURS,
    specials: [],
    timeZone: TZ,
    ...over,
  });
}

function win(startsAt: string, endsAt: string): Window {
  return {
    startsAt: at(startsAt),
    endsAt: at(endsAt),
    periodId: 'p1',
    periodVersion: 3,
    state: 'draft',
    windowId: null,
  };
}

describe('effectiveDraftWindows (D139/D147/D153)', () => {
  it('inherit with no template = branch hours', () => {
    const w = draft();
    // Sun-Thu one window each, Fri one, Sat two: 5 + 1 + 2 = 8.
    expect(w).toHaveLength(8);
    expect(local(w[0]!.startsAt)).toBe('2026-11-01T06:00');
    expect(local(w[0]!.endsAt)).toBe('2026-11-01T23:00');
    expect(local(w[5]!.startsAt)).toBe('2026-11-06T07:00');
    expect(local(w[6]!.startsAt)).toBe('2026-11-07T08:00');
    expect(local(w[7]!.endsAt)).toBe('2026-11-07T22:00');
    expect(w.every((x) => x.state === 'draft' && x.windowId === null)).toBe(true);
    expect(w.every((x) => x.periodId === 'p1' && x.periodVersion === 3)).toBe(true);
  });

  it('inherit uses the template windows by day offset', () => {
    const w = draft({ templateWindows: [{ dayOffset: 1, start: t('09:00'), end: t('12:00') }] });
    expect(w.map(span)).toEqual(['2026-11-02T09:00-12:00']);
  });

  it('an explicitly empty template is empty, not branch hours', () => {
    expect(draft({ templateWindows: [] })).toEqual([]);
  });

  it('replace ignores the template', () => {
    const w = draft({
      period: { ...NOV_PERIOD, overrideMode: 'replace' },
      templateWindows: [{ dayOffset: 1, start: t('09:00'), end: t('12:00') }],
      overrideWindows: [{ dayOffset: 2, start: t('10:00'), end: t('11:00') }],
    });
    expect(w.map(span)).toEqual(['2026-11-03T10:00-11:00']);
  });

  it('replace with no override windows is empty', () => {
    expect(draft({ period: { ...NOV_PERIOD, overrideMode: 'replace' } })).toEqual([]);
  });

  it('inherit ignores override windows', () => {
    const w = draft({
      templateWindows: [{ dayOffset: 1, start: t('09:00'), end: t('12:00') }],
      overrideWindows: [{ dayOffset: 2, start: t('10:00'), end: t('11:00') }],
    });
    expect(w.map(span)).toEqual(['2026-11-02T09:00-12:00']);
  });

  it('windows are clipped to branch hours, including the Saturday gap', () => {
    const w = draft({
      templateWindows: [
        { dayOffset: 0, start: t('05:00'), end: t('07:00') },
        { dayOffset: 6, start: t('12:00'), end: t('18:00') },
      ],
    });
    expect(w.map(span)).toEqual(['2026-11-01T06:00-07:00', '2026-11-07T12:00-13:00', '2026-11-07T17:00-18:00']);
  });

  it('windows clip to special-day hours and are empty on a closed date', () => {
    const specials: SpecialDate[] = [
      { date: d('2026-11-02'), closed: false, windows: [{ start: t('10:00'), end: t('12:00') }] },
      { date: d('2026-11-03'), closed: true, windows: [] },
    ];
    const w = draft({
      specials,
      templateWindows: [
        { dayOffset: 1, start: t('06:00'), end: t('23:00') },
        { dayOffset: 2, start: t('06:00'), end: t('23:00') },
      ],
    });
    expect(w.map(span)).toEqual(['2026-11-02T10:00-12:00']);
  });

  it('only dates inside [startsOn, endsOn) are produced', () => {
    const w = draft({ templateWindows: [{ dayOffset: 7, start: t('09:00'), end: t('10:00') }] });
    expect(w).toEqual([]);
  });

  it('a two-weekly period reaches day offset 7 and beyond', () => {
    const w = draft({
      period: { ...NOV_PERIOD, endsOn: d('2026-11-15'), overrideMode: 'inherit' },
      templateWindows: [{ dayOffset: 7, start: t('09:00'), end: t('10:00') }],
    });
    expect(w.map(span)).toEqual(['2026-11-08T09:00-10:00']);
  });

  it('a window endpoint on a nonexistent local time is dropped, not shifted', () => {
    // Israel springs forward Fri 2026-03-27 at 02:00; 02:30 does not exist.
    const w = effectiveDraftWindows({
      period: { id: 'p2', version: 1, startsOn: d('2026-03-22'), endsOn: d('2026-03-29'), overrideMode: 'replace' },
      templateWindows: null,
      overrideWindows: [
        { dayOffset: 5, start: t('00:00'), end: t('02:30') },
        { dayOffset: 5, start: t('03:00'), end: t('05:00') },
      ],
      regular: [{ weekday: 5, start: t('00:00'), end: t('06:00') }],
      specials: [],
      timeZone: TZ,
    });
    expect(w.map(span)).toEqual(['2026-03-27T03:00-05:00']);
  });
});

describe('freeWindows (half-open subtraction)', () => {
  const base = [win('2026-11-01T06:00+02:00', '2026-11-01T12:00+02:00')];

  it('subtracts a booked hour', () => {
    const f = freeWindows(base, [{ startsAt: at('2026-11-01T08:00+02:00'), endsAt: at('2026-11-01T09:00+02:00') }]);
    expect(f.map(span)).toEqual(['2026-11-01T06:00-08:00', '2026-11-01T09:00-12:00']);
    expect(f.every((x) => x.periodId === 'p1' && x.state === 'draft')).toBe(true);
  });

  it('adjacent busy intervals leave the window untouched (half-open)', () => {
    const f = freeWindows(base, [
      { startsAt: at('2026-11-01T05:00+02:00'), endsAt: at('2026-11-01T06:00+02:00') },
      { startsAt: at('2026-11-01T12:00+02:00'), endsAt: at('2026-11-01T13:00+02:00') },
    ]);
    expect(f.map(span)).toEqual(['2026-11-01T06:00-12:00']);
  });

  it('a busy interval covering the start or the end trims it', () => {
    const f = freeWindows(base, [
      { startsAt: at('2026-11-01T05:00+02:00'), endsAt: at('2026-11-01T07:00+02:00') },
      { startsAt: at('2026-11-01T11:00+02:00'), endsAt: at('2026-11-01T13:00+02:00') },
    ]);
    expect(f.map(span)).toEqual(['2026-11-01T07:00-11:00']);
  });

  it('unsorted and overlapping busy intervals are handled; full cover removes the window', () => {
    const f = freeWindows(base, [
      { startsAt: at('2026-11-01T09:00+02:00'), endsAt: at('2026-11-01T12:00+02:00') },
      { startsAt: at('2026-11-01T06:00+02:00'), endsAt: at('2026-11-01T10:00+02:00') },
    ]);
    expect(f).toEqual([]);
  });

  it('does not mutate its inputs', () => {
    const busy = [{ startsAt: at('2026-11-01T08:00+02:00'), endsAt: at('2026-11-01T09:00+02:00') }];
    freeWindows(base, busy);
    expect(base).toHaveLength(1);
    expect(local(base[0]!.endsAt)).toBe('2026-11-01T12:00');
  });
});

describe('offeredStarts (D169)', () => {
  const NOW = at('2026-10-30T00:00+02:00');
  const opts = { now: NOW, minNoticeHours: null, gridMinutes: 30 as const, timeZone: TZ };
  const hhmm = (s: { startsAt: Temporal.Instant }) => local(s.startsAt).slice(11);

  it('offers :00 and :30 only', () => {
    const f = [win('2026-11-01T06:10+02:00', '2026-11-01T08:20+02:00')];
    expect(offeredStarts(f, 60, opts).map(hhmm)).toEqual(['06:30', '07:00']);
  });

  it('returns the window each start belongs to', () => {
    const f = [win('2026-11-01T06:00+02:00', '2026-11-01T07:00+02:00')];
    const s = offeredStarts(f, 60, opts);
    expect(s).toHaveLength(1);
    expect(s[0]!.window).toBe(f[0]);
  });

  it('a start must have its whole duration inside one free window', () => {
    const f = [
      win('2026-11-01T06:00+02:00', '2026-11-01T07:00+02:00'),
      win('2026-11-01T07:30+02:00', '2026-11-01T09:00+02:00'),
    ];
    // 06:30 would spill past 07:00; 07:00 is in the gap; 07:30 and 08:00 fit the second window.
    expect(offeredStarts(f, 60, opts).map(hhmm)).toEqual(['06:00', '07:30', '08:00']);
  });

  it('45-minute session not offered at 21:30 when hours end at 22:00', () => {
    const w = draft({ templateWindows: [{ dayOffset: 6, start: t('17:00'), end: t('22:00') }] });
    const s = offeredStarts(w, 45, opts).map(hhmm);
    expect(s).toContain('21:00');
    expect(s).not.toContain('21:30');
    expect(s[s.length - 1]).toBe('21:00');
  });

  it('notice 6h hides starts before now+6h, exactly 6h is offered', () => {
    const f = [win('2026-11-01T06:00+02:00', '2026-11-01T10:00+02:00')];
    const now = at('2026-11-01T02:00+02:00');
    // now + 6h = 08:00: 07:30 is 5.5h ahead (hidden), 08:00 is exactly 6h (offered).
    expect(offeredStarts(f, 60, { ...opts, now, minNoticeHours: 6 }).map(hhmm)).toEqual(['08:00', '08:30', '09:00']);
  });

  it('null notice applies no notice filter', () => {
    const f = [win('2026-11-01T06:00+02:00', '2026-11-01T07:00+02:00')];
    const now = at('2026-11-01T05:59+02:00');
    expect(offeredStarts(f, 60, { ...opts, now })).toHaveLength(1);
  });

  it('spring-forward date offers no 02:00-02:59 start', () => {
    const w = effectiveDraftWindows({
      period: { id: 'p2', version: 1, startsOn: d('2026-03-22'), endsOn: d('2026-03-29'), overrideMode: 'replace' },
      templateWindows: null,
      overrideWindows: [{ dayOffset: 5, start: t('00:00'), end: t('05:00') }],
      regular: [{ weekday: 5, start: t('00:00'), end: t('06:00') }],
      specials: [],
      timeZone: TZ,
    });
    const s = offeredStarts(w, 30, { ...opts, now: at('2026-03-01T00:00+02:00') }).map(hhmm);
    expect(s).toEqual(['00:00', '00:30', '01:00', '01:30', '03:00', '03:30', '04:00', '04:30']);
  });

  it('fall-back ambiguous hour not offered', () => {
    // Israel falls back Sun 2026-10-25 at 02:00 to 01:00; 01:00-01:59 occurs twice.
    const w = effectiveDraftWindows({
      period: { id: 'p3', version: 1, startsOn: d('2026-10-25'), endsOn: d('2026-11-01'), overrideMode: 'replace' },
      templateWindows: null,
      overrideWindows: [{ dayOffset: 0, start: t('00:00'), end: t('04:00') }],
      regular: [{ weekday: 0, start: t('00:00'), end: t('06:00') }],
      specials: [],
      timeZone: TZ,
    });
    const s = offeredStarts(w, 30, { ...opts, now: at('2026-10-01T00:00+03:00') }).map(hhmm);
    expect(s).toEqual(['00:00', '00:30', '02:00', '02:30', '03:00', '03:30']);
  });
});

describe('publicationSnapshot', () => {
  const i = (h: number, day = 10) => Temporal.Instant.from(`2027-01-${day}T${String(h).padStart(2, '0')}:00:00Z`);
  const w = (a: number, b: number, day = 10) => ({ startsAt: i(a, day), endsAt: i(b, day) });
  const show = (r: { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[]) =>
    r.map((x) => `${x.startsAt}/${x.endsAt}`);
  it('merges_touching', () => {
    expect(show(publicationSnapshot([w(9, 10), w(10, 11)], []))).toEqual(show([w(9, 11)]));
  });
  it('merges_overlapping', () => {
    expect(show(publicationSnapshot([w(9, 11)], [w(10, 12)]))).toEqual(show([w(9, 12)]));
  });
  it('keeps_booked_outside_drafts', () => {
    expect(show(publicationSnapshot([w(9, 10)], [w(14, 15)]))).toEqual(show([w(9, 10), w(14, 15)]));
  });
  it('empty', () => {
    expect(publicationSnapshot([], [])).toEqual([]);
  });
  it('sorted', () => {
    expect(show(publicationSnapshot([w(14, 15, 11), w(9, 10)], [w(12, 13)]))).toEqual(
      show([w(9, 10), w(12, 13), w(14, 15, 11)]),
    );
  });
});
