# Notifications Implementation Plan (Plan 4)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the `outbox_events` that plan 3 records into the notices of D108–D112 and D172–D178. Plan 24 h / 2 h reminders with quiet hours. Fill each recipient's inbox, send phone push through Expo, and give members and staff the inbox and device endpoints of §5.7.

**Architecture:**
- A worker process (`apps/api/src/worker/`) runs as its own database role `app_worker`. On each pass it does four things in order:
  1. Lease due `reminder_jobs` and emit them as `reminder.due` outbox events.
  2. Lease due outbox events and run one handler per `event_kind`. A handler inserts inbox rows, plans or obsoletes reminder jobs, or inserts derived outbox events.
  3. Create and send `push_attempts` for new inbox rows.
  4. Poll Expo receipts.
- Every step is idempotent through the existing unique keys, so a crash or a second worker never creates a second inbox row.
- Reminder planning happens in the worker, from the `appointment.*` events, not in the API transaction. The schedule is computed from the event's `occurred_at`, so "offset already passed at booking" (D108) is judged at booking time even if the worker is late. The API never writes `reminder_jobs`.
- Pure rules live in `@omni/booking-domain`:
  - `notify.ts`: reminder schedule, quiet hours, drop rule, threshold crossing, retry backoff.
  - `messages.ts`: templates in he/en with masculine and feminine forms.
- Push goes through a `PushTransport` interface. `ExpoPushTransport` uses `fetch`. Tests inject a fake, so no test calls Expo.
- Inbox rows store `template_key` + `template_args`. Text is rendered at read time in the reader's current language (D173). Push text is rendered at send time.

**Tech Stack:** The plan 3 stack unchanged (Hono, drizzle-orm, postgres, zod, temporal-polyfill, Vitest 5, Supabase CLI 2.121.0). Node built-ins `fetch` and `crypto` are used; no new dependencies.

**Spec:**
- `docs/DECISIONS.md`:
  - D049, D098, D108–D112, D127, D149.
  - D172–D178 (lock-screen content, language, quiet-hours inbox hold, repeated credit alerts, Expo, desktop popups, staff reminders).
- `docs/pilot/DATA_MODEL_AND_API.md`:
  - §2.5: tables `outbox_events`, `reminder_jobs`, `notification_inbox`, `device_push_tokens`, `push_attempts`.
  - §3.1: Worker row of the actor matrix.
  - §4.5: reminder planning, quiet hours, D127, dispatch race.
  - §5.7: inbox and device endpoints.
  - §6: errors `DEVICE_BINDING_CONFLICT`, `PUSH_TOKEN_INVALID`.
- Q15 is now resolved by D172–D175. The technical remainder (retries, late expiry) is decided in Global Constraints below.

## Global Constraints

**Carried forward**
- Plan 2 and plan 3 Global Constraints still apply: synthetic data only, no secrets in Git, `/api/v1`, envelopes, migration and `SECURITY DEFINER` rules, CLI only, attribution trailer.
- Migrations are numbered after `20261019002800`.
- All local-time logic uses `Asia/Jerusalem` through `@omni/booking-domain` `time.ts`. Never `Date` arithmetic, and never "+9 h" for 07:00.

**Who is notified (D111, D112, D178)**
- **Member:** when staff book, move, change the duration of or cancel their appointment. Also every package-funded booking that brings usable workouts to 1 or to 0, once per booking (D175).
- **Trainer:** when an assigned trainee self-books. A hand-off also notifies the receiving trainer.
- **Member and provider:** both get the 24 h and 2 h reminders for the appointment (D108, D178).
- **Trainees and receptionists:** a published period notifies the trainer's trainees, or for a consultant period the receptionists (D112). The handler only; the publication job is a later plan.
- **Inactive members:** they keep receiving notices (D098). Revoked accounts, unbound members and staff without a live grant receive none.

**Reminders**
- **Schedule:** nominal due times are `start − 24 h` and `start − 2 h`, as elapsed instants.
  - A nominal time strictly before the event's `occurred_at` is stored `skipped / offset_passed`. Equal to `occurred_at` counts as due now.
  - Quiet hours `[22:00, 07:00)` local move `deliver_after` to the next local 07:00 (D109).
  - `deliver_after >= starts_at` → `dropped / quiet_hold_reaches_start` (D127).
