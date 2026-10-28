# Windows desktop app, plan 2a: booking, moving and the desk — Implementation Plan (plan 24)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can do every appointment task of the phone app in the Windows desktop app: book (from an empty calendar time or a "New appointment" button), move by dragging or by form, hand off, change length, cancel, send the trainer's WhatsApp reminder, set personal colours, switch acting role, and, for reception and managers, use the desk view and desk approvals.

**Architecture:**
- **Server:** one migration replaces `app.me_branches()` so each `MeBranch` with a staff grant also carries `staff_id` and `staff_display_name` (plan 23 walk item B3: a manager without a card was remembered by email). There is no other server change; every other operation already exists in `/api/v1`.
- **Main process:** the bridge's `ALLOWED_METHODS` grows by the methods below. `BridgeProblem` gains the three problem fields the booking flows read (`overlapConfirmation`, `currentVersion`, `assignedConsultant`). The window-open handler also lets a `https://wa.me/<digits>?text=…` chat link open in the browser.
- **Renderer:** the phone flows are ported, not shared. The phone screens are React Native, so each desktop dialog is a new React DOM component whose behaviour copies the named phone file. Framework-free helpers move to `packages/client-core` so both apps run the same code. Forms and confirmations are native modal `<dialog>`s (D257).

**Tech Stack:** Electron 45, electron-vite 6, React 19.3 DOM, Temporal (`temporal-polyfill`), Vitest with jsdom (renderer) and node (main), Supabase CLI Postgres for the DB test, Hono API tests.

