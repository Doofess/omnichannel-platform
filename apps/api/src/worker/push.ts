import { PROVIDER_KIND, ROLE, nextRetryAt, render, type Form, type TemplateKey } from '@omni/booking-domain';
import { sql } from 'drizzle-orm';
import { Temporal } from 'temporal-polyfill';
import type { Tx } from '../db/client.js';
import type { PushMessage, PushTransport } from '../notify/expo.js';
import { decryptToken } from '../notify/token-crypto.js';
import { withWorker, type WorkerClock, type WorkerDb } from './db.js';
import { noticeSubjectMemberId, otherParticipantId, resolveRecipient, staffMayHear } from './recipients.js';
import { lockAndLoadAppointment } from './reminders.js';

// Push dispatch (plan 4, Task 6; §2.5, X2, X3, X5, X7, X8, X9). Three steps per pass:
//   plan   - one `pending` attempt per usable device of every visible inbox row that has none yet;
//   claim  - due attempts get a 60 s lease (`leased`, `lease_owner` = this run) in one short transaction;
//   send   - per attempt: recheck everything in a transaction, send OUTSIDE any transaction, then record the result in a
//            new transaction fenced on `state = 'leased' and lease_owner = runId`. A run whose lease was reclaimed writes
//            nothing (0 rows) and counts the attempt as `stale`.
// Planning filters in SQL, before its LIMIT, to rows whose recipient currently has a usable account and an active granted
// device, so rows nobody can receive never fill the batch; resolveRecipient stays the authoritative check afterwards.
// Notification text is rendered in memory and never stored or logged; tokens are decrypted in memory only. Nothing in this
// module logs, and no error text carries a token.

export type DispatchResult = {
  planned: number;
  accepted: number;
  suppressed: number;
  retried: number;
  failed: number;
  invalid: number;
  stale: number;
};

const LEASE_SECONDS = 60;
// A pass starts no new send within this margin of its lease deadline (a send takes at most 10 s, see notify/expo.ts); the
// attempts it did not reach are released to `pending` so the next pass takes them.
const LEASE_MARGIN_SECONDS = 15;
const EXPIRY_HOURS = 24;
const SCAN_HOURS = 7 * 24; // planning looks at rows that became visible within a week, so device-less rows cannot starve it
const RECEIPT_MIN_AGE_MINUTES = 15;
const RECEIPT_MAX_AGE_HOURS = 48;
const DEFAULT_LIMIT = 50;
const RECEIPT_BATCH = 1000;
const REMINDER_KEYS = new Set<string>(['reminder_24h', 'reminder_2h']);
const TS = sql.raw(`'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'`);

type Opts = { branchId?: string | undefined; limit?: number | undefined };
const scopeOf = (branchId: string | undefined) => (branchId === undefined ? sql`` : sql`and n.branch_id = ${branchId}::uuid`);
const safeCode = (code: string): string => (/^[A-Za-z0-9_.-]{1,64}$/.test(code) ? code : 'ticket_error');

/**
 * S03 part 2 (#186): false when the token is gone, or when its account was signed out of the branch and the token's own
 * session has not proved a code since (a token with no session counts as signed out at a branch with a sign-out marker).
 */
async function tokenSignedIn(tx: Tx, deviceId: string, branchId: string): Promise<boolean> {
  const rows = await tx.execute<{ ok: boolean }>(sql`select app.push_token_branch_signed_in(${deviceId}::uuid, ${branchId}::uuid) as ok`);
  return rows[0]!.ok;
}

// ------------------------------------------------------------------------------------------------------------ plan