- **Emission:** the job is re-checked against the current appointment. Not confirmed, or a different version → `obsolete`. Emission at or after `starts_at` → `dropped / late_at_start`.
- **One job, two recipients:** a reminder job (`member_24h`, `member_2h`) fans out to the member and the provider. D178 gives both the same timing, so there are no new job kinds.
- **Inbox hold (D174):** a held reminder creates its inbox row and push only at emission. `not_before = deliver_after`.

**Push content (D172, D173)**
- **Text:** title and body carry names, local date and time, and the workouts-left count. They are rendered in the recipient account's `preferred_language` and `form_of_address`. Staff text about a member uses the member's form for third-person words (D149). Members never see another member's name.
- **Payload:** the Expo `data` carries only `{notification_id, target_kind, target_id, branch_id}`.
- **Never stored:** push text is never stored. Tokens are never logged or returned.

**Tokens and delivery**
- **Encryption:** push tokens are encrypted with AES-256-GCM. The key is env `PUSH_TOKEN_KEY` (32 bytes, base64). The fingerprint is HMAC-SHA256 under the same env key, derived with the label `fingerprint`. Tests generate a random key at startup; no key is ever committed.
- **Retries:**
  - **Outbox events:** up to 5 attempts, with backoff 1, 5, 15, 60 and 360 minutes, then `failed` with `last_error_code`.
  - **Push attempts:** up to 3 per device, with backoff 1, 5 and 15 minutes.
  - **Expiry:** non-reminder pushes are not sent more than 24 h after the inbox row was created, and are `suppressed / expired`. Reminder pushes are never sent at or after the appointment start.
- **Lease:** `lease_until = now + 60 s`, `lease_owner` = the worker run id. Expired leases are claimable again. Claims use `FOR UPDATE SKIP LOCKED`.
- **Desktop (D177):** no server transport. The Electron app polls the inbox endpoint and raises Windows notifications client-side, which is out of scope here. The list endpoint must support `since` for cheap polling.

## Review Focus

1. **Two workers, or a worker that crashed mid-event, processing the same event or reminder.** Expect exactly one inbox row per recipient per event, one `reminder.due` event per job, and no duplicate reminder jobs. A duplicate push may happen, but it carries the same `notification_id`. Owner: Tasks 3 and 4.
2. **An appointment moved or cancelled after its reminders were planned, or while the worker is late.** No reminder for the old time ever reaches the inbox. The new version gets its own jobs, judged against the move's `occurred_at`. Owner: Tasks 3 and 4.
3. **A recipient who loses access between event and push.** Account revoked, member unbound, trainer reassigned or staff grant removed: no push, and no new inbox row created after the loss. An inactive member still receives. Owner: Tasks 3 and 6.
4. **Quiet hours around DST and the §4.5 examples.**
   - 06:30 appointment → its 2 h reminder is dropped.
   - 07:00 appointment → dropped (equality).
   - 08:00 appointment → delivered at 07:00.
   - On the spring-forward night, 07:00 is still the local 07:00.
   - A staff move at 23:00 notifies immediately.
   - Owner: Tasks 2 and 4.
5. **Content leaks.** A member's push, inbox list or detail never shows another member's name. A token never appears in a response, log or error. An inbox item for an appointment the reader can no longer see opens as `NOT_FOUND` for the target, not its details. Owner: Tasks 5–7.

---

### Task 1: Worker role and policies

**Files:**
- Create: `supabase/migrations/20261019002900_worker_role.sql`, `tests/integration/db/worker-rls.test.ts`
- Modify: `tests/integration/db/support/db.ts` (a `withWorker(fn)` helper connecting as `app_worker_authenticator`)

**Interfaces:**
- Roles follow the `app_api_authenticator` pattern in `20261019001300`:
  - `app_worker` NOLOGIN NOBYPASSRLS NOINHERIT.
  - `app_worker_authenticator` LOGIN NOINHERIT NOBYPASSRLS, member of `app_worker`.
  - The local password follows the existing local-only role password mechanism (grep `local-only-operator` and do the same).
