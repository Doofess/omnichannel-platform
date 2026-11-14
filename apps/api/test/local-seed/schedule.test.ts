import { Temporal } from 'temporal-polyfill';
import { describe, expect, it } from 'vitest';
import { LOCAL_PHONES, buildRoster } from '../../src/local-seed/roster.js';
import { planAppointments, planTours, seedWeeks } from '../../src/local-seed/schedule.js';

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
    expect(mine.some((p) => before(today, p.localDate))).toBe(true);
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

  // A session today may already be over when the seed runs, so the upcoming one must be on a later day; and the seed books
  // in date order, so the past sessions must not use up the package before it (the write test's roster has 24 members,
  // which gives the sign-in member more sessions than the default roster does).
  it.each([undefined, 24])('sign-in pair: a past session and a paid one after today, whatever the day (members %s)', (memberCount) => {
    for (let i = 0; i < 120; i++) {
      const day = Temporal.PlainDate.from('2026-11-01').add({ days: i });
      const r = buildRoster({ today: day, phones: LOCAL_PHONES, ...(memberCount ? { memberCount } : {}) });
      const trainer = r.staff.find((s) => s.role === 'trainer' && s.signIn)!;
      const member = r.members.find((m) => m.signIn && m.active)!;
      const pair = planAppointments(r, day).filter((p) => p.memberKey === member.key && p.providerKey === trainer.key);
      expect(pair.some((p) => before(p.localDate, day)), `${day} past`).toBe(true);
      expect(pair.some((p) => before(day, p.localDate)), `${day} after today`).toBe(true);
      const personal = member.packages.find((p) => p.kind === 'personal')!;
      expect(pair.length, `${day} sessions within the package`).toBeLessThanOrEqual(personal.size);
      const last = pair.map((p) => p.localDate).sort(Temporal.PlainDate.compare).at(-1)!;
      expect(personal.expiresOn === null || !before(personal.expiresOn, last), `${day} not expired`).toBe(true);
    }
  });
});

describe('local seed tours', () => {
  const tours = planTours(roster, today);
  const receptionists = roster.staff.filter((s) => s.role === 'receptionist');
  const memberPhones = new Set(roster.members.map((m) => m.phone));
  const regular = (offset: number): [number, number][] =>
    offset === 5 ? [[7 * 60, 17 * 60]] : offset === 6 ? [[8 * 60, 13 * 60], [17 * 60, 22 * 60]] : [[6 * 60, 23 * 60]];
  const minute = (t: { localStart: Temporal.PlainTime }) => t.localStart.hour * 60 + t.localStart.minute;

  it('one to three tours per receptionist on every day of the five weeks', () => {
    const first = seedWeeks(today)[0]!;
    expect(receptionists).toHaveLength(2);
    for (const r of receptionists) {
      for (let i = 0; i < 35; i++) {
        const date = first.add({ days: i });
        const n = tours.filter((t) => t.giverKey === r.key && t.localDate.equals(date)).length;
        expect(n, `${r.key} ${date}`).toBeGreaterThanOrEqual(1);
        expect(n, `${r.key} ${date}`).toBeLessThanOrEqual(3);
      }
    }
  });

  it('5-minute marks inside branch hours, 10 minutes, never overlapping per giver, one back-to-back pair', () => {
    let backToBack = 0;
    for (const t of tours) {
      expect(minute(t) % 5, t.key).toBe(0);
      expect(t.endsAt.epochMilliseconds - t.startsAt.epochMilliseconds).toBe(10 * 60_000);
      const offset = t.localDate.dayOfWeek % 7;
      expect(regular(offset).some(([a, b]) => minute(t) >= a && minute(t) + 10 <= b), t.key).toBe(true);
    }
    for (const r of receptionists) {
      const mine = tours.filter((t) => t.giverKey === r.key).sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt));
      for (let i = 1; i < mine.length; i++) {
        const gap = Temporal.Instant.compare(mine[i]!.startsAt, mine[i - 1]!.endsAt);
        expect(gap, mine[i]!.key).toBeGreaterThanOrEqual(0);
        if (gap === 0) backToBack++;
      }
    }
    expect(backToBack).toBeGreaterThanOrEqual(1);
  });

  it('past tours carry a mix of marks, future ones none', () => {
    const past = tours.filter((t) => !t.erased && before(t.localDate, today));
    expect(past.some((t) => t.attended === true)).toBe(true);
    expect(past.some((t) => t.attended === false)).toBe(true);
    expect(past.some((t) => t.attended === null)).toBe(true);
    expect(past.some((t) => t.joined)).toBe(true);
    for (const t of past.filter((x) => x.joined)) expect(t.attended).toBe(true);
    for (const t of tours.filter((x) => !before(x.localDate, today))) {
      expect(t.attended, t.key).toBeNull();
      expect(t.joined, t.key).toBe(false);
    }
  });

  it('exactly one tour that ended 100 days ago, already erased', () => {
    const erased = tours.filter((t) => t.erased);
    expect(erased).toHaveLength(1);
    const e = erased[0]!;
    expect(e.guestName).toBeNull();
    expect(e.guestPhone).toBeNull();
    expect(e.localDate.equals(today.subtract({ days: 100 }))).toBe(true);
    for (const t of tours.filter((x) => !x.erased)) {
      expect(t.guestName, t.key).toBeTruthy();
      expect(t.guestPhone, t.key).toMatch(/^\+97250980\d{4}$/);
      expect(memberPhones.has(t.guestPhone!), t.key).toBe(false);
    }
  });

  it('unique keys and stable across runs', () => {
    expect(new Set(tours.map((t) => t.key)).size).toBe(tours.length);
    expect(planTours(roster, today).map((t) => t.key)).toEqual(tours.map((t) => t.key));
  });
});
