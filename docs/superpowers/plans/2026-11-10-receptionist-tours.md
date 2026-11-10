# Receptionist tours Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** receptionists book 10-minute tours for guests (name and phone only) for themselves; branch, vice and area managers and the chain admin book, move and cancel any receptionist's tours; the fitness manager only sees them. Tours show in the Windows and Android calendars and on the desk page, a button opens WhatsApp with a prepared message to the guest, staff mark whether the guest came and joined (joined is also detected automatically), the receptionist hears about changes others make, and guest details are erased 90 days after the tour.

**Architecture:** tours get their own table, `app.tours`, not rows in `app.appointments`: every appointment needs a member, a provider profile, an availability period and a package, and the funding triggers enforce that. A person's time is guarded once, across kinds, by a new table `app.staff_time_blocks`: one row per confirmed appointment or tour, kept by triggers on both tables, with one exclusion constraint on `(staff_id, slot)`. That stops a person's tour and their own appointment as trainer or consultant from overlapping (D123) without advisory locks, and future classes (which must "reserve a class instructor once") add rows to the same table. `app.provider_busy` also returns the person's tours, so time pickers never offer a time their tour holds. Tours reuse `app.check_branch_hours()`, so tour bookings and hours edits serialise on the same D153 lock as appointments. New `/branches/{branch_id}/tours` endpoints follow the booking-write pattern (`runIdempotent`, `expected_version`, domain rules in `packages/booking-domain`, PostgreSQL as the final guard); the tour list is its own paginated read, so the `Appointment` item type of `/calendar` stays unchanged for installed clients. `tour.*` outbox events become notices; a worker sweep erases guest details, and reads hide them after 90 days even if the sweep has not run. A trigger on `app.member_records` marks a tour "joined" when the guest's phone becomes an active member.

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Hono API, SQL migrations on Supabase PostgreSQL, Vitest (projects `domain`, `db`, `api`), Kotlin + Jetpack Compose (Android), Electron + React DOM (desktop).