**Spec:**
- D257 (scope and interaction, user answers 2026-10-28) and D258 (split: this plan is 2a; members section, standing times and the Branch section are plan 25). Both were committed with this plan.
- Still in force: D100–D104 (who books), D122 (consultant meeting move or cancel with confirmation), D123/D130 (overlaps: a provider overlap is blocked; a different-provider member overlap warns and confirms), D124/D136 (hand-off needs confirmation), D141 (after start only a manager moves or cancels), D128/D135/D142 (credits; manager zero-credit override with reason), D143/D144 (yellow never text on white), D149/D152 (copy about a member uses the member's form of address), D153 (no booking outside effective branch hours), D201/D203 (desk approval), D248–D255.
- Behaviour reference, the phone files each desktop file ports (staff paths only):
  - `apps/mobile/src/appointments/BookingForm.tsx` (617 lines) with `MemberSearch`, `ProviderPicker`, `WeekStrip`, `TimeChips`, `OverlapSheet`, `OverrideSheet`, `OtherConsultantSheet`, `useFirstFreeWeek`, `queries.ts`.
  - `MoveForm.tsx`, `HandoffForm.tsx`, `DurationSheet.tsx`, `CancelSheet.tsx`, `ColourSheet.tsx`, `AppointmentDetail.tsx` (actions and `prepared_reminder`).
  - `apps/mobile/src/account/AppointmentColours.tsx`, `apps/mobile/src/appointments/DeskToday.tsx`, `apps/mobile/src/app/desk-approvals.tsx`.
  - Role switch: `apps/mobile/src/session/SessionProvider.tsx` and `app/(tabs)/account.tsx:159-170`.
  - `members/ConsultantSheet.tsx`, opened from the booking form.
- Code as built:
  - Bridge: `apps/desktop/src/shared/bridge.ts` (`CHANNELS`, `ALLOWED_METHODS`, `BridgeProblem`, `BridgeResult`, `DesktopBridge`, `BRIDGE_KEYS`) and `src/main/api-bridge.ts`, which maps `ApiProblem` to `BridgeProblem` at lines 9–19. `src/main/window.ts:70-73` is the open handler.
  - Renderer: `calendar/CalendarPage.tsx`, `TimeGrid.tsx` (`START_HOUR` 6, `END_HOUR` 23, `PX_PER_HOUR` 56; one column per day with `data-day`), `AppointmentBlock.tsx`, `DetailPane.tsx` (read-only, re-reads on open), `useCalendar.ts` (`failureOf`, `useFailureText`, `isScoped`), and `calendar/api.ts`, the single place calendar code touches `window.desktop.api`.
  - `app/App.tsx`, `Shell.tsx`, `Sidebar.tsx`, `routes.ts` (`SECTIONS`), `ui/Dialog.tsx` (native modal), `Button`, `Banner`, `TextField`.
  - `api-client` `ApiProblem` (`packages/api-client/src/client.ts:118-157`) has `conflicts`, `overlapConfirmation`, `currentVersion` and `assignedConsultant`. Bodies are in `packages/api-contract/src/appointments.ts:130-168`: `BookBody`, `MoveBody` (`expected_version`, `confirmed`, `reason`, optional `provider_staff_id`, `overlap_confirmation`), `DurationBody`, `CancelBody` (`return_credit`). `ALLOWED_ACTIONS` = move, duration, cancel, contact, prepared_reminder, and calendar rows carry `allowed_actions`.
  - Tests: `apps/desktop/test/renderer/calendar/fakeApi.ts` (`installApi(handlers)`, `appt(start, end, over)`, `flush`), `test/renderer/helpers.tsx` (`render`, `cleanup`, `stubMatchMedia`), and `apps/desktop/vitest.config.ts` (projects `main` and `renderer`).
  - DB: the latest `app.me_branches()` is in `supabase/migrations/20261024000500_member_admin.sql:65`, with tests in `tests/integration/db/member-admin.test.ts` and `me-signout.test.ts`.

## Global Constraints

- Every Global Constraint of plan 23 still holds (`docs/superpowers/plans/2026-10-28-desktop-shell.md`), above all: the renderer is sandboxed with the plan 23 CSP and has no network access; no token crosses the bridge; `shell.openExternal` only for allowlisted URLs.
- The renderer reaches the API only through `window.desktop.api.call`. Each feature folder has one `api.ts` that wraps it, as `calendar/api.ts` does.
- Writes: one write per confirm press. A retry of the same body after a `network` failure reuses its `Idempotency-Key`; any other retry gets a new key (phone `useSubmit` semantics).
- Times: every instant is built from Asia/Jerusalem wall-clock time with `@omni/booking-domain` / `@omni/client-core` helpers, never from `Date` local time. Slot click and drag snap to the 30-minute grid (`gridMinutes: 30`, as `startsByDay`).
- Who may act comes from the appointment's `allowed_actions` from a fresh re-read (`GET` appointment), never from the role alone. The server stays the authority.
- Copy: reuse the existing `@omni/strings` keys the phone screens use. New keys go in both `catalog.en.ts` and `catalog.he.ts`; copy about a member uses `tAbout(member.form_of_address, …)` as on the phone. Each task lists its new Hebrew strings in its report; the final task collects them for the user's review.
- Visuals: `frontend-design` decides the look; D143 (yellow never text on white); dialogs and forms follow the plan 23 tokens in `ui/tokens.css.ts`. RTL: use logical properties; the sidebar and the grid already mirror.
- No member data in tests beyond synthetic fixtures. Never send WhatsApp messages; the reminder only opens a `wa.me` link.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The PC's time zone is not Jerusalem.** A slot click at the 09:00 line and a drop on the 09:00 line in week view both give `starts_at` = 09:00 Asia/Jerusalem with the PC in `America/New_York`. That includes 26 Oct 2026, the first winter day after the 25 Oct change. Tests go in Task 5 and Task 7.
2. **Double confirm and a network retry.** Two fast confirm presses send one write, and a retry after `network` reuses the key. Tested in Task 3 (`useSubmit`) and Task 5 (book dialog).
3. **Drag on an appointment that may not move.** A cancelled block, a past block for a non-manager, and a block whose fresh re-read lacks `move` cannot be dragged. A drop opens nothing. Task 7.
4. **Someone else moved it first.** The drop or form used the row's stale `expected_version` and gets `VERSION_CONFLICT`. The dialog shows the conflict text, re-reads the appointment, refreshes the calendar and sends nothing else. Task 6.
5. **The session ends with a dialog open.** On an idle sign-out or a revoke, every open dialog closes with the Shell and no write is sent afterwards. Task 5.

---

### Task 1: MeBranch carries staff id and display name (B3)

**Files:**
- Create: `supabase/migrations/20261028000200_me_branch_staff.sql`
- Modify: `packages/api-contract/src/responses.ts:21-28` (`MeBranch`)
- Modify: `apps/desktop/src/main/auth.ts:252-270` (`profileOf`)
- Modify: `apps/desktop/src/renderer/calendar/useCalendar.ts` (own staff id)
- Test: `tests/integration/db/me-branch-staff.test.ts`, `apps/desktop/test/main/auth.test.ts`, `apps/desktop/test/renderer/calendar/calendar.test.tsx`

**Interfaces:**
- Produces: `MeBranch.staff_id?: string`, the caller's `staff_members.id` at that branch, and `MeBranch.staff_display_name?: string`, the name the staff card shows. Both are present exactly when `staff_roles` is not empty. They are optional in Zod, so an older server still parses. Later tasks read the acting provider id from `staff_id`.

- [ ] **Step 1: Start Docker Desktop (`docker desktop start`), then `npx -y supabase@latest start` in `C:\dev\omni-wt-desktop2`.**
- [ ] **Step 2: Write the failing DB test** `me-branch-staff.test.ts`.
  - "a staff grant adds staff_id and staff_display_name": a manager seeded with `seedStaffActor` gets `app.me_branches()` → `[{ branch_id, staff_roles: ['manager'], staff_id: <their staff row id>, staff_display_name: <seeded name> }]`.
  - "a member-only account has neither key": a member's branch entry has no `staff_id` key.
  - "a revoked grant drops both".
- [ ] **Step 3: Run it.** `npx -y pnpm@12.4.1 test:db -- me-branch-staff` should fail, because the keys are missing.
- [ ] **Step 4: Write the migration.** `CREATE OR REPLACE FUNCTION app.me_branches()` copies the `20261024000500` body, keeps `jsonb_strip_nulls`, and adds the two keys from the same staff row whose grants give `staff_roles`. Keep its `SECURITY`, `search_path` and grants identical; load `supabase-postgres-best-practices` first.
- [ ] **Step 5: Run the DB test.** It should pass. Then run the API `me` tests: `npx -y pnpm@12.4.1 test:api -- me` should pass.
- [ ] **Step 6: Write the failing desktop tests.**
  - main `auth.test.ts`: "profileOf uses the branch staff_display_name when the card read fails". A manager whose `myCard` rejects is remembered as "Dana Manager", not their email.
  - renderer `calendar.test.tsx`: "a trainer's calendar uses me's staff_id without reading the card". `myCard` is never called, and `calendar` gets `provider_staff_id: 's-own'`.
- [ ] **Step 7: Implement.** `profileOf` reads `me().branches` for the pilot branch's `staff_display_name` before falling back to email; the card is still read for the photo. `CalendarPage` gets an optional `ownStaffId` prop from `App` (out of `me`); `useCalendar` uses it and calls `fetchMyCard` only when it is absent.
- [ ] **Step 8: Run `npx -y pnpm@12.4.1 test:desktop`.** All tests should pass. Then commit: `feat: staff id and display name on MeBranch (B3)`.

### Task 2: Bridge: write methods, full problems, WhatsApp chat links

**Files:**
- Modify: `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS`, `BridgeProblem`)
- Modify: `apps/desktop/src/main/api-bridge.ts:9-19`
- Create: `apps/desktop/src/main/links.ts`
- Modify: `apps/desktop/src/main/window.ts:70-73`
- Test: `apps/desktop/test/main/api-bridge.test.ts`, `apps/desktop/test/main/links.test.ts`

