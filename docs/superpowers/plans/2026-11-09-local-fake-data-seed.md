# Local fake-data seed: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:executing-plans (the project default) to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One command, `npx -y pnpm@12.4.1 seed:local`, fills the local Landmark TLV branch with a realistic synthetic gym, so the Android and Windows apps can be tried against the local stack. It is re-runnable and refuses to touch anything but the local stack.

**Architecture:** There are two pure modules. The roster says who exists; the schedule says which appointments to place. A writer then puts both into the local database as the owner, `postgres`, copying the SQL shapes of `packages/branch-setup/src/demo.ts` and `tests/integration/db/support/fixtures.ts`. Availability is published through the worker's real code, `publishDuePeriods`. Every row gets a deterministic id derived from a stable key, so a second run finds the rows and adds nothing. A run on a later day adds only the new days.

**Tech stack:** TypeScript (TS 7), `postgres` (postgres.js), `temporal-polyfill`, `@omni/booking-domain` (`periodSchedule`, `selectFundingPackage`), Vitest (`api` project).

**Spec:** the user chose every recommended option on 2026-11-09 (recorded in the 2026-11-09 handoff; no separate spec file):

- A realistic Landmark:
  - about 8 trainers, 3 consultants and 2 receptionists;
  - about 120 members, all with packages;
  - appointments over the past 2 weeks and the next 2 weeks;
  - published availability.
- One sign-in per role, on 050-970-0002 onward with the code 123456, local only.
- Mostly Hebrew names with some English ones, and mixed forms of address.
- A committed, re-runnable, local-only script that refuses a non-local database, is idempotent, follows today's date, and arrives through a PR.

## Global constraints

- **Local only.** The database URLs are constants in the CLI; nothing (no argument, no environment variable) chooses another database:
  - owner: `postgresql://postgres:postgres@127.0.0.1:54322/postgres`;
  - worker: `postgresql://app_worker_authenticator:local-only-worker@127.0.0.1:54322/postgres`.

  The CLI sets the worker role's local password exactly as `tests/integration/db/support/global-setup.ts` does. No cloud resource, no 1Password value, and no message is sent.
- **Synthetic data only.** These phone ranges must never meet the test phones (`+972500…`):
  - sign-ins: `+97250970000N`;
  - other staff: `+9725097000NN`, starting at 10;
  - members: `+97250971NNNN`.
- **Fixed sign-in phones.** 050-970-0001 stays the device script's manager and is not touched. The seed uses:

  | Phone | Role |
  |---|---|
  | 0002 | trainer |
  | 0003 | consultant |
  | 0004 | receptionist |
  | 0005 | member (active, a trainee of the 0002 trainer) |
  | 0006 | vice_manager |
  | 0007 | fitness_manager |
  | 0008 | inactive member (D098) |

  Sign-in staff are inserted with state `invited` and a phone, so the first code sign-in links them, as in `demo.ts`.
- **Dates.** "Today" is the Asia/Jerusalem date of the instant the run starts (`Temporal.Now.instant().toZonedDateTimeISO('Asia/Jerusalem')`), never the process's time zone. Local times convert through `ZonedDateTime` in `Asia/Jerusalem`. The range is Sunday of the current week minus 14 days through Saturday of the current week plus 14 days, inclusive (5 weeks).
- **Owner SQL only, and no import of `tests/integration/db/support/fixtures.ts`** from `apps/api/src` (it reads a sequence that only test setup creates). Tests may import it.
- **Inserts.**
  - `staff_members` and `customers` are inserted with `insert … select … where not exists (by id)`, never `ON CONFLICT`: the staff-number trigger takes the organization counter before a conflict is detected.
  - `credit_ledger`, `appointment_events`, `package_sales`, `trainer_assignments` and `consultant_assignments` are append-only: write each row once, with its parent, in the same savepoint.
- **Branch data already present wins.** Reuse an existing appointment type of a kind, an existing period of a provider and week, and an existing price row. Never update or delete a row the seed did not create in the same run.
- **No outbox rows** for seeded appointments, so no reminders or notifications for them. The publication events that `app.worker_publish_period` writes stay as they are.
- **Appointment types.** When the branch has none of a kind:

  | Kind | Hebrew | English | Colour | Minutes |
  |---|---|---|---|---|
  | `trainer_session` | אימון אישי | Personal training | `#2563EB` | 60 |
  | `consultant_meeting` | ייעוץ כושר | Fitness counselling | `#B45309` | 60 |
  | `couples_session` | אימון זוגי | Couples training | `#00856A` | 60 |

  Couples links and couples sessions are out of scope; the type exists so type lists look like production.
