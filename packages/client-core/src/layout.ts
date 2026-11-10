import type { Appointment, FreeWindow, Tour } from '@omni/api-contract';
import { minutesFromDayStart, type PlainDate } from './time.js';

export type LayoutItem = {
  kind: 'appt' | 'free' | 'tour';
  id: string;
  top: number;
  height: number;
  startsAt: string;
  endsAt: string;
  state?: string;
  appt?: Appointment;
  tour?: Tour;
};

export type DayLayout = {
  items: LayoutItem[];
  /** Appointments wholly before / after the visible span. */
  hiddenBefore: number;
  hiddenAfter: number;
};

type Opts = { startHour: number; endHour: number; pxPerHour: number };

/**
 * Positions one day's appointments and free windows on the timeline. A block is clipped to the span; one wholly outside
 * is dropped, and a dropped appointment is counted so the screen can say how many are out of view.
 */
export function layoutDay(
  d: PlainDate,
  appts: readonly Appointment[],
  free: readonly FreeWindow[],
  opts: Opts,
  tours: readonly Tour[] = [],
): DayLayout {
  const spanStart = opts.startHour * 60;
  const spanEnd = opts.endHour * 60;
  const px = opts.pxPerHour / 60;
  const items: LayoutItem[] = [];
  let hiddenBefore = 0;
  let hiddenAfter = 0;

  const place = (
    kind: LayoutItem['kind'],
    id: string,
    startsAt: string,
    endsAt: string,
    extra: Pick<LayoutItem, 'state' | 'appt' | 'tour'>,
  ) => {
    const s = minutesFromDayStart(startsAt, d);
    const e = minutesFromDayStart(endsAt, d);
    if (e <= 0 || s >= 1440) return; // not on this day
    const cs = Math.max(s, spanStart);
    const ce = Math.min(e, spanEnd);
    if (ce <= cs) {
      if (kind !== 'free') {
        if (e <= spanStart) hiddenBefore += 1;
        else hiddenAfter += 1;
      }
      return;
    }
    items.push({ kind, id, top: (cs - spanStart) * px, height: (ce - cs) * px, startsAt, endsAt, ...extra });
  };

  for (const a of appts) place('appt', a.id, a.starts_at, a.ends_at, { state: a.status, appt: a });
  for (const t of tours) if (t.status !== 'cancelled') place('tour', t.id, t.starts_at, t.ends_at, { state: t.status, tour: t });
  free.forEach((w, i) => place('free', `${w.window_id ?? w.period_id}:${i}`, w.starts_at, w.ends_at, { state: w.state }));
  items.sort((x, y) => x.top - y.top);
  return { items, hiddenBefore, hiddenAfter };
}
