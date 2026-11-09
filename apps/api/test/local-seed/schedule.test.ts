import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { LOCAL_PHONES, buildRoster } from '../../src/local-seed/roster.js';
import { planAppointments, seedWeeks } from '../../src/local-seed/schedule.js';

const today = Temporal.PlainDate.from('2026-11-09');
const roster = buildRoster({ today, phones: LOCAL_PHONES });
const plans = planAppointments(roster, today);
const staffByKey = new Map(roster.staff.map((s) => [s.key, s]));
const memberByKey = new Map(roster.members.map((m) => [m.key, m]));
const before = (d: Temporal.PlainDate, t: Temporal.PlainDate) => Temporal.PlainDate.compare(d, t) < 0;

const overlaps = (a: (typeof plans)[number], b: (typeof plans)[number]) =>
  Temporal.Instant.compare(a.startsAt, b.startsAt.add({ minutes: b.minutes })) < 0 &&
  Temporal.Instant.compare(b.startsAt, a.startsAt.add({ minutes: a.minutes })) < 0;

function noClash(field: 'providerKey' | 'memberKey') {
  const groups = new Map<string, typeof plans>();
  for (const p of plans) groups.set(p[field], [...(groups.get(p[field]) ?? []), p]);
  for (const list of groups.values()) {
    for (let i = 0; i < list.length; i++)
      for (let j = i + 1; j < list.length; j++) expect(overlaps(list[i]!, list[j]!)).toBe(false);
  }
}

describe('local seed schedule', () => {
  it('range', () => {
    expect(seedWeeks(today).map(String)).toEqual(['2026-10-25', '2026-11-01', '2026-11-08', '2026-11-15', '2026-11-22']);
    expect(plans.length).toBeGreaterThan(100);
    for (const p of plans) {
      expect(Temporal.PlainDate.compare(p.localDate, Temporal.PlainDate.from('2026-10-25'))).toBeGreaterThanOrEqual(0);
      expect(Temporal.PlainDate.compare(p.localDate, Temporal.PlainDate.from('2026-11-28'))).toBeLessThanOrEqual(0);
    }
  });

  it('no provider overlap', () => noClash('providerKey'));
  it('no member overlap', () => noClash('memberKey'));

  it('assigned trainer only', () => {
    for (const p of plans.filter((x) => x.kind === 'trainer_session')) {
      expect(memberByKey.get(p.memberKey)!.trainerKey).toBe(p.providerKey);
    }
  });

  it('inside templates', () => {
    for (const p of plans) {
      const offset = p.localDate.dayOfWeek % 7;
      const start = p.localStart.hour * 60 + p.localStart.minute;
      const ok = staffByKey.get(p.providerKey)!.template.some((w) => {
        const [sh, sm] = w.start.split(':').map(Number);
        const [eh, em] = w.end.split(':').map(Number);
        return w.dayOffset === offset && start >= sh! * 60 + sm! && start + p.minutes <= eh! * 60 + em!;
      });
      expect(ok, p.key).toBe(true);
    }
  });

  it('inactive only in the past', () => {
    for (const p of plans) {
      if (!memberByKey.get(p.memberKey)!.active) expect(before(p.localDate, today), p.key).toBe(true);
    }
  });

  it('stable across days', () => {
    const later = planAppointments(roster, today.add({ days: 7 }));
    const byKey = new Map(later.map((p) => [p.key, p.memberKey]));
    let shared = 0;
    for (const p of plans) {
      if (byKey.has(p.key)) {
        shared++;
        expect(byKey.get(p.key), p.key).toBe(p.memberKey);
      }
    }
    expect(shared).toBeGreaterThan(50);
  });

  it.each(['2026-11-09', '2027-03-24'])('DST weeks (today %s)', (iso) => {
    const t = Temporal.PlainDate.from(iso);
    const list = planAppointments(buildRoster({ today: t, phones: LOCAL_PHONES }), t);
    expect(list.length).toBeGreaterThan(100);
    for (const p of list) {
      const z = p.startsAt.toZonedDateTimeISO('Asia/Jerusalem');
      expect(z.toPlainDate().equals(p.localDate), p.key).toBe(true);
      expect(z.toPlainTime().equals(p.localStart), p.key).toBe(true);
    }
  });

  it('sign-in pair', () => {
    const trainer = roster.staff.find((s) => s.role === 'trainer' && s.signIn)!;
    const mine = plans.filter((p) => p.memberKey === 'member:0' && p.kind === 'trainer_session');
    expect(mine.every((p) => p.providerKey === trainer.key)).toBe(true);
    expect(mine.some((p) => before(p.localDate, today))).toBe(true);
    expect(mine.some((p) => !before(p.localDate, today))).toBe(true);
    const hoursPerWeek = trainer.template.length === 0 ? 0 : trainer.template.reduce((n, w) => n + (Number(w.end.slice(0, 2)) - Number(w.start.slice(0, 2))), 0);
    for (const sunday of seedWeeks(today)) {
      const inWeek = plans.filter(
        (p) =>
          p.providerKey === trainer.key &&
          Temporal.PlainDate.compare(p.localDate, today) >= 0 &&
          p.localDate.since(sunday, { largestUnit: 'days' }).days >= 0 &&
          p.localDate.since(sunday, { largestUnit: 'days' }).days < 7,
      );
      expect(inWeek.length).toBeLessThanOrEqual(0.4 * hoursPerWeek);
    }
  });
});
