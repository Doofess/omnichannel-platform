# Tours review fixes Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the confirmed findings of the `/code-review` runs on PR #112 (receptionist tours) and PR #113 (tours follow-up), and three deferred tour minors.

**Architecture:** No new feature and no decision change. Server: a 60-second grace for a walk-in's "Now" start in the domain rule, a database trigger that re-checks "joined" when a guest's phone is corrected, the worker's tour-notice check aligned with the database's giver check, and one shared helper that drops an item's own time from a busy list (availability, tour givers, and the refused-move hint). Clients: a retry after a lost answer resends the same start (Windows and Android), the Windows move dialog never hands a tour off on its own, and two Windows list fixes.

**Tech Stack:** TypeScript (Hono API, Drizzle SQL, Temporal), PostgreSQL migrations, React DOM (Electron renderer), Kotlin/Compose, Vitest, Robolectric.

**Spec:** D396-D407 in `docs/DECISIONS.md`; the review findings are listed in this plan.

## Global Constraints

- A walk-in still books the current 5-minute mark (D406); the grace only stops a start computed a moment before a mark from being refused just after it.
- Automatic "joined" keeps D401's rule: an active member record of the tour's branch has the guest's phone (D408; the user's answer of 2026-11-10, "Same branch only"), the tour has started, the guest data is not erased, and the tour ended less than 90 days ago.
- Migrations already on `main` are never edited; the new migration is `20261110000400_tour_guest_phone_join.sql`.
- No new Hebrew or English copy.
- Synthetic data only.

## Review Focus

- A retry after a lost answer at 10:04:59 → 10:05:01 must not create a second tour (Task 2, Task 3 tests).
- A move of a tour whose receptionist has since lost the grant changes only the time (Task 2 test).
- A guest-phone correction must return the tour's final version, or the next action conflicts (Task 1 test).
- The hint after a refused move must not treat the tour's own current time as busy (Task 1 test).
- A disabled receptionist with a still-open grant gets no tour notice (Task 1 test).

