# Tours follow-up Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Members' offered times leave out their trainer's tours (D407). The tour move dialog no longer marks the tour's own giver busy because of the tour itself. Android's −5/+5 labels read correctly in Hebrew. The user's approvals are recorded (D405, D406).

**Architecture:**
- `app.provider_busy`'s tour arm gets the same member condition as its appointment arm (a member reads the busy times of their assigned trainer only), in a new migration. The member gets start and end only, never the tour.
- `GET /tour-givers` takes an optional `tour_id`, so that the moved tour's own block stops counting as busy for its own giver. This is the pattern `GET /availability` already uses with `exclude_appointment_id`.

**Tech Stack:**
- PostgreSQL migration and Vitest db tests;
- Hono API, the Zod/OpenAPI contract and api-client;
- React DOM (Windows);
- Kotlin and Compose (Android).

**Spec:**
- `docs/DECISIONS.md` D405-D407 (added in Task 1);
- the deferred minors of PR #112 (`docs/WORKLOG.md`, the 2026-11-10 receptionist tours entry);
- the tours plan `docs/superpowers/plans/2026-11-10-receptionist-tours.md`.

## Global Constraints

- Never edit a migration already on `main`. Use the new file `supabase/migrations/20261110000300_member_busy_tours.sql`, with `CREATE OR REPLACE`, re-issuing the REVOKE/GRANT lines from `20261110000100_tours.sql`.
- `SECURITY DEFINER` functions keep `search_path = ''` and schema-qualified names.
- A member never sees anything of a tour except that the time is taken: no name, no kind, no id.
- Generated files (`apps/android/.../api/model/**`, `packages/api-contract/openapi.json`) are regenerated, never hand-edited: `npx -y pnpm@12.4.1 openapi:generate`, then `openapi:kotlin` if models change.
- Byte-preserving edits on CRLF files (docs/API.md is CRLF); `node scripts/update-manifest.mjs` and `git add FILE_MANIFEST.json` before each commit, in a separate shell call from the commit.

## Review Focus

- A member whose assigned trainer is someone else must still get no busy time for the dual-role person. Task 2 tests this.
- A `tour_id` that the caller cannot read, or that is cancelled, must not change anyone's free flag, and an unreadable one gives `NOT_FOUND`. Task 3 tests this.
- A `tour_id` must leave out only that tour's own block, for its own giver only. A second giver's busy flag at the same time stays as it is. Task 3 tests this.
- A moved tour handed to another giver, at a time that overlaps its old slot: the new giver's flag must come from the new giver's own blocks. Task 3 tests this.
- A desktop or Android booking dialog for a new tour sends no `tour_id`. Covered by the existing booking tests, which must stay green.

---

### Task 1: Record the user's answers

**Files:**
- Modify: `docs/DECISIONS.md` (append three rows after D404).

- [ ] **Step 1:** Add the three rows below, in the table's format.
  - **D405, Hebrew of the receptionist tours approved:** explicit user answer, 2026-11-10 ("hebrew is approved"). Covers the strings and texts listed in PR #112, as they are.
  - **D406, Tours rulings confirmed:** explicit user answer, 2026-11-10 ("the three calls are ok"). Three rulings become the user's:
    - the guest's name and phone can be corrected any time until the erase;
    - the WhatsApp language is chosen per send;
    - a walk-in books the current 5-minute mark.
  - **D407, A trainer who is also a receptionist:** explicit user answers, 2026-11-10 ("a trainer can also be a receptionist ( sometimes they mix ) but they canno't be both roles at the same time"; then "Hide tour times from members (Recommended)").
    - One person may hold both roles but works one at a time. The database already refuses a tour and a session of the same person at once.
    - A member's offered times leave out any time their assigned trainer gives a tour; the member learns nothing else about the tour.
    - Tying roles to hours (shifts) stays with employee scheduling.
- [ ] **Step 2:** Run `node scripts/update-manifest.mjs` and `git add docs/DECISIONS.md FILE_MANIFEST.json`, then commit `docs(decisions): D405-D407, tours approvals and the dual-role rule`.