- `app_worker` policies (`TO app_worker`; no tenant GUCs, because the worker serves all branches):
  - `outbox_events`, `reminder_jobs`, `push_attempts`: SELECT, INSERT, UPDATE.
  - `notification_inbox`: SELECT, INSERT. UPDATE of `visibility_state` only, through a guard trigger.
  - `device_push_tokens`: SELECT. UPDATE of `state` to `invalid` only, through a guard trigger.
  - SELECT only on `appointments`, `appointment_events`, `member_records`, `member_auth_bindings`, `app_accounts` (via a column grant on `id, preferred_language, form_of_address, state`, or whatever its state column is), `staff_members`, `staff_role_grants`, `trainer_assignments`, `credit_packages` (the plan 1 package table name), `appointment_types`, `availability_periods`, `customers` (display names).
  - Nothing else; DELETE nowhere.
- `withWorker(fn)` runs `SET LOCAL ROLE app_worker` the way `withActor` does for `app_api`.

- [ ] **Step 1: Failing tests:**
  - `worker reads and leases outbox events of every branch`.
  - `worker inserts an inbox row and a push attempt`.
  - `worker cannot read sms_challenges, audit_log or import_rows (42501)`.
  - `worker cannot delete outbox rows`.
  - `worker cannot change an inbox row's recipient or a token's ciphertext`.
  - `app_api still cannot read reminder_jobs`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project db worker-rls`; expect FAIL.
- [ ] **Step 3: Implement** the migration.
- [ ] **Step 4: Run** `pnpm exec supabase db reset && pnpm test:db`; expect PASS.
- [ ] **Step 5: Commit** `feat(db): worker role with narrow notification policies`.

### Task 2: Notification rules and messages (domain, no DB)

**Files:**
- Create: `packages/booking-domain/src/notify.ts`, `packages/booking-domain/src/messages.ts`, `packages/booking-domain/test/notify.test.ts`, `packages/booking-domain/test/messages.test.ts`
- Modify: `packages/booking-domain/src/index.ts`

**Interfaces:**
- `planReminders(startsAt: Instant, occurredAt: Instant): ReminderPlan[]`, with `ReminderPlan = {kind: 'member_24h'|'member_2h', nominalDueAt, deliverAfter, state: 'scheduled'|'skipped'|'dropped', reasonCode: null|'offset_passed'|'quiet_hold_reaches_start'}`.
- `quietHoldUntil(at: Instant): Instant`: identity outside `[22:00, 07:00)` local, otherwise the next local 07:00.
- `reminderVerdict(job: {deliverAfter, appointmentVersion}, appt: {status, version, startsAt}, now): 'emit'|'obsolete'|'drop_late'`.
- `thresholdCrossed(usableAfter: number, fundedByPackage: boolean): 1|0|null`: non-null exactly when a package-funded booking leaves 1 or 0 (D175).
- `nextRetryAt(kind: 'outbox'|'push', attempts: number, now): Instant | null`, using the backoff from Global Constraints. `null` means give up.
- `render(key: TemplateKey, args, locale: {language: 'he'|'en', form: 'masculine'|'feminine'|'neutral'}, subjectForm?): {title, body}`.
  - `TemplateKey` values: `appointment_booked_by_staff`, `trainee_self_booked`, `appointment_moved`, `appointment_handed_over`, `appointment_duration_changed`, `appointment_cancelled`, `credit_low_1`, `credit_low_0`, `reminder_24h`, `reminder_2h`, `slots_published_trainer`, `slots_published_consultant`.
  - `form: 'neutral'` (from `prefer_not_to_say` or null) uses wording without gendered verbs.
  - Dates are `dd/MM` and times are `HH:mm` in Asia/Jerusalem.
  - Hebrew copy is a proposal pending the user's Hebrew review; keep every string in one table in `messages.ts`.

- [ ] **Step 1: Failing tests:**
  - The §4.5 examples: 06:30 → 2 h dropped; 07:00 → 2 h dropped (equality); 08:00 → 2 h deliverAfter local 07:00; 23:00 nominal → next 07:00.
  - A booking at 08:00 for 09:00 → both `skipped / offset_passed`.
  - A nominal time equal to occurredAt → scheduled, due now.
  - The spring-forward night, 2027-03-26: a 01:30 nominal is held to 07:00 local, and the result equals `localInstant(date, 07:00)`.
  - `reminderVerdict`: cancelled → obsolete; version mismatch → obsolete; now ≥ startsAt → drop_late.
  - `thresholdCrossed`: (1, true) → 1; (0, true) → 0; (2, true) → null; (0, false) → null.
  - `nextRetryAt`: outbox attempts 1–5, then null; push 1–3, then null.
  - `render`:
    - Every key renders non-empty he masculine, feminine and neutral, and en.
    - A member-facing key never contains a `member_name` arg.
    - Missing args throw.
- [ ] **Step 2: Run** `pnpm exec vitest run --project domain notify messages`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test`; expect PASS.
- [ ] **Step 5: Commit** `feat(domain): reminder schedule, quiet hours, thresholds and notification messages`.