async function plan(db: WorkerDb, clock: WorkerClock, branchId: string | undefined, limit: number): Promise<number> {
  return withWorker(db, async (tx) => {
    const now = await clock(tx);
    const rows = await tx.execute<{ id: string; branch_id: string; member_id: string | null; staff_id: string | null }>(sql`
      select n.id::text as id, n.branch_id::text as branch_id, n.recipient_member_id::text as member_id,
             n.recipient_staff_id::text as staff_id
      from app.notification_inbox n
      where n.visibility_state = 'visible'
        and n.not_before <= ${now.toString()}::timestamptz
        and n.not_before > ${now.subtract({ hours: SCAN_HOURS }).toString()}::timestamptz
        and not exists (select 1 from app.push_attempts a where a.notification_id = n.id)
        and (
          (n.recipient_member_id is not null and exists (
            select 1
            from (select x.account_id from app.member_auth_bindings x
                  where x.member_id = n.recipient_member_id and x.revoked_at is null order by x.bound_at desc limit 1) b
            join app.app_accounts ac on ac.id = b.account_id and ac.access_state = 'enabled'
            join app.device_push_tokens d on d.account_id = ac.id and d.state = 'active' and d.permission_state = 'granted'
              and app.push_token_branch_signed_in(d.id, n.branch_id)))
          or (n.recipient_staff_id is not null and exists (
            select 1
            from app.staff_members s
            join app.app_accounts ac on ac.id = s.account_id and ac.access_state = 'enabled'
            join app.device_push_tokens d on d.account_id = ac.id and d.state = 'active' and d.permission_state = 'granted'
              and app.push_token_branch_signed_in(d.id, n.branch_id)
            where s.id = n.recipient_staff_id and s.state = 'active'
              and not exists (select 1 from app.staff_branch_access_off o where o.staff_id = s.id and o.branch_id = n.branch_id)
              and exists (select 1 from app.staff_role_grants g
                          where g.staff_id = s.id and g.branch_id = n.branch_id and g.revoked_at is null))))
        ${scopeOf(branchId)}
      order by n.not_before, n.id
      limit ${limit}`);
    let planned = 0;
    for (const row of rows) {
      const who = row.member_id !== null ? { memberId: row.member_id } : row.staff_id !== null ? { staffId: row.staff_id } : null;
      if (who === null) continue;
      const recipient = await resolveRecipient(tx, who, row.branch_id);
      if (recipient === null || recipient.accountId === null) continue; // X9: no usable account, no attempts; the row stays
      const inserted = await tx.execute<{ id: string }>(sql`
        insert into app.push_attempts (notification_id, device_id, recipient_account_id, attempt_no, created_at)
        select ${row.id}::uuid, d.id, d.account_id, 1, ${now.toString()}::timestamptz
        from app.device_push_tokens d
        where d.account_id = ${recipient.accountId}::uuid and d.state = 'active' and d.permission_state = 'granted'
          and app.push_token_branch_signed_in(d.id, ${row.branch_id}::uuid)
        on conflict do nothing
        returning id::text as id`);
      planned += inserted.length;
    }
    return planned;
  });
}

// ------------------------------------------------------------------------------------------------------------ claim

async function claim(
  db: WorkerDb,
  clock: WorkerClock,
  runId: string,
  branchId: string | undefined,
  limit: number,
): Promise<{ ids: string[]; leaseUntil: Temporal.Instant }> {
  return withWorker(db, async (tx) => {
    const now = await clock(tx);
    const rows = await tx.execute<{ id: string }>(sql`
      select a.id::text as id
      from app.push_attempts a
      join app.notification_inbox n on n.id = a.notification_id
      where ((a.state = 'pending' and (a.retry_after is null or a.retry_after <= ${now.toString()}::timestamptz))
             or (a.state = 'leased' and a.lease_until < ${now.toString()}::timestamptz))
        ${scopeOf(branchId)}
      order by a.created_at, a.id
      limit ${limit}
      for update of a skip locked`);
    const ids = rows.map((r) => r.id);
    const leaseUntil = now.add({ seconds: LEASE_SECONDS });
    if (ids.length === 0) return { ids, leaseUntil };
    await tx.execute(sql`
      update app.push_attempts
      set state = 'leased', lease_owner = ${runId}::uuid, lease_until = ${leaseUntil.toString()}::timestamptz
      where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`);
    return { ids, leaseUntil };
  });
}

