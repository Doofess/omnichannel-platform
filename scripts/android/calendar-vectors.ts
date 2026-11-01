import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Appointment, FreeWindow } from '../../packages/api-contract/src/index.js';
import { groupByDay } from '../../packages/client-core/src/group.js';
import { lanesOf } from '../../packages/client-core/src/lanes.js';
import { layoutDay, type LayoutItem } from '../../packages/client-core/src/layout.js';
import { weeksOfMonth } from '../../packages/client-core/src/month.js';
import {
  capRange,
  dayRange,
  formatTime,
  localDate,
  minutesFromDayStart,
  rangeOf,
  weekOf,
  type PlainDate,
} from '../../packages/client-core/src/time.js';

// Runs the client-core calendar maths over fixed inputs and writes the results for the Kotlin port's parity tests
// (plan 27, Task 3). `--check` rebuilds in memory and exits 1 when the committed file differs. Run through
// `pnpm android:vectors`.

const OUT = fileURLToPath(new URL('../../apps/android/app/src/test/resources/calendar-vectors.json', import.meta.url));

// A UTC noon instant is on the same Jerusalem date, so dates are built without importing Temporal here.
const date = (d: string): PlainDate => localDate(`${d}T09:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');

const DATES = ['2026-10-24', '2026-10-25', '2026-10-26', '2027-03-25', '2027-03-26', '2027-03-27', '2027-10-30', '2027-10-31', '2026-12-31', '2027-01-01'];
const DST_DATES = ['2026-10-25', '2027-03-26', '2027-10-31'];
const MONTHS: [number, number][] = [[2026, 10], [2027, 2], [2027, 3], [2027, 10]];

/** Every 30 minutes from an hour before the day's local midnight to an hour after the next one. */
function instantsAround(d: string): string[] {
  const { from, to } = dayRange(date(d));
  const out: string[] = [];
  for (let t = Date.parse(from) - 3_600_000; t <= Date.parse(to) + 3_600_000; t += 1_800_000) out.push(iso(t));
  return out;
}

function appt(id: string, startsAt: string, endsAt: string, status = 'confirmed'): Appointment {
  return { id, starts_at: startsAt, ends_at: endsAt, status } as unknown as Appointment;
}

/** Synthetic appointments for one local day: across midnight, before 06:00, after 23:00, across both span edges, and 09:00. */
function dayAppointments(d: string): Appointment[] {
  const at = (h: number, m = 0) => localAt(d, h, m);
  return [
    appt('cross-midnight', at(-1), at(1)),
    appt('early', at(3), at(4)),
    appt('late', at(23, 30), at(23, 45)),
    appt('edge-start', at(5, 30), at(6, 30)),
    appt('edge-end', at(22, 30), at(23, 30)),
    appt('nine', at(9), at(10)),
    appt('cancelled', at(12), at(12, 45), 'cancelled'),
  ];
}

/** The instant of a local wall time on `d` (hours may run below 0 or past 24); found by searching the 30-minute grid. */
function localAt(d: string, h: number, m: number): string {
  const target = h * 60 + m;
  const base = Date.parse(dayRange(date(d)).from);
  for (let t = base - 6 * 3_600_000; t <= base + 30 * 3_600_000; t += 900_000) {
    if (minutesFromDayStart(iso(t), date(d)) === target) return iso(t);
  }
  throw new Error(`no instant for ${d} ${h}:${m}`);
}

function dayFree(d: string): FreeWindow[] {
  return [
    { period_id: 'p1', state: 'published_locked', window_id: 'w1', period_version: 1, starts_at: localAt(d, 7, 0), ends_at: localAt(d, 8, 30) },
    { period_id: 'p2', state: 'draft', period_version: 2, starts_at: localAt(d, 16, 0), ends_at: localAt(d, 18, 0) },
  ];
}

const item = (id: string, top: number, height: number): LayoutItem => ({
  kind: 'appt',
  id,
  top,
  height,
  startsAt: '2026-10-29T06:00:00Z',
  endsAt: '2026-10-29T07:00:00Z',
});

const LANE_SETS: { name: string; items: LayoutItem[]; minHeight: number }[] = [
  { name: 'chain of three', items: [item('a', 0, 60), item('b', 40, 60), item('c', 90, 60)], minHeight: 0 },
  { name: 'touching', items: [item('a', 0, 48), item('b', 48, 48)], minHeight: 0 },
  { name: 'short blocks at min height', items: [item('a', 0, 8), item('b', 10, 8)], minHeight: 32 },
  { name: 'two clusters', items: [item('a', 0, 50), item('b', 20, 50), item('c', 200, 30), item('d', 210, 30), item('e', 215, 30)], minHeight: 0 },
];

const plainLayout = (items: LayoutItem[]) =>
  items.map(({ appt: _a, ...rest }) => ({ ...rest, state: rest.state ?? null }));

function build() {
  const dayLayouts = DATES.flatMap((d) =>
    [
      { startHour: 6, endHour: 23, pxPerHour: 48 },
      { startHour: 6, endHour: 23, pxPerHour: 64 },
    ].map((opts) => {
      const out = layoutDay(date(d), dayAppointments(d), dayFree(d), opts);
      return {
        input: { date: d, ...opts, appointments: dayAppointments(d), free: dayFree(d) },
        output: { items: plainLayout(out.items), hiddenBefore: out.hiddenBefore, hiddenAfter: out.hiddenAfter },
      };
    }),
  );
  const groupInput = DST_DATES.flatMap((d) => dayAppointments(d)).sort((a, b) => a.starts_at.localeCompare(b.starts_at));
  return {
    generatedBy: 'scripts/android/calendar-vectors.ts; do not edit',
    cases: {
      weekOf: DATES.map((d) => ({ input: d, output: weekOf(date(d)).map(String) })),
      dayRange: DATES.map((d) => ({ input: d, output: dayRange(date(d)) })),
      capRange: [
        rangeOf(date('2027-10-01'), date('2027-10-31')),
        rangeOf(date('2026-10-01'), date('2026-10-31')),
        rangeOf(date('2026-11-01'), date('2026-11-30')),
        rangeOf(date('2027-03-01'), date('2027-03-31')),
      ].map((r) => ({ input: r, output: capRange(r) })),
      minutesFromDayStart: DST_DATES.flatMap((d) =>
        instantsAround(d).map((i) => ({ input: { iso: i, date: d }, output: minutesFromDayStart(i, date(d)) })),
      ),
      formatTime: DST_DATES.flatMap((d) => instantsAround(d).map((i) => ({ input: i, output: formatTime(i) }))),
      layoutDay: dayLayouts,
      lanesOf: LANE_SETS.map((s) => ({
        input: { name: s.name, items: plainLayout(s.items), minHeight: s.minHeight },
        output: lanesOf(s.items, s.minHeight).map((l) => ({ id: l.item.id, lane: l.lane, lanes: l.lanes })),
      })),
      groupByDay: [
        {
          input: groupInput,
          output: groupByDay(groupInput).map((g) => ({ day: String(g.day), ids: g.items.map((a) => `${a.id}@${a.starts_at}`) })),
        },
      ],
      weeksOfMonth: MONTHS.map(([y, m]) => ({ input: { year: y, month: m }, output: weeksOfMonth(y, m).map((w) => w.map(String)) })),
    },
  };
}

const text = `${JSON.stringify(build(), null, 2)}\n`;
if (process.argv.includes('--check')) {
  let current = '';
  try {
    current = readFileSync(OUT, 'utf8');
  } catch {
    // missing counts as stale
  }
  if (current.replace(/\r\n/g, '\n') !== text) {
    console.error('calendar-vectors.json is stale: run `pnpm android:vectors`');
    process.exit(1);
  }
  console.log('calendar vectors ok');
} else {
  writeFileSync(OUT, text);
  console.log(`wrote ${OUT}`);
}