### Task 3: Worker core and appointment event handlers

**Files:**
- Create:
  - `apps/api/src/worker/db.ts`: a connection as `app_worker_authenticator`, with env `WORKER_DATABASE_URL`.
  - `apps/api/src/worker/outbox.ts`: lease and process loop.
  - `apps/api/src/worker/handlers.ts`: one handler per event kind.
  - `apps/api/src/worker/recipients.ts`
  - `apps/api/test/worker-events.test.ts`
- Modify: `apps/api/src/booking/book.ts`. The `appointment.created` payload becomes `payload_version 2`, `{appointment_id, member_id, funded_by: 'package'|'override'|null, usable_after: number|null}`, with `usable_after` computed after the debit. Usable means the member's packages with `expires_on` on or after the start's local date, or null expiry, summing `count − used`. Use the same predicate as `selectFundingPackage`.

**Interfaces:**
- `processOutbox(db, now, runId, limit = 50): Promise<{processed, failed}>`:
  - Leases pending (or lease-expired) events with `available_at <= now`.
  - Handles each one in its own transaction.
  - On success sets `state='processed', processed_at`.
  - On throw: `attempts+1`, then `available_at = nextRetryAt` or `state='failed'`, with `last_error_code`.
- `resolveRecipient(tx, {memberId}|{staffId}, branchId) → {kind, id, accountId, language, form} | null`. It returns null for:
  - an unbound or revoked member account,
  - staff whose state is not active,
  - staff without a live grant in the branch.
- Handlers:
  - `appointment.created` (v1 and v2):
    - **Reminders:** `planReminders` from `occurred_at` into `reminder_jobs` for `(appointment_id, version, kind)`, `on conflict do nothing`.
    - **Notice:** the actor is read from `appointment_events` for that version. A staff actor → member inbox `appointment_booked_by_staff`. A member actor → provider inbox `trainee_self_booked`.
    - **Threshold:** v2 with `thresholdCrossed` non-null → derived outbox event `credit.threshold` with `dedup_key credit.threshold:<appointment_id>`.
  - `appointment.moved`, `appointment.duration_changed`:
    - **Reminders:** scheduled jobs of older versions → `obsolete`; plan jobs for the new version.
    - **Notice:** a staff actor → member inbox (`appointment_moved` or `appointment_duration_changed`).
    - **Hand-off:** the provider changed → receiving trainer inbox `appointment_handed_over`.
  - `appointment.cancelled`: scheduled jobs → `obsolete`; member inbox `appointment_cancelled`, with args including whether the workout was returned.
  - `credit.threshold`: member inbox `credit_low_1` or `credit_low_0`.
  - `availability.published` (payload `{period_id}`; the emitter is a later plan):
    - A trainer period → inbox for each current assigned trainee of that trainer, including inactive members.
    - A consultant period → inbox for receptionists with a live grant in the branch.
  - Unknown kind → throw `UNKNOWN_EVENT_KIND`, which retries, then fails.
- Inbox rows:
  - `source_event_id` = the event, so the unique keys give one row per recipient.
  - `target_kind = 'appointment'|'period'`, `not_before = now`.
  - `template_args` carry ids, instants and display names. A member-facing row never carries another member's name.