/** Gives leased attempts this run did not reach back to `pending`: no lease, no attempt counted. Fenced on the lease owner. */
async function release(db: WorkerDb, runId: string, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await withWorker(db, (tx) =>
    tx.execute(sql`
      update app.push_attempts set state = 'pending', lease_owner = null, lease_until = null
      where id in (${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)}) and state = 'leased' and lease_owner = ${runId}::uuid`),
  );
}

// ----------------------------------------------------------------------------------------------------------- recheck

type Outcome = 'accepted' | 'suppressed' | 'retried' | 'failed' | 'invalid' | 'stale';
type Prepared = { done: Outcome } | { send: PushMessage; deviceId: string; attemptNo: number; tokenFingerprintHex: string };

/** Identity of a leased attempt and where it points; read first so every blocking lock can be taken before anything else. */
type AttemptRow = {
  attempt_no: number;
  account_id: string;
  device_id: string;
  notification_id: string;
  branch_id: string;
  member_id: string | null;
  staff_id: string | null;
  template_key: string;
  target_kind: string;
  target_id: string;
};

/** Everything that can change while a lock is awaited; read only after the locks are held. */
type StateRow = {
  template_args: Record<string, unknown> | null;
  visibility_state: string;
  inbox_created_at: string;
  source_version: number | null;
  hand_off_from: string | null;
  device_state: string;
  permission_state: string;
  device_transport: string;
  device_account_id: string;
  token_hex: string;
  token_fingerprint_hex: string;
};

/** Writes a terminal state under the fence; false when the lease is no longer this run's. */
async function finish(tx: Tx, id: string, runId: string, state: 'suppressed' | 'failed' | 'invalid', code: string): Promise<boolean> {
  const rows = await tx.execute<{ id: string }>(sql`
    update app.push_attempts
    set state = ${state}, last_error_code = ${code}, retry_after = null, lease_until = null, lease_owner = null
    where id = ${id}::uuid and state = 'leased' and lease_owner = ${runId}::uuid
    returning id::text as id`);
  return rows.length > 0;
}

const INSTANT_KEYS = new Set(['starts_at', 'from', 'to', 'period_start', 'locks_at']);
function reviveArgs(args: Record<string, unknown> | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(args ?? {})) out[k] = INSTANT_KEYS.has(k) && typeof v === 'string' ? Temporal.Instant.from(v) : v;
  return out;
}

/**
 * X13: an availability notice's audience was fixed at publication; delivery is reauthorized now. A member must still be
 * assigned to the published trainer; a staff member must be the provider or, for a consultant publication, still hold a
 * live receptionist grant in the branch.
 */
async function availabilityMayHear(
  tx: Tx,
  recipient: { kind: 'member' | 'staff'; id: string },
  branchId: string,
  periodId: string,
  at: Temporal.Instant,
): Promise<boolean> {
  const periods = await tx.execute<{ staff_id: string; provider_kind: string }>(sql`
    select p.staff_id::text as staff_id, p.provider_kind
    from app.availability_periods a join app.provider_profiles p on p.id = a.provider_profile_id
    where a.id = ${periodId}::uuid and a.branch_id = ${branchId}::uuid`);
  const period = periods[0];
  if (period === undefined) return false;
  if (recipient.kind === 'member') {
    if (period.provider_kind !== PROVIDER_KIND.trainer) return false;
    const rows = await tx.execute<{ n: number }>(sql`
      select count(*)::int as n from app.trainer_assignments a
      where a.member_id = ${recipient.id}::uuid and a.branch_id = ${branchId}::uuid and a.trainer_staff_id = ${period.staff_id}::uuid
        and a.valid_from <= ${at.toString()}::timestamptz
        and (a.valid_until is null or a.valid_until > ${at.toString()}::timestamptz)`);
    return rows[0]!.n > 0;
  }
  if (period.staff_id === recipient.id) return true;
  if (period.provider_kind !== PROVIDER_KIND.consultant) return false;
  const rows = await tx.execute<{ n: number }>(sql`
    select count(*)::int as n from app.staff_role_grants g
    where g.staff_id = ${recipient.id}::uuid and g.branch_id = ${branchId}::uuid and g.role = ${ROLE.receptionist} and g.revoked_at is null`);
  return rows[0]!.n > 0;
}

