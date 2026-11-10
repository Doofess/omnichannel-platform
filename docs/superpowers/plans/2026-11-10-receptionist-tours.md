# Receptionist tours Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** receptionists book 10-minute tours for guests (name and phone only) for themselves; branch, vice and area managers and the chain admin book, move and cancel any receptionist's tours; the fitness manager only sees them. Tours show in the Windows and Android calendars, a button opens WhatsApp with a prepared message to the guest, the receptionist hears about changes others make, and guest details are erased 90 days after the tour.

**Architecture:** tours get their own table, `app.tours`, not rows in `app.appointments`: every appointment needs a member, a provider profile, an availability period and a package, and the funding triggers enforce that. One tour at a time per receptionist is an exclusion constraint; a trigger pair on `app.tours` and `app.appointments`, serialised by a per-staff advisory lock, stops a person's tour and their own appointment (as trainer or consultant) from overlapping (D123). New `/branches/{branch_id}/tours` endpoints follow the booking-write pattern (`runIdempotent`, `expected_version`, domain rules in `packages/booking-domain`, PostgreSQL as the final guard). The clients fetch tours beside appointments and draw them as their own blocks. `tour.*` outbox events become notices; a worker sweep erases guest details.

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Hono API, SQL migrations on Supabase PostgreSQL, Vitest (projects `domain`, `db`, `api`), Kotlin + Jetpack Compose (Android), Electron + React DOM (desktop).

