# Staff access per branch (D499) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the branch manager, the area manager and the chain admin can turn a staff member's access to one branch off and on. While it is off, that person cannot sign into the branch or be booked anything new, and the old "Remove from branch" action is gone.

**Architecture:**
- A row in a new table `app.staff_branch_access_off` means "access to this branch is off".
- `app.actor_has_role` refuses that branch, so every staff request and RLS policy there refuses. The API names the refusal `STAFF_ACCESS_OFF`.
- A trigger on appointments refuses a new booking or hand-off to a provider whose access is off.
- Both apps get a switch on the staff card or window, a "לא פעיל" tag, and a sign-out with a reason line.
- The member booking note is Android only.

**Tech Stack:** Supabase PostgreSQL migrations, Hono API with Drizzle and Zod, `packages/api-contract` (OpenAPI 3.1), `packages/strings`, Kotlin/Compose (`apps/android`), Electron/React (`apps/desktop`), Vitest, Robolectric.

**Spec:** D499 in `docs/DECISIONS.md`, and row S02 of `docs/superpowers/plans/2026-11-22-changes-slice-2.md`. D500, the per-branch number pools, is a second plan and is out of scope here.

## Global Constraints

**Who may switch access**
- New permission `staff.access`: `[M, A, X]` (manager, area_manager, chain_admin), in `packages/booking-domain/src/roles.ts`.
- The vice manager and fitness manager keep `staff.admin`, but do not get `staff.access`.
- Nobody switches their own access: `STAFF_ACCESS_SELF`, 403.
- Every live role the target holds in the branch must pass `mayGrant(actorRole, role)`; otherwise `ROLE_GRANT_FORBIDDEN`. That is the existing deactivate rule, so a branch manager cannot switch another branch manager.

**Routes**
- `PUT /api/v1/branches/:branch_id/staff/:id/access`:
  - Body `{ access: 'on' | 'off', expected_version: int >= 1 }`.
  - Answers 200 with the `StaffRow`.
  - Idempotency and version handling are as for the other staff writes.
  - Setting the state it already has is a no-op that still returns the row.
- `GET /api/v1/branches/:branch_id/staff/:id/future-appointments`:
  - Answers `{ count: int }`: this person's appointments as provider in this branch that start after now and are not cancelled. Tours count.
  - Needs `staff.access`.

**Response fields**
- `StaffRow.access: 'on' | 'off'`.
- `GET /branches/:branch_id/staff` lists access `on` first, then `off`, keeping the existing order within each group.
- Each `/me` branch entry gets `staff_access_off: boolean`. While it is true, the entry carries no staff roles or permissions for that branch. Its member part, if any, is unchanged.
- `GET /branches/:branch_id/providers` leaves out staff whose access is off. The one exception is a member's own assigned trainer, who is returned with `taking_bookings: false` (otherwise `true`).
- `GET /branches/:branch_id/availability` returns no open times for a provider whose access is off.
- Staff appointment reads (list, calendar and detail) get `provider_access_off: boolean`.

**Error codes**, in `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts`:
- `STAFF_ACCESS_OFF` (403): the actor's own access to this branch is off. Both apps end the session for this branch on it.
- `PROVIDER_ACCESS_OFF` (409): a new booking, or a hand-off or reassignment to a provider whose access is off.
- `STAFF_ACCESS_SELF` (403).

**Existing appointments** of a provider whose access is off can only be cancelled or handed to another provider (the user, 2026-11-22: "Only cancel or hand off"). A time change that keeps the off provider is refused with `PROVIDER_ACCESS_OFF`. A hand-off to a provider whose access is on is accepted, with or without a time change.

**Removed:**
- `POST /branches/:branch_id/staff/:id/deactivate`, `DeactivateStaffBody` and its manifest entry.
- The Android "Remove from branch" row, and the Windows `staff-remove` button and `remove` mode.
- The `staff.remove*` strings that nothing uses any more.
- `staff_members.state = 'disabled'` stays as it is for old rows. Nothing new sets it.