async function recheck(db: WorkerDb, clock: WorkerClock, runId: string, tokenKey: Buffer, id: string): Promise<Prepared> {
  return withWorker(db, async (tx): Promise<Prepared> => {
    const rows = await tx.execute<AttemptRow>(sql`
      select a.attempt_no::int as attempt_no, a.recipient_account_id::text as account_id, a.device_id::text as device_id,
             a.notification_id::text as notification_id, n.branch_id::text as branch_id,
             n.recipient_member_id::text as member_id, n.recipient_staff_id::text as staff_id, n.template_key,
             n.target_kind, n.target_id::text as target_id
      from app.push_attempts a
      join app.notification_inbox n on n.id = a.notification_id
      where a.id = ${id}::uuid and a.state = 'leased' and a.lease_owner = ${runId}::uuid
      for update of a`);
    const row = rows[0];
    if (row === undefined) return { done: 'stale' };
    const suppress = async (code: string): Promise<Prepared> => ({
      done: (await finish(tx, id, runId, 'suppressed', code)) ? 'suppressed' : 'stale',
    });

    // Codex T6 #1: every blocking lock first, so state read afterwards is what holds when the send goes out.
    const isReminder = REMINDER_KEYS.has(row.template_key);
    const isStaff = row.staff_id !== null;
    const appt = row.target_kind === 'appointment' && (isReminder || isStaff) ? await lockAndLoadAppointment(tx, row.target_id) : undefined;

    // Plan 5, Task 4: a lock reminder is only worth sending while its period is still a draft before its lock instant. The
    // period is taken like the publisher takes it, so a publication in flight is either seen here or waits for this recheck.
    const lockPeriod =
      row.template_key === 'provider_lock_reminder' && row.target_kind === 'period'
        ? (
            await tx.execute<{ state: string; locks_at: string }>(sql`
              select state, to_char(locks_at at time zone 'UTC', ${TS}) as locks_at from app.worker_lock_period(${row.target_id}::uuid)`)
          )[0]
        : undefined;

    const stateRows = await tx.execute<StateRow>(sql`
      select n.template_args, n.visibility_state, to_char(n.created_at at time zone 'UTC', ${TS}) as inbox_created_at,
             e.aggregate_version::int as source_version, e.payload #>> '{hand_off,from_provider_staff_id}' as hand_off_from,
             d.state as device_state, d.permission_state, d.transport as device_transport,
             d.account_id::text as device_account_id, encode(d.token_ciphertext, 'hex') as token_hex,
             encode(d.token_fingerprint, 'hex') as token_fingerprint_hex
      from app.push_attempts a
      join app.notification_inbox n on n.id = a.notification_id
      left join app.outbox_events e on e.id = n.source_event_id
      join app.device_push_tokens d on d.id = a.device_id
      where a.id = ${id}::uuid`);
    const state = stateRows[0]!;

    if (state.visibility_state !== 'visible') return suppress('withdrawn');
    // X7: the device must still be usable and still belong to the account the attempt was made for
    if (state.device_state !== 'active' || state.permission_state !== 'granted') return suppress('device_unusable');
    if (state.device_account_id !== row.account_id) return suppress('account_changed');

    const who = row.member_id !== null ? { memberId: row.member_id } : row.staff_id !== null ? { staffId: row.staff_id } : null;
    const recipient = who === null ? null : await resolveRecipient(tx, who, row.branch_id);
    if (recipient === null) return suppress('recipient_gone');
    if (recipient.accountId !== row.account_id) return suppress('account_changed'); // X9: the recipient's current account
    // S03: this token's session was signed out of the branch after planning and has not proved a code since
    if (!(await tokenSignedIn(tx, row.device_id, row.branch_id))) return suppress('branch_signed_out');

    if (row.template_key === 'provider_lock_reminder') {
      if (
        lockPeriod === undefined ||
        lockPeriod.state !== 'draft' ||
        Temporal.Instant.compare(await clock(tx), Temporal.Instant.from(lockPeriod.locks_at)) >= 0
      ) {
        return suppress('period_locked');
      }
    }

    let startsAt: Temporal.Instant | null = null;
    let subjectForm: Form | undefined;
    if (appt !== undefined) {
      if (isReminder) {
        if (appt === null || appt.status !== 'confirmed' || appt.version !== state.source_version) return suppress('obsolete');
        startsAt = appt.startsAt;
      }
      if (recipient.kind === 'staff') {
        // X8: a staff member hears about a member's appointment only as its provider or the member's current trainer
        if (appt === null) return suppress('not_authorized');
        // The notice about a hand-off is for the trainer who gave the session up: they are no longer its provider and need
        // not be the member's trainer, so it is authorized by the event itself (the recipient is the hand-off's source).
        const handedOverFromYou = row.template_key === 'appointment_handed_over_from_you' && state.hand_off_from === recipient.id;
        if (!handedOverFromYou) {
          const heard = await staffMayHear(tx, recipient.id, row.branch_id, appt, await clock(tx));
          if (heard === null) return suppress('not_authorized');
        }
        // a couples session booked by one partner speaks of that partner (their form), not of the smaller id
        const subjectId = (await noticeSubjectMemberId(tx, row.target_id)) ?? appt.memberId;
        subjectForm = (await resolveRecipient(tx, { memberId: subjectId }, row.branch_id, { includeHidden: true }))?.form;
      }
    } else if (row.target_kind === 'member' && recipient.kind === 'staff') {
      // a notice about a member (D124): third-person words about them follow the member's form (D149)
      subjectForm = (await resolveRecipient(tx, { memberId: row.target_id }, row.branch_id, { includeHidden: true }))?.form;
    } else if (row.target_kind === 'period') {
      // X13: audience as of publication, delivery reauthorized now (Codex T6 #2)
      if (!(await availabilityMayHear(tx, recipient, row.branch_id, row.target_id, await clock(tx)))) return suppress('not_authorized');
    }

    if (row.template_key === 'couples_booked_by_partner' && recipient.kind === 'member') {
      // the words about the partner who booked follow the partner's form (D149): the other participant of the session
      const otherId = await otherParticipantId(tx, row.target_id, recipient.id);
      if (otherId !== null) subjectForm = (await resolveRecipient(tx, { memberId: otherId }, row.branch_id))?.form;
    }

    // X5: the clock is read after the rechecks, immediately before the send, and decides expiry and the reminder start
    const now = await clock(tx);
    if (isReminder) {
      if (startsAt !== null && Temporal.Instant.compare(now, startsAt) >= 0) return suppress('late_at_start');
    } else if (Temporal.Instant.compare(now, Temporal.Instant.from(state.inbox_created_at).add({ hours: EXPIRY_HOURS })) > 0) {
      return suppress('expired');
    }

    let copy: { title: string; body: string };
    try {
      copy = render(
        row.template_key as TemplateKey,
        reviveArgs(state.template_args) as never,
        { language: recipient.language, form: recipient.form },
        subjectForm,
      );
    } catch {
      return { done: (await finish(tx, id, runId, 'failed', 'render_failed')) ? 'failed' : 'stale' };
    }
    // S03 part 2: a person with another usable branch sees which branch the notice is from; the label is in the recipient's
    // language and the format is fixed here, so no new text exists. The body and `data` stay as they are.
    const labels = await tx.execute<{ label: string | null }>(sql`
      select app.push_branch_label(${row.account_id}::uuid, ${row.branch_id}::uuid, ${recipient.language}) as label`);
    const label = labels[0]?.label ?? null;
    const title = label === null ? copy.title : `${label}: ${copy.title}`;
    let token: string;
    try {
      token = decryptToken(tokenKey, Buffer.from(state.token_hex, 'hex'));
    } catch {
      return { done: (await finish(tx, id, runId, 'failed', 'token_unreadable')) ? 'failed' : 'stale' };
    }
    return {
      send: {
        to: token,
        transport: state.device_transport === 'fcm' ? 'fcm' : 'expo',
        title,
        body: copy.body,
        data: { notification_id: row.notification_id, target_kind: row.target_kind, target_id: row.target_id, branch_id: row.branch_id },
      },
      deviceId: row.device_id,
      attemptNo: row.attempt_no,
      tokenFingerprintHex: state.token_fingerprint_hex,
    };
  });
}