**Spec:** `docs/DECISIONS.md` D382 (the tour rules), D396 (tours in the first pilot), D397-D404 (the user's answers of 2026-11-10) and the "Tours rulings" implementation note. Reviews folded in: a system-design pass and a senior UX/UI review (2026-11-10).

## Global Constraints

- A tour lasts exactly 10 minutes (`TOUR_MINUTES = 10`). Its start is on a 5-minute mark in Asia/Jerusalem, the whole tour is inside the branch's effective hours for that date (`fitsBranchHours`, D150, D151, D153), and it is not before the current 5-minute mark when booked or moved (`currentTourMark(now)`; a walk-in at 10:07 is booked 10:05-10:15; earlier gives `APPOINTMENT_IN_PAST`). No weekly availability, no Friday lock, no package, no credit.
- The giver is a staff member with an active `receptionist` grant at the branch; otherwise `TOUR_GIVER_INVALID` (422, new). One confirmed tour at a time per giver, and never overlapping the same person's confirmed appointment as provider, in either direction, in any branch: `SLOT_UNAVAILABLE` (409), raised by the `app.staff_time_blocks` exclusion (`23P01`, which `mapPgError` already maps). For tours that error carries `details.next_free_starts_at`: the giver's first free 5-minute start that day inside branch hours, or null.
- Branch hours change while tours exist (D154): tours are kept and carry `outside_branch_hours` exactly as appointments do (`booking/project.ts`), so providers and managers see them flagged.
- Permissions (`packages/booking-domain/src/roles.ts` GRANTS, mirrored in `app.role_permissions`): `tours.read` = R, M, V, F, A, X; `tours.manage_own` = R; `tours.manage` = M, V, A, X. A `tours.manage_own` holder books, moves, cancels, corrects and marks only tours they give, and never changes the giver. A `tours.manage` holder books for any receptionist of the branch and may change the giver on move. Area managers act only in their assigned branches, the chain admin in all (D397), through the existing branch-scope predicates. Clients derive `seesTours`, `booksOwnTours` and `booksAnyTour` from these permissions, never from role names.
- After a tour's start only a `tours.manage` holder may move or cancel it (as D141). Correcting the guest's name and phone is allowed to the giver and `tours.manage` at any time until the erase. Marking came (`attended`) and `joined` needs the tour to have started (`TOUR_NOT_STARTED`, 409, new) and works after the erase too. Every create, move, cancel, guest correction and mark writes an `audit_log` row.
- Attendance and joining (D401): `attended` is null (not marked), true or false; a no-show is `attended = false`, never a cancellation. `joined` is false until set by staff (`joined_source = 'staff'`) or by the backend (`'auto'`): when an `app.member_records` row of the same organization is inserted active, or becomes active, or gets a new phone while active, every confirmed, started, unerased tour of that organization with that guest phone and `joined = false` is marked joined. Tours whose guest was already an active member before the tour, cancelled tours and erased tours are never auto-marked.
- Cancel reasons (D402): `reason` is `guest_cancelled`, `guest_no_answer` or `other`; `note` (trimmed, 1-500) only with `other` and optional. The erase clears the note and keeps the reason.
- Visibility follows the acting role (D380): acting roles with `tours.read` see every tour of the branch; trainers, consultants and members see none and get `FORBIDDEN` on tour routes. A tour still blocks its giver's appointments for viewers who can't see it.
- Guest: `guest_name` trimmed, 1-80 characters; `guest_phone_e164` matching `PHONE_E164`; both required at booking. Clients take the phone through `normalizePhone` (050-… becomes +972…, foreign `+` numbers stay) and send E.164. 90 days after `ends_at` a sweep sets both to null, clears `cancel_note` and sets `guest_erased_at` (D398); the sweep runs in the worker (LAUNCH_READINESS O16), so the API also returns `guest: null` for any tour whose `ends_at` is more than 90 days ago, swept or not. Outbox payloads, audit rows, notices and logs never carry the guest's name or phone; `api_operations` keeps only a keyed request hash and a `result_reference`, so replays re-read the tour and show the erased state.
- WhatsApp (D399, D403): `GET .../tours/{id}/prepared-whatsapp?language=he|en` (default `he`; the client offers both on each send and stores nothing) returns `{ whatsapp_url, prepared_text, delivery_status: 'not_tracked' }`, built with `waUrl` (`apps/api/src/booking/whatsapp.ts`). The text names the tour's local date, time and the branch name, in gender-neutral wording. An erased guest gives `CONTACT_UNAVAILABLE`. Nothing is sent. No call button.
- Notices (D400): push plus inbox to the giver when the acting staff member is someone else: `tour_booked_for_you`, `tour_moved_for_you`, `tour_cancelled_for_you`, and `tour_taken_from_you` to the previous giver when the giver changes (the new giver gets `tour_booked_for_you`). No notice for one's own changes, for guest corrections, marks or auto-joins, and no reminders.
- Hebrew: nothing names the guest with a gendered noun or verb ("שם", "טלפון", "פרטי הקשר נמחקו"; attendance as nouns, e.g. "הגעה", "הצטרפות"); a tour block whose guest was erased shows just "סיור". Notices put the actor's action in the passive ("הסיור שלך הוזז") with the actor's name separately; parts addressed to the reader follow the reader's form (slash fallback). All new Hebrew is a proposal, listed in the PR for the user's review.
- Colour: tours use palette key `violet` (`defaultColourKey('tour')`); no per-viewer colour override. Colour is never the only cue: every tour block carries a "Tour" label or icon and an accessible name "Tour, guest name, time range, giver".
- New error codes go into `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts` (en + he). Notice templates go into `packages/booking-domain/src/messages.ts` with the three Hebrew forms.
- Migration: `supabase/migrations/20261110000100_tours.sql` (Task 3). Kotlin models and strings are regenerated in Task 7 only (`openapi:kotlin`, `strings:kotlin`).
- After `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Docs keep their line endings (`.claude/rules/docs.md`). Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Synthetic data only. Never use role-name string literals in `apps/api/src` (use `ROLE.x`; `apps/api/test/role-literals.test.ts`). Load the frontend-design skill before any styling or layout change (D143/D144: yellow never text on white).

## Review Focus

1. **A receptionist who is also a consultant** books a tour over their own consultant meeting, and a meeting is booked over their tour, including both at once from two connections: each is refused with `SLOT_UNAVAILABLE`, and exactly one row survives; the consultant time picker never offers a time the tour holds. Moving, handing off or cancelling an appointment moves or frees its time block. Test: Task 3, step 1.
2. **Two managers book the same receptionist at overlapping times at once**: one gets 201, the other `SLOT_UNAVAILABLE` with `next_free_starts_at`, and an idempotent replay of the winner returns the same tour. Test: Task 4, step 1.
3. **A walk-in booked with "Now"**: the dialog opened at 10:04, Now pressed at 10:07 books 10:05-10:15 and never `APPOINTMENT_IN_PAST`; Friday 16:55 with closing at 17:00 is `OUTSIDE_BRANCH_HOURS` and 16:50 passes. Tests: Task 2, step 1 and Task 9, step 1.
4. **A tour whose guest was erased** still lists with `guest: null` and keeps its marks and cancel reason; `prepared_whatsapp` and `edit_guest` are not in `allowed_actions`, the route answers `CONTACT_UNAVAILABLE`; a tour that ended 89 days ago keeps its guest. Test: Task 5, step 1.
5. **Automatic "joined"**: a guest whose phone becomes an active member after the tour started is marked joined (`auto`) once; a phone that was already an active member before the tour, a tour not yet started, a cancelled tour and an erased tour are not; a later reactivation does not unmark or double-mark. Test: Task 3, step 1.

---

### Task 1: Decisions and scope docs (done)

**Files:**
- Modify: `docs/DECISIONS.md` (D396-D404 after D395; the "Tours rulings" note at the end of "Implementation notes"), `AGENTS.md`, `CLAUDE.md`, `docs/pilot/README.md`, `docs/PERMISSIONS.md`, this plan.

- [x] **Step 1:** Edit with a byte-preserving Python script (`.claude/rules/docs.md`).
- [x] **Step 2:** `git add` them, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit (`d4e62427` for D396-D400; the plan revision commit for D401-D404).

### Task 2: Domain rules, permissions and copy

**Files:**
- Create: `packages/booking-domain/src/tours.ts`, `packages/booking-domain/test/tours.test.ts`
- Modify: `packages/booking-domain/src/roles.ts` (GRANTS), `src/colours.ts` (`'tour'` → `violet`), `src/errors.ts` (`TOUR_GIVER_INVALID: 422`, `TOUR_NOT_STARTED: 409`), `src/messages.ts` (four templates), `src/index.ts` (exports), `packages/strings/src/errors.ts`, the existing role-matrix and message tests that enumerate permissions or templates.

**Interfaces:**
- Produces, from `@omni/booking-domain`:
  - `TOUR_MINUTES = 10`; `TOUR_CANCEL_REASONS = ['guest_cancelled', 'guest_no_answer', 'other'] as const`, `type TourCancelReason`
  - `type TourAction = 'move' | 'cancel' | 'edit_guest' | 'mark' | 'prepared_whatsapp'` (always returned in this order)
  - `type TourFacts = { giverStaffId: string; status: 'confirmed' | 'cancelled'; startsAt: Temporal.Instant; guestErased: boolean }`
  - `tourAllowedActions(actor: Actor, tour: TourFacts, now: Temporal.Instant): TourAction[]` and `assertTourCan(action: TourAction, actor: Actor, tour: TourFacts, now: Temporal.Instant): void` (throws `FORBIDDEN`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_IN_PAST` for move/cancel after start, `TOUR_NOT_STARTED` for mark before start, `CONTACT_UNAVAILABLE` for edit_guest or prepared_whatsapp once erased, in that order, as `assertCan`)
  - `mayBookTourFor(actor: Actor, giverStaffId: string): boolean`
  - `currentTourMark(now: Temporal.Instant): Temporal.Instant` (the 5-minute mark at or before `now`)
  - `checkTourStart(startsAt: Temporal.Instant, now: Temporal.Instant, regular: readonly RegularHoursRow[], specials: readonly SpecialDate[]): void` (throws `INVALID_REQUEST` off a 5-minute mark, `APPOINTMENT_IN_PAST` before `currentTourMark(now)`, `OUTSIDE_BRANCH_HOURS`)
  - `nextFreeTourStart(from: Temporal.Instant, now: Temporal.Instant, busy: readonly { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[], regular: readonly RegularHoursRow[], specials: readonly SpecialDate[]): Temporal.Instant | null` (the first start at or after `from` and `currentTourMark(now)`, on the same local date, that passes `checkTourStart` and overlaps no busy range)
  - permissions `tours.read`, `tours.manage_own`, `tours.manage`; templates `tour_booked_for_you`, `tour_moved_for_you`, `tour_cancelled_for_you`, `tour_taken_from_you`, each with `actor_name: string` and `starts_at: Temporal.Instant` (`tour_moved_for_you` has `from` and `to` instead of `starts_at`).