**Database**
- Migration file: `supabase/migrations/20261122000100_staff_branch_access.sql`.
- Apply it to the local stack with `npx supabase migration up --local`. Never run `supabase db reset` or `ci-local.sh`: the local database holds the user's hand-check seed.

**Sessions:** nothing is revoked. The refusal acts on the next request: an API call, `/me` on start or resume, or PIN unlock (the user, 2026-11-22: "On the next action (Recommended)"; no push sign-out). A PC's PIN stays registered and works again once access is back on.

**Notifications:** `staffMayHear` (`apps/api/src/worker/handlers.ts`) is false for a branch where the person's access is off. That covers the trainee-booked notice, the availability-lock reminder and the other staff notices. Member notices about their appointments still go.

**Pairing (D431):** both apps, except the member booking note. Windows has no member UI.

**Other rules**
- Strings: only in `packages/strings` catalogs, Hebrew first. Regenerate Kotlin with `npx -y pnpm@12.4.1 strings:kotlin`.
- No Hebrew through a Bash heredoc. Kotlin and desktop sources are CRLF.
- UI tasks load the `frontend-design` skill first. Yellow is never text on white.

## Review Focus

1. **Two branches:** someone in branches A and B, with access off in A only. Requests to B, sign-in eligibility and B's provider lists are unaffected. Sign-in is refused only when every branch is off.
2. **Several roles:** a trainer who is also a receptionist in the branch. Off refuses both roles, and on brings both back with their grants unchanged.
3. **An off provider's appointments:** a cancel and a hand-off to someone else are accepted. A time move that keeps them, a new booking, a member self-booking, and a hand-off (D136) or reassignment to them are refused with `PROVIDER_ACCESS_OFF`. A tour booked for an off receptionist, or moved while it stays theirs, is refused.
4. **Two managers switching at once:** one gets `VERSION_CONFLICT`. A replay with the same idempotency key returns the first result.
5. **Windows PIN unlock** for a person whose access is off: refused with the reason line, and the PC's PIN registration is kept.

---

### Task 1: The database (worker, effort high)

**Files:**
- Create `supabase/migrations/20261122000100_staff_branch_access.sql`.
- Create `tests/integration/db/staff-branch-access.test.ts`.
- Read the newest definitions:
  - `app.actor_has_role` (`20261101000100_roles_permissions.sql:239`)
  - `app.sign_in_code_eligible` (`20261107000800_final_review_fixes.sql:126`)
  - `app.me_branches` (`20261117000100_names_two_languages.sql:184`)
  - the RLS and tenant patterns of `app.staff_role_grants` (`20261019000300_staff_catalog_hours.sql:44`)

**Interfaces:**
- Produces the table `app.staff_branch_access_off`:
  - Columns: `organization_id`, `branch_id`, `staff_id`, `turned_off_at timestamptz default now()`, `turned_off_by_account_id`.
  - PK `(staff_id, branch_id)`, with tenant-consistent FKs to the branch and the staff member.
  - RLS on, readable and writable by `app_api` in `ctx_org()` only.
- Produces `app.staff_access_on(p_staff uuid, p_branch uuid) returns boolean`.
- Produces the redefined functions:
  - `app.actor_has_role`: false when the actor's access to `ctx_branch()` is off.
  - `app.sign_in_code_eligible`: the staff side needs a live grant in at least one branch whose access is on.
  - `app.me_branches`: `staff_access_off` on each entry, and no staff roles while it is true.
- Produces a trigger on the appointments table. Find the provider column(s) used for appointments and tours. On INSERT, and on UPDATE of the provider or time columns, it raises `PROVIDER_ACCESS_OFF` when the row's (new) provider's access to the appointment's branch is off. A cancel (status-only update) passes, and so does an update that hands the appointment to a provider whose access is on.