**Spec:** `docs/DECISIONS.md` D382 (the tour rules), D396 (tours in the first pilot), D397-D400 (the user's answers of 2026-11-10) and the "Tours rulings" implementation note (Task 1 adds D396-D400 and the note).

## Global Constraints

- A tour lasts exactly 10 minutes (`TOUR_MINUTES = 10`). Its start is on a 5-minute mark in Asia/Jerusalem, the whole tour is inside the branch's effective hours for that date (`fitsBranchHours`, D150, D151, D153), and it is not in the past when booked or moved (`APPOINTMENT_IN_PAST`). No weekly availability, no Friday lock, no package, no credit.
- The giver is a staff member with an active `receptionist` grant at the branch; otherwise `TOUR_GIVER_INVALID` (422, new). One confirmed tour at a time per giver, and never overlapping the same person's confirmed appointment as provider, in either direction: `SLOT_UNAVAILABLE` (409).
- Permissions (`packages/booking-domain/src/roles.ts` GRANTS, mirrored in `app.role_permissions`): `tours.read` = R, M, V, F, A, X; `tours.manage_own` = R; `tours.manage` = M, V, A, X. A `tours.manage_own` holder books, moves and cancels only tours they give, and never changes the giver. A `tours.manage` holder books for any receptionist of the branch and may change the giver on move. Area managers act only in their assigned branches, the chain admin in all (D397), through the existing branch-scope predicates.
- After a tour's start only a `tours.manage` holder may move or cancel it (as D141); every create, move and cancel writes an `audit_log` row.
- Visibility follows the acting role (D380): acting roles with `tours.read` see every tour of the branch; trainers, consultants and members see none and get `FORBIDDEN` on tour routes. A tour still blocks its giver's appointments for viewers who can't see it.
- Guest: `guest_name` trimmed, 1-80 characters; `guest_phone_e164` matching `PHONE_E164`; both required at booking. No link to member records and no check against them. 90 days after `ends_at` a sweep sets both to null and sets `guest_erased_at` (D398). Outbox payloads, audit rows and notices never carry the guest's name or phone.
- WhatsApp (D399): `GET .../tours/{id}/prepared-whatsapp?language=he|en` (default `he`) returns `{ whatsapp_url, prepared_text, delivery_status: 'not_tracked' }`, built with `waUrl` (`apps/api/src/booking/whatsapp.ts`). The text names the tour's local date, time and the branch name, in gender-neutral wording (a guest has no form of address). An erased guest gives `CONTACT_UNAVAILABLE`. Nothing is sent.
- Notices (D400): push plus inbox to the giver when the acting staff member is someone else: `tour_booked_for_you`, `tour_moved_for_you`, `tour_cancelled_for_you`, and `tour_taken_from_you` to the previous giver when the giver changes (the new giver gets `tour_booked_for_you`). No notice for one's own changes, no reminders.
- Colour: tours use palette key `violet` (`defaultColourKey('tour')`); no per-viewer colour override for tours.
- New error codes go into `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts` (en + he). Notice templates go into `packages/booking-domain/src/messages.ts` with the three Hebrew forms. All new Hebrew is a proposal, listed in the PR for the user's review.
- Migration: `supabase/migrations/20261110000100_tours.sql` (Task 3). Kotlin models and strings are regenerated in Task 7 only (`openapi:kotlin`, `strings:kotlin`).
- After `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Docs keep their line endings (`.claude/rules/docs.md`). Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Synthetic data only. Never use role-name string literals in `apps/api/src` (use `ROLE.x`; `apps/api/test/role-literals.test.ts`).

## Review Focus

1. **A receptionist who is also a consultant** books a tour over their own consultant meeting, and a meeting is booked over their tour, including both at once from two connections: each is refused with `SLOT_UNAVAILABLE`, and exactly one row survives. Test: Task 3, step 1.
2. **Two managers book the same receptionist at overlapping times at once**: one gets 201, the other `SLOT_UNAVAILABLE`, and an idempotent replay of the winner returns the same tour. Test: Task 4, step 1.
3. **A tour that would run past closing** (Friday 16:55 with closing at 17:00), on a special closed date, or on the day clocks change: `OUTSIDE_BRANCH_HOURS`; 16:50 on that Friday is accepted. Test: Task 2, step 1.
4. **A tour whose guest was erased** still lists with `guest: null`; `prepared_whatsapp` is not in `allowed_actions` and the route answers `CONTACT_UNAVAILABLE`; a tour that ended 89 days ago keeps its guest. Test: Task 5, step 1.
5. **A person with receptionist and consultant grants, acting as consultant**, lists tours: `FORBIDDEN`; acting as receptionist: the branch's tours. Test: Task 4, step 1.

---

### Task 1: Decisions and scope docs

**Files:**
- Modify: `docs/DECISIONS.md` (D396-D400 after D395; the "Tours rulings" note at the end of "Implementation notes"), `AGENTS.md` (first-pilot scope, visibility, a tours rule, the roadmap bullet), `CLAUDE.md` (first-pilot sentence), `docs/pilot/README.md` (in scope, visibility, out-of-scope list), `docs/PERMISSIONS.md` (receptionist viewing cell, a tours row), this plan.

- [ ] **Step 1:** Edit with a byte-preserving Python script (`.claude/rules/docs.md`).
- [ ] **Step 2:** `git add` them, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit `docs: receptionist tours move into the first pilot (D396-D400)`.

### Task 2: Domain rules, permissions and copy

**Files:**
- Create: `packages/booking-domain/src/tours.ts`, `packages/booking-domain/test/tours.test.ts`
- Modify: `packages/booking-domain/src/roles.ts` (GRANTS), `src/colours.ts` (`'tour'` → `violet`), `src/errors.ts` (`TOUR_GIVER_INVALID: 422`), `src/messages.ts` (four templates), `src/index.ts` (exports), `packages/strings/src/errors.ts`, the existing role-matrix and message tests that enumerate permissions or templates.

**Interfaces:**
- Produces, from `@omni/booking-domain`:
  - `TOUR_MINUTES = 10`
  - `type TourAction = 'move' | 'cancel' | 'prepared_whatsapp'`
  - `type TourFacts = { giverStaffId: string; status: 'confirmed' | 'cancelled'; startsAt: Temporal.Instant; guestErased: boolean }`
  - `tourAllowedActions(actor: Actor, tour: TourFacts, now: Temporal.Instant): TourAction[]` and `assertTourCan(action: TourAction, actor: Actor, tour: TourFacts, now: Temporal.Instant): void` (throws `FORBIDDEN`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_IN_PAST`, in that order, as `assertCan`)
  - `mayBookTourFor(actor: Actor, giverStaffId: string): boolean`
  - `checkTourStart(startsAt: Temporal.Instant, now: Temporal.Instant, regular: readonly RegularHoursRow[], specials: readonly SpecialDate[]): void` (throws `INVALID_REQUEST` off a 5-minute mark, `APPOINTMENT_IN_PAST`, `OUTSIDE_BRANCH_HOURS`)
  - permissions `tours.read`, `tours.manage_own`, `tours.manage`; templates `tour_booked_for_you`, `tour_moved_for_you`, `tour_cancelled_for_you`, `tour_taken_from_you`, each with `actor_name: string` and `starts_at: Temporal.Instant` (`tour_moved_for_you` has `from` and `to` instead of `starts_at`).