**Interfaces:**
- Produces:
  - `ALLOWED_METHODS` adds `'appointmentTypes', 'availability', 'appointments', 'member', 'members', 'couple', 'book', 'moveAppointment', 'cancelAppointment', 'changeDuration', 'preparedReminder', 'consultantAssignments', 'reassignConsultant', 'setTypeColour', 'setAppointmentColour', 'listDeskRequests', 'approveDeskRequest', 'declineDeskRequest'`.
  - `BridgeProblem` adds `overlapConfirmation?: string; currentVersion?: number; assignedConsultant?: { staff_id: string; display_name: string }`, each copied only when defined.
  - `isWhatsAppChatUrl(url: string): boolean` in `main/links.ts`.

- [ ] **Step 1: Write the failing tests.**
  - `api-bridge.test.ts`: "a MEMBER_OVERLAP problem keeps overlapConfirmation and conflicts", "VERSION_CONFLICT keeps currentVersion", "CONSULTANT_CONFIRMATION_REQUIRED keeps assignedConsultant", "an undefined field is not a key". The result must survive `structuredClone`.
  - "book is allowed; desktopIssueDevice is still refused".
  - `links.test.ts` accepts `https://wa.me/972501234567` and `https://wa.me/972501234567?text=%D7%A9%D7%9C%D7%95%D7%9D`. It rejects `http://wa.me/1`, `https://wa.me.evil.com/1`, `https://wa.me/abc`, `https://wa.me/972?text=a#x`, `https://user@wa.me/1`, `javascript:alert(1)`, a 16-digit number, and anything over 4096 characters.
- [ ] **Step 2: Run them** (`npx -y pnpm@12.4.1 --filter @omni/desktop test -- api-bridge links`). They should fail.
- [ ] **Step 3: Implement.**
  - `isWhatsAppChatUrl` parses with `new URL`. It requires protocol `https:`, host exactly `wa.me`, no username, password, port or hash, a path `/\d{6,15}`, a search that is empty or exactly one `text` parameter, and a length of at most 4096.
  - `window.ts` opens a URL externally when it equals `branch.whatsAppUrl` or passes `isWhatsAppChatUrl`, and always returns `{ action: 'deny' }`.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All tests should pass, the smoke `BRIDGE_KEYS` test included. Then commit: `feat(desktop): booking methods, full problems and WhatsApp chat links on the bridge`.

### Task 3: Renderer foundations: submit, error text, slots, reload, acting role