- [ ] **Step 1: Write the failing DB tests**
  - Synthetic org with branches A and B, and a trainer with grants in both.
  - With access off in A:
    - `actor_has_role` is false in A and true in B.
    - `sign_in_code_eligible` is true. With access off in both branches, it is false.
    - `me_branches` shows A with `staff_access_off = true` and no roles, and B unchanged.
    - Inserting an appointment for the trainer in A raises `PROVIDER_ACCESS_OFF`. Updating an existing A appointment's `starts_at`/`ends_at` while it stays the trainer's raises. Cancelling it succeeds, and handing it to an on trainer succeeds, with a new time too. Changing another appointment's provider to the off trainer raises.
  - The same for a receptionist's tour.
  - A second organization cannot see or write the row (RLS).
- [ ] **Step 2: Run them and see them fail**
  - `npx -y pnpm@12.4.1 test:db -- staff-branch-access`
  - Expected: FAIL, because the table does not exist.
- [ ] **Step 3: Write the migration and apply it**
  - `npx supabase migration up --local`
- [ ] **Step 4: Run the tests and see them pass**
  - Run the new file, then the whole `test:db`.
  - Expected: all pass. Quote the counts.
- [ ] **Step 5: Commit**
  - `feat: staff access to a branch can be off (D499), database`

### Task 2: The API for the switch and its effects on staff (worker, effort high)

**Files:**
- `packages/booking-domain/src/roles.ts` (`staff.access`) and `errors.ts`
- `packages/strings/src/errors.ts`: English and Hebrew messages, copy below
- `packages/api-contract/src/staff.ts`: `SetStaffAccessBody`, `StaffRow.access`, `FutureAppointmentsCount`. Remove `DeactivateStaffBody`.
- The `/me` branch schema
- `packages/api-contract/src/openapi/manifest.ts`: grep it; don't open it whole
- `apps/api/src/staff/admin.ts`: `setStaffAccess` and `futureAppointmentCount`; remove `deactivateStaff` and the helpers only it uses
- `apps/api/src/routes/staff-admin.ts`
- `apps/api/src/auth/session.ts`: `roleRefusal` answers `STAFF_ACCESS_OFF` when the access row exists for the actor's staff id and branch
- `apps/api/src/routes/desktop-auth.ts`: PIN unlock refuses with `STAFF_ACCESS_OFF` for an off branch
- `apps/api/src/worker/handlers.ts`: `staffMayHear`
- Tests: `apps/api/test/staff-access.test.ts`. Update the tests of the removed deactivate route.
- Regenerate with `npx -y pnpm@12.4.1 openapi:generate` and `openapi:kotlin`, then run `openapi:check`.

**Interfaces:**
- Consumes Task 1's table and functions.
- Produces the routes, fields and codes listed in Global Constraints.
- `setStaffAccess(tx, actor, staffId, body: SetStaffAccessBody, operationId): Promise<StaffRow>`:
  - It follows `deactivateStaff`'s lock, reach and version steps.
  - It writes an audit event, `staff.access_off` or `staff.access_on`.
  - It bumps the version.

- [ ] **Step 1: Write the failing API tests**
  - Permissions: the manager, area manager and chain admin may. The vice manager, fitness manager, trainer, consultant and receptionist get `FORBIDDEN`.
  - Self gets `STAFF_ACCESS_SELF`. A manager switching a manager gets `ROLE_GRANT_FORBIDDEN`. An area manager may.
  - The list puts off staff last with `access: 'off'`.
  - The future-appointments count is correct, and counts a tour.
  - With access off:
    - Any staff route in that branch gets `STAFF_ACCESS_OFF`.
    - `/me` shows the flag.
    - The branch-B routes still work.
    - PIN unlock is refused with `STAFF_ACCESS_OFF`.
    - `staffMayHear` is false: a trainee self-booking sends no notice to the off trainer.
  - Turning access on brings every earlier role back.
  - Concurrency: a stale `expected_version` gets `VERSION_CONFLICT`. The same idempotency key replays.
  - Tenant isolation: another organization's manager gets `NOT_FOUND`.
  - The deactivate route answers 404.
