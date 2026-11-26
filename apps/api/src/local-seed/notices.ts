import { ROLE, type Form, type TemplateArgs, type TemplateKey } from '@omni/booking-domain';
import type postgres from 'postgres';
import { Temporal } from 'temporal-polyfill';
import type { Roster, SeedMember, SeedStaff } from './roster.js';
import { seedId } from './ids.js';
import { operationLoader, scopedId, SEED_ACCOUNT_KEY, type SeedReport, type SeedTarget } from './write.js';

const TIME_ZONE = 'Asia/Jerusalem';

/** The device script's manager (docs: scripts/android/device-setup.mts); not part of the roster. */
export const MANAGER_PHONE = '+972509700001';

/**
 * In-app inbox notices for the local branch, so every notice kind can be seen in the app. Every row has the shape the
 * worker writes (worker/handlers.ts): the same `kind` category, template key, args and target. Two kinds have no
 * producer any more (couple_link_request, couple_link_declined: the couple request routes are gone) and are not seeded.
 *
 * Seeded notices are inbox rows only. The source outbox event is written already `processed` (the worker polls
 * `pending` ones) and, for every device the recipient has when the seed runs, a `suppressed` push attempt, so the push
 * planner (which looks at inbox rows without any attempt) skips them. A device registered later has no such attempt: if
 * the worker runs (it is not part of the dev API) it would push that recipient's notices of the last week, so run
 * `seed:local` again after signing in on a device; it adds the attempts for every seeded row. A row that already exists
 * is left alone, so a notice the user marked read stays read.
 */

type Category = 'appointment' | 'credit' | 'availability' | 'standing' | 'assignment' | 'couple';
type Recipient = { staff: string } | { member: string };
type Notice = {
  key: string;
  to: Recipient;
  template: TemplateKey;
  args: Record<string, unknown>;
  category: Category;
  target: { kind: string; id: string };
  /** Local day offset (0 = today) and clock time the notice was created. */
  day: number;
  time: string;
  read: boolean;
};

type Appt = { id: string; kind: string; startsAt: Temporal.Instant; memberId: string; providerId: string };

const SEED_NOTICE_TEMPLATES = 'local-seed-notice';

const formOf = (s: SeedStaff | SeedMember | undefined): Form =>
  s?.formOfAddress === 'masculine' ? 'masculine' : s?.formOfAddress === 'feminine' ? 'feminine' : 'slash';

/**
 * Picks the `i`-th element cycling over a list, with a stride so neighbouring notices land on different items. The stride
 * is 2 for an odd length and 1 for an even one: 2 shares a factor with an even length and would skip every odd index (and
 * give one item over and over for a list of 2).
 */
export const pick = <T>(list: T[], i: number): T | undefined =>
  list.length === 0 ? undefined : list[(i * (list.length % 2 === 0 ? 1 : 2)) % list.length];