Not fixed, by ruling: a member's free windows show the length of a trainer's tour gap; tours and appointments at another branch are not in a member's offered times or the givers' free flag (not an issue: branches are isolated and work never crosses them, D408); `nextFreeTourStart` steps through at most 288 candidates; marks that change nothing still bump the version and audit (intended); a giver cannot cancel after the start (D141); a lapsed member who renews after a tour is marked joined (D401's wording); the fitness manager keeps the WhatsApp button (D396 limits only booking).

---

### Task 1: Server fixes

**Files:**
- Modify: `packages/booking-domain/src/tours.ts` (`checkTourStart`)
- Create: `supabase/migrations/20261110000400_tour_guest_phone_join.sql`
- Modify: `apps/api/src/worker/handlers.ts` (`mayGiveTours`)
- Modify: `apps/api/src/booking/load.ts` (new `withoutOwnRange`), `apps/api/src/routes/booking-read.ts`, `apps/api/src/routes/tours.ts`, `apps/api/src/tours/load.ts` (`guardedWrite`, `nextFreeStart`), `apps/api/src/tours/move.ts`, `apps/api/src/tours/guest.ts` (or wherever `editTourGuest` lives)
- Test: `packages/booking-domain/test/tours.test.ts`, `tests/integration/db/tours.test.ts`, `apps/api/test/tour-notices.test.ts`, `apps/api/test/tours.test.ts`, `apps/api/test/availability-offered.test.ts`

**Interfaces:**
- Produces: `TOUR_START_GRACE_SECONDS = 60` (exported from `packages/booking-domain/src/tours.ts`).
- Produces: `withoutOwnRange(busy: { startsAt: Temporal.Instant; endsAt: Temporal.Instant }[], own: { startsAt: Temporal.Instant; endsAt: Temporal.Instant } | null): same[]` in `apps/api/src/booking/load.ts`, dropping only a range exactly equal to `own`.
- Produces: `guardedWrite`'s slot gains `own?: { startsAt: Temporal.Instant; endsAt: Temporal.Instant }`.

- [ ] **Step 1: Failing domain tests** in `packages/booking-domain/test/tours.test.ts`: with `now` at 10:05:00 and at 10:06:00 local, `checkTourStart(10:00)` passes; at 10:06:01 it throws `APPOINTMENT_IN_PAST`; 09:55 at 10:05:30 still throws.
- [ ] **Step 2: Implement** `checkTourStart` comparing with `currentTourMark(now.subtract({ seconds: TOUR_START_GRACE_SECONDS }))`. `nextFreeTourStart` keeps flooring at `currentTourMark(now)`. Run the package tests: PASS.
- [ ] **Step 3: Failing DB test** in `tests/integration/db/tours.test.ts`: a started tour (guest phone P1) is corrected to P2, where P2 belongs to an active member record of the tour's branch (a member at a sister branch does not count, D408) → `joined = true`, `joined_source = 'auto'`. Corrected to a phone with no member, an inactive member, or on a tour that has not started → `joined` stays false. A tour already joined by staff keeps `joined_source = 'staff'`.
- [ ] **Step 4: Migration** `20261110000400_tour_guest_phone_join.sql`: `app.tour_join_on_guest_phone()` (SECURITY DEFINER, `search_path = ''`), an AFTER UPDATE OF `guest_phone_e164` trigger on `app.tours` with `WHEN (NEW.guest_phone_e164 IS DISTINCT FROM OLD.guest_phone_e164 AND NEW.guest_phone_e164 IS NOT NULL AND NOT NEW.joined AND NEW.status = 'confirmed')`, running the same `UPDATE` conditions as `app.tour_mark_joined` (20261110000200) for that one tour, with `EXISTS` an active member record of the tour's branch with that phone; `app.tour_mark_joined` is replaced to match only tours of the member record's branch (D408). REVOKE/GRANT as `tour_mark_joined`. Run the DB test: PASS.
- [ ] **Step 5: API test** in `apps/api/test/tours.test.ts`: the guest-correction response carries the tour's version after the trigger (the next mark with that `expected_version` succeeds) and `joined: true`. If the route returns the outer `UPDATE ... RETURNING` row, re-read the tour for the response instead.
- [ ] **Step 6: Failing worker test** in `apps/api/test/tour-notices.test.ts`: a manager cancels a tour whose giver's staff record is `disabled` (grant still open), and another whose giver's grant has `can_write = false` → no `tour_cancelled_for_you` notice for that giver.
- [ ] **Step 7: Implement** `mayGiveTours` with the same condition as `listGivers` in `apps/api/src/tours/load.ts` (active staff record, receptionist grant in the branch, `can_write`, not revoked). Run: PASS.
- [ ] **Step 8: Failing API tests** in `apps/api/test/tours.test.ts`: (a) `GET /tour-givers?tour_id=<id>` without `starts_at` returns the plain giver list (200); (b) the same for a trainer acting role returns `FORBIDDEN`; (c) tour A (giver R) at 10:15, tour B (giver R) at 10:00, move A to 10:05 → `SLOT_UNAVAILABLE` with `next_free_starts_at` 10:10 local (today, without the fix, 10:25).
- [ ] **Step 9: Implement** `withoutOwnRange` and use it in the availability route (replacing the inline filter), in `/tour-givers` (read the tour only after the `starts_at` early return) and in `nextFreeStart` (`move.ts` passes `own` when the giver stays the same). Run: PASS.
- [ ] **Step 10: Test hygiene** in `apps/api/test/availability-offered.test.ts`: the D407 test revokes its receptionist grant and cancels its tour in a `finally`.
- [ ] **Step 11: Run** `npx -y pnpm@12.4.1 --filter @omni/api test` and the domain and DB suites; commit.

### Task 2: Windows fixes

**Files:**
- Modify: `apps/desktop/src/renderer/tours/TourDialog.tsx`, `apps/desktop/src/renderer/calendar/ListView.tsx`, `apps/desktop/src/renderer/desk/DeskToday.tsx`
- Test: `apps/desktop/test/renderer/tours/tours.test.tsx`, `apps/desktop/test/renderer/desk.test.tsx`, the ListView test file

- [ ] **Step 1: Failing tests:** (a) a manager moves a tour whose giver is missing from `fetchTourGivers`; after a time change the move body has no `giver_staff_id`, and the giver select shows the tour's `giver_name`; (b) a walk-in booked with Now gets a lost answer (`answerMayBeLost`), the faked clock passes the next 5-minute mark, Book again → the second request has the same `starts_at` and the same idempotency key; (c) the list view at 15:00 does not show a tour that ended at 11:10 today, and does show one at 15:30; (d) on the desk page, a failed tours read with a successful appointments read still shows the failure banner, and no stale tours.
- [ ] **Step 2: Implement:** keep `cur` in the givers effect when `tour` and `cur === tour.giver_staff_id`, with the tour's giver added as an option when the list lacks it; after `submit` returns a lost answer while following Now, set the date and time to the start sent and stop following Now; filter list-view tours by the rule the appointment list uses for "upcoming"; give the desk page one failure per read and clear tours on a failed read or when `seesTours` is false.
- [ ] **Step 3: Run** `npx -y pnpm@12.4.1 --filter @omni/desktop test`: PASS; commit.

### Task 3: Android fixes

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/TourBookViewModel.kt`, `apps/android/app/src/main/kotlin/dev/omni/pilot/tours/TourFields.kt`
- Test: `apps/android/app/src/test/.../tours/TourBookTest.kt`

- [ ] **Step 1: Failing test** in `TourBookTest`: Now is followed, the first `bookTour` throws an error for which `answerMayBeLost` is true, the clock passes the next mark, `submit()` again → the second call has the same `starts_at` and the same idempotency key.
- [ ] **Step 2: Implement:** when the answer may be lost, set `followNow = false` (the slot stays the one sent). In `TourFields`, build the −5/+5 labels with `isolate()` from `ui/Isolate.kt`.
- [ ] **Step 3: Run** `bash scripts/android-gate.sh`: PASS; commit.

### Task 4: Docs, gate, review, PR

- [ ] `docs/DECISIONS.md` D408 (the user's statement of 2026-11-10: branches are isolated; tours and bookings never cross branches; only area managers and the roles above act in several branches, one chosen branch at a time, seeing only that branch's data) and an implementation note (the 60-second grace, the guest-phone join trigger), `docs/DATABASE.md` (the trigger), `docs/STATUS.md` one line, `docs/WORKLOG.md` entry, `FILE_MANIFEST.json`.
- [ ] `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` and `bash scripts/android-gate.sh`; a fresh Opus review of the branch; PR with auto-merge.