- [ ] **Step 2: See them fail**
  - `npx -y pnpm@12.4.1 test:api -- staff-access`
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the whole suite and see it pass**
  - `test:api`, `test:db`, `test`, `typecheck` and `openapi:check`. Quote the counts.
- [ ] **Step 5: Commit**
  - `feat: turn a staff member's access to a branch off and on (D499), API`

### Task 3: Booking and members around an off provider (worker, effort high)

**Files:**
- `apps/api/src/routes/booking-read.ts`: the providers route around line 211 (`selectStaffProviders`, `memberDirectory`) and the availability route around line 276
- the appointment read models for staff, with `provider_access_off`
- `apps/api/src/db/errors` or wherever `mapPgError` lives, so the trigger's `PROVIDER_ACCESS_OFF` reaches the client as that code
- the contract schemas for these responses, and the manifest
- Tests: `apps/api/test/staff-access-booking.test.ts`

- [ ] **Step 1: Write the failing tests**
  - Staff picker: an off trainer is missing from `providers` for a staff viewer.
  - A member assigned to the off trainer gets that trainer with `taking_bookings: false`, and `availability` for them is empty. The same member with an on trainer gets `taking_bookings: true`.
  - Staff booking, member self-booking and hand-off to the off trainer get 409 `PROVIDER_ACCESS_OFF`.
  - Moving an existing appointment of the off trainer to another time with them gets `PROVIDER_ACCESS_OFF`. Cancelling it succeeds, and handing it to another trainer succeeds.
  - A tour for an off receptionist gets `PROVIDER_ACCESS_OFF`.
  - An appointment read shows `provider_access_off: true` for the off provider's appointment, and `false` otherwise.
- [ ] **Step 2: See them fail**
- [ ] **Step 3: Implement**
- [ ] **Step 4: Run the suite**
  - `test:api`, `test:db`, `typecheck` and `openapi:check`.
- [ ] **Step 5: Commit**
  - `feat: nothing new is booked with a provider whose access is off (D499)`

### Task 4: Strings (inline, by the controller)

**Files:** `packages/strings/src/catalog.he.ts`, `catalog.en.ts`, the regenerated Kotlin lookup, and the package tests.

| Key | English | Hebrew |
|---|---|---|
| `staff.access.label` | Access to this branch | גישה לסניף |
| `staff.access.offTag` | Inactive | לא פעיל |
| `staff.access.confirmTitle` | Turn off {name}'s access? | להשבית את הגישה של {name}? |
| `staff.access.confirmBody` | This account can't sign in to this branch and is signed out on every device. Roles are kept and come back when access is turned on. | אי אפשר יהיה להתחבר לסניף הזה עם החשבון הזה, והוא ינותק בכל המכשירים. התפקידים נשמרים וחוזרים כשמחזירים את הגישה. |
| `staff.access.confirmFuture` | Future appointments that stay booked: {count} | פגישות עתידיות שנשארות במערכת: {count} |
| `staff.access.turnOff` | Turn off | השבתה |
| `staff.access.offLine` | Your access to this branch was turned off. Please contact the branch manager. | הגישה שלך לסניף הזה הושבתה. לפרטים יש לפנות למנהל הסניף. |
| `booking.trainerUnavailable` | You can't book sessions with {name} right now. Ask reception for details. | אי אפשר לקבוע כרגע אימונים עם {name}. לפרטים אפשר לפנות לקבלה. |
| `appointment.providerAccessOff` | {name}'s access to this branch is off. Move or cancel this appointment. | הגישה של {name} לסניף הושבתה. כדאי להעביר את הפגישה או לבטל אותה. |

The error messages in `packages/strings/src/errors.ts` (Task 2) are:
- `STAFF_ACCESS_OFF`: the same as `staff.access.offLine`.
- `PROVIDER_ACCESS_OFF`: "Nothing new can be booked with an inactive staff member." / "אי אפשר לקבוע פגישות חדשות עם איש צוות לא פעיל."
- `STAFF_ACCESS_SELF`: "You can't turn off your own access." / "אי אפשר להשבית את הגישה של עצמך."