- **Out of scope:** cancellations, member-created bookings, couples, standing series and special hours. The user can make these in the app.

## Review focus

1. **Re-run on a later day:**
   - the run succeeds;
   - rows that already exist are left alone;
   - new days get appointments only while credits last;
   - members who ran out are skipped, never errors.

   Test: Task 4, `later day`.
2. **The user changed data between runs** (a closure, a booking in a planned slot, a member deactivated):
   - the clashing appointment is skipped and counted by reason;
   - the run never aborts.

   Test: Task 4, `closure between runs`.
3. **Daylight saving:**
   - the lookback from 2026-11-09 starts on 2026-10-25, the day DST ended;
   - every local start must stay the planned wall time inside its window.

   Test: Task 2, `DST weeks`.
4. **A sign-in account already linked by a first sign-in:** a re-run leaves its `account_id` and `state` unchanged. Test: Task 3, `linked sign-in kept`.
5. **The local stack is down, or the Landmark branch is missing:** a clear message and exit code 2, with no stack trace. Test: Task 5, `refusals`.

---

### Task 1: Roster (pure)

**Files:**
- Create: `apps/api/src/local-seed/ids.ts`
- Create: `apps/api/src/local-seed/roster.ts`
- Test: `apps/api/test/local-seed/roster.test.ts`

**Interfaces (produces):**

```ts
// ids.ts: sha256('omni-local-seed-v1:' + key), first 16 bytes, version nibble 4, variant 10xx, formatted as a UUID
export function seedId(key: string): string;

// roster.ts
export type FormOfAddress = 'masculine' | 'feminine' | 'prefer_not_to_say' | null;
export type SeedRole = 'trainer' | 'consultant' | 'receptionist' | 'vice_manager' | 'fitness_manager';
export type TemplateWindow = { dayOffset: 0 | 1 | 2 | 3 | 4 | 5 | 6; start: string /* HH:MM */; end: string };
export type SeedStaff = {
  key: string; displayName: string; formOfAddress: FormOfAddress; phone: string;
  role: SeedRole; signIn: boolean; template: TemplateWindow[] /* empty unless trainer or consultant */;
};
export type SeedPackage = {
  key: string; kind: 'personal' | 'counselling'; size: number; level: 1 | 2 | 3 | null;
  purchasedOn: Temporal.PlainDate; expiresOn: Temporal.PlainDate | null;
};
export type SeedMember = {
  key: string; displayName: string; formOfAddress: FormOfAddress; phone: string; clientNumber: string;
  active: boolean; trainerKey: string; consultantKey: string | null; packages: SeedPackage[]; signIn: boolean;
};
export type SignInPhones = Record<'trainer' | 'consultant' | 'receptionist' | 'member' | 'viceManager' | 'fitnessManager' | 'inactiveMember', string>;
export type RosterPhones = { signIn: SignInPhones; staff: (i: number) => string; member: (i: number) => string };
export const LOCAL_PHONES: RosterPhones; // the Global constraints ranges
export type Roster = { staff: SeedStaff[]; members: SeedMember[] };
export function buildRoster(opts: { today: Temporal.PlainDate; phones: RosterPhones; memberCount?: number /* 120 */ }): Roster;
```

**Content rules:**

- **Generator.** All data comes from a fixed-seed generator (mulberry32 seeded with a constant). `today` is used only for package dates, so two calls with the same `today` return equal rosters.
- **Staff:**
  - 8 trainers, 3 consultants, 2 receptionists, 1 vice_manager and 1 fitness_manager;
  - the first of each role in the sign-in table is `signIn: true`, with its sign-in phone;
  - keys look like `staff:trainer:0`.
- **Trainer templates.** Pick from these shapes, each inside the regular hours (`LANDMARK.hours` in `packages/branch-setup/src/spec.ts`):

  | Shape | Hours |
  |---|---|
  | morning | Sun–Thu 06:00–14:00 |
  | evening | Sun–Thu 14:00–22:00 |
  | split | Sun–Thu 07:00–11:00 and 16:00–21:00 |

  Some trainers also work Fri 08:00–13:00, and one works Sat 09:00–12:00.