- [ ] **Step 1: Write the failing tests** in `tours.test.ts`:
  - permissions: `can(ROLE.receptionist, 'tours.manage_own')`, `can(ROLE.fitness_manager, 'tours.read')` and not `'tours.manage'`; `'tours.manage'` for manager, vice, area, chain; trainers and consultants hold no `tours.*`;
  - `tourAllowedActions`: a receptionist on their own future tour gets `['move', 'cancel', 'prepared_whatsapp']`; on another receptionist's tour `['prepared_whatsapp']`; after start `['prepared_whatsapp']`; a vice manager after start gets all three; the fitness manager gets `['prepared_whatsapp']`; an erased guest drops `prepared_whatsapp`; a cancelled tour gives `[]`; trainer, consultant and member get `[]`;
  - `mayBookTourFor`: the receptionist for themselves only; a manager for anyone; the fitness manager for nobody;
  - `checkTourStart` with Landmark hours (Fri 07:00-17:00): Friday 16:50 passes, 16:55 throws `OUTSIDE_BRANCH_HOURS`, 10:03 throws `INVALID_REQUEST`, a start a minute before `now` throws `APPOINTMENT_IN_PAST`, a special closed date throws `OUTSIDE_BRANCH_HOURS`; on 2027-03-26 (Israel's spring DST change) 10:00 local passes and the tour ends at 10:10 local;
  - `defaultColourKey('tour') === 'violet'`; each new template renders he (masculine, feminine, slash) and en.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project domain packages/booking-domain/test/tours.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. `tourAllowedActions` reads permissions through `can()`, never role names (D290).
- [ ] **Step 4:** Run the whole domain project and `npx -y pnpm@12.4.1 typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(domain): tour rules, permissions and notices`.

### Task 3: `app.tours` and its guards

**Files:**
- Create: `supabase/migrations/20261110000100_tours.sql`, `tests/integration/db/tours.test.ts`
- Modify: `tests/integration/db/roles-permissions.test.ts` (policy and permission inventory), `tests/integration/db/support/fixtures.ts` if a receptionist-with-consultant-grant fixture is missing.

**Interfaces:**
- Produces: `app.tours (id, organization_id, branch_id, giver_staff_id, starts_at, ends_at, slot tstzrange GENERATED, status 'confirmed'|'cancelled', guest_name text NULL, guest_phone_e164 text NULL, guest_erased_at timestamptz NULL, created_by_account_id, created_by_staff_id, created_by_role, cancelled_at, cancelled_by_staff_id, cancel_reason, version bigint, created_at, updated_at)`; exclusion `tours_giver_no_overlap (giver_staff_id WITH =, slot WITH &&) WHERE status = 'confirmed'`; `app.tour_guest_erase_sweep(p_limit int) RETURNS int`; the three permissions in `app.role_permissions`.

- [ ] **Step 1: Write the failing db tests** (app_api context helpers as the other db tests):
  - CHECKs: `ends_at = starts_at + 10 min`; guest columns are both set and `guest_erased_at` null, or both null and `guest_erased_at` set; a cancelled row has `cancelled_at`;
  - the giver needs an active receptionist grant at the branch (trigger, `TOUR_GIVER_INVALID`); a tour outside branch hours is refused by the same guard appointments use (find it in `20261019000600_hardening.sql`; reuse it if it is generic, else mirror it);
  - overlap: two tours of one giver collide; a person with receptionist and consultant grants can't get a tour over their confirmed meeting nor a meeting over their tour (`SLOT_UNAVAILABLE`), sequentially and from two connections at once (as `concurrency.test.ts`), exactly one row surviving; a cancelled tour blocks nothing;
  - RLS: insert as a receptionist only with `giver_staff_id` = the context staff; as manager, vice, area manager in an assigned branch, chain admin for any receptionist; the fitness manager, trainers, consultants and members can't insert; select only with `tours.read` in the acting role; update only by the giver (`tours.manage_own`) or `tours.manage`, and a `tours.manage_own` update can't change `giver_staff_id`; no delete; `version` bumps; nothing crosses org or branch;
  - `app.tour_guest_erase_sweep(500)` (as the worker role) erases a tour that ended 90 days and a minute ago and returns 1; leaves one that ended 89 days ago; a second run returns 0; app_api can't call it.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project db tests/integration/db/tours.test.ts`. Expected: FAIL (relation missing).
- [ ] **Step 3: Write the migration.** Follow `20261019000500_appointments_credits.sql` for the table shape and `20261027000300_couple_requests.sql` for touch-version and no-delete triggers; policies carry the org and branch predicates and `app.actor_can()`, as in `20261101000210_permission_policies.sql`. The cross-table guard: a `BEFORE INSERT OR UPDATE` trigger on each of `app.tours` and `app.appointments` (only when the row is confirmed and its slot, person or status changes) takes `pg_advisory_xact_lock` on a key derived from the staff id, then raises `SLOT_UNAVAILABLE` if the other table has a confirmed overlapping row for that person. Load the supabase-postgres-best-practices skill first.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run db:reset`, then the new file, then the whole db project. Expected: all pass.
- [ ] **Step 5:** Commit `feat(db): tours, one at a time per receptionist, guest erasure`.

### Task 4: Contract and API routes

**Files:**
- Create: `packages/api-contract/src/tours.ts`, `apps/api/src/tours/{book,move,cancel,load,project}.ts`, `apps/api/src/routes/tours.ts`, `apps/api/test/tours.test.ts`
- Modify: `packages/api-contract/src/index.ts`, `packages/api-contract/src/openapi/manifest.ts`, `packages/api-contract/openapi.json` (regenerated: `npx -y pnpm@12.4.1 openapi:generate`), `apps/api/src/app.ts` (mount `tourRoutes(deps)` under `/api/v1`), `apps/api/test/contract-responses.test.ts` if it lists operations.

**Interfaces:**
- Consumes: Task 2 (`checkTourStart`, `tourAllowedActions`, `assertTourCan`, `mayBookTourFor`, `TOUR_MINUTES`), Task 3 (`app.tours`).
- Produces (contract `Tour`): `{ id, branch_id, giver_staff_id, giver_name, starts_at, ends_at, status, guest: { name, phone_e164 } | null, guest_erased: boolean, version, allowed_actions: TourAction[], colour: { key: 'violet' } }`.
  - `GET /branches/{branch_id}/tours?from=&to=&giver_staff_id=` → `{ data: Tour[] }`, same range limits as `GET .../calendar`
  - `GET /branches/{branch_id}/tours/{id}` → `Tour`
  - `POST /branches/{branch_id}/tours` body `{ giver_staff_id?, starts_at, guest_name, guest_phone_e164 }` → 201 `Tour` (`giver_staff_id` defaults to the acting staff)
  - `POST /branches/{branch_id}/tours/{id}/move` body `{ starts_at, giver_staff_id?, expected_version }` → `Tour`
  - `POST /branches/{branch_id}/tours/{id}/cancel` body `{ expected_version, reason? }` (reason trimmed, 1-500) → `Tour`
  - `GET /branches/{branch_id}/tours/{id}/prepared-whatsapp?language=` → `{ whatsapp_url, prepared_text, delivery_status }`
  - `GET /branches/{branch_id}/tour-givers` → `{ data: { staff_id, display_name }[] }`, the branch's active receptionists, for `tours.manage` holders
  - outbox rows `tour.created`, `tour.moved`, `tour.cancelled` (aggregate kind `tour`), payload `{ tour_id, giver_staff_id, previous_giver_staff_id?, actor_staff_id, starts_at, from?, to? }`.

- [ ] **Step 1: Write the failing API tests** in `tours.test.ts` (the `book.test.ts` harness): every route's happy path per role; a receptionist booking for another receptionist → `FORBIDDEN`; the fitness manager booking → `FORBIDDEN`, listing → 200; trainer and consultant listing → `FORBIDDEN`, and Review Focus 5 (one person, two acting roles); `TOUR_GIVER_INVALID` for a trainer as giver; Review Focus 2 (two concurrent bookings, then an idempotent replay); a stale `expected_version` → `VERSION_CONFLICT`; a receptionist moving their tour after start → `APPOINTMENT_IN_PAST`, a manager → 200 with an `audit_log` row; a manager moving the giver to another receptionist writes `previous_giver_staff_id`; `prepared_text` contains the local date, time and branch name and `whatsapp_url` starts `https://wa.me/972`; no outbox payload or audit row contains the guest's name or phone; `tour-givers` lists receptionists only.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/tours.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Write the contract, the route file and `apps/api/src/tours/*`, following `routes/booking-write.ts` (`runIdempotent`, `DB_ONLY`, `mapPgError`, the locked clock) and `routes/booking-contact.ts` (the prepared reminder). Load branch hours the way `booking/containment.ts` does.
- [ ] **Step 4:** Run the new file, the whole api project, `npx -y pnpm@12.4.1 openapi:check` and `typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(api): tour routes`.

### Task 5: Tour notices and the guest erase sweep

**Files:**
- Create: `apps/api/test/tour-notices.test.ts`
- Modify: `apps/api/src/worker/handlers.ts` (handlers for the three kinds, `Target` gains `'tour'`), `apps/api/src/worker/sweeps.ts` (`tourGuestsErased` count from `app.tour_guest_erase_sweep`), the inbox projection if it validates target kinds, a migration only if a notice CHECK lists target kinds (`20261110000200_tour_notices.sql`).

- [ ] **Step 1: Write the failing tests:** a manager books, moves and cancels a receptionist's tour → that receptionist gets one notice per action with `target { kind: 'tour', id }`; the receptionist's own actions → no notice; a giver change → `tour_taken_from_you` to the old giver and `tour_booked_for_you` to the new; a giver who lost the receptionist grant gets nothing; notice bodies carry no guest name or phone; `runSweeps` reports `tourGuestsErased` and Review Focus 4 through the API after the sweep.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3:** Implement with `put(ctx, { staffId }, key, args, 'appointment', { kind: 'tour', id })` and `resolveRecipient` as the existing handlers do.
- [ ] **Step 4:** Run the file and the api project. Expected: pass.
- [ ] **Step 5:** Commit `feat(worker): tour notices and guest erasure`.

### Task 6: Tours in the local fake data

**Files:**
- Modify: `apps/api/src/local-seed/{schedule,write,cli}.ts`, `apps/api/test/local-seed/*` (the existing seed tests), `apps/android/README.md` ("Fake data").

- [ ] **Step 1: Write the failing test:** the schedule gives each of the two receptionists 1-3 tours per open day across the same past-and-next-two-weeks window, on 5-minute marks inside branch hours, never overlapping; synthetic guests (`+97250980xxxx` numbers, made-up names); a second run adds none.
- [ ] **Step 2-4:** Run, implement (tours written with plain inserts in the seed's transaction, counted in the summary as `tours`), run the seed tests, then `npx -y pnpm@12.4.1 seed:local` against the local stack. Expected: tours created on the first run, 0 on the second.
- [ ] **Step 5:** Commit `feat(local-seed): receptionist tours`.

### Task 7: Shared strings and generated Android models

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `catalog.en.ts`, `packages/strings/test/strings.test.ts`; regenerate `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (`strings:kotlin`) and the Android API models (`openapi:kotlin`).

- [ ] **Step 1:** Add keys under `tours.*`: the calendar label "Tour" / "סיור", "New tour", guest name, guest phone, giver, "Guest details erased" / "פרטי האורח נמחקו", move, cancel, "WhatsApp the guest", the confirm texts, the empty state, and the inbox labels for the four notices. Staff-facing copy follows the viewer's form (slash fallback); no copy addresses the guest by form.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run packages/strings`, `strings:kotlin`, `openapi:kotlin`, then `bash scripts/android-gate.sh` compiles. Expected: pass.
- [ ] **Step 3:** Commit `feat(strings): tour copy, regenerated Android models`.

### Task 8: Windows app

**Files:**
- Create: `apps/desktop/src/renderer/tours/{api.ts,TourDialog.tsx,TourDetail.tsx}`, `apps/desktop/test/renderer/tours/tours.test.tsx`
- Modify: `calendar/useCalendar.ts` (fetch tours with appointments when the acting role has `tours.read`), `calendar/AppointmentBlock.tsx` and `TimeGrid.tsx` (draw a tour block, violet, label "Tour" and the guest's first name or "Guest details erased"), `calendar/DetailPane.tsx` (route a tour to `TourDetail`), `calendar/TypeFilter.tsx` (receptionist filter: meetings, tours, both), the dense view (a column per receptionist with tours that day, after the providers), the "add" menu (New tour for `tours.manage_own`/`tours.manage`), the inbox target routing for `tour`.

- [ ] **Step 1: Write the failing tests** (`fakeApi.ts` fixtures): a receptionist sees tours in day and week views; New tour books for self without a giver picker; a manager gets a giver picker from `tour-givers`; move and cancel follow `allowed_actions`; the WhatsApp button calls `prepared-whatsapp` and opens the returned `wa.me` URL through the existing `links.ts` allow-list; an erased tour shows "Guest details erased" and no WhatsApp button; a trainer's calendar never requests tours.
- [ ] **Step 2-4:** Run `npx -y pnpm@12.4.1 test:desktop` (FAIL), implement (load the frontend-design skill first; violet blocks, yellow never text on white), run again and `typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): tours`.

### Task 9: Android app

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/{TourScreen.kt,TourViewModel.kt,TourDetailScreen.kt}`, tests beside the existing staff calendar tests.
- Modify: `api/Endpoints.kt` (the seven calls), `appointments/staff/StaffCalendarViewModel.kt` and `StaffCalendarScreen.kt` (tours in the lists when the acting role has `tours.read`; the FAB offers New tour), `appointments/Colours.kt` (`tour` → violet), `staff/StaffRules.kt` (`mayBookTours`, `mayManageAllTours`), the navigation graph and the inbox target routing for `tour`.

- [ ] **Step 1: Write the failing Robolectric tests** matching Task 8's list (the WhatsApp action uses `ExternalLinks.open` and accepts only `https://`).
- [ ] **Step 2-4:** Run `bash scripts/android-gate.sh` (FAIL), implement (frontend-design skill first), run the gate again. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): tours`.

### Task 10: Docs, gate and handoff

**Files:**
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md`, `docs/pilot/DATA_MODEL_AND_API.md` (the tour table and routes), `docs/API.md` if it lists routes, `docs/DATABASE.md`.

- [ ] **Step 1:** `bash scripts/gate.sh` and `bash scripts/android-gate.sh`. Expected: pass (record actual counts).
- [ ] **Step 2:** On the emulator (`bash scripts/android-device.sh`, then `seed:local`) sign in as 050-970-0004 (receptionist) and 050-970-0001 (manager): book, move, cancel a tour, open WhatsApp; check the receptionist's inbox after the manager's change.
- [ ] **Step 3:** Docs with the byte-preserving script, the manifest, commit, push, PR with auto-merge, the new Hebrew listed in the PR body for the user's review.