// ------------------------------------------------------------------------------------------------------------ record

type Ticket = { status: 'ok'; id: string } | { status: 'error'; code: string };

async function record(
  db: WorkerDb,
  clock: WorkerClock,
  runId: string,
  id: string,
  deviceId: string,
  attemptNo: number,
  tokenFingerprintHex: string,
  ticket: Ticket,
): Promise<Outcome> {
  return withWorker(db, async (tx): Promise<Outcome> => {
    if (ticket.status === 'ok') {
      const rows = await tx.execute<{ id: string }>(sql`
        update app.push_attempts
        set state = 'accepted', provider_ticket = ${ticket.id}, last_error_code = null, retry_after = null,
            sent_token_fingerprint = decode(${tokenFingerprintHex}, 'hex'), lease_until = null, lease_owner = null
        where id = ${id}::uuid and state = 'leased' and lease_owner = ${runId}::uuid
        returning id::text as id`);
      return rows.length > 0 ? 'accepted' : 'stale';
    }
    const code = safeCode(ticket.code);
    if (code === 'DeviceNotRegistered') {
      if (!(await finish(tx, id, runId, 'invalid', code))) return 'stale';
      // only while the device still holds the token this attempt was sent with (Codex T6 #3)
      await tx.execute(sql`
        update app.device_push_tokens set state = 'invalid'
        where id = ${deviceId}::uuid and state = 'active' and token_fingerprint = decode(${tokenFingerprintHex}, 'hex')`);
      return 'invalid';
    }
    const retryAt = nextRetryAt('push', attemptNo, await clock(tx));
    if (retryAt === null) return (await finish(tx, id, runId, 'failed', code)) ? 'failed' : 'stale';
    const rows = await tx.execute<{ id: string }>(sql`
      update app.push_attempts
      set state = 'pending', attempt_no = ${attemptNo + 1}::int, retry_after = ${retryAt.toString()}::timestamptz,
          last_error_code = ${code}, lease_until = null, lease_owner = null
      where id = ${id}::uuid and state = 'leased' and lease_owner = ${runId}::uuid
      returning id::text as id`);
    return rows.length > 0 ? 'retried' : 'stale';
  });
}

