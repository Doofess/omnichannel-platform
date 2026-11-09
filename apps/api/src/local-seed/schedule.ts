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

  // The sign-in member needs a session before today and one on or after it.
  if (signInTrainer && signInMember) {
    for (const future of [false, true]) {
      const has = plans.some(
        (p) =>
          p.memberKey === signInMember.key &&
          p.providerKey === signInTrainer.key &&
          (Temporal.PlainDate.compare(p.localDate, today) >= 0) === future,
      );
      if (has) continue;
      const half = dates.filter((d) => (Temporal.PlainDate.compare(d, today) >= 0) === future);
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