**Files:**
- Create: `packages/client-core/src/slots.ts` (moved from `apps/mobile/src/appointments/slots.ts`, which becomes `export * from '@omni/client-core/slots'` or the index re-export the other moved files use)
- Create: `apps/desktop/src/renderer/app/useSubmit.ts`, `apps/desktop/src/renderer/app/failure.ts`, `apps/desktop/src/renderer/app/actingRole.ts`
- Modify: `calendar/useCalendar.ts` (move `failureOf`/`useFailureText`/`Failure` to `app/failure.ts`, re-export; add `reload`), `app/App.tsx`, `account/AccountPage.tsx`
- Test: `apps/desktop/test/renderer/foundations.test.tsx`, `apps/desktop/test/renderer/account.test.tsx`, `apps/mobile/test/appointments/slots.test.ts` (keeps passing through the re-export)

**Interfaces:**
- Produces:
  - `startsByDay(free: readonly FreeWindow[], durationMinutes: number, now: Temporal.Instant): Map<string, DaySlot[]>` and `type DaySlot`, from `@omni/client-core`.
  - `useSubmit<B, R>(send: (body: B, m: { idempotencyKey: string }) => Promise<BridgeResult<R>>): { submit(body: B): Promise<BridgeResult<R> | undefined>; pending: boolean; failure: Failure | null; reset(): void }`. It resolves `undefined` when a press arrives while one is pending.
  - `Failure` gains `{ kind: 'problem'; code: string; problem: BridgeProblem }`, so dialogs can read `overlapConfirmation` and the other new fields. `useFailureText()(f)` returns `errorMessage(code)` text, `common.networkError` or `common.unexpectedError`.
  - `useCalendar(...)` also returns `reload(): void`, which re-reads the visible range.
  - `useActingRole(roles: readonly ActingRole[], accountId: string): { role: StaffRole | null; staffRoles: StaffRole[]; setRole(r: StaffRole): void }`. It uses staff roles only (the desktop is staff-only); the stored choice is under `localStorage['omni.actingRole.' + accountId]`, and every read and write is in try/catch, resolved with `resolveActingRole`.

- [ ] **Step 1: Write the failing tests.**
  - "two presses while pending send once".
  - "retry of the same body after network reuses the key; after a problem a new key".
  - "a different body after network gets a new key".
  - "failure keeps problem.overlapConfirmation".
  - "reload re-reads the week".
  - "trainer+receptionist defaults to receptionist; choosing trainer survives a remount; a stored role no longer held falls back; localStorage throwing still gives the default".
  - Account: "role chips show only with two or more staff roles".
  - `App`: "the calendar follows the acting role".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement** the files above. Keys come from `crypto.randomUUID()`. The Account role chips reuse `account.roles.label` and `account.role.<r>`.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`, `npx -y pnpm@12.4.1 test:app` and `npx -y pnpm@12.4.1 typecheck`.** All should pass. Then commit: `feat(desktop): submit, failure text, shared slots, calendar reload and role switch`.

### Task 4: Form pieces: dialog actions, reason field, time picker, member search, overlap

**Files:**
- Modify: `apps/desktop/src/renderer/ui/Dialog.tsx` (optional `actions: ReactNode` footer, `size?: 'normal' | 'wide'`, `closeDisabled?: boolean`)
- Create: `ui/TextArea.tsx`, `ui/ConfirmDialog.tsx`
- Create: `appointments/api.ts`, `appointments/TimePicker.tsx`, `appointments/MemberSearch.tsx`, `appointments/OverlapDialog.tsx`, `appointments/appointments.css`
- Test: `apps/desktop/test/renderer/appointments/pieces.test.tsx`

**Interfaces:**
- Consumes: `startsByDay`, `useFailureText` (Task 3).
- Produces:
  - `appointments/api.ts` wraps every Task 2 method, for example `fetchAvailability(branchId, role, q)`, `book(branchId, role, body, m)`, `move(branchId, id, role, body, m)` and so on. They are named after the client methods.
  - `<ConfirmDialog open title body confirmLabel tone?: 'danger' onConfirm pending failure onClose />`.
  - `<TextArea label value onChange required maxLength={500} />` (the contract `reason` is trimmed 1–500).
  - `<TimePicker branchId role providerId typeId durationMinutes value: string | null onChange(startsAt: string) initialDate?: PlainDate excludeAppointmentId?: string />`. It is a week strip (Sunday to Saturday, back and forward) over `availability`, with the free starts of each day from `startsByDay` as buttons. Draft-period starts are marked as on the phone. It opens on `initialDate`'s week, otherwise the first week with a free start (phone `useFirstFreeWeek`).
  - `<MemberSearch branchId role value onChange(member: Member) />`. This is an ARIA combobox over `members({ search })`, debounced 250 ms. It shows inactive members marked and not selectable (D098).
  - `<OverlapDialog open conflicts onConfirm onClose pending />`, a port of `OverlapSheet`.

- [ ] **Step 1: Write the failing tests.**
  - "TimePicker shows 09:00 and 09:30 for a 09:00–10:30 window and 60 min".
  - "TimePicker opens on initialDate's week and keeps a value outside the free starts unselected with the 'not free' note".
  - "MemberSearch: typing 'da' calls members once after 250 ms; arrow and Enter pick; an inactive member cannot be picked".
  - "OverlapDialog lists each conflict's local time".
  - "ConfirmDialog confirm is disabled while pending".
  - "Dialog actions render in the footer and Esc closes unless closeDisabled".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `WeekStrip`, `TimeChips`, `MemberSearch` and `OverlapSheet` behaviour. Load `frontend-design` before the CSS.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): dialog form pieces`.