- **Consultant templates:** Sun–Thu 09:00–17:00, or 12:00–20:00 for one consultant.
- **Members:**
  - `memberCount` members, about 5% inactive (at least 1), keys `member:N`;
  - client numbers are 5 digits from `20001`;
  - member 0 is the sign-in member, trained by the sign-in trainer;
  - member 1 is the inactive sign-in member;
  - trainees are spread round-robin over the trainers;
  - about 40% also get a consultant and a `counselling` package of 1 or 2 sessions.
- **Personal package:** one per member, with (size, level) drawn only from the D294 list:

  | Size | Levels |
  |---|---|
  | 6 | 1 |
  | 12 | 2, 3 |
  | 24 | 2, 3 |
  | 48 | 1, 2, 3 |

  - `purchasedOn` is between today − 90 days and today − 15 days;
  - about 10% have `expiresOn` = today − 3 days (expired with credits left);
  - about 50% have `expiresOn` = purchasedOn + 180 days;
  - the rest have no expiry.
- **Names:** about 85% Hebrew (for example יוסי כהן, מיכל לוי), the rest English (for example Daniel Green). Forms of address: masculine, feminine, prefer_not_to_say, and a few `null`.

- [ ] **Step 1: Write the failing tests** in `roster.test.ts`:
  - `seedId is a stable v4-shaped uuid`: equal for equal keys, different otherwise, and matches `/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/`.
  - `counts`: with the default count, 120 members, and 8/3/2/1/1 staff by role.
  - `deterministic`: `buildRoster` twice gives `toEqual` results.
  - `unique`: keys, phones and client numbers are all unique.
  - `sign-ins`: each sign-in phone appears once, with the right role or member state; member 0 is assigned to the sign-in trainer; member 1 is inactive.
  - `names`: Hebrew names (`/[֐-׿]/`) are at least 75%, Latin names at least 10; all four form-of-address values occur.
  - `templates inside hours`: every window lies within a `LANDMARK.hours` row of its weekday.
  - `packages`: every personal (size, level) pair is in the D294 set; at least 3 are expired; at least 1 has no expiry; counselling packages only for members who have a consultant.
- [ ] **Step 2: Run them and see them fail.** `npx vitest run --project api apps/api/test/local-seed/roster.test.ts`. Expected: they fail on the missing module.
- [ ] **Step 3: Implement** `ids.ts` and `roster.ts`.
- [ ] **Step 4: Run them and see them pass.** Same command. Expected: all pass.
- [ ] **Step 5: Commit.** `feat(local-seed): deterministic synthetic roster`

### Task 2: Schedule (pure)

**Files:**
- Create: `apps/api/src/local-seed/schedule.ts`
- Test: `apps/api/test/local-seed/schedule.test.ts`

**Interfaces.** Consumes Task 1's `Roster`, `SeedStaff` and `SeedMember`. Produces:

```ts
export type PlannedAppointment = {
  key: string;            // `appt:${providerKey}:${localDate}T${HH:MM}`, so seedId(key) is the appointment id
  providerKey: string; memberKey: string;
  kind: 'trainer_session' | 'consultant_meeting';
  localDate: Temporal.PlainDate; localStart: Temporal.PlainTime; minutes: 60;
  startsAt: Temporal.Instant; // localDate + localStart in Asia/Jerusalem
};
export function seedWeeks(today: Temporal.PlainDate): Temporal.PlainDate[]; // the 5 Sundays, W-2..W+2
export function planAppointments(roster: Roster, today: Temporal.PlainDate): PlannedAppointment[]; // sorted by startsAt, then key
```

**Placement rules.** Every choice is a hash of a stable key, never a running counter, so the same slot gets the same decision on every day the plan is computed:

- **Trainer sessions.** For each trainer, each date in range, and each whole hour where `[h, h+60)` lies inside one template window, the slot is filled when `hash(provider, date, hh) mod 100 < 45` (25 for the sign-in trainer on or after `today`). The member is `hash(…) mod n` over that trainer's eligible trainees.
- **Eligible trainees:**
  - active members;
  - inactive members only for dates before `today`;
  - nobody already planned that date.

  If none is eligible, the slot stays empty.
- **Consultant meetings.** For each consultant, date and template hour, the slot is filled when `hash mod 100 < 20`. The member comes from that consultant's members who have a counselling package and no trainer session planned that date.
- **The sign-in member** (member 0) is planned at least once before `today` and at least once after it with the sign-in trainer. If the hashes give neither, force the first free template hour of the trainer's first weekday in the matching half of the range.

