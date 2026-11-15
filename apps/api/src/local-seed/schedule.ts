import { ROLE } from '@omni/booking-domain';
import { Temporal } from 'temporal-polyfill';
import type { Roster, SeedMember, SeedStaff } from './roster.js';

const TIME_ZONE = 'Asia/Jerusalem';

export type PlannedAppointment = {
  key: string;
  providerKey: string;
  memberKey: string;
  kind: 'trainer_session' | 'consultant_meeting';
  localDate: Temporal.PlainDate;
  localStart: Temporal.PlainTime;
  minutes: 60;
  startsAt: Temporal.Instant;
};

/** FNV-1a 32-bit over the key string. */
function hash(key: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function sundayOf(date: Temporal.PlainDate): Temporal.PlainDate {
  return date.subtract({ days: date.dayOfWeek % 7 });
}

/** The 5 Sundays W-2..W+2 of the current Asia/Jerusalem week. */
export function seedWeeks(today: Temporal.PlainDate): Temporal.PlainDate[] {
  const sunday = sundayOf(today);
  return [-2, -1, 0, 1, 2].map((w) => sunday.add({ weeks: w }));
}

const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number);
  return h! * 60 + m!;
};
const hhmm = (hour: number): string => `${String(hour).padStart(2, '0')}:00`;

/** Whole hours of a provider's template that start on the given weekday offset (0 = Sunday). */
function templateHours(provider: SeedStaff, dayOffset: number): number[] {
  const hours: number[] = [];
  for (const w of provider.template) {
    if (w.dayOffset !== dayOffset) continue;
    for (let h = Math.ceil(minutesOf(w.start) / 60); (h + 1) * 60 <= minutesOf(w.end); h++) hours.push(h);
  }
  return hours.sort((a, b) => a - b);
}

/**
 * Plans appointments over the 5-week range. Every decision is a hash of a stable key, and a slot whose hashed member
 * is unavailable stays empty instead of taking another member, so a later day plans the same member for the same key.
 */
export function planAppointments(roster: Roster, today: Temporal.PlainDate): PlannedAppointment[] {
  const weeks = seedWeeks(today);
  const first = weeks[0]!;
  const dates: Temporal.PlainDate[] = [];
  for (let i = 0; i < 35; i++) dates.push(first.add({ days: i }));

  const memberByKey = new Map<string, SeedMember>(roster.members.map((m) => [m.key, m]));
  const plans: PlannedAppointment[] = [];
  const busyProvider = new Set<string>(); // `${providerKey}|${date}|${hour}`
  const busyMemberDay = new Set<string>(); // `${memberKey}|${date}`

  const usable = (m: SeedMember, date: Temporal.PlainDate) =>
    (m.active || Temporal.PlainDate.compare(date, today) < 0) && !busyMemberDay.has(`${m.key}|${date}`);

  const place = (
    provider: SeedStaff,
    member: SeedMember,
    kind: PlannedAppointment['kind'],
    date: Temporal.PlainDate,
    hour: number,
  ) => {
    const localStart = Temporal.PlainTime.from(hhmm(hour));
    const startsAt = date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: localStart }).toInstant();
    plans.push({
      key: `appt:${provider.key}:${date.toString()}T${hhmm(hour)}`,
      providerKey: provider.key,
      memberKey: member.key,
      kind,
      localDate: date,
      localStart,
      minutes: 60,
      startsAt,
    });
    busyProvider.add(`${provider.key}|${date}|${hour}`);
    busyMemberDay.add(`${member.key}|${date}`);
  };

  const trainers = roster.staff.filter((s) => s.role === ROLE.trainer);
  const consultants = roster.staff.filter((s) => s.role === ROLE.consultant);
  const signInTrainer = trainers.find((t) => t.signIn);
  const signInMember = roster.members.find((m) => m.signIn && m.active);

  // Trainer sessions.
  for (const date of dates) {
    const dayOffset = date.since(sundayOf(date), { largestUnit: 'days' }).days;
    for (const trainer of trainers) {
      const trainees = roster.members.filter((m) => m.trainerKey === trainer.key);
      if (trainees.length === 0) continue;
      const threshold = trainer.signIn && Temporal.PlainDate.compare(date, today) >= 0 ? 25 : 45;
      for (const hour of templateHours(trainer, dayOffset)) {
        const slot = `${trainer.key}|${date}|${hour}`;
        if (hash(slot) % 100 >= threshold) continue;
        const member = trainees[hash(`${slot}|member`) % trainees.length]!;
        if (!usable(member, date)) continue;
        place(trainer, member, 'trainer_session', date, hour);
      }
    }
  }

  // The sign-in member needs a session before today and one after it. Today counts as neither: a session today may
  // already be over when the seed runs, and then nothing would be upcoming.
  if (signInTrainer && signInMember) {
    const side = (d: Temporal.PlainDate, future: boolean) => Temporal.PlainDate.compare(d, today) === (future ? 1 : -1);
    for (const future of [false, true]) {
      const has = plans.some(
        (p) => p.memberKey === signInMember.key && p.providerKey === signInTrainer.key && side(p.localDate, future),
      );
      if (has) continue;
      const half = dates.filter((d) => side(d, future));
      forcing: for (const date of half) {
        const dayOffset = date.since(sundayOf(date), { largestUnit: 'days' }).days;
        const hours = templateHours(signInTrainer, dayOffset);
        if (hours.length === 0) continue;
        for (const hour of hours) {
          if (busyProvider.has(`${signInTrainer.key}|${date}|${hour}`)) continue;
          if (busyMemberDay.has(`${signInMember.key}|${date}`)) continue;
          place(signInTrainer, signInMember, 'trainer_session', date, hour);
          break forcing;
        }
      }
    }
  }

  // Consultant meetings.
  for (const date of dates) {
    const dayOffset = date.since(sundayOf(date), { largestUnit: 'days' }).days;
    for (const consultant of consultants) {
      const clients = roster.members.filter(
        (m) => m.consultantKey === consultant.key && m.packages.some((p) => p.kind === 'counselling'),
      );
      if (clients.length === 0) continue;
      for (const hour of templateHours(consultant, dayOffset)) {
        const slot = `${consultant.key}|${date}|${hour}`;
        if (hash(slot) % 100 >= 20) continue;
        const member = clients[hash(`${slot}|member`) % clients.length]!;
        if (!usable(member, date)) continue;
        place(consultant, member, 'consultant_meeting', date, hour);
      }
    }
  }

  void memberByKey;
  return plans.sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