### Task 5: Book dialog, from a button or an empty calendar time

**Files:**
- Create: `appointments/BookDialog.tsx`, `appointments/OverrideDialog.tsx`, `appointments/OtherConsultantDialog.tsx`, `appointments/ConsultantDialog.tsx`
- Modify: `calendar/TimeGrid.tsx` (empty-time click), `calendar/CalendarPage.tsx` ("New appointment" button, dialog state, reload, open the new appointment)
- Modify: `apps/desktop/vitest.config.ts` (a third project `renderer-tz`: include `test/renderer/**/*.tz.test.tsx`, `environment: 'jsdom'`, `env: { TZ: 'America/New_York' }`; exclude `*.tz.test.tsx` from `renderer`)
- Test: `test/renderer/appointments/book.test.tsx`, `test/renderer/appointments/slot.tz.test.tsx`

**Interfaces:**
- Consumes: Task 4 pieces, `useSubmit`, `reload`, and `MeBranch.staff_id` (as `ownStaffId`).
- Produces:
  - `TimeGrid` gets the prop `onSlot?: (day: PlainDate, minutes: number) => void`. `minutes` is minutes from local midnight, floored to 30. It fires on a primary click on an empty part of a day column (not on a block, and not while a drag is active), and on Enter in a focusable empty-slot layer that the grid's keyboard handling exposes. Times outside 06:00–23:00 cannot be hit.
  - `<BookDialog open branchId role ownStaffId initial?: { date: PlainDate; minutes?: number; providerId?: string } onBooked(appt: Appointment) onClose />`.

- [ ] **Step 1: Write the failing tests** (`book.test.tsx`), with a manager unless stated.
  - "New appointment opens the dialog blank".
  - "a click at the 09:00 line of 26 Oct opens the dialog with date 26 Oct and 09:00 picked, provider = the filter's provider".
  - "a trainer's dialog locks the provider to their own staff_id and offers only trainer-session types" (D103).
  - "a receptionist sees only consultant meeting types" (D100).
  - "book sends BookBody with starts_at 2026-10-26T07:00:00Z".
  - "MEMBER_OVERLAP_CONFIRMATION_REQUIRED opens OverlapDialog and confirming resends with overlap_confirmation".
  - "a funding problem offers the override only to a manager, with a required reason" (`credit_override`).
  - "CONSULTANT_CONFIRMATION_REQUIRED names the assigned consultant and resends with other_consultant_confirmed".
  - "two fast confirms book once".
  - "success closes, reloads the calendar and opens the new appointment's details".
  - "the session ending while the dialog is open unmounts it and book is not called again" (Review Focus 5).
  - In `slot.tz.test.tsx`: "with the PC in America/New_York a click at the 09:00 line of 26 Oct 2026 books 2026-10-26T07:00:00Z, and of 22 Oct books 2026-10-22T06:00:00Z" (Review Focus 1).
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement.** Port the staff path of `BookingForm.tsx`: member, type, provider, duration and time; the type list filtered by role and the provider's enabled profiles; couples sessions through `couple`; and the override, other-consultant and consultant-reassign sheets as dialogs. Errors use the same codes and copy as the phone. Convert the click's y-position with `PX_PER_HOUR` and `START_HOUR`, and build the instant with `Temporal.PlainDateTime` → `toZonedDateTime(PILOT_TIME_ZONE)` (`disambiguation: 'compatible'`).
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All three projects should pass. Then commit: `feat(desktop): book from a button or an empty calendar time`.

### Task 6: Details pane actions: move, hand-off, length, cancel, reminder, colour