### Task 2: Members' offered times leave out the trainer's tours (D407)

**Files:**
- Create: `supabase/migrations/20261110000300_member_busy_tours.sql`
- Modify: `tests/integration/db/tours.test.ts`, the test "does not return tours of another branch, and shows a member nothing of a tour" (around line 715).
- Modify: `apps/api/test/availability-offered.test.ts`
- Modify: `docs/pilot/DATA_MODEL_AND_API.md` (the `app.staff_time_blocks` bullet's last sentence) and `docs/DATABASE.md` (line 188).

**Interfaces:**
- Produces: `app.provider_busy(uuid, timestamptz, timestamptz)` keeps its signature. The tour arm's condition becomes `((app.ctx_role() = 'member' AND p_provider_staff_id = app.actor_assigned_trainer()) OR app.actor_is_staff())`.

- [ ] **Step 1: Failing db test.** Rename the test to "does not return tours of another branch, and gives a member only the busy time of their trainer's tour". Change the member's expectation to `expect(await busy(member, p.b, trainer.staffId)).toEqual([{ starts_at: <12:00 instant>, ends_at: <12:10 instant> }])`, using the shape that `busy()` returns. Add:
  - a second member assigned to a different trainer gets `[]` for `trainer.staffId`;
  - `busy(member, p.b, giver)` (the first giver, not the member's trainer) is `[]`.
- [ ] **Step 2:** Run `npx vitest run --project db tests/integration/db/tours.test.ts -t "member"`. Expected: FAIL, because the member gets `[]` for their trainer.
- [ ] **Step 3: Failing API test.** In `availability-offered.test.ts`, add `it("member: a time the trainer gives a tour is not offered", ...)`:
  - give the member's trainer a receptionist grant and a confirmed tour inside a published window;
  - assert `offered_starts` contains no start in `[tour start − 50 min, tour end)` for a 60-minute session, using the session length the file's other member test uses;
  - assert a start right after the tour is offered.
  Run it. Expected: FAIL (the tour's time is offered).
- [ ] **Step 4:** Write the migration: `CREATE OR REPLACE FUNCTION app.provider_busy` exactly as in `20261110000100_tours.sql` section 3, with the tour arm condition above. Put a header comment citing D407, then the REVOKE and GRANT lines. Apply it with `npx supabase migration up`.
- [ ] **Step 5:** Run both test files. Expected: PASS. Also run the `provider_busy` signature/grant test.
- [ ] **Step 6:** Docs. DATA_MODEL_AND_API: "`app.provider_busy` also returns the person's tours: to staff in the context branch, and to a member for their assigned trainer, as times only (D407)". DATABASE.md line 188: likewise. Run the manifest steps, then commit `feat(db): members' offered times leave out their trainer's tours (D407)`.

### Task 3: The move dialog leaves out the tour's own time

**Files:**
- Modify: `apps/api/src/routes/tours.ts` (the `/branches/:branch_id/tour-givers` route, line 145)
- Modify: `packages/api-contract/src/openapi/manifest.ts` (`TourGiversQuery`, line 233); regenerate `packages/api-contract/openapi.json`
- Modify: `packages/api-client/src/client.ts` (`tourGivers` query type, line 525)
- Modify: `apps/desktop/src/renderer/tours/TourDialog.tsx` (line 75, move mode)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/Endpoints.kt` (`tourGivers`, line 758) and `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/TourDetailViewModel.kt` (line 240)
- Test: `apps/api/test/tours.test.ts` (`describe('GET /tour-givers')`), `apps/desktop/test/renderer/tours/tours.test.tsx`, and the Android tour detail test that drives the move dialog (`apps/android/app/src/test/kotlin/dev/omni/pilot/...`, using `ToursFixtures.GIVERS`).
- Modify: `docs/API.md` line 264 (CRLF).

**Interfaces:**
- Produces: `GET /branches/{branch_id}/tour-givers?starts_at=&tour_id=`. `tour_id` is an optional UUID (`INVALID_REQUEST` when malformed), and it is read through RLS (`NOT_FOUND` when the caller cannot read it).
  - When the tour is confirmed, its exact `[starts_at, ends_at)` range stops counting as busy for its own giver only.
  - When it is cancelled, or `starts_at` is absent, it changes nothing.
- Produces: `tourGivers(branchId, role, q?: { starts_at?: string; tour_id?: string })` (api-client). Kotlin: `ApiClient.tourGivers(branchId: String, role: ActingRole, startsAt: String?, tourId: String? = null)`.

- [ ] **Step 1: Failing API tests** in `GET /tour-givers`:
  - (a) a giver's own tour at T. `starts_at` = T − 5 min with `tour_id` gives that giver `free: true`; without `tour_id` it gives `free: false`.
  - (b) with the same `tour_id`, a second giver busy at that time stays `free: false`.
  - (c) a cancelled tour's id changes nothing.
  - (d) a malformed `tour_id` gives 400 `INVALID_REQUEST`; another branch's tour id gives 404 `NOT_FOUND`.
  Run `npx vitest run --project api apps/api/test/tours.test.ts -t "tour-givers"`. Expected: FAIL.
- [ ] **Step 2:** Implement in the route, mirroring `booking-read.ts:462-472`: load the tour with the tours loader in `apps/api/src/tours/load.ts`, and filter the giver's busy ranges equal to the tour's range. Add `tour_id: z.string().uuid().optional()` to `TourGiversQuery`, then run `npx -y pnpm@12.4.1 openapi:generate` and check that `openapi:check` passes. Run the API tests. Expected: PASS.
- [ ] **Step 3: Failing client tests.**
  - Desktop: the move dialog of an existing tour calls `tourGivers` with `{ starts_at, tour_id: <the tour's id> }`, and the booking dialog still calls it with `{ starts_at }` only.
  - Android: moving a tour requests `GIVERS` with `tour_id=<id>`, and booking a tour does not.
  Run `npx -y pnpm@12.4.1 test:desktop` (the tours file) and the Android unit test (`apps/android/gradlew -p apps/android testDebugUnitTest --tests '*Tour*'`). Expected: FAIL.
- [ ] **Step 4:** Pass the tour id in `TourDialog.tsx`'s move mode and in `TourDetailViewModel`'s move form, and add the parameters above. Run the same tests. Expected: PASS.
- [ ] **Step 5:** API.md line 264 becomes ``/branches/{branch_id}/tour-givers?starts_at&tour_id``. The note says that `tour_id` (the tour being moved) leaves that tour's own time out for its own giver. Run the manifest steps, then commit `fix(tours): the move dialog leaves out the tour's own time`.

### Task 4: Android −5/+5 read correctly in Hebrew

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/TourFields.kt:66,74`
- Test: the Android test that renders `TourFields` (find it with `grep -rl "earlier" apps/android/app/src/test/kotlin/dev/omni/pilot`).

- [ ] **Step 1: Failing test** "the step labels keep the sign before the digits in Hebrew": the nodes tagged `<tag>-earlier` and `<tag>-later` have text `"⁦−5⁩"` and `"⁦+5⁩"` (LTR isolate). Run it. Expected: FAIL.
- [ ] **Step 2:** Wrap both labels in U+2066/U+2069. Run it. Expected: PASS. Commit `fix(android): the tour time steps read −5 and +5 in Hebrew`.

### Task 5: Gate, emulator, handoff, PR

- [ ] **Step 1:** Run `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` and `bash scripts/android-gate.sh`. Expected: green, apart from the two known failures: `sign-in-real` with no secret key, and member-import `paths` in a nested worktree. Record the counts.
- [ ] **Step 2:** On the emulator, run `bash scripts/android-device.sh`, then `seed:local`. Sign in as the manager (050-970-0001) and move a tour by −5 minutes. The giver chip must not say "no free time". The −5/+5 buttons must read "−5" and "+5".
- [ ] **Step 3:** Add a STATUS line and a WORKLOG entry. Push, and open the PR with auto-merge.