- [ ] **Step 1: Write the failing tests** in `tours.test.ts`:
  - permissions: `can(ROLE.receptionist, 'tours.manage_own')`, `can(ROLE.fitness_manager, 'tours.read')` and not `'tours.manage'`; `'tours.manage'` for manager, vice, area, chain; trainers and consultants hold no `tours.*`;
  - `tourAllowedActions`: a receptionist on their own future tour gets `['move', 'cancel', 'edit_guest', 'prepared_whatsapp']`; on their own started tour `['edit_guest', 'mark', 'prepared_whatsapp']`; on another receptionist's tour `['prepared_whatsapp']`; a vice manager after start gets all five; the fitness manager gets `['prepared_whatsapp']`; an erased guest on the receptionist's own past tour gives `['mark']`; a cancelled tour gives `[]`; trainer, consultant and member get `[]`;
  - `mayBookTourFor`: the receptionist for themselves only; a manager for anyone; the fitness manager for nobody;
  - `currentTourMark` of 10:07:09 is 10:05:00; of 10:05:00 is 10:05:00;
  - `checkTourStart` with Landmark hours (Fri 07:00-17:00): Friday 16:50 passes, 16:55 throws `OUTSIDE_BRANCH_HOURS`, 10:03 throws `INVALID_REQUEST`, 10:05 at now = 10:07 passes, 10:00 at now = 10:07 throws `APPOINTMENT_IN_PAST`, a special closed date throws `OUTSIDE_BRANCH_HOURS`; on 2027-03-26 (Israel's spring DST change) 10:00 local passes and the tour ends at 10:10 local;
  - `nextFreeTourStart` from 10:00 with busy 10:00-10:30 gives 10:30; with busy until 16:55 on a Friday gives null; from 05:30 on a Sunday (opening 06:00) gives 06:00; with `now` at 10:07 and `from` 09:00 gives 10:05;
  - `defaultColourKey('tour') === 'violet'`; each new template renders he (masculine, feminine, slash) and en, with the actor's action in the passive in he.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project domain packages/booking-domain/test/tours.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. `tourAllowedActions` reads permissions through `can()`, never role names (D290).
- [ ] **Step 4:** Run the whole domain project and `npx -y pnpm@12.4.1 typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(domain): tour rules, permissions and notices`.

### Task 3: `app.tours` and its guards

**Files:**
- Create: `supabase/migrations/20261110000100_tours.sql`, `tests/integration/db/tours.test.ts`
- Modify: `tests/integration/db/roles-permissions.test.ts` (policy and permission inventory), `tests/integration/db/support/fixtures.ts` if a receptionist-with-consultant-grant fixture is missing.

**Interfaces:**
- Produces:
  - `app.tours (id, organization_id, branch_id, giver_staff_id, starts_at, ends_at, slot tstzrange GENERATED, status 'confirmed'|'cancelled', guest_name text NULL, guest_phone_e164 text NULL, guest_erased_at timestamptz NULL, attended boolean NULL, joined boolean NOT NULL DEFAULT false, joined_source text NULL 'auto'|'staff', joined_at timestamptz NULL, created_by_account_id, created_by_staff_id, created_by_role, cancelled_at, cancelled_by_staff_id, cancel_reason text NULL, cancel_note text NULL, version bigint, created_at, updated_at)` with indexes `(organization_id, branch_id, starts_at, id)`, `(ends_at) WHERE guest_erased_at IS NULL` and `(organization_id, guest_phone_e164) WHERE guest_erased_at IS NULL AND status = 'confirmed' AND NOT joined`; exclusion `tours_giver_no_overlap (giver_staff_id WITH =, slot WITH &&) WHERE status = 'confirmed'`
  - `app.staff_time_blocks (organization_id, staff_id, source_kind 'appointment'|'tour', source_id, slot, PRIMARY KEY (source_kind, source_id))` with exclusion `staff_time_blocks_no_overlap (staff_id WITH =, slot WITH &&)`, no app_api access
  - `app.provider_busy(uuid, timestamptz, timestamptz)` replaced (same signature and grants) to also return the person's confirmed tours in the context branch
  - triggers `member_records_tour_joined_ins` / `_upd` on `app.member_records`
  - `app.tour_guest_erase_sweep(p_limit int) RETURNS int`; the three permissions in `app.role_permissions`.

- [ ] **Step 1: Write the failing db tests** (app_api context helpers as the other db tests):
  - CHECKs: `ends_at = starts_at + 10 min`; guest columns are both set and `guest_erased_at` null, or both null and `guest_erased_at` set; a cancelled row has `cancelled_at` and a `cancel_reason` in the three values, a confirmed row has neither; `cancel_note` only with `other`; `joined`, `joined_source` and `joined_at` are all set or all unset;
  - the giver needs an active receptionist grant at the branch (trigger, `TOUR_GIVER_INVALID`); a tour outside branch hours is refused by `app.check_branch_hours()` (`20261019000600_hardening.sql:192`, generic on the row's org, branch, start and end; attach it as appointments do), and a tour insert waits while another transaction edits that branch's hours;
  - time blocks: the migration backfills one block per confirmed appointment (count equals confirmed appointments); booking, moving, handing off (provider change) and cancelling an appointment, and booking, moving (also to another giver) and cancelling a tour, insert, update or delete exactly the matching block; a guest correction or a mark leaves the block alone;
  - overlap: two tours of one giver collide; a person with receptionist and consultant grants can't get a tour over their confirmed meeting nor a meeting over their tour (`23P01` on `staff_time_blocks_no_overlap`), sequentially and from two connections at once (as `concurrency.test.ts`), exactly one row surviving; the same person's tour in branch A and meeting in branch B collide; a cancelled tour blocks nothing; every existing appointments db test still passes;
  - `app.provider_busy` for that person returns both the meeting and the tour, ordered by start; a member asking about their trainer sees no change;
  - Review Focus 5: inserting an active member record with the guest's phone after the tour started sets `joined = true`, `joined_source = 'auto'`, `joined_at`; reactivating an inactive member and changing an active member's phone to the guest's phone do the same; an active member inserted before the tour started, a future tour, a cancelled tour, an erased tour and a tour in another organization stay unmarked; a tour already marked joined by staff keeps `joined_source = 'staff'`; an update that sets `active = true` on an already active member marks nothing;
  - RLS: insert as a receptionist only with `giver_staff_id` = the context staff; as manager, vice, area manager in an assigned branch, chain admin for any receptionist; the fitness manager, trainers, consultants and members can't insert; select only with `tours.read` in the acting role; update only by the giver (`tours.manage_own`) or `tours.manage`, and a `tours.manage_own` update can't change `giver_staff_id`; no delete; `version` bumps; nothing crosses org or branch;
  - `app.tour_guest_erase_sweep(500)` (as the worker role) erases a tour that ended 90 days and a minute ago (guest columns and `cancel_note` null, `guest_erased_at` set, `cancel_reason`, `attended` and `joined` kept) and returns 1; leaves one that ended 89 days ago; a second run returns 0; app_api can't call it.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/tours.test.ts`. Expected: FAIL (relation missing).
- [ ] **Step 3: Write the migration.** Load the supabase-postgres-best-practices skill first. Follow `20261019000500_appointments_credits.sql` for the table shape and `20261027000300_couple_requests.sql` for touch-version and no-delete triggers; policies carry the org and branch predicates and `app.actor_can()`, as in `20261101000210_permission_policies.sql`. The time blocks: `AFTER INSERT OR UPDATE` row triggers on `app.appointments` (person = `provider_staff_id`) and `app.tours` (person = `giver_staff_id`), `SECURITY DEFINER` with `search_path = ''`, upsert the block while the row is confirmed and delete it once cancelled; they fire only when the slot, the person or the status changes. Keep `appointments_provider_no_overlap` as it is. `provider_busy`: `CREATE OR REPLACE` with a `UNION ALL` of the person's confirmed tours under the same session and branch conditions, then re-run its `REVOKE`/`GRANT`. The joined triggers: `AFTER INSERT ... WHEN (NEW.active)` and `AFTER UPDATE OF active, phone_e164 ... WHEN (NEW.active AND (OLD.active IS DISTINCT FROM NEW.active OR OLD.phone_e164 IS DISTINCT FROM NEW.phone_e164))`, `SECURITY DEFINER`, `search_path = ''`; they update matching tours (same organization, `guest_phone_e164 = NEW.phone_e164`, confirmed, `starts_at <= now()`, unerased, `NOT joined`) and the tours update guard lets that path through.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run db:reset`, then the new file, then the whole db project. Expected: all pass.
- [ ] **Step 5:** Commit `feat(db): tours, one at a time per person, auto-joined, guest erasure`.

### Task 4: Contract and API routes

**Files:**
- Create: `packages/api-contract/src/tours.ts`, `apps/api/src/tours/{book,move,cancel,guest,marks,load,project}.ts`, `apps/api/src/routes/tours.ts`, `apps/api/test/tours.test.ts`
- Modify: `packages/api-contract/src/index.ts`, `packages/api-contract/src/openapi/manifest.ts`, `packages/api-contract/openapi.json` (regenerated: `npx -y pnpm@12.4.1 openapi:generate`), `apps/api/src/app.ts` (mount `tourRoutes(deps)` under `/api/v1`), `apps/api/test/contract-responses.test.ts` if it lists operations.

**Interfaces:**
- Consumes: Task 2 (`checkTourStart`, `nextFreeTourStart`, `tourAllowedActions`, `assertTourCan`, `mayBookTourFor`, `TOUR_MINUTES`, `TOUR_CANCEL_REASONS`), Task 3 (`app.tours`, `app.provider_busy`).
- Produces (contract `Tour`): `{ id, branch_id, giver_staff_id, giver_name, starts_at, ends_at, status, guest: { name, phone_e164 } | null, guest_erased: boolean, attended: boolean | null, joined: boolean, joined_source: 'auto' | 'staff' | null, cancel_reason: TourCancelReason | null, cancel_note: string | null, outside_branch_hours?: boolean, created_by_name, version, allowed_actions: TourAction[], colour: { key: 'violet' } }`. `guest` and `cancel_note` are null and `guest_erased` true once erased or once `ends_at` is more than 90 days ago.
  - `GET /branches/{branch_id}/tours?from=&to=&giver_staff_id=&limit=&cursor=` → the list envelope of `GET .../calendar` (`okList`, `next_cursor`, `has_more`, `as_of`), the same `assertRange` limits, confirmed tours only, ordered by `(starts_at, id)`
  - `GET /branches/{branch_id}/tours/{id}` → `Tour` (cancelled ones too)
  - `POST /branches/{branch_id}/tours` body `{ giver_staff_id?, starts_at, guest_name, guest_phone_e164 }` → 201 `Tour` (`giver_staff_id` defaults to the acting staff)
  - `POST /branches/{branch_id}/tours/{id}/move` body `{ starts_at, giver_staff_id?, expected_version }` → `Tour`
  - `POST /branches/{branch_id}/tours/{id}/cancel` body `{ expected_version, reason, note? }` → `Tour`
  - `POST /branches/{branch_id}/tours/{id}/guest` body `{ guest_name, guest_phone_e164, expected_version }` → `Tour`
  - `POST /branches/{branch_id}/tours/{id}/marks` body `{ attended?: boolean | null, joined?: boolean, expected_version }` (at least one field) → `Tour`; setting `joined` writes `joined_source = 'staff'`
  - `GET /branches/{branch_id}/tours/{id}/prepared-whatsapp?language=` → `{ whatsapp_url, prepared_text, delivery_status }`
  - `GET /branches/{branch_id}/tour-givers?starts_at=` → `{ data: { staff_id, display_name, free?: boolean }[] }`, the branch's active receptionists, for `tours.read` holders; `free` only when `starts_at` is given
  - `SLOT_UNAVAILABLE` on create and move carries `details: { next_free_starts_at: string | null }` from `nextFreeTourStart` over `app.provider_busy` of the giver
  - outbox rows `tour.created`, `tour.moved`, `tour.cancelled` only (aggregate kind `tour`, dedup key `tour:<id>:<version>`), payload `{ tour_id, giver_staff_id, previous_giver_staff_id?, actor_staff_id, starts_at, from?, to? }`; idempotency operation kinds `tour.create`, `tour.move`, `tour.cancel`, `tour.edit_guest`, `tour.mark`, storing only `{ tour_id }` as the result reference.

- [ ] **Step 1: Write the failing API tests** in `tours.test.ts` (the `book.test.ts` harness): every route's happy path per role; a receptionist booking for another receptionist → `FORBIDDEN`; the fitness manager booking → `FORBIDDEN`, listing and `tour-givers` → 200; trainer and consultant listing → `FORBIDDEN`; one person with receptionist and consultant grants: acting as consultant → `FORBIDDEN`, acting as receptionist → the branch's tours; `TOUR_GIVER_INVALID` for a trainer as giver; Review Focus 2 (two concurrent bookings, the loser's `next_free_starts_at`, then an idempotent replay); a stale `expected_version` → `VERSION_CONFLICT`; a receptionist moving their tour after start → `APPOINTMENT_IN_PAST`, a manager → 200 with an `audit_log` row; a manager moving the giver to another receptionist writes `previous_giver_staff_id`; cancel with `other` and a note, with `guest_no_answer` and no note, and with a note on `guest_cancelled` → `INVALID_REQUEST`; the receptionist corrects the guest's phone after start → 200, audited, no outbox row; marks before start → `TOUR_NOT_STARTED`, after start → 200 with `joined_source = 'staff'`; `prepared_text` contains the local date, time and branch name and `whatsapp_url` starts `https://wa.me/972`; no outbox payload, audit row or `api_operations` row contains the guest's name or phone; a tour that ended 91 days ago and was never swept reads `guest: null` and `cancel_note: null`; a tour outside hours shrunk after booking reads `outside_branch_hours: true`; the list pages with `limit=2` across three tours; `tour-givers?starts_at=` marks a busy receptionist `free: false`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/tours.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Write the contract, the route file and `apps/api/src/tours/*`, following `routes/booking-write.ts` (`runIdempotent`, `DB_ONLY`, `mapPgError`, the locked clock) and `routes/booking-contact.ts` (the prepared reminder). Load branch hours the way `booking/containment.ts` does.
- [ ] **Step 4:** Run the new file, the whole api project, `npx -y pnpm@12.4.1 openapi:check` and `typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(api): tour routes`.

### Task 5: Tour notices and the guest erase sweep

**Files:**
- Create: `apps/api/test/tour-notices.test.ts`
- Modify: `apps/api/src/worker/handlers.ts` (handlers for the three kinds, `Target` gains `'tour'`), `apps/api/src/worker/sweeps.ts` (`tourGuestsErased` count from `app.tour_guest_erase_sweep`), the inbox projection if it validates target kinds, a migration only if a notice CHECK lists target kinds (`20261110000200_tour_notices.sql`).

- [ ] **Step 1: Write the failing tests:** a manager books, moves and cancels a receptionist's tour → that receptionist gets one notice per action with `target { kind: 'tour', id }`; the receptionist's own actions, a manager's guest correction and a manager's marks → no notice; a giver change → `tour_taken_from_you` to the old giver and `tour_booked_for_you` to the new; a giver who lost the receptionist grant gets nothing; notice bodies carry no guest name or phone; `runSweeps` reports `tourGuestsErased` and Review Focus 4 through the API after the sweep.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement with `put(ctx, { staffId }, key, args, 'appointment', { kind: 'tour', id })` and `resolveRecipient` as the existing handlers do.
- [ ] **Step 4:** Run the file and the api project. Expected: pass.
- [ ] **Step 5:** Commit `feat(worker): tour notices and guest erasure`.

### Task 6: Tours in the local fake data

**Files:**
- Modify: `apps/api/src/local-seed/{schedule,write,cli}.ts`, `apps/api/test/local-seed/*` (the existing seed tests), `apps/android/README.md` ("Fake data").

- [ ] **Step 1: Write the failing test:** the schedule gives each of the two receptionists 1-3 tours per open day across the same past-and-next-two-weeks window, on 5-minute marks inside branch hours, never overlapping, with at least one back-to-back pair; past tours carry a mix of marks (came, didn't come, unmarked, some joined by staff); one tour that ended 100 days ago is written already erased (guest null, `guest_erased_at` set); synthetic guests (`+97250980xxxx` numbers, made-up names, none matching a seeded member); a second run adds none.
- [ ] **Step 2-4:** Run, implement (tours written with plain inserts in the seed's transaction, counted in the summary as `tours`), run the seed tests, then `npx -y pnpm@12.4.1 seed:local` against the local stack. Expected: tours created on the first run, 0 on the second.
- [ ] **Step 5:** Commit `feat(local-seed): receptionist tours`.

### Task 7: Shared strings and generated Android models

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `catalog.en.ts`, `packages/strings/test/strings.test.ts`; regenerate `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (`strings:kotlin`) and the Android API models (`openapi:kotlin`).

- [ ] **Step 1:** Add keys under `tours.*` (en, and he per the Global Constraints' Hebrew rules): the label "Tour" / "סיור", "Tours" (filter chip), "New tour", "My tours", "Now", "Book at {time}", the range "{from}-{to}", "Name" / "שם", "Phone" / "טלפון", the phone error, giver, "busy" (giver picker), "Contact details erased" / "פרטי הקשר נמחקו", move, cancel, the three cancel reasons and the note field, correct details, attendance (came / didn't come / not marked), joined (yes / no, "detected automatically"), "WhatsApp" with the Hebrew / English choice, the confirm texts, the empty states (calendar, desk today), the accessible block name, and the inbox labels for the four notices. Reuse `appointments.reminderOpened`, `appointments.whatsappMissing` (Kotlin `K.APPOINTMENTS_WHATSAPP_MISSING`) and `appointments.outsideHours`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run packages/strings`, `strings:kotlin`, `openapi:kotlin`, then `bash scripts/android-gate.sh` compiles. Expected: pass.
- [ ] **Step 3:** Commit `feat(strings): tour copy, regenerated Android models`.

### Task 8: Shared client logic

**Files:**
- Modify: `packages/client-core/src/staff.ts` (`StaffPowers`), `packages/client-core/src/layout.ts` and `lanes.ts` (tour items), their tests.

**Interfaces:**
- Produces: `StaffPowers.seesTours` (`tours.read`), `booksOwnTours` (`tours.manage_own`), `booksAnyTour` (`tours.manage`); `layoutDay(d, appts, free, opts, tours?: readonly Tour[])` whose items carry `kind: 'appointment' | 'tour'`; lane placement uses a tour's true height (no `minHeight`), appointments keep theirs.

- [ ] **Step 1: Write the failing tests:** `staffPowers` for receptionist, fitness manager, manager and consultant (consultant: all three false); three back-to-back tours 10:00-10:30 plus a 10:00-10:30 meeting lay out as two lanes, the tours stacked in one; a lone tour beside nothing takes the full width.
- [ ] **Step 2-4:** Run `npx -y pnpm@12.4.1 exec vitest run packages/client-core` (FAIL), implement, run again and `typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(client-core): tour powers and layout`.

### Task 9: Windows app

**Files:**
- Create: `apps/desktop/src/renderer/tours/{api.ts,TourDialog.tsx,TourDetail.tsx,CancelTourDialog.tsx,tours.css}`, `apps/desktop/test/renderer/tours/tours.test.tsx`
- Modify: `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS`) and `src/main/api-bridge.ts` (the nine tour calls); `renderer/app/App.tsx` (receptionists open on the desk page, D404; pass `onOpenTarget` to `InboxPage` and route appointment and tour targets); `renderer/inbox/InboxPage.tsx` (an open button for `tour` targets); `renderer/desk/DeskPage.tsx` ("New tour" beside the existing booking button) and `desk/DeskToday.tsx` (today's tours with their marks); `renderer/calendar/CalendarPage.tsx` (a "New tour" button beside "New appointment" when `booksOwnTours || booksAnyTour`; an `openTour` prop), `useCalendar.ts` (fetch tours when `seesTours`, following `next_cursor`), `TimeGrid.tsx` and `AppointmentBlock.tsx` (a compact tour block at its true height, one clipped line "Tour · first name" or just "Tour" when erased, full text in the tooltip and accessible name; `canDrag` false), `MonthView.tsx` (appointments before tours within `MAX_CHIPS`), `ListView.tsx` (load tours up to the last loaded appointment's day, then interleave by start), `DetailPane.tsx` (route a tour to `TourDetail`), `ProviderFilter.tsx` (receptionists as givers in the "All providers" view, filtering tours by `giver_staff_id`), `TypeFilter.tsx` and `typeFilterPref.ts` (a "Tours" chip for `seesTours` with the fixed id `__tours`).

- [ ] **Step 1: Write the failing tests** (`fakeApi.ts` fixtures):
  - a receptionist's app opens on the desk page and lists today's tours; a manager's opens on the calendar;
  - tours show in day, week, month and list views; the "Tours" chip hides and shows them; a trainer's and a consultant's calendar never request tours;
  - New tour from the desk page and the calendar: the name field has focus and Enter books; date defaults to today; pressing Now at 10:07 (dialog opened at 10:04) sends 10:05; the time field steps by 5 minutes; the range "10:05-10:15" shows before booking; the phone field (`type="tel"`, `dir="ltr"`) turns 050-1234567 into +97250… and keeps what was typed beside an inline error when invalid; a receptionist gets no giver picker, a manager picks from `tour-givers?starts_at=` with busy givers marked;
  - `SLOT_UNAVAILABLE` with `next_free_starts_at` shows a one-press "Book at 10:30" that books it; with null, the dialog says no time is free that day;
  - after booking, the tour's detail opens; WhatsApp offers Hebrew and English, calls `prepared-whatsapp` with the chosen language and opens the returned `wa.me` URL through the existing `links.ts` allow-list; move and cancel follow `allowed_actions`; cancel requires a reason and shows the note field only for Other; correct details and the came/joined marks follow `allowed_actions`, and an auto-joined tour says so;
  - an erased tour shows "Contact details erased", its marks, and no WhatsApp or correct-details button;
  - a tour notice in the inbox opens the tour; an appointment notice opens the appointment;
  - tour blocks don't drag; three back-to-back tours stack in one lane.
- [ ] **Step 2-4:** Run `npx -y pnpm@12.4.1 test:desktop` (FAIL), implement (frontend-design skill first), run again and `typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): tours`.

### Task 10: Android app

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/{TourBookScreen.kt,TourBookViewModel.kt,TourDetailScreen.kt,TourDetailViewModel.kt}`, tests beside the existing staff calendar tests.
- Modify: `api/Endpoints.kt` (the nine calls); `staff/StaffRules.kt` (`seesTours`, `booksOwnTours`, `booksAnyTour` from permissions); `appointments/staff/ProviderPicker.kt` and `StaffCalendarViewModel.kt` (tour givers as picker entries, "My tours" first and the default for a receptionist; on a giver entry the FAB opens New tour directly), `StaffCalendarScreen.kt`; `calendar/DayTimeline.kt` and `WeekGrid.kt` (tour items, lanes by true height, compact block, no drag); `appointments/Colours.kt` (`tour` → violet); `shell/Tabs.kt` (routes `appointments/tours/new` and `appointments/tours/{id}`, so the tab stays highlighted); `home/HomeScreen.kt` (a "New tour" button when `booksOwnTours || booksAnyTour`); `inbox/NotificationTap.kt` (a `tourId`) and `inbox/InboxDetailScreen.kt` (open the tour). The phone field uses `normalizePhone` (`onboarding/Phone.kt`).

- [ ] **Step 1: Write the failing Robolectric tests** matching Task 9's list where Android has the screen (no desk-page start, D404 is Windows only; the picker's "My tours" default instead of the type chip; Home's New tour button; the WhatsApp action uses `ExternalLinks.open` and accepts only `https://`; no call button).
- [ ] **Step 2-4:** Run `bash scripts/android-gate.sh` (FAIL), implement (frontend-design skill first), run the gate again. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): tours`.

### Task 11: Docs, gate and handoff

**Files:**
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md`, `docs/pilot/DATA_MODEL_AND_API.md` (the tour table, `staff_time_blocks`, the joined triggers and routes), `docs/API.md` if it lists routes, `docs/DATABASE.md`, `docs/FRONTEND_PLAN.md` (the desk page as the receptionist's Windows start, D404), `docs/pilot/LAUNCH_READINESS.md` (a new item: the privacy policy at bookandry.com/privacy names tour guests' data, its purposes, including matching the phone against members to mark "joined", and the 90-day erase; the owner publishes it; guest erasure needs the worker, O16).

- [ ] **Step 1:** `bash scripts/gate.sh` and `bash scripts/android-gate.sh`. Expected: pass (record actual counts).
- [ ] **Step 2:** On the emulator (`bash scripts/android-device.sh`, then `seed:local`) sign in as 050-970-0004 (receptionist) and 050-970-0001 (manager): book a walk-in with Now, move and cancel a tour, mark came and joined, open WhatsApp; check the receptionist's inbox after the manager's change and open the tour from it.
- [ ] **Step 3:** Docs with the byte-preserving script, the manifest, commit, push, PR with auto-merge, the new Hebrew listed in the PR body for the user's review.