**Files:**
- Create: `appointments/MoveDialog.tsx`, `appointments/HandoffDialog.tsx`, `appointments/DurationDialog.tsx`, `appointments/CancelDialog.tsx`, `appointments/ColourDialog.tsx`
- Create: `account/AppointmentColours.tsx`
- Modify: `calendar/DetailPane.tsx` (actions row from the fresh `allowed_actions`, `onChanged()` → calendar `reload`), `calendar/CalendarPage.tsx`, `account/AccountPage.tsx` (colours section)
- Test: `test/renderer/appointments/actions.test.tsx`, `test/renderer/account.test.tsx`

**Interfaces:**
- Consumes: Task 4 pieces and `useSubmit`.
- Produces: `<MoveDialog open branchId role appt initialStartsAt?: string onMoved(appt) onClose />`. Task 7 opens it with `initialStartsAt`. It always re-reads the appointment on open and uses the fresh `version` and `allowed_actions`.

- [ ] **Step 1: Write the failing tests.**
  - "actions follow the fresh allowed_actions": a receptionist on a consultant meeting gets Move and Cancel; a trainer on a trainee's session gets Move, Hand off, Length, Cancel and WhatsApp reminder; a cancelled appointment gets none.
  - "Move needs a reason; confirm sends MoveBody with expected_version from the re-read and confirmed: true".
  - "MoveDialog with initialStartsAt opens on that week with that time picked".
  - "VERSION_CONFLICT shows its text, re-reads the appointment and reloads the calendar; nothing else is sent" (Review Focus 4).
  - "MEMBER_OVERLAP on move resends with overlap_confirmation".
  - "Hand off lists other trainers only, needs a reason and a confirmation, and sends provider_staff_id" (D136).
  - "Length offers 15-minute steps and sends DurationBody".
  - "Cancel needs a reason; a workout kind shows return_credit on by default; it sends CancelBody".
  - "WhatsApp reminder calls preparedReminder and window.open(whatsapp_url)".
  - "ColourDialog sets the appointment colour and the block shows it".
  - Account: "type colours list and save".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement.** Port `MoveForm`, `HandoffForm`, `DurationSheet`, `CancelSheet`, `ColourSheet`, `AppointmentColours` and the action rules of `AppointmentDetail`. After a successful write the pane re-reads and the calendar reloads.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): move, hand-off, length, cancel, reminder and colours`.

### Task 7: Drag a block to move it

**Files:**
- Create: `calendar/useDragMove.ts`
- Modify: `calendar/TimeGrid.tsx`, `calendar/AppointmentBlock.tsx`, `calendar/CalendarPage.tsx`, `calendar/calendar.css`
- Test: `test/renderer/calendar/drag.test.tsx`, `test/renderer/calendar/drag.tz.test.tsx`

**Interfaces:**
- Consumes: `MoveDialog` with `initialStartsAt` (Task 6) and `onSlot` (Task 5; a drag must not also fire it).
- Produces: `useDragMove(opts: { columns: () => { day: PlainDate; rect: DOMRect }[]; canDrag(a: Appointment): boolean; onDrop(a: Appointment, startsAt: string): void })`, which returns pointer handlers for a block and the ghost position.

Rules (D257 and Claude rulings in this plan):
- A drag changes only day and time. The provider never changes, because the grid has one column per day; a hand-off stays in its dialog.
- The drag starts after the pointer moves 4 px with the primary button held. A shorter press is the click that opens details.
- The target day is the column whose `getBoundingClientRect()` contains the pointer's x. Never compute it from the column index, because RTL reverses the order.
- The start is y-position → minutes, floored to 30, clamped so the whole appointment stays inside 06:00–23:00. The duration is kept.
- `canDrag` holds when the row's `allowed_actions` includes `move`. The drop still opens `MoveDialog`, which re-reads, so a stale row is caught there.
- While dragging, a ghost shows the target day and time (`HH:MM`, `dir="ltr"`). Esc or a release outside the grid cancels. A drop on the original start does nothing.
- The keyboard path is the Move button (Task 6); drag is pointer only.

- [ ] **Step 1: Write the failing tests.**
  - "dragging a 09:00 block down 56 px opens MoveDialog at 10:00 the same day".
  - "dragging to the next column opens it on that day".
  - "in Hebrew (RTL) dragging toward the left edge moves to the later day" (Review Focus 1, with column rects stubbed in RTL order).
  - "a 3 px move is a click (details open, no dialog)".
  - "Esc cancels".
  - "a drop on the same start opens nothing".
  - "a cancelled block or one without move cannot be dragged" (Review Focus 3).
  - "a past block for a trainer cannot be dragged; for a manager it can" (D141, from `allowed_actions`).
  - "a 22:30 drop of a 60-minute block clamps to 22:00".
  - In `drag.tz.test.tsx`: "with the PC in America/New_York a drop on the 09:00 line of 26 Oct opens MoveDialog with 2026-10-26T07:00:00Z".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement** with Pointer Events and `setPointerCapture`; no drag-and-drop library. Write the CSS with `frontend-design`: grab cursor only on draggable blocks and a ghost outline in the accent colour.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): drag an appointment to move it`.