- [ ] **Step 1: Write the failing tests** in `schedule.test.ts`, with `today = 2026-11-09` unless stated:
  - `range`: `seedWeeks` returns 2026-10-25, 11-01, 11-08, 11-15 and 11-22; every planned `localDate` is within 2026-10-25..2026-11-28.
  - `no provider overlap` and `no member overlap`: no two plans share a provider, or a member, at overlapping instants.
  - `assigned trainer only`: every `trainer_session` member's `trainerKey` equals `providerKey`.
  - `inside templates`: every plan lies inside one template window of its provider's weekday.
  - `inactive only in the past`: no plan for an inactive member on or after `today`.
  - `stable across days`: `planAppointments(r, today)` and `planAppointments(r, today + 7 days)` give the same `memberKey` for every key they share. The roster is built once with `today`.
  - `DST weeks`: for `today = 2026-11-09` (DST ended 2026-10-25) and `today = 2027-03-24` (DST starts 2027-03-26), every `startsAt.toZonedDateTimeISO('Asia/Jerusalem')` has the planned date and wall time.
  - `sign-in pair`: member 0 has at least one plan before 2026-11-09 and one on or after it, with the sign-in trainer; in each week, the sign-in trainer's plans on or after `today` fill at most 40% of its template hours.
- [ ] **Step 2: Run them and see them fail.** `npx vitest run --project api apps/api/test/local-seed/schedule.test.ts`.
- [ ] **Step 3: Implement** `schedule.ts`. Use FNV-1a 32-bit over the key string as the hash.
- [ ] **Step 4: Run them and see them pass.** Same command.
- [ ] **Step 5: Commit.** `feat(local-seed): stable appointment plan`

### Task 3: Writer, part 1: people, catalog, packages and availability

**Files:**
- Create: `apps/api/src/local-seed/write.ts`
- Test: `apps/api/test/local-seed/write.test.ts`

**Interfaces.** Consumes Task 1's `buildRoster`, `seedId` and `Roster`, and Task 2's `seedWeeks`. Produces:

```ts
export type SeedTarget = { orgId: string; branchId: string };
export type SeedReport = { created: Record<string, number>; skipped: Record<string, number>; newMemberIds: string[] };
export async function seedPeopleAndAvailability(
  owner: postgres.Sql, worker: WorkerDb, target: SeedTarget, roster: Roster, today: Temporal.PlainDate,
): Promise<SeedReport>;
```

**Write order** (one owner transaction per phase; ids are `seedId(<roster key + suffix>)`):

1. **Seed account.** One `auth.users` and `app.app_accounts` row with id `seedId('account:seed')` and email `accountEmail(id)` (`apps/api/src/auth/session-minter.ts`). It has no phone and no staff link, and is the creator of seeded appointments.
2. **Staff.**
   - Insert each staff row with state `invited` if it is a sign-in, `active` otherwise, plus its phone and form of address.
   - Add one branch grant of its role (`can_read`, `can_write` true).
   - Give trainers and consultants an enabled provider profile.
3. **Members, all inserted active.** For each member:
   - the customer (name and form of address);
   - a `customer_numbers` row;
   - a `member_records` row (`workout_history_state` `'has_purchase'`);
   - a `phone_registry` row, registered by the first receptionist;
   - a trainer assignment and, if it has one, a consultant assignment, both with `valid_from` = range start − 30 days at 00:00 Asia/Jerusalem, `actor_role 'manager'` and reason `'local seed'`.

   Record the ids of members newly created by this run in `newMemberIds`.
4. **Appointment types** (Global constraints table). Reuse an existing enabled type per kind.
5. **Packages.**
   - **Personal:** a `package_sales` row with `source 'sale'`, `price_id` and `price_minor` from the branch's `package_prices` row for (`personal`, size, level), `sold_on` = purchasedOn and `sold_by` = the first consultant. Then a `workout_packages` row with source `consultant_entry`, `entered_by` the same consultant, `sale_id` set, `purchased_at` = purchasedOn 10:00 local and `used` 0. Then the `opening` ledger row, as `apps/api/src/members/packages.ts` writes them.
   - **Counselling:** no sale; the package plus its opening row.
   - **Operation id.** All ledger and event rows of a run share one `api_operations` row (`operation_kind 'local_seed'`, `idempotency_key 'local-seed:' + runId`, `state 'succeeded'`), unless a constraint refuses that. If one does, make one per appointment and say so in the report.