export type PlannedTour = {
  key: string;
  giverKey: string;
  localDate: Temporal.PlainDate;
  localStart: Temporal.PlainTime;
  startsAt: Temporal.Instant;
  endsAt: Temporal.Instant;
  /** Both null for the tour written already erased (D398). */
  guestName: string | null;
  guestPhone: string | null;
  erased: boolean;
  attended: boolean | null;
  joined: boolean;
};

const TOUR_MINUTES = 10;
const GUEST_FIRST = ['Maya', 'Noam', 'Tal', 'Yael', 'Omer', 'Shir', 'Eden', 'Itai', 'Lior', 'Dana', 'Amit', 'Roni'];
const GUEST_LAST = ['Test', 'Sample', 'Demo', 'Fake', 'Mock', 'Trial'];

/**
 * The window a tour is planned in per weekday (0 = Sunday), in minutes from midnight: well inside Landmark TLV's regular
 * hours (Sun-Thu 06:00-23:00, Fri 07:00-17:00, Sat 08:00-13:00), so only a special date can refuse a tour.
 */
function tourWindow(dayOffset: number): [number, number] {
  if (dayOffset === 5) return [8 * 60, 16 * 60];
  if (dayOffset === 6) return [9 * 60, 12 * 60];
  return [8 * 60, 21 * 60];
}

/**
 * Plans each receptionist's tours over the same 5 weeks as the appointments: 1-3 per day on 5-minute marks, never
 * overlapping, some back to back, plus one tour that ended 100 days ago, written already erased (by the second receptionist, the one who is active before any sign-in). Past tours carry a mix
 * of attendance marks, and some guests joined by staff. Every decision is a hash of a stable key.
 */
export function planTours(roster: Roster, today: Temporal.PlainDate): PlannedTour[] {
  const receptionists = roster.staff.filter((s) => s.role === ROLE.receptionist);
  const first = seedWeeks(today)[0]!;
  const tours: PlannedTour[] = [];

  const make = (giver: SeedStaff, date: Temporal.PlainDate, startMinute: number, erased: boolean): PlannedTour => {
    const localStart = Temporal.PlainTime.from({ hour: Math.floor(startMinute / 60), minute: startMinute % 60 });
    const startsAt = date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: localStart }).toInstant();
    const key = `tour:${giver.key}:${date.toString()}T${localStart.toString({ smallestUnit: 'minute' })}`;
    const past = Temporal.PlainDate.compare(date, today) < 0;
    const h = hash(`${key}|mark`) % 10;
    const attended: boolean | null = erased ? true : !past ? null : h < 6 ? true : h < 8 ? false : null;
    const first = GUEST_FIRST[hash(`${key}|first`) % GUEST_FIRST.length]!;
    const last = GUEST_LAST[hash(`${key}|last`) % GUEST_LAST.length]!;
    return {
      key,
      giverKey: giver.key,
      localDate: date,
      localStart,
      startsAt,
      endsAt: startsAt.add({ minutes: TOUR_MINUTES }),
      guestName: erased ? null : `${first} ${last}`,
      guestPhone: erased ? null : `+97250980${String(hash(`${key}|phone`) % 10000).padStart(4, '0')}`,
      erased,
      attended,
      joined: !erased && attended === true && hash(`${key}|joined`) % 4 === 0,
    };
  };

  receptionists.forEach((giver, index) => {
    for (let i = 0; i < 35; i++) {
      const date = first.add({ days: i });
      const dayKey = `${giver.key}|${date.toString()}`;
      const forced = index === 0 && date.equals(today);
      const count = forced ? 3 : 1 + (hash(`${dayKey}|count`) % 3);
      const [from, to] = tourWindow(date.dayOfWeek % 7);
      let cursor = from + 5 * (hash(`${dayKey}|offset`) % 12);
      for (let n = 0; n < count; n++) {
        if (cursor + TOUR_MINUTES > to) break;
        tours.push(make(giver, date, cursor, false));
        const backToBack = (forced && n === 0) || hash(`${dayKey}|gap|${n}`) % 2 === 0;
        cursor += TOUR_MINUTES + (backToBack ? 0 : 5 * (1 + (hash(`${dayKey}|gap|${n}|len`) % 6)));
      }
    }
  });

  const old = receptionists[1] ?? receptionists[0];
  if (old) {
    const date = today.subtract({ days: 100 });
    tours.push(make(old, date, tourWindow(date.dayOfWeek % 7)[0] + 120, true));
  }
  return tours.sort((a, b) => Temporal.Instant.compare(a.startsAt, b.startsAt) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}