- [ ] **Step 1: Failing tests:**
  - `staff booking → member inbox row + two reminder jobs`.
  - `member self-booking → trainer inbox row, no member notice`.
  - `booking leaving 1 workout → credit.threshold event → member credit_low_1`.
  - `cancel then rebook to 1 again → a second credit_low_1` (D175).
  - `override-funded booking → no threshold`.
  - `move by staff → old jobs obsolete, new jobs planned, member notice`.
  - `hand-off → receiving trainer notice`.
  - `cancel → jobs obsolete, member notice`.
  - `inactive member still gets the notice`.
  - `unbound member → no inbox row, event processed`.
  - `availability.published (synthetic event) → trainees / receptionists`.
  - Review Focus 1: `two processOutbox runs in parallel on the same events → one inbox row per recipient`; `a run that throws mid-event leaves the event pending with attempts=1 and a later run completes it once`.
  - `failing handler 5 times → state failed with last_error_code`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api worker-events`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api && pnpm test:db`; expect PASS.
- [ ] **Step 5: Commit** `feat(worker): outbox processing, appointment notices and reminder planning`.

### Task 4: Reminder emission

**Files:**
- Create: `apps/api/src/worker/reminders.ts`, `apps/api/test/worker-reminders.test.ts`
- Modify: `apps/api/src/worker/handlers.ts` (the `reminder.due` handler)

**Interfaces:**
- `emitDueReminders(db, now, runId, limit = 50)`:
  - Lease `scheduled` jobs with `deliver_after <= now`.
  - Lock and reload the appointment, then apply `reminderVerdict`:
    - `emit` → insert outbox `reminder.due` with payload `{job_id, appointment_id, appointment_version, kind}` and `dedup_key reminder:<appointment_id>:<version>:<kind>`, set `state='emitted', emitted_event_id` in the same transaction;
    - `obsolete` / `drop_late` → that state with its reason code.
- `reminder.due` handler:
  - Re-check `reminderVerdict` at handling time.
  - Inbox `reminder_24h` / `reminder_2h` for the member and for the provider (D178), each `not_before = job.deliver_after`.

- [ ] **Step 1: Failing tests:**
  - `a due job emits one event and both inbox rows`.
  - `a job held to 07:00 is not emitted at 06:59 and is emitted at 07:00` (D174: no inbox row before 07:00).
  - `appointment moved after planning → old job obsolete, new version's job emits at the new time`.
  - `cancelled → obsolete`.
  - `worker first runs after the start → dropped late_at_start, no inbox row`.
  - `two emitters in parallel → one event`.
  - `provider reassigned away after planning → provider still gets it if still provider` (the reminder is about their own session).
  - `member account revoked → member row skipped, provider row created`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api worker-reminders`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api`; expect PASS.
- [ ] **Step 5: Commit** `feat(worker): reminder emission with quiet-hours hold and late drop`.

### Task 5: Devices and push tokens (`/me/devices`)

**Files:**
- Create: `apps/api/src/notify/token-crypto.ts`, `apps/api/src/routes/devices.ts`, `apps/api/test/devices.test.ts`
- Modify: `apps/api/src/app.ts`, `apps/api/src/env.ts` (or wherever env is parsed: `PUSH_TOKEN_KEY` is required outside tests), `packages/booking-domain/src/errors.ts` (only if `DEVICE_BINDING_CONFLICT` or `PUSH_TOKEN_INVALID` is missing)

**Interfaces:**
- `encryptToken(key, token) → bytea` (iv ‖ tag ‖ ciphertext), `decryptToken(key, bytes) → string`, `fingerprintToken(key, token) → bytea`.
- `PUT /me/devices/:installation_id/push-token`:
  - Body (strict): `{platform: 'android'|'ios', transport: 'expo', token, permission_state, expected_version?}`.
  - The token must match `^ExponentPushToken\[[A-Za-z0-9_-]+\]$`, otherwise `PUSH_TOKEN_INVALID`.
  - It upserts on `(account, installation, transport)`.
  - The same fingerprint active on another account → that row becomes `revoked` (the device changed hands), then this one is inserted.
  - A stale `expected_version` → `VERSION_CONFLICT`.
  - Idempotency-Key required. Response `{device_id, state, version}`.