6. **Availability.**
   - For each provider without one: an `availability_templates` row (`weekly` for trainers, `weekly_ahead` for consultants; read `materializeBranch` and `publishOne` in `apps/api/src/worker/periods.ts` for the revision fields inherit mode reads) and its template windows.
   - For each provider and week in `seedWeeks(today)` with no overlapping period: a draft period with the column set `materializeBranch` inserts, and lock instants from `periodSchedule`.
   - Then run `publishDuePeriods(worker, dbWorkerClock, 'local-seed', 500, { branchId })`.
   - A result with `failed > 0` throws `SEED_PUBLISH_FAILED`, naming the period ids from `app.period_publish_failures`.

- [ ] **Step 1: Write the failing tests** in `write.test.ts` (api project). Setup:
  - a fresh branch: `seedBranch()` with prices, plus `seedRegularHours`;
  - `memberCount: 24`;
  - phones from `randomPhone()`, with `staff` and `member` as `(i) => pre-drawn arrays[i]`;
  - a worker db made with `createDb(roleUrl('app_worker_authenticator', 'local-only-worker'))`, as `apps/api/test/worker-periods.test.ts` does.

  Tests:
  - `first run`: created counts are 15 staff and 24 members; personal packages equal the members; three appointment types exist.
  - `publication`: every period with `locks_at <= now()` is `published_locked` with at least one published window; every other period is `draft`.
  - `sign-in eligible`: `app.sign_in_code_eligible(phone, 'android')` is true for all seven sign-in phones. Check the newest migration that defines it for the current signature.
  - `second run creates nothing`: every `created` count is 0.
  - `linked sign-in kept`:
    1. Give the sign-in trainer the account from `seedAccount()` and state `active`.
    2. Run again.
    3. Both values are unchanged.
- [ ] **Step 2: Run them and see them fail.** `npx vitest run --project api apps/api/test/local-seed/write.test.ts`.
- [ ] **Step 3: Implement** `seedPeopleAndAvailability`. **Stop and report** if a guard refuses an owner insert this plan assumes is allowed (for example a draft period whose `locks_at` has passed). Don't work around a guard.
- [ ] **Step 4: Run them and see them pass.** Same command.
- [ ] **Step 5: Commit.** `feat(local-seed): people, packages and published availability`

### Task 4: Writer, part 2: appointments

**Files:**
- Modify: `apps/api/src/local-seed/write.ts`
- Test: `apps/api/test/local-seed/write.test.ts`

**Interfaces.** Consumes Task 2's `PlannedAppointment` and Task 3's `SeedReport`. Produces:

```ts
export async function seedAppointments(
  owner: postgres.Sql, target: SeedTarget, roster: Roster, plan: PlannedAppointment[], report: SeedReport,
): Promise<SeedReport>;
export async function deactivateNewInactive(owner: postgres.Sql, target: SeedTarget, roster: Roster, report: SeedReport): Promise<number>;
```

**One owner transaction, with one savepoint per planned appointment, in plan order:**

1. Skip, without counting, if `seedId(plan.key)` already exists.
2. Find the provider's period that contains the date.
   - If it is published, take the published window that contains `[startsAt, startsAt+60)`; if none does, skip with `no_window`.
   - If it is a draft, the window is null.
3. Choose the package with `selectFundingPackage` over the member's live packages of kind `personal` or `counselling`, read in the savepoint. On `NO_CREDIT` or `PACKAGE_EXPIRED`, skip with that code in lower case.
4. If a confirmed appointment of the member overlaps, skip with `member_busy`.
5. Write:
   - the appointment, shaped as `insertAppointment` in fixtures, with `created_by_account_id` the seed account, `created_by_staff_id` the provider and `created_by_role` the provider's role;
   - `used = used + 1` with `used < count`;
   - the `consume` ledger row;
   - the `appointment_events` row `created` v1, with `after_redacted` shaped as in `apps/api/src/booking/book.ts`.
6. Any database error rolls back the savepoint and counts under its `MESSAGE`, or under `slot_taken` for an exclusion violation (SQLSTATE 23P01).