// ----------------------------------------------------------------------------------------------------------- public

/**
 * One dispatch pass. `runId` must be a UUID (it is stored as `lease_owner`). `opts.branchId` scopes the pass to one branch
 * (tests share a database); `opts.limit` bounds how many attempts are planned and claimed (default 50). Attempts are sent
 * one at a time, each after its own recheck; a pass that runs close to its 60 s lease stops and releases the rest.
 */
export async function dispatchPush(
  db: WorkerDb,
  transport: PushTransport,
  clock: WorkerClock,
  runId: string,
  tokenKey: Buffer,
  opts: Opts = {},
): Promise<DispatchResult> {
  const limit = opts.limit ?? DEFAULT_LIMIT;
  const result: DispatchResult = { planned: 0, accepted: 0, suppressed: 0, retried: 0, failed: 0, invalid: 0, stale: 0 };
  result.planned = await plan(db, clock, opts.branchId, limit);
  const { ids, leaseUntil } = await claim(db, clock, runId, opts.branchId, limit);
  const cutoff = leaseUntil.subtract({ seconds: LEASE_MARGIN_SECONDS });
  for (const [i, id] of ids.entries()) {
    // Slow sends must not outlive the leases: stop starting new ones near the deadline and hand the rest back.
    if (i > 0 && Temporal.Instant.compare(await withWorker(db, (tx) => clock(tx)), cutoff) >= 0) {
      await release(db, runId, ids.slice(i));
      break;
    }
    const prepared = await recheck(db, clock, runId, tokenKey, id);
    if ('done' in prepared) {
      result[prepared.done] += 1;
      continue;
    }
    let ticket: Ticket;
    try {
      const [first] = await transport.send([prepared.send]); // outside any transaction
      ticket = first ?? { status: 'error', code: 'transport_error' };
    } catch {
      ticket = { status: 'error', code: 'transport_error' };
    }
    const outcome = await record(db, clock, runId, id, prepared.deviceId, prepared.attemptNo, prepared.tokenFingerprintHex, ticket);
    result[outcome] += 1;
  }
  return result;
}