- `GET /me/devices` → list without tokens.
- `POST /me/devices/:id/revoke` `{expected_version}` → `{id, state: 'revoked', version}`.

- [ ] **Step 1: Failing tests:**
  - `register → 200 and the DB holds ciphertext, never the token text`.
  - `re-register same installation → same device id, version +1`.
  - `same token from another account → old row revoked`.
  - `bad token → PUSH_TOKEN_INVALID`.
  - `list never contains token or ciphertext`.
  - `revoke → revoked; other account's device → 404`.
  - Review Focus 5: `the token string appears in no response body and no captured log line`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api devices`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): device push-token registration with encrypted storage`.

### Task 6: Push dispatch through Expo

**Files:**
- Create: `apps/api/src/worker/push.ts`, `apps/api/src/notify/expo.ts`, `apps/api/test/worker-push.test.ts`

**Interfaces:**
- `interface PushTransport { send(msgs: PushMessage[]): Promise<PushTicket[]>; receipts(ids: string[]): Promise<Record<string, PushReceipt>> }`.
- `ExpoPushTransport(fetchFn = fetch, accessToken?: string)`:
  - Sends to `POST https://exp.host/--/api/v2/push/send` in chunks of at most 100.
  - Receipts come from `POST https://exp.host/--/api/v2/push/getReceipts` in chunks of at most 1000.
  - The optional bearer token is env `EXPO_ACCESS_TOKEN`.
- `dispatchPush(db, transport, now, runId, tokenKey)`:
  1. For each inbox row with `not_before <= now` and no attempt yet, insert one `pending` attempt per active device of the recipient's account where `permission_state='granted'`.
  2. Lease pending attempts that are due (`retry_after` null or past).
  3. Re-check before sending:
     - the recipient is still authorized (`resolveRecipient`);
     - the inbox row is still visible;
     - for reminders, the appointment is still confirmed at the same version and `now < starts_at`;
     - the expiry rule.
     - A failed check → `suppressed` with a reason in `last_error_code`.
  4. Render the title and body in the recipient's language and form. Decrypt the token and send.
  5. Record the result:
     - ok → `accepted` + `provider_ticket`;
     - `DeviceNotRegistered` → attempt `invalid` and token `state='invalid'`;
     - other errors → retry with `nextRetryAt`, otherwise `failed`.
- `checkReceipts(db, transport, now)`: for accepted attempts older than 15 minutes, store `provider_receipt_status`. A `DeviceNotRegistered` receipt invalidates the token.

- [ ] **Step 1: Failing tests (fake transport):**
  - `one inbox row, two devices → two sends with the same notification_id in data`.
  - `denied or revoked device → no send`.
  - `Hebrew feminine recipient gets feminine text; English account gets English`.
  - `member push body never contains another member's name`.
  - `data contains only notification_id, target_kind, target_id, branch_id`.
  - `trainer reassigned away before send → staff notice about that trainee suppressed`.
  - `reminder whose appointment was cancelled before send → suppressed`.
  - `DeviceNotRegistered ticket → token invalid, no retry`.
  - `transport 500 → retried at +1 min, then +5, then failed`.
  - `non-reminder older than 24 h → suppressed expired`.
  - `ExpoPushTransport posts the documented JSON shape to the documented URL` (injected fetch spy).
- [ ] **Step 2: Run** `pnpm exec vitest run --project api worker-push`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api`; expect PASS.
- [ ] **Step 5: Commit** `feat(worker): push dispatch through Expo with recheck, retries and receipts`.

### Task 7: Inbox API (`/branches/:branch_id/me/notifications`)

**Files:**
- Create: `apps/api/src/routes/inbox.ts`, `apps/api/test/inbox.test.ts`
- Modify: `apps/api/src/app.ts`

**Interfaces:**
- `GET /branches/:branch_id/me/notifications?unread_only&since&cursor&limit`:
  - Returns `List<Notification>` with cursor `[created_at, id]`.
  - Only rows with `not_before <= now` and `visibility_state='visible'`.
  - `since` returns rows created after an instant.
  - `Notification = {id, kind, title, body, target: {kind, id}, created_at, read_at}`. The title and body are rendered now in the reader's language and form. There is no `organization_id`.
- `GET /branches/:branch_id/me/notifications/:id` → `Notification`, or 404 when it is not the reader's.
- `POST /branches/:branch_id/me/notifications/:id/read` (Idempotency-Key) → `{id, read_at}`. Repeating it returns the first `read_at`.
- The target is not embedded: the client fetches it through the normal detail endpoint, which re-authorizes (§5.7).

- [ ] **Step 1: Failing tests:**
  - `member lists own notices newest first; another member's never appear`.
  - `held reminder (not_before in the future) is not listed yet`.
  - `unread_only and since filter`.
  - `read twice returns the same read_at`.
  - `switching the account language to en re-renders the list in English`.
  - `inactive member can list`.
  - Review Focus 5: `a notice about an appointment the trainer can no longer see lists, but GET /appointments/:id for its target is 404`.