Afterwards, `deactivateNewInactive` sets `active = false` only for roster-inactive members in `report.newMemberIds`. A member the user reactivated stays active.

- [ ] **Step 1: Write the failing tests** in the same file:
  - `appointments`:
    - more than 0 are created;
    - the only skip reasons are `no_credit` or `package_expired`;
    - every appointment in a published period has a window id;
    - every package's `used` equals its count of `consume` rows;
    - the sign-in member has at least one past and one future appointment with the sign-in trainer.
  - `inactive members`: roster-inactive members are inactive, and none has an appointment on or after today.
  - `closure between runs`:
    1. Take a date in the last seeded week that has planned appointments.
    2. Insert a closed `branch_special_hours` row for it, shaped as fixtures' `seedSpecialHours`.
    3. Run again with `today + 7`.
    4. The run resolves, no seeded appointment falls on that date, and `skipped` is greater than 0.
  - `later day`: a run with `today + 7` creates new periods for the new week and throws nothing.
- [ ] **Step 2: Run them and see them fail.**
- [ ] **Step 3: Implement** both functions.
- [ ] **Step 4: Run them and see them pass.** Then run `npx -y pnpm@12.4.1 typecheck`. Expected: exit 0.
- [ ] **Step 5: Commit.** `feat(local-seed): appointments with funding, events and windows`

### Task 5: CLI, docs and a real run

**Files:**
- Create: `apps/api/src/local-seed/cli.ts`
- Modify: `package.json` (add the script `"seed:local": "pnpm --filter @omni/api exec tsx src/local-seed/cli.ts"`)
- Modify: `scripts/android-device.sh` (one closing line naming `seed:local`)
- Modify: `apps/android/README.md`, `docs/STATUS.md`, `docs/WORKLOG.md` and `FILE_MANIFEST.json` (through `node scripts/update-manifest.mjs`)
- Test: `apps/api/test/local-seed/cli.test.ts`

**Interfaces.** Consumes everything above. Produces:

```ts
export async function localSeedMain(
  out: (line: string) => void, deps?: { ownerUrl?: string; now?: Temporal.Instant },
): Promise<number>; // 0 done, 2 refused, 1 database error
```

The `deps` argument is for tests only; the module's `main` passes nothing.

**What the CLI does, in order:**

1. Connect to the owner URL. Connection refused or a timeout prints `The local stack is not running. Start it with: npx -y pnpm@12.4.1 db:start` and returns 2.
2. If `LANDMARK.branchId` does not exist, print `Run bash scripts/android-device.sh first (it creates the local Landmark branch).` and return 2.
3. `ALTER ROLE app_worker_authenticator PASSWORD 'local-only-worker'`.
4. Build the roster and the plan, run Tasks 3 and 4 with target `LANDMARK`, and print:
   - created and skipped counts;
   - the sign-in table: role, the phone as `050-970-000N`, and the code `123456` "when the API runs with VERIFY_MODE=dev".

It never prints a database password.

- [ ] **Step 1: Write the failing test** `refusals`:
  - `ownerUrl` pointing at port 1 returns 2, and the output contains `db:start`;
  - an owner URL to the local stack, with the Landmark branch missing, returns 2. Use `deps.ownerUrl` with `options=-c search_path=…` only if you need it; otherwise skip this case when the branch exists, and say so.
- [ ] **Step 2: Run it and see it fail.** Then implement `cli.ts` and the script. Run it again and see it pass.
- [ ] **Step 3: Real run against the local Landmark.**
  1. `npx -y pnpm@12.4.1 seed:local`.
  2. Run it again.
  3. Quote both summaries: the second must show 0 created.

  Never run `db reset` here: it wipes the user's local Landmark.
- [ ] **Step 4: Docs.**
  - `apps/android/README.md`: a "Fake data" section listing the command, the sign-in table, that `db reset` (and so the gate) wipes the data, and the order after a reset (device script first, then `seed:local`).
  - A dated line in `docs/STATUS.md`.
  - A `docs/WORKLOG.md` handoff in the `docs/COLLABORATION.md` format.
  - `git add`, then `node scripts/update-manifest.mjs`.
- [ ] **Step 5: Verify.**
  - `npx -y pnpm@12.4.1 typecheck`;
  - `npx vitest run --project api apps/api/test/local-seed`;
  - `node --test scripts/` is unaffected.

  All must pass. Then commit `feat(local-seed): seed:local command and docs`.