No copy is addressed by gender, so none needs `g()` forms. Remove the `staff.remove*` keys once Tasks 5 and 6 no longer use them.

### Task 5: Android (worker)

**Files:**
- `apps/android/.../staff/StaffViews.kt`: the "Remove from branch" row, around line 92, is replaced by the access switch.
- `StaffListModel.kt` and `StaffWindowModel.kt`, plus `api/Endpoints.kt` and the models: `access`, `setStaffAccess`, `futureAppointments`. Remove `deactivateStaff`.
- `StaffScreen.kt`: the tag and the order.
- `auth/SessionEnd.kt` and `AuthRepository.kt`: `STAFF_ACCESS_OFF` ends the session with reason `access_off`.
- `shell/AppRoot.kt` (about line 347): the sign-in notice shows `staff.access.offLine`.
- On start and resume, a `/me` whose pilot-branch entry has `staff_access_off` and no member part ends the session the same way.
- The member booking screen: with `taking_bookings == false`, it shows `booking.trainerUnavailable` instead of times.
- The staff appointment detail: with `provider_access_off`, it shows `appointment.providerAccessOff`.
- Tests: `StaffScreenTest`, `StaffWindowModelTest`, `StaffListModelTest`, `branch/StaffCardScreenTest`, the session-end tests, and the member booking and appointment detail tests.

**The switch:**
- A row labelled `staff.access.label`, with a Material3 `Switch` at its end.
- It shows only with `staff.access`, not on your own card, and only when every role the target holds passes `mayGrant`. Reuse the existing removal rule.
- Turning it off opens a confirm dialog: `confirmTitle` with the name, `confirmBody`, `confirmFuture` with the count from the future-appointments route, a danger `turnOff` button and cancel.
- Turning it on calls the route at once.

**The list:** off staff are greyed and carry a grey pill tag, `staff.access.offTag`. They come after the others, as the server already orders them.

- [ ] Load `frontend-design`.
- [ ] Write the failing tests.
- [ ] See RED.
- [ ] Implement.
- [ ] `bash scripts/android-gate.sh`: exit 0. Quote the counts.
- [ ] Commit: `feat: the staff access switch, the inactive tag and the sign-out reason on Android (D499)`

### Task 6: Windows (worker)

**Files:**
- `apps/desktop/src/renderer/staff/StaffWindow.tsx` and `StaffPage.tsx`. Remove the `staff-remove` button and the `remove` mode, and add the switch and the tag.
- `apps/desktop/src/renderer/staff/api.ts`.
- `apps/desktop/src/main/auth.ts` (about line 187): `STAFF_ACCESS_OFF` ends the session with reason `access_off`.
- The sign-in screen shows `staff.access.offLine` for that reason.
- PIN unlock answered with `STAFF_ACCESS_OFF` shows the same line, and the PC's PIN stays.
- The appointment detail: the `provider_access_off` line.
- Tests: `test/renderer/staff/staff.test.tsx`, `test/main/auth.test.ts`, the sign-in tests, and the appointment detail tests.

The switch, confirm, tag and order work as in Task 5. Use the app's existing switch or toggle component if there is one; otherwise a `role="switch"` button with `aria-checked`.

- [ ] Load `frontend-design`.
- [ ] Write the failing tests.
- [ ] See RED.
- [ ] Implement.
- [ ] `npx -y pnpm@12.4.1 test:desktop` and `typecheck`. Quote the counts.
- [ ] Commit: `feat: the staff access switch, the inactive tag and the sign-out reason on Windows (D499)`

### Task 7: Documents (inline, by the controller)

- `docs/API.md`, `docs/PERMISSIONS.md`, `docs/DATABASE.md` and `docs/FRONTEND_PLAN.md`: the new route, permission, table and screens.
- Mark D137, D298 and D307's deactivate as revised.
- The slice plan's S02 row.
- A `docs/WORKLOG.md` handoff.
- Then the local CI (without the database) and the Android gate, the PR, `/code-review high`, the user's hand check, and the merge as the user decides.