export async function seedNotices(
  owner: postgres.Sql,
  target: SeedTarget,
  roster: Roster,
  now: Temporal.Instant,
  report: SeedReport,
  opts: { managerPhone?: string } = {},
): Promise<SeedReport> {
  const { orgId, branchId } = target;
  const sid = (key: string) => scopedId(target, key);
  const bump = (key: string, n = 1) => {
    report.created[key] = (report.created[key] ?? 0) + n;
  };
  report.created['notices'] ??= 0;
  report.created['credit_requests'] ??= 0;
  report.created['couples'] ??= 0;

  const staffBy = (role: string, i = 0): SeedStaff | undefined => roster.staff.filter((s) => s.role === role)[i];
  const trainer = staffBy(ROLE.trainer);
  const trainer2 = staffBy(ROLE.trainer, 1);
  const consultant = staffBy(ROLE.consultant);
  const receptionist = staffBy(ROLE.receptionist);
  const receptionist2 = staffBy(ROLE.receptionist, 1);
  const viceManager = staffBy(ROLE.vice_manager);
  const member0 = roster.members.find((m) => m.signIn && m.active);
  if (!trainer || !trainer2 || !consultant || !receptionist || !member0) return report;
  const members = roster.members.filter((m) => m.active && m !== member0 && !m.signIn);
  const nameOfStaff = new Map(roster.staff.map((s) => [sid(s.key), s.displayName]));

  const managerPhone = opts.managerPhone ?? MANAGER_PHONE;
  const [manager] = await owner<{ id: string; display_name: string }[]>`
    select s.id::text as id, s.display_name from app.staff_members s
     where s.organization_id = ${orgId} and s.phone_e164 = ${managerPhone}
       and exists (select 1 from app.staff_role_grants g
                    where g.staff_id = s.id and g.branch_id = ${branchId} and g.role = ${ROLE.manager} and g.revoked_at is null)`;

  const apptsOf = async (column: 'member_id' | 'provider_staff_id', id: string, kind?: string): Promise<Appt[]> => {
    const rows =
      column === 'member_id'
        ? await owner<{ id: string; kind: string; starts_at: Date; member_id: string; provider_staff_id: string }[]>`
            select id::text as id, kind, starts_at, member_id::text as member_id, provider_staff_id::text as provider_staff_id
              from app.appointments where branch_id = ${branchId} and member_id = ${id} and status = 'confirmed'
               and (${kind ?? null}::text is null or kind = ${kind ?? null}) order by starts_at, id`
        : await owner<{ id: string; kind: string; starts_at: Date; member_id: string; provider_staff_id: string }[]>`
            select id::text as id, kind, starts_at, member_id::text as member_id, provider_staff_id::text as provider_staff_id
              from app.appointments where branch_id = ${branchId} and provider_staff_id = ${id} and status = 'confirmed'
               and (${kind ?? null}::text is null or kind = ${kind ?? null}) order by starts_at, id`;
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      startsAt: Temporal.Instant.fromEpochMilliseconds(r.starts_at.getTime()),
      memberId: r.member_id,
      providerId: r.provider_staff_id,
    }));
  };
  const periodOf = async (staffId: string): Promise<{ id: string; startsOn: Temporal.PlainDate } | undefined> => {
    const [p] = await owner<{ id: string; starts_on: string }[]>`
      select p.id::text as id, p.starts_on::text as starts_on
        from app.availability_periods p join app.provider_profiles pp on pp.id = p.provider_profile_id
       where pp.staff_id = ${staffId} and pp.branch_id = ${branchId}
       order by abs(p.starts_on - (${now.toZonedDateTimeISO(TIME_ZONE).toPlainDate().toString()}::date)), p.id limit 1`;
    return p === undefined ? undefined : { id: p.id, startsOn: Temporal.PlainDate.from(p.starts_on) };
  };

  const memberName = (id: string): string => roster.members.find((m) => sid(m.key) === id)?.displayName ?? '';
  const providerName = (id: string): string => nameOfStaff.get(id) ?? '';
  const midnight = (d: Temporal.PlainDate): Temporal.Instant =>
    d.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: '00:00' }).toInstant();

  // 1. one live couple, so couple notices have a target that opens: member0 and an active member with the same trainer
  //    (the database requires it, D224). The link is checked at commit, so the couple and both members' pointers go in
  //    one transaction.
  const partner = members.find((m) => m.trainerKey === member0.trainerKey);
  let coupleId: string | null = null;
  if (partner) {
    const id = sid('couple:notices');
    const [a, b] = [sid(member0.key), sid(partner.key)].sort() as [string, string];
    const mine = await owner`select 1 from app.couples where id = ${id}`;
    if (mine.length > 0) coupleId = id;
    else {
      const taken = await owner`select 1 from app.member_records where id in ${owner([a, b])} and couple_id is not null`;
      if (taken.length === 0) {
        try {
          await owner.begin(async (tx) => {
            await tx`
              insert into app.couples (id, organization_id, branch_id, member_a, member_b, linked_by_staff_id)
              values (${id}, ${orgId}, ${branchId}, ${a}, ${b}, ${sid(consultant.key)})`;
            await tx`update app.member_records set couple_id = ${id} where id in ${tx([a, b])}`;
          });
          coupleId = id;
          bump('couples');
        } catch {
          coupleId = null; // e.g. no current trainer assignment: couple notices are left out
        }
      }
    }
  }

  // 2. credit requests (decided by the manager): the targets of the manager's and the trainer's credit notices
  const trainerSessions = await apptsOf('provider_staff_id', sid(trainer.key), 'trainer_session');
  const deciderId = manager?.id ?? (viceManager ? sid(viceManager.key) : null);
  type Req = { key: string; kind: 'free_workout' | 'no_charge_cancel'; by: SeedStaff; state: 'open' | 'approved' | 'rejected'; member?: SeedMember | undefined; appt?: Appt | undefined };
  const reqs: Req[] = [
    { key: 'cr:free:1', kind: 'free_workout', by: trainer, state: 'open', member: members[1] },
    { key: 'cr:free:2', kind: 'free_workout', by: receptionist, state: 'open', member: members[2] },
    { key: 'cr:free:3', kind: 'free_workout', by: consultant, state: 'open', member: members[3] },
    { key: 'cr:free:4', kind: 'free_workout', by: trainer, state: 'open', member: members[4] },
    { key: 'cr:free:rejected', kind: 'free_workout', by: trainer, state: 'rejected', member: members[5] },
    { key: 'cr:nc:1', kind: 'no_charge_cancel', by: trainer, state: 'open' },
    { key: 'cr:nc:2', kind: 'no_charge_cancel', by: trainer, state: 'open' },
    { key: 'cr:nc:3', kind: 'no_charge_cancel', by: trainer, state: 'open' },
    { key: 'cr:nc:approved', kind: 'no_charge_cancel', by: trainer, state: 'approved' },
  ];

  // The sessions of the no-charge requests: the state the real cancel flow leaves (booking/cancel.ts). Each request has its
  // own session of the trainer, cancelled keeping the credit (cancel_return_credit = false), with one `consume` ledger entry
  // that nothing reversed and the package it came from still holding it (used > 0), so approving can return it. A session
  // that already exists is left alone. The approved request's session is in the state after its approval: the return entry
  // is written and the package is back where it was.
  type Instant = Temporal.Instant;
  const at = (day: number, time: string): Instant => {
    const date = now.toZonedDateTimeISO(TIME_ZONE).toPlainDate().subtract({ days: day });
    const local = date.toZonedDateTime({ timeZone: TIME_ZONE, plainTime: time }).toInstant();
    const latest = now.subtract({ minutes: 5 });
    return Temporal.Instant.compare(local, latest) > 0 ? latest : local;
  };
  const seedAccountId = seedId(SEED_ACCOUNT_KEY);
  const operation = operationLoader(owner, target, seedAccountId);
  const [trainerProfile] = await owner<{ id: string }[]>`
    select id::text as id from app.provider_profiles where staff_id = ${sid(trainer.key)} and branch_id = ${branchId}`;
  const [sessionType] = await owner<{ id: string }[]>`
    select id::text as id from app.appointment_types where branch_id = ${branchId} and kind = 'trainer_session' and enabled order by id limit 1`;
  const windows = trainerProfile
    ? await owner<{ id: string; period_id: string; starts_at: Date }[]>`
        select w.id::text as id, w.period_id::text as period_id, w.starts_at
          from app.published_availability_windows w join app.availability_periods p on p.id = w.period_id
         where p.provider_profile_id = ${trainerProfile.id} and w.starts_at < ${now.toString()}::timestamptz - interval '1 day'
           and w.ends_at - w.starts_at >= interval '1 hour'
         order by w.starts_at desc, w.id limit 40`
    : [];
  const candidates = roster.members.filter((m) => m.active && !m.signIn && m !== member0 && m !== partner);
  const spare =
    candidates.length === 0
      ? []
      : await owner<{ package_id: string; member_id: string }[]>`
          select distinct on (p.member_id) p.id::text as package_id, p.member_id::text as member_id
            from app.workout_packages p
           where p.branch_id = ${branchId} and p.kind = 'personal' and p.used < p.count
             and p.member_id in ${owner(candidates.map((m) => sid(m.key)))}
           order by p.member_id, p.purchased_at, p.id`;
  const spareByMember = new Map(spare.map((x) => [x.member_id, x.package_id]));
  const ncMembers = candidates.filter((m) => spareByMember.has(sid(m.key)));
  const reqId = new Map<string, string>();

  const reqAt = (r: Req, i: number): Instant => at(r.state === 'open' ? 1 + i : 1, '09:30');
  // Reasons and notes are typed by staff and shown as written (S11, D519), so the demo has both languages: a Hebrew reason
  // and an English one, an English note and a Hebrew one. A hand check then sees each in both app languages.
  const insertRequest = async (tx: postgres.Sql | postgres.TransactionSql, r: Req, member: string, apptId: string | null, created: string) => {
    const decided = r.state !== 'open';
    return tx`
      insert into app.credit_requests
        (id, organization_id, branch_id, kind, member_id, workout_kind, appointment_id, requested_by_staff_id, requested_role,
         reason, state, decided_by_staff_id, decided_role, decision_note, decided_at, created_at, updated_at)
      values (${sid(r.key)}, ${orgId}, ${branchId}, ${r.kind}, ${member}, ${r.kind === 'free_workout' ? 'personal' : null},
              ${apptId}, ${sid(r.by.key)}, ${r.by.role},
              ${r.kind === 'free_workout' ? 'חידוש מנוי - אימון מתנה מוצע' : 'Cancelled at short notice'},
              ${r.state}, ${decided ? deciderId : null}, ${decided ? ROLE.manager : null},
              ${decided ? (r.state === 'approved' ? 'Approved' : 'לא בתקופה זו') : null},
              ${decided ? created : null}::timestamptz, ${created}::timestamptz, ${created}::timestamptz)
      on conflict (id) do nothing`;
  };

  if (deciderId !== null) {
    // free-workout requests (approving one grants a sale and a package; nothing else is needed)
    for (const [i, r] of reqs.entries()) {
      if (r.kind !== 'free_workout' || !r.member) continue;
      reqId.set(r.key, sid(r.key));
      bump('credit_requests', (await insertRequest(owner, r, sid(r.member.key), null, reqAt(r, i).toString())).count);
    }
    // no-charge requests, each with its own cancelled session
    if (trainerProfile && sessionType) {
      for (const [k, r] of reqs.filter((x) => x.kind === 'no_charge_cancel').entries()) {
        const win = windows[k + 4]; // later windows than the sessions other notices point at
        const m = ncMembers[k + 3]; // members the other notices do not name
        if (!win || !m) continue;
        const memberId = sid(m.key);
        const apptId = sid(`nc-session:${r.key}`);
        const startsAt = Temporal.Instant.fromEpochMilliseconds(win.starts_at.getTime());
        const created = reqAt(r, k).toString();
        const approved = r.state === 'approved';
        await owner.begin(async (tx) => {
          const [have] = await tx<{ member_id: string }[]>`select member_id::text as member_id from app.appointments where id = ${apptId}`;
          const [old] = await tx<{ state: string; appointment_id: string | null }[]>`
            select state, appointment_id::text as appointment_id from app.credit_requests where id = ${sid(r.key)}`;
          let sessionMember = memberId;
          if (have !== undefined) sessionMember = have.member_id;
          else {
            const packageId = spareByMember.get(memberId)!;
            await tx`
              insert into app.appointments
                (id, organization_id, branch_id, member_id, provider_staff_id, provider_profile_id, appointment_type_id, kind,
                 starts_at, ends_at, availability_period_id, availability_window_id, type_name_he_snapshot,
                 type_name_en_snapshot, color_snapshot, duration_minutes, created_by_account_id, created_by_staff_id,
                 created_by_role, status, cancelled_at, cancel_reason, cancel_return_credit)
              select ${apptId}::uuid, ${orgId}::uuid, ${branchId}::uuid, ${memberId}::uuid, ${sid(trainer.key)}::uuid,
                     ${trainerProfile.id}::uuid, t.id, t.kind, ${startsAt.toString()}::timestamptz,
                     ${startsAt.add({ minutes: 60 }).toString()}::timestamptz, ${win.period_id}::uuid, ${win.id}::uuid,
                     t.name_he, t.name_en, t.color, 60, ${seedAccountId}::uuid, ${sid(trainer.key)}::uuid, ${ROLE.trainer}::text,
                     'cancelled', ${startsAt.subtract({ hours: 3 }).toString()}::timestamptz, 'המתאמן חולה', false
                from app.appointment_types t where t.id = ${sessionType.id}::uuid`;
            // an approved request's session is already back to its package, so the package is not touched for it
            if (!approved) {
              const bumped = await tx`update app.workout_packages set used = used + 1 where id = ${packageId}::uuid and used < count returning id`;
              if (bumped.length === 0) throw new Error('SEED_NO_CREDIT');
            }
            await tx`
              insert into app.credit_ledger
                (id, organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reason, actor_user_id,
                 actor_staff_id, actor_role, actor_session_id, operation_id)
              values (${sid(`nc-session:${r.key}:consume`)}, ${orgId}, ${branchId}, ${memberId}, ${packageId}, ${apptId}, 'consume', -1,
                      'booking', ${seedAccountId}, ${sid(trainer.key)}, ${ROLE.trainer}, null, ${await operation()})`;
          }
          // the request: an earlier run pointed it at a confirmed session; an open one is re-pointed, a closed one (immutable) is replaced
          if (old !== undefined && old.appointment_id !== apptId) {
            if (old.state === 'open') {
              await tx`update app.credit_requests set appointment_id = ${apptId}, member_id = ${sessionMember} where id = ${sid(r.key)}`;
            } else {
              await tx`alter table app.credit_requests disable trigger credit_requests_no_delete`;
              await tx`delete from app.credit_requests where id = ${sid(r.key)}`;
              await tx`alter table app.credit_requests enable trigger credit_requests_no_delete`;
            }
          }
          bump('credit_requests', (await insertRequest(tx, r, sessionMember, apptId, created)).count);
          if (approved) {
            const [consume] = await tx<{ id: string; package_id: string }[]>`
              select id::text as id, package_id::text as package_id from app.credit_ledger
               where appointment_id = ${apptId} and entry_kind = 'consume'`;
            const [done] = await tx`select 1 from app.credit_ledger where appointment_id = ${apptId} and entry_kind = 'return'`;
            if (consume && done === undefined) {
              await tx`
                insert into app.credit_ledger
                  (organization_id, branch_id, member_id, package_id, appointment_id, entry_kind, delta, reverses_entry_id,
                   credit_request_id, reason, actor_user_id, actor_staff_id, actor_role, actor_session_id, operation_id)
                values (${orgId}, ${branchId}, ${sessionMember}, ${consume.package_id}, ${apptId}, 'return', 1, ${consume.id},
                        ${sid(r.key)}, 'no_charge_return', ${seedAccountId}, ${deciderId}, ${ROLE.manager}, null, ${await operation()})`;
            }
          }
        });
        const [row] = await owner<{ member_id: string; starts_at: Date }[]>`
          select member_id::text as member_id, starts_at from app.appointments where id = ${apptId}`;
        if (row) {
          r.appt = {
            id: apptId,
            kind: 'trainer_session',
            startsAt: Temporal.Instant.fromEpochMilliseconds(row.starts_at.getTime()),
            memberId: row.member_id,
            providerId: sid(trainer.key),
          };
        }
        reqId.set(r.key, sid(r.key));
      }
    }
  }

  // 3. the notices
  const notices: Notice[] = [];
  const add = (n: Omit<Notice, 'read'> & { read?: boolean }) => notices.push({ read: false, ...n });
  const iso = (i: Instant): string => i.toString();

  // member (the signed-in member): every member-facing kind
  const m0 = await apptsOf('member_id', sid(member0.key));
  const m0Trainer = m0.filter((a) => a.kind === 'trainer_session');
  const m0Consult = m0.filter((a) => a.kind === 'consultant_meeting');
  const A = (i: number): Appt | undefined => pick(m0Trainer, i) ?? pick(m0, i);
  const mTo: Recipient = { member: member0.key };
  const apptTarget = (a: Appt) => ({ kind: 'appointment', id: a.id });
  const memberDay = [0, 0, 1, 1, 2, 3, 3, 4, 5, 6, 7, 8, 9, 10];
  let mi = 0;
  const nextDay = (): { day: number; time: string } => {
    const day = memberDay[mi % memberDay.length]!;
    const time = ['08:15', '17:40', '11:05', '20:30'][mi % 4]!;
    mi++;
    return { day, time };
  };
  const mAdd = (key: string, template: TemplateKey, args: Record<string, unknown>, category: Category, tgt: { kind: string; id: string } | undefined, read?: boolean) => {
    if (!tgt) return;
    add({ key: `m0:${key}`, to: mTo, template, args, category, target: tgt, ...nextDay(), ...(read === undefined ? { read: mi % 3 === 0 } : { read }) });
  };
  const a0 = A(0);
  const a1 = A(1);
  const a2 = A(2);
  const a3 = A(3);
  const a4 = A(4);
  if (a0) {
    const args: TemplateArgs['appointment_booked_by_staff'] = { appointment_kind: a0.kind as never, provider_name: providerName(a0.providerId), starts_at: a0.startsAt };
    mAdd('booked', 'appointment_booked_by_staff', args, 'appointment', apptTarget(a0));
    const rem: TemplateArgs['reminder_24h'] = { appointment_kind: a0.kind as never, counterpart_name: providerName(a0.providerId), starts_at: a0.startsAt };
    mAdd('reminder24', 'reminder_24h', rem, 'appointment', apptTarget(a0));
    mAdd('reminder2', 'reminder_2h', rem, 'appointment', apptTarget(a0));
    mAdd('credit1', 'credit_low_1', { usable: 1 }, 'credit', apptTarget(a0));
  }
  if (a1) {
    const args: TemplateArgs['appointment_moved'] = { appointment_kind: a1.kind as never, provider_name: providerName(a1.providerId), from: a1.startsAt.subtract({ hours: 24 }), to: a1.startsAt };
    mAdd('moved', 'appointment_moved', args, 'appointment', apptTarget(a1));
    mAdd('credit0', 'credit_low_0', { usable: 0 }, 'credit', apptTarget(a1));
  }
  if (a2) {
    const args: TemplateArgs['appointment_duration_changed'] = { appointment_kind: a2.kind as never, provider_name: providerName(a2.providerId), starts_at: a2.startsAt, duration_minutes: 45 };
    mAdd('duration', 'appointment_duration_changed', args, 'appointment', apptTarget(a2));
  }
  if (a3) {
    const args: TemplateArgs['appointment_cancelled'] = { appointment_kind: a3.kind as never, provider_name: providerName(a3.providerId), starts_at: a3.startsAt, credit_outcome: 'returned' };
    mAdd('cancelled', 'appointment_cancelled', args, 'appointment', apptTarget(a3));
  }
  const trainerPeriod = await periodOf(sid(trainer.key));
  if (trainerPeriod) {
    const args: TemplateArgs['slots_published_trainer'] = { trainer_name: trainer.displayName, period_start: midnight(trainerPeriod.startsOn) };
    mAdd('slots', 'slots_published_trainer', args, 'availability', { kind: 'period', id: trainerPeriod.id });
  }
  const consultMeeting = m0Consult[0] ?? a4;
  if (consultMeeting) mAdd('counselling', 'counselling_low', { usable: 1 }, 'credit', apptTarget(consultMeeting));
  if (a4 && partner) {
    const args: TemplateArgs['couples_booked_by_partner'] = { partner_name: partner.displayName, starts_at: a4.startsAt };
    mAdd('partner', 'couples_booked_by_partner', args, 'appointment', apptTarget(a4));
    mAdd('couples-low', 'couples_workouts_low', { usable: 1 }, 'credit', apptTarget(a4));
  }
  if (coupleId && partner) {
    const args: TemplateArgs['couple_linked'] = { partner_name: partner.displayName };
    mAdd('linked', 'couple_linked', args, 'couple', { kind: 'couple', id: coupleId });
  }

  // trainer (the signed-in trainer)
  const tTo: Recipient = { staff: trainer.key };
  const P = (i: number) => pick(trainerSessions, i);
  const tAdd = (key: string, template: TemplateKey, args: Record<string, unknown>, category: Category, tgt: { kind: string; id: string } | undefined, day: number, time: string, read = false) => {
    if (tgt) add({ key: `t0:${key}`, to: tTo, template, args, category, target: tgt, day, time, read });
  };
  const p0 = P(0);
  const p1 = P(1);
  const p2 = P(2);
  if (p0) {
    const mn = memberName(p0.memberId);
    tAdd('selfbooked', 'trainee_self_booked', { member_name: mn, starts_at: p0.startsAt } satisfies TemplateArgs['trainee_self_booked'], 'appointment', apptTarget(p0), 0, '09:10');
    const rem: TemplateArgs['reminder_24h'] = { appointment_kind: 'trainer_session', counterpart_name: mn, starts_at: p0.startsAt };
    tAdd('reminder24', 'reminder_24h', rem, 'appointment', apptTarget(p0), 1, '07:00', true);
    tAdd('reminder2', 'reminder_2h', rem, 'appointment', apptTarget(p0), 0, '07:30');
  }
  if (p1) {
    const args: TemplateArgs['appointment_handed_over_to_you'] = { member_name: memberName(p1.memberId), other_trainer_name: trainer2.displayName, starts_at: p1.startsAt };
    tAdd('handover-to', 'appointment_handed_over_to_you', args, 'appointment', apptTarget(p1), 1, '12:20');
  }
  if (p2) {
    const args: TemplateArgs['appointment_handed_over_from_you'] = { member_name: memberName(p2.memberId), other_trainer_name: trainer2.displayName, other_trainer_form: formOf(trainer2), starts_at: p2.startsAt };
    tAdd('handover-from', 'appointment_handed_over_from_you', args, 'appointment', apptTarget(p2), 2, '15:45', true);
  }
  if (trainerPeriod) {
    const start = midnight(trainerPeriod.startsOn);
    const locks = trainerPeriod.startsOn.subtract({ days: 2 }).toZonedDateTime({ timeZone: TIME_ZONE, plainTime: '12:00' }).toInstant();
    tAdd('lock', 'provider_lock_reminder', { period_start: start, locks_at: locks } satisfies TemplateArgs['provider_lock_reminder'], 'availability', { kind: 'period', id: trainerPeriod.id }, 3, '18:00');
  }
  const standingId = sid('standing:notices'); // no series row: the app has no screen for this target
  const p3 = P(3);
  if (p3) {
    tAdd('skipped', 'standing_occurrence_skipped', { member_name: memberName(p3.memberId), starts_at: p3.startsAt, reason: 'NO_CREDIT' } satisfies TemplateArgs['standing_occurrence_skipped'], 'standing', { kind: 'standing_series', id: standingId }, 4, '10:00');
    tAdd('outside', 'standing_occurrence_outside_hours', { member_name: memberName(p3.memberId), starts_at: p3.startsAt } satisfies TemplateArgs['standing_occurrence_outside_hours'], 'standing', { kind: 'standing_series', id: standingId }, 5, '10:05', true);
  }
  if (members[6]) {
    tAdd('assigned', 'trainee_assigned_to_you', { member_name: members[6].displayName } satisfies TemplateArgs['trainee_assigned_to_you'], 'assignment', { kind: 'member', id: sid(members[6].key) }, 2, '09:00');
  }
  if (members[7]) {
    tAdd('reassigned', 'trainee_reassigned_from_you', { member_name: members[7].displayName, new_trainer_name: trainer2.displayName } satisfies TemplateArgs['trainee_reassigned_from_you'], 'assignment', { kind: 'member', id: sid(members[7].key) }, 3, '09:00', true);
  }
  const rejected = reqId.get('cr:free:rejected');
  const approved = reqId.get('cr:nc:approved');
  if (rejected && members[5]) {
    tAdd('rejected', 'credit_request_rejected', { member_name: members[5].displayName, request_kind: 'free_workout', note: 'לא בתקופה זו' } satisfies TemplateArgs['credit_request_rejected'], 'credit', { kind: 'credit_request', id: rejected }, 1, '09:40');
  }
  const approvedAppt = reqs.find((r) => r.key === 'cr:nc:approved')?.appt;
  if (approved && approvedAppt) {
    tAdd('approved', 'credit_request_approved', { member_name: memberName(approvedAppt.memberId), request_kind: 'no_charge_cancel', note: 'Approved' } satisfies TemplateArgs['credit_request_approved'], 'credit', { kind: 'credit_request', id: approved }, 1, '09:45', true);
  }

  // consultant
  const cTo: Recipient = { staff: consultant.key };
  const cAdd = (key: string, template: TemplateKey, args: Record<string, unknown>, category: Category, tgt: { kind: string; id: string } | undefined, day: number, time: string, read = false) => {
    if (tgt) add({ key: `c0:${key}`, to: cTo, template, args, category, target: tgt, day, time, read });
  };
  const meetings = await apptsOf('provider_staff_id', sid(consultant.key), 'consultant_meeting');
  const cm = pick(meetings, 0);
  if (cm) {
    const rem: TemplateArgs['reminder_24h'] = { appointment_kind: 'consultant_meeting', counterpart_name: memberName(cm.memberId), starts_at: cm.startsAt };
    cAdd('reminder24', 'reminder_24h', rem, 'appointment', apptTarget(cm), 0, '08:00');
    cAdd('reminder2', 'reminder_2h', rem, 'appointment', apptTarget(cm), 1, '08:00', true);
  }
  if (members[8]) cAdd('assigned', 'counselling_member_assigned_to_you', { member_name: members[8].displayName } satisfies TemplateArgs['counselling_member_assigned_to_you'], 'assignment', { kind: 'member', id: sid(members[8].key) }, 1, '13:00');
  if (members[9]) cAdd('reassigned', 'counselling_member_reassigned_from_you', { member_name: members[9].displayName } satisfies TemplateArgs['counselling_member_reassigned_from_you'], 'assignment', { kind: 'member', id: sid(members[9].key) }, 2, '13:00', true);
  if (coupleId && partner) cAdd('done', 'couple_link_done', { member_a_name: member0.displayName, member_b_name: partner.displayName } satisfies TemplateArgs['couple_link_done'], 'couple', { kind: 'couple', id: coupleId }, 3, '14:00');

  // receptionist
  const rTo: Recipient = { staff: receptionist.key };
  const rAdd = (key: string, template: TemplateKey, args: Record<string, unknown>, category: Category, tgt: { kind: string; id: string } | undefined, day: number, time: string, read = false) => {
    if (tgt) add({ key: `r0:${key}`, to: rTo, template, args, category, target: tgt, day, time, read });
  };
  const consultantPeriod = await periodOf(sid(consultant.key));
  if (consultantPeriod) {
    rAdd('slots', 'slots_published_consultant', { consultant_name: consultant.displayName, period_start: midnight(consultantPeriod.startsOn) } satisfies TemplateArgs['slots_published_consultant'], 'availability', { kind: 'period', id: consultantPeriod.id }, 1, '12:05');
  }
  const tours = await owner<{ id: string; starts_at: Date }[]>`
    select id::text as id, starts_at from app.tours where branch_id = ${branchId} and guest_erased_at is null
     order by (giver_staff_id = ${sid(receptionist.key)}) desc, starts_at, id limit 12`; // own tours first: the sign-in receptionist may still be invited (no tours), and receptionists see every tour
  const tour = (i: number) => {
    const t = pick(
      tours.map((x) => ({ id: x.id, startsAt: Temporal.Instant.fromEpochMilliseconds(x.starts_at.getTime()) })),
      i,
    );
    return t;
  };
  const actor = viceManager?.displayName ?? receptionist2?.displayName ?? manager?.display_name ?? '';
  const t0 = tour(0);
  const t1 = tour(1);
  const t2 = tour(2);
  const t3 = tour(3);
  if (t0) rAdd('tour-booked', 'tour_booked_for_you', { actor_name: actor, starts_at: t0.startsAt } satisfies TemplateArgs['tour_booked_for_you'], 'appointment', { kind: 'tour', id: t0.id }, 0, '10:15');
  if (t1) rAdd('tour-moved', 'tour_moved_for_you', { actor_name: actor, from: t1.startsAt.subtract({ hours: 24 }), to: t1.startsAt } satisfies TemplateArgs['tour_moved_for_you'], 'appointment', { kind: 'tour', id: t1.id }, 1, '10:15', true);
  if (t2) rAdd('tour-cancelled', 'tour_cancelled_for_you', { actor_name: actor, starts_at: t2.startsAt } satisfies TemplateArgs['tour_cancelled_for_you'], 'appointment', { kind: 'tour', id: t2.id }, 2, '10:15');
  if (t3) rAdd('tour-taken', 'tour_taken_from_you', { actor_name: actor, starts_at: t3.startsAt } satisfies TemplateArgs['tour_taken_from_you'], 'appointment', { kind: 'tour', id: t3.id }, 3, '10:15', true);

  // the manager: every request waiting for a decision, over the last days, some already read
  if (manager) {
    const mgrDays: [number, string, boolean][] = [
      [0, '10:20', false],
      [0, '08:05', false],
      [1, '16:40', true],
      [1, '09:10', false],
      [2, '14:30', true],
      [3, '11:00', false],
      [5, '09:00', true],
    ];
    const open = reqs.filter((r) => r.state === 'open');
    open.forEach((r, i) => {
      const id = reqId.get(r.key);
      const [day, time, read] = mgrDays[i % mgrDays.length]!;
      if (!id) return;
      const requester = r.by.displayName;
      if (r.kind === 'free_workout') {
        const m = r.member!;
        add({ key: `mgr:${r.key}`, to: { staff: '#manager' }, template: 'credit_request_free_workout', args: { member_name: m.displayName, requester_name: requester } satisfies TemplateArgs['credit_request_free_workout'], category: 'credit', target: { kind: 'credit_request', id }, day, time, read });
      } else if (r.appt) {
        add({ key: `mgr:${r.key}`, to: { staff: '#manager' }, template: 'credit_request_no_charge', args: { member_name: memberName(r.appt.memberId), requester_name: requester, starts_at: r.appt.startsAt } satisfies TemplateArgs['credit_request_no_charge'], category: 'credit', target: { kind: 'credit_request', id }, day, time, read });
      }
    });
  }

  const recipientId = (to: Recipient): { staff: string | null; member: string | null } => {
    if ('member' in to) return { staff: null, member: sid(to.member) };
    return { staff: to.staff === '#manager' ? (manager?.id ?? null) : sid(to.staff), member: null };
  };

  const ids: string[] = [];
  await owner.begin(async (tx) => {
    for (const n of notices) {
      const who = recipientId(n.to);
      if (who.staff === null && who.member === null) continue;
      const id = sid(`notice:${n.key}`);
      const eventId = sid(`notice:${n.key}:event`);
      ids.push(id);
      const created = at(n.day, n.time).toString();
      await tx`
        insert into app.outbox_events
          (id, organization_id, branch_id, aggregate_kind, aggregate_id, aggregate_version, event_kind, payload_version, payload,
           dedup_key, occurred_at, available_at, state, attempts, processed_at, created_at)
        values (${eventId}, ${orgId}, ${branchId}, ${n.target.kind}, ${n.target.id}, 1, ${SEED_NOTICE_TEMPLATES}, 1, '{}'::jsonb,
                ${'local-seed:' + id}, ${created}::timestamptz, ${created}::timestamptz, 'processed', 1, ${created}::timestamptz,
                ${created}::timestamptz)
        on conflict (id) do nothing`;
      const r = await tx`
        insert into app.notification_inbox
          (id, organization_id, branch_id, recipient_member_id, recipient_staff_id, source_event_id, kind, template_key,
           template_args, target_kind, target_id, not_before, read_at, created_at)
        values (${id}, ${orgId}, ${branchId}, ${who.member}, ${who.staff}, ${eventId}, ${n.category}, ${n.template},
                ${JSON.stringify(n.args)}::text::jsonb, ${n.target.kind}, ${n.target.id}, ${created}::timestamptz,
                ${n.read ? new Date(Date.parse(created) + 20 * 60_000).toISOString() : null}::timestamptz, ${created}::timestamptz)
        on conflict (id) do nothing`;
      bump('notices', r.count);
      // an earlier run named another session in these two; the text follows the request's session now
      if (n.template === 'credit_request_no_charge' || n.template === 'credit_request_approved') {
        await tx`update app.notification_inbox set template_args = ${JSON.stringify(n.args)}::text::jsonb where id = ${id}`;
      }
    }
    if (ids.length === 0) return;
    // A final delivery state for the devices the recipients have now: the push planner skips a row that has an attempt.
    await tx`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no, state, created_at)
      select n.id, d.id, d.account_id, 1, 'suppressed', n.created_at
        from app.notification_inbox n
        join app.staff_members s on s.id = n.recipient_staff_id
        join app.device_push_tokens d on d.account_id = s.account_id and d.state = 'active'
       where n.id in ${tx(ids)}
      on conflict do nothing`;
    await tx`
      insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no, state, created_at)
      select n.id, d.id, d.account_id, 1, 'suppressed', n.created_at
        from app.notification_inbox n
        join lateral (select x.account_id from app.member_auth_bindings x
                       where x.member_id = n.recipient_member_id and x.revoked_at is null
                       order by x.bound_at desc limit 1) b on true
        join app.device_push_tokens d on d.account_id = b.account_id and d.state = 'active'
       where n.id in ${tx(ids)}
      on conflict do nothing`;
  });
  return report;
}