/**
 * Asks Expo for the receipts of accepted attempts that are at least 15 minutes old (and at most 48 h) and records the
 * status. A `DeviceNotRegistered` receipt invalidates the attempt and the token. Receipts Expo does not have yet are left
 * for the next pass.
 */
export async function checkReceipts(
  db: WorkerDb,
  transport: PushTransport,
  clock: WorkerClock,
  opts: { branchId?: string | undefined } = {},
): Promise<{ checked: number; invalid: number }> {
  const due = await withWorker(db, async (tx) => {
    const now = await clock(tx);
    return tx.execute<{ id: string; ticket: string; device_id: string; fingerprint_hex: string | null }>(sql`
      select a.id::text as id, a.provider_ticket as ticket, a.device_id::text as device_id,
             encode(a.sent_token_fingerprint, 'hex') as fingerprint_hex
      from app.push_attempts a
      join app.notification_inbox n on n.id = a.notification_id
      join app.device_push_tokens d on d.id = a.device_id
      where a.state = 'accepted' and a.provider_receipt_status is null and a.provider_ticket is not null
        and d.transport = 'expo'
        and a.created_at <= ${now.subtract({ minutes: RECEIPT_MIN_AGE_MINUTES }).toString()}::timestamptz
        and a.created_at > ${now.subtract({ hours: RECEIPT_MAX_AGE_HOURS }).toString()}::timestamptz
        ${scopeOf(opts.branchId)}
      order by a.created_at, a.id
      limit ${RECEIPT_BATCH}`);
  });
  const out = { checked: 0, invalid: 0 };
  if (due.length === 0) return out;
  const receipts = await transport.receipts(due.map((d) => d.ticket));
  await withWorker(db, async (tx) => {
    for (const d of due) {
      const receipt = receipts[d.ticket];
      if (receipt === undefined) continue;
      if (receipt.status === 'ok') {
        const rows = await tx.execute<{ id: string }>(sql`
          update app.push_attempts set provider_receipt_status = 'ok'
          where id = ${d.id}::uuid and state = 'accepted' and provider_receipt_status is null
          returning id::text as id`);
        out.checked += rows.length;
        continue;
      }
      const code = safeCode(receipt.code);
      const dead = code === 'DeviceNotRegistered';
      const rows = await tx.execute<{ id: string }>(sql`
        update app.push_attempts
        set provider_receipt_status = ${code}, last_error_code = ${code}, state = ${dead ? 'invalid' : 'accepted'}
        where id = ${d.id}::uuid and state = 'accepted' and provider_receipt_status is null
        returning id::text as id`);
      out.checked += rows.length;
      if (dead && rows.length > 0) {
        out.invalid += 1;
        if (d.fingerprint_hex !== null) {
          // only while the device still holds the token the attempt was sent with (Codex T6 #3)
          await tx.execute(sql`
            update app.device_push_tokens set state = 'invalid'
            where id = ${d.device_id}::uuid and state = 'active' and token_fingerprint = decode(${d.fingerprint_hex}, 'hex')`);
        }
      }
    }
  });
  return out;
}