- [ ] **Step 2: Run** `pnpm exec vitest run --project api inbox`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm test:api`; expect PASS.
- [ ] **Step 5: Commit** `feat(api): notification inbox endpoints`.

### Task 8: Worker runner, full verification and handoff

**Files:**
- Create: `apps/api/src/worker/main.ts` (`runOnce(deps)` runs, in order, `emitDueReminders → processOutbox → dispatchPush → checkReceipts`; `main()` loops every 15 s until SIGINT/SIGTERM, then finishes the current pass), `apps/api/test/worker-run.test.ts`
- Modify: root `package.json` (script `worker`), `docs/WORKLOG.md`, `docs/STATUS.md`, `docs/pilot/DATA_MODEL_AND_API.md` (§4.5 and §5.7 notes: worker planning, D172–D178), `docs/pilot/LAUNCH_READINESS.md`, `FILE_MANIFEST.json`

**LAUNCH_READINESS additions:**
- `PUSH_TOKEN_KEY` generation and storage.
- `EXPO_ACCESS_TOKEN` with "enhanced security" enabled in Expo.
- The FCM v1 service-account key and the APNs key uploaded to Expo (EAS credentials).
- Worker hosting: one always-on process, or a scheduled run every minute.

- [ ] **Step 1: Failing test:** `runOnce end to end: staff booking → member inbox + push via fake transport; time advanced to 24 h before → reminder inbox + push to member and trainer`.
- [ ] **Step 2: Implement**, then run `pnpm typecheck && pnpm test && pnpm exec supabase db reset && pnpm test:db && pnpm test:api`. All PASS; quote the summary lines.
- [ ] **Step 3: Docs.**
  - Write the LAUNCH_READINESS items above.
  - Write a WORKLOG handoff listing the deferred items:
    - the period materialization and publication job, which emits `availability.published` and the Wednesday `provider_lock` reminder;
    - the client side: Expo registration, Android channel, Electron polling and popups;
    - inbox retention;
    - Hebrew copy review.
  - Regenerate the manifest.
- [ ] **Step 4: Commit** `docs: plan 4 handoff`.

## Rulings this plan makes

- **Planning location.** Reminder planning happens in the worker from outbox events, not in the API transaction. The schedule is judged against the event's `occurred_at`, so it matches booking-time planning. The API gains no write access to `reminder_jobs`.
- **No new job kinds.** One reminder job fans out to the member and the provider (D178), so the existing `member_24h` and `member_2h` kinds stay.
- **Threshold notices** use a derived `credit.threshold` event. The inbox unique key `(source_event_id, recipient)` would otherwise collide with the staff-booking notice to the same member.
- **Hand-off** also notifies the receiving trainer.
- **Retries, push expiry and lease length** are as in Global Constraints. They are the technical remainder of Q15 and Q17.

## Open Questions (not decided by this plan)

- **Android lock screen (D172).** Expo's push service has no Android "public version" field. With Expo alone, Android hides the content of a private-channel notification on the lock screen, as iPhone does, instead of showing the time without names. Showing the time on the locked screen needs a native notification module in the app. This is decided in the app plan.
- **Inbox retention** and whether to mark notices `withdrawn` when an appointment is cancelled: not decided. Notices stay visible.
- **The Wednesday 18:00 period-lock reminder** (`provider_lock`) and the publication event come with the period job plan.
