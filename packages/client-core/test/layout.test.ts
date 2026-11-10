import { describe, it, expect } from 'vitest';
import type { Appointment, FreeWindow, Tour } from '@omni/api-contract';
import { Temporal } from 'temporal-polyfill';
import { layoutDay } from '../src/layout.js';
import { lanesOf } from '../src/lanes.js';

const opts = { startHour: 6, endHour: 23, pxPerHour: 64 } as const;
const day = Temporal.PlainDate.from('2026-11-01');

const appt = (starts_at: string, ends_at: string): Appointment =>
  ({
    id: 'a1',
    starts_at,
    ends_at,
    status: 'confirmed',
    type: { id: 't', name_he: 'x', name_en: null, color: '#3366ff' },
    colour: { key: 'blue', source: 'default' },
  }) as Appointment;
const free = (starts_at: string, ends_at: string): FreeWindow => ({
  period_id: 'p',
  state: 'published_locked',
  period_version: 1,
  starts_at,
  ends_at,
});

describe('layoutDay', () => {
  it('places an appointment by its local start', () => {
    // 08:00-09:00 local (UTC+2).
    const r = layoutDay(day, [appt('2026-11-01T06:00:00Z', '2026-11-01T07:00:00Z')], [], opts);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ kind: 'appt', id: 'a1', top: 128, height: 64 });
  });

  it('clips a free window that starts before the span', () => {
    // 05:00-07:00 local.
    const r = layoutDay(day, [], [free('2026-11-01T03:00:00Z', '2026-11-01T05:00:00Z')], opts);
    expect(r.items[0]).toMatchObject({ kind: 'free', top: 0, height: 64 });
  });

  it('drops a block wholly after the span and counts it', () => {
    // 23:30-00:30 local.
    const r = layoutDay(day, [appt('2026-11-01T21:30:00Z', '2026-11-01T22:30:00Z')], [], opts);
    expect(r.items).toHaveLength(0);
    expect(r.hiddenAfter).toBe(1);
    expect(r.hiddenBefore).toBe(0);
  });

  it('sorts by top', () => {
    const r = layoutDay(
      day,
      [appt('2026-11-01T08:00:00Z', '2026-11-01T09:00:00Z'), { ...appt('2026-11-01T06:00:00Z', '2026-11-01T07:00:00Z'), id: 'a0' }],
      [],
      opts,
    );
    expect(r.items.map((i) => i.id)).toEqual(['a0', 'a1']);
  });

  it('gives every free gap its own id when one window is split around a booking', () => {
    // The API returns the gaps either side of a booked session as two entries of the same window (found on the Android walkthrough: duplicate React keys).
    const w = (s: string, e: string): FreeWindow => ({ ...free(s, e), window_id: 'w1' });
    const r = layoutDay(
      day,
      [],
      [w('2026-11-01T14:00:00Z', '2026-11-01T15:00:00Z'), w('2026-11-01T16:00:00Z', '2026-11-01T18:00:00Z')],
      opts,
    );
    const ids = r.items.map((x) => x.id);
    expect(new Set(ids).size).toBe(2);
  });
});

const tour = (id: string, starts_at: string, ends_at: string): Tour =>
  ({ id, starts_at, ends_at, status: 'confirmed', colour: { key: 'violet' } }) as Tour;

describe('layoutDay with tours', () => {
  it('adds tour items with their tour and true height', () => {
    // 10:00-10:10 local.
    const r = layoutDay(day, [], [], opts, [tour('t1', '2026-11-01T08:00:00Z', '2026-11-01T08:10:00Z')]);
    expect(r.items).toHaveLength(1);
    expect(r.items[0]).toMatchObject({ kind: 'tour', id: 't1', top: 256 });
    expect(r.items[0]!.height).toBeCloseTo(64 / 6);
    expect(r.items[0]!.tour?.id).toBe('t1');
  });

  it('leaves out cancelled tours', () => {
    const t = { ...tour('t1', '2026-11-01T08:00:00Z', '2026-11-01T08:10:00Z'), status: 'cancelled' };
    expect(layoutDay(day, [], [], opts, [t]).items).toHaveLength(0);
  });

  it('three back-to-back tours beside a meeting make two lanes, the tours stacked in one', () => {
    const tours = [
      tour('t1', '2026-11-01T08:00:00Z', '2026-11-01T08:10:00Z'),
      tour('t2', '2026-11-01T08:10:00Z', '2026-11-01T08:20:00Z'),
      tour('t3', '2026-11-01T08:20:00Z', '2026-11-01T08:30:00Z'),
    ];
    const r = layoutDay(day, [appt('2026-11-01T08:00:00Z', '2026-11-01T08:30:00Z')], [], opts, tours);
    const laned = lanesOf(r.items, 24);
    const lane = Object.fromEntries(laned.map((l) => [l.item.id, [l.lane, l.lanes]]));
    expect(lane).toEqual({ a1: [0, 2], t1: [1, 2], t2: [1, 2], t3: [1, 2] });
  });

  it('a lone tour takes the full width', () => {
    const r = layoutDay(day, [], [], opts, [tour('t1', '2026-11-01T08:00:00Z', '2026-11-01T08:10:00Z')]);
    expect(lanesOf(r.items, 24).map((l) => [l.lane, l.lanes])).toEqual([[0, 1]]);
  });
});