### Task 8: Month and list views (D259)

Added 2026-10-28 after the user found the desktop had no month view. D239 (day, week, month and list for everyone) was built on the phone only; D257 parity makes it desktop scope.

**Files:**
- Create: `calendar/MonthView.tsx`, `calendar/ListView.tsx`, `calendar/viewPref.ts`
- Move to `packages/client-core` (as `slots.ts` in Task 3, mobile re-exports): the framework-free month and grouping helpers in `apps/mobile/src/calendar/dates.ts` and `group.ts`, and `capRange` from `apps/mobile/src/appointments/time.ts` if month fetching needs it
- Modify: `calendar/CalendarPage.tsx` (`View = 'day' | 'week' | 'month' | 'list'`, a four-way view switch, prev/next by month in month view, month title), `calendar/useCalendar.ts` (fetch the visible month range the way `apps/mobile/src/calendar/useRangeAppointments.ts` does, within the server's range cap), `calendar/calendar.css`
- Test: `test/renderer/calendar/views.test.tsx`, `test/renderer/calendar/views.tz.test.tsx`

**Interfaces:**
- Consumes: `useCalendar` (with `reload`, `ownStaffId`), `DetailPane`, the colour resolution `AppointmentBlock` uses, the acting role (Task 3).
- Produces: `<MonthView month: PlainYearMonth appts providers onOpen(id) onDay(day: PlainDate) />` and `<ListView branchId role providerId onOpen(id) />`; `useCalendarView(accountId): [View, (v: View) => void]` in `viewPref.ts`.

Rules (D259):
- Month view is a Google Calendar-style grid: weeks Sunday to Saturday, every day of the month in its cell, leading and trailing days of the neighbouring months shown muted. Each cell lists its appointments as chips, `HH:MM` (`dir="ltr"`) plus the member's name, with a start edge in the type or personal colour (D143: never yellow text on white). When the chips don't fit, the cell shows "+N more". Clicking a chip opens its details pane. Clicking the day number or "+N more" opens that day in day view, without changing the remembered view (phone `drill`).
- Month view has no drag and no slot click (user answer). Moving is by drag in day and week view or the Move button.
- List view ports the phone staff `AppointmentList view="upcoming" viewer="staff"`: upcoming appointments grouped by date, with the provider filter. Clicking a row opens details.
- The chosen view is remembered per account on this PC under `localStorage['omni.calendarView.' + accountId]`, with every read and write in try/catch. The first time, and when storage fails, the view is week (the plan 23 desktop default, Claude ruling: the phone starts staff on day, but the desktop grid was built week-first).
- A scoped role (trainer, consultant) sees only their own appointments in month and list, as in week view.
- Holidays and special dates show in the month cells as they do in the week header.

- [ ] **Step 1: Write the failing tests.**
  - "month view of October 2026 is a Sunday-first grid starting 27 Sep and ending 7 Nov, with September and November days muted".
  - "each day lists its appointments as chips with time and member name in start order".
  - "a day with more appointments than fit shows '+N more'; clicking it opens that day in day view and the remembered view stays month".
  - "clicking a chip opens its details pane".
  - "month chips can't be dragged and a click on an empty cell opens no booking dialog".
  - "prev and next step one month; the title shows the month and year".
  - "a trainer's month shows only their own appointments".
  - "list view groups upcoming appointments by date and follows the provider filter".
  - "the chosen view survives a remount; storage throwing gives week".
  - In `views.tz.test.tsx`, with the PC in America/New_York: "an appointment at 00:30 on 25 Oct 2026 (the clock-change day) and one at 23:30 on 31 Oct are in the 25 and 31 Oct cells". The phone's month view had a Critical bug on exactly this month (WORKLOG plan 20 review).
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `apps/mobile/src/calendar/MonthGrid.tsx`, `ViewSwitch.tsx`, `viewPref.ts` and `CalendarScreen.tsx`'s month and list behaviour, but with chips (D259) instead of the phone's marks. Load `frontend-design` before the CSS. Reuse the phone's string keys for the views; any new key goes in both catalogs.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 test:app`.** All should pass. Then commit: `feat(desktop): month and list calendar views`.

### Task 9: Desk section: today at the desk and desk approvals

**Files:**
- Create: `desk/DeskPage.tsx`, `desk/DeskToday.tsx`, `desk/DeskApprovals.tsx`, `desk/api.ts`, `desk/desk.css`
- Modify: `app/routes.ts` (`SECTIONS` adds `'desk'`, label key reused from the phone, `desk.open` or the phone's heading key), `app/Sidebar.tsx` and `app/Shell.tsx` (sections filtered by acting role: `desk` only for receptionist and manager)
- Test: `test/renderer/desk.test.tsx`, `test/renderer/shell.test.tsx`

**Interfaces:**
- Consumes: the acting role (Task 3) and `useSubmit`.

- [ ] **Step 1: Write the failing tests.**
  - "Desk shows for a receptionist and a manager, not for a trainer or a consultant; switching role away from receptionist leaves the desk section for the calendar".
  - "today's list matches the phone DeskToday".
  - "approve asks for the in-person check and sends approveDeskRequest once" (D201, D203).
  - "decline sends declineDeskRequest".
  - "an answered request leaves the list".
  - "an empty list shows the phone's empty copy".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `DeskToday.tsx` and `app/desk-approvals.tsx`. Opening a today row opens the calendar on that appointment.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): desk view and desk approvals`.

### Task 10: Appointment-type filter (D260)

Added 2026-10-28 from the user's answer during the walkthrough: anyone who can see several appointment types can filter the calendar by type. The phone gets the same filter in the next phone plan.

**Files:**
- Create: `calendar/TypeFilter.tsx`, `calendar/typeFilterPref.ts`
- Modify: `calendar/CalendarPage.tsx` (the chip row beside the provider filter; the filter applied before day, week, month and list render), `calendar/calendar.css`
- Test: `test/renderer/calendar/typeFilter.test.tsx`

**Interfaces:**
- Consumes: `fetchAppointmentTypes` (`appointments/api.ts`), the colour resolution `AppointmentBlock` and the month chips use, the acting role and `accountId`.
- Produces: `<TypeFilter types hidden onChange />` and `useTypeFilter(accountId, types): { hidden: ReadonlySet<string>; toggle(typeId: string): void }`.

Rules (D260 and Claude rulings in this plan):
- The chips show only when the acting role can see two or more of the branch's enabled appointment types. Which kinds a role sees comes from the server's calendar scope for that role (read it in `apps/api`), not from a new client rule. For example, a receptionist sees only consultation meetings, so no chips.
- One chip per type, in the type's colour (the personal colour when set) as a swatch, with the type name as normal text (D143). All are on by default. `aria-pressed` gives each chip's state.
- The last visible type cannot be turned off (Claude ruling, so the calendar is never empty by filter).
- The choice is remembered per account on this PC under `localStorage['omni.typeFilter.' + accountId]` as the hidden type ids, with reads and writes in try/catch. Unknown ids are ignored, and a new type starts visible.
- The filter applies to the day, week, month and list views and to the month's "+N more" count. It does not change the booking dialog, slot clicks or free times.

- [ ] **Step 1: Write the failing tests.**
  - "a manager sees one chip per enabled type; a receptionist sees none".
  - "hiding personal training removes those blocks in week view and those chips in month view, and the +N more count follows".
  - "the list view follows the filter".
  - "the last visible chip cannot be turned off".
  - "the choice survives a remount; storage throwing shows all types; an unknown stored id is ignored".
  - "a slot click still opens booking with every type available".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement.** Load `frontend-design` before the CSS; logical properties.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): filter the calendar by appointment type`.

### Task 11: Gate, walkthrough, review and docs

**Files:**
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md`, `docs/FRONTEND_PLAN.md` (desktop section), `docs/DECISIONS.md` (implementation notes for D257 and D258), `FILE_MANIFEST.json`

- [ ] **Step 1: Run the full gate** and quote each count: `test` (domain), `test:db`, `test:api`, `test:app`, `test:desktop`, the desktop Playwright smoke, `typecheck`, `test:hooks`.
- [ ] **Step 2: Walk it** with the local stack. Run the desktop against the local API with synthetic staff: a manager, a receptionist, a trainer, and one account that is both a trainer and a receptionist.
  - Book from an empty time and from the button.
  - Drag a block in English and in Hebrew.
  - Move with the form; get a version conflict from two windows.
  - Hand off, change the length, cancel.
  - The WhatsApp reminder opens the browser at `wa.me` and sends nothing.
  - Set colours, switch roles, and use the desk view and an approval.
  - Re-walk the plan 23 sign-up and phone-step fixes, which had unit tests only.
  - Record what passed and what failed.
- [ ] **Step 3: Get the whole-branch review.** An Opus reviewer covers the Review Focus and the diff since `feat/desktop-shell`. Fix the confirmed findings and re-run the gate.
- [ ] **Step 4: Update the docs.** The WORKLOG entry lists every new Hebrew string for the user's review, the walk results and open items. Stage the docs, then run `node scripts/update-manifest.mjs` and `git add FILE_MANIFEST.json`.
- [ ] **Step 5: Commit, push and open the PR** against `feat/desktop-shell` (it merges after #36 once Actions minutes return on 2026-11-01).
