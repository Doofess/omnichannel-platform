# Expanding staff card with edit mode (S06, D512) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff list row opens into a card with a larger photo and every detail as read-only fields; a corner pencil turns on an edit mode with Save and Cancel, in which a manager may also change the person's email and home address (the person gets an inbox notice).

**Architecture:** The server part comes first: `PATCH .../staff/{id}/details` learns `email` and `home_address` through a new definer function (the D506 column guard refuses the API's own role), an outbox event makes the worker write one inbox notice, and each staff row lists the person's branches that the viewer manages. Both apps then replace the row's interim open section (S05) with one panel: a read view, and an edit mode whose Save is the existing two guarded writes (names, then details). Roles, access, the number change and the sign-out keep their own confirmed windows and are reachable only in edit mode.

**Tech Stack:** PostgreSQL (Supabase CLI stack), Hono + Drizzle, Zod contract with generated OpenAPI and Kotlin models, React DOM (Electron renderer, Vitest), Kotlin + Jetpack Compose (Robolectric).

**Spec:** `docs/DECISIONS.md` rows D512 (the card), D513 (only its sentence "Edit mode has Save and Cancel at the bottom, and Android Back acts as Cancel"), D511 (the row it grows from), D496 (pencils), D499 (access), D467 and D506 (who sees and changes email and address), D507 (address fields), D408 (branch isolation), D431 (pairing).

## Global Constraints

- Who edits (D512): holders of `staff.admin` (branch manager, vice manager, area manager, chain admin). Nobody edits a person who outranks them (`outranks` / `app.staff_outranks_actor`); such a row opens read-only with no pencil.
- Access (D512a, D499): only `staff.access` holders change "active or disabled"; everyone else sees it as text.
- Branches (D512b, D408): the field lists only branches the viewer manages, and is never editable.
- No default weekly availability field (D512c).
- A manager's change of email or home address sends the person one inbox notice (D512d). The notice, the outbox payload and any push text never contain the email or the address.
- The number change and the sign-out of all devices appear only in edit mode (user, 2026-11-25: "expanded card and then going into edit mode using the corner pencil icon").
- The pencil is the D496 round pencil (`EditButton`), at the end of the card's heading row: left in Hebrew, right in English; no visible words; its screen-reader label is `details.edit`.
- Gates follow permissions, never role names (D335; a guard test fails on a new role-name comparison).
- Yellow is never text on white (D143/D144). Load the `frontend-design` skill before any styling or layout change in `apps/desktop` or `apps/android`.
- Hebrew: no existing copy is reworded. New Hebrew strings are drafts for the user's check (D319) and are listed in the WORKLOG entry.
- Email and address values, phone numbers, codes and tokens never reach a log, an error text or a test failure message.
- Never edit a migration that is on `main`; new files are numbered after `20261125000100`. `SECURITY DEFINER` functions set `search_path = ''` and schema-qualify everything. Errors are bare codes.
- Never edit generated files (`apps/android/.../api/model/**`, `.../strings/Generated.kt`, the OpenAPI manifest): regenerate with `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `strings:kotlin`.
- Android changes are paired with the Windows app in this plan (D431); what is not paired is named in the WORKLOG entry.
- Tests first: every behaviour test is seen failing before the code that makes it pass.
- Commands: `npx -y pnpm@12.4.1 typecheck`; `npx -y pnpm@12.4.1 test:desktop`; `bash scripts/android-gate.sh` (one run at a time); `bash scripts/gate.sh` (resets the local database: one job at a time).

## Decisions taken in this plan (Claude's rulings, for the user to confirm)

1. **Save covers the typed fields only.** Save sends names, then details (gender, birth date, start date, email, home address), as the names window does today. Roles, access, the number change and the sign-out keep their own windows with their reason, ID check and confirmation (D137, D499, D378), opened from controls that exist only in edit mode; they take effect when confirmed, and Cancel does not undo them. The slice file's option 1 chained all of them behind one Save; this plan does not, because D496 already makes roles a one-value pencil and D499 chose "Staff card, with confirm" for the switch. Cost if wrong: the chain is added later on top of this panel.
2. **Save, Cancel, Back and Escape are built here**, not in S07: edit mode cannot ship without them. S07 keeps the phone field, the sign-out check and the "לא מאומת" marker.
3. **Discard question.** Cancel, Back, Escape, collapsing the card or opening another row with unsaved typed changes asks "לבטל את השינויים?" with "המשך עריכה" and "ביטול השינויים"; with nothing changed it leaves at once. Leaving the staff page through the app's navigation is not guarded (no such guard exists in either app).
4. **Own row.** The pencil edits what the person may already change about themselves here (names, gender, birth date, start date). Own email and home address stay read-only on the card and are changed in Settings; the server refuses them on the own row. No access switch, number change or sign-out on the own row, as today.
5. **A manager's change writes the staff record only.** A person who is also a client keeps the client email they set themselves (D467: only the client changes it).
6. **One notice, no values, no navigation.** Template `staff_contact_changed`, the same text for an email change, an address change or both; tapping it opens nothing.
7. **"Manages"** means: the viewer holds a live grant in that branch whose role carries `staff.admin`, and the viewer's own access to that branch is on. The branch of the page comes first, then by name.
8. **No picture viewer.** Tapping the large photo collapses the card like the rest of its heading. The slice file suggested a viewer; the user did not ask for one and Windows has none.
9. **Windows gets the sign-out now and the number change in S07**, where the phone becomes a field saved by Save on both apps. Until then the phone app's edit mode opens today's number-change window. Named as not paired.
10. **The names window stays for members.** Its form and save order are shared with the panel; nothing opens it for staff any more.
11. **Read-only look:** a muted label over plain selectable text; an empty value shows "—".

## Review Focus

1. The list is read again while a card is in edit mode (an expired picture, a confirmed roles or access window): the typed draft and edit mode survive, and Save uses the row's version at the moment of the press.
2. Save answers `VERSION_CONFLICT`: edit mode and the draft stay, the list is read again, the conflict text shows; the next Save succeeds.
3. Names are saved and details are refused (for example `DETAILS_INCOMPLETE`): edit mode stays with the error, and the next Save sends only the details with the new version.
4. While a card is in edit mode the person is promoted above the viewer or leaves the list: edit mode ends, nothing crashes, and Back is not swallowed.
5. An area manager and a branch manager look at the same person who works in two branches: the area manager sees both names, the branch manager only their own branch.

Each line has its test in the task that owns the code (Tasks 3, 5 and 7).

---

### Task 1: Strings

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts` (beside the existing `staff.*` keys)
- Generated: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (`npx -y pnpm@12.4.1 strings:kotlin`)

**Interfaces:**
- Produces these keys (Hebrew / English):
  - `staff.access.onValue`: `פעיל` / `Active`
  - `staff.branches`: `סניפים` / `Branches`
  - `staff.emptyValue`: `—` / `—`
  - `staff.discard.title`: `לבטל את השינויים?` / `Discard the changes?`
  - `staff.discard.keep`: `המשך עריכה` / `Keep editing`
  - `staff.discard.confirm`: `ביטול השינויים` / `Discard changes`
  - `staff.detailsSaved`: `הפרטים נשמרו` / `Details saved`

- [ ] **Step 1:** Add the seven keys to both catalogs with the Edit tool (never a shell heredoc for Hebrew).
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 strings:kotlin`, then `npx vitest run packages/strings`. Expected: all pass (the catalogs have the same keys).
- [ ] **Step 3:** Commit `strings: the staff card's field values and the discard question (S06, D512)`.

### Task 2: A manager changes a staff member's email and home address, and the person is told

**Files:**
- Create: `supabase/migrations/20261125000200_staff_contact_by_manager.sql`
- Modify: `packages/api-contract/src/staff.ts` (`UpdateStaffDetailsBody`), `apps/api/src/staff/admin.ts` (`updateStaffDetails`), `apps/api/src/worker/handlers.ts`, `packages/booking-domain/src/messages.ts`
- Test: `tests/integration/db/` (a new file beside the D506 barrier test), `apps/api/test/staff-details.test.ts`, the worker's handler test file, `packages/booking-domain/test/messages.test.ts`
- Generated: OpenAPI manifest and Kotlin models (`openapi:generate`, `openapi:kotlin`)

**Interfaces:**
- Produces, contract: `UpdateStaffDetailsBody` gains `email: z.string().nullable().optional()` and `home_address: HomeAddressInput.nullable().optional()` (both after `started_on`; an absent key means "leave it"; a `null` address clears it; a `null` or blank email for a person who has one is `DETAILS_INCOMPLETE`, as in `PATCH /me/details`: staff need an email). The body stays strict.
- Produces, database: `app.set_staff_contact(p_staff uuid, p_email text, p_home_city_code integer, p_home_street text, p_home_house_number text, p_set_email boolean, p_set_address boolean) RETURNS void`, `SECURITY DEFINER`, `EXECUTE` for `app_api` only.
- Produces, outbox: aggregate kind `staff`, event kind `staff.contact_changed`, payload `{ staff_id }` and nothing else, dedup key `staff:<staff_id>:contact:<row version after the write>`.
- Produces, notice: template key `staff_contact_changed`, no arguments, target `{ kind: 'staff', id: <staff_id> }`, category `account`.
- Notice text (drafts for the user's check; every Hebrew gender form is the same text):
  - title: `פרטי הקשר שלך עודכנו` / `Your contact details were updated`
  - body: `האימייל או כתובת המגורים שלך עודכנו על ידי מנהל. ניתן לראות אותם בהגדרות.` / `A manager updated your email or home address. You can see them in Settings.`
  Follow the shape of an existing template that has no names (see `couple_linked` and the `tour_*` templates in `messages.ts`); if templates have a single text and no title, use the body alone.

**Rules:**
- `app.set_staff_contact` raises `FORBIDDEN` unless `app.actor_can('staff.admin')`; `NOT_FOUND` unless the person is in the actor's organization and `app.staff_in_actor_branch(p_staff)`; `ROLE_GRANT_FORBIDDEN` when `app.staff_outranks_actor(p_staff)`; `FORBIDDEN` when `p_staff` is the actor's own staff record; `DETAILS_INVALID` for a city code not in `app.localities`. It writes only the row `organization_id = app.ctx_org() AND id = p_staff`, with `home_country` set as `app.set_my_contact` sets it. The address tree stays the trigger's check (`DETAILS_INCOMPLETE`).
- `updateStaffDetails` validates as `PATCH /me/details` does (`isEmail`, the address helpers used in `apps/api/src/routes/me.ts`), keeps its lock, reach and version checks before any write, and calls the function only for a key that is present and differs from the stored value. A body whose every value equals the stored one still writes nothing and no audit row.
- The own row with `email` or `home_address` present answers 403 `FORBIDDEN` before any write.
- Audit: the `staff.details` row's `before` and `after` gain `email` and `home_address` only when that value changed.
- The outbox row is written in the same transaction, only when email or address changed. The `outbox_events_insert` policy gets one more branch (copy the latest definition, `20261110000150_tour_outbox.sql`, and add: aggregate kind `staff`, event kind `staff.contact_changed`, pending and unleased, written by an actor with `app.actor_can('staff.admin')`).
- Worker handler: `put(ctx, { staffId }, 'staff_contact_changed', {}, 'account', { kind: 'staff', id }, { grantOptional: true })`. Add `'account'` to `put`'s category union and `'staff'` to `Target`. Any grant the worker's database role needs follows `20261103000100_couple_linked_worker.sql`.
- The inbox route (`apps/api/src/routes/inbox.ts`) must answer a row of this kind without a subject lookup.

- [ ] **Step 1: Database tests first.** In the new DB test file: a `staff.admin` holder changes another person's email and address through `app.set_staff_contact` and the row holds them; a fitness manager gets `FORBIDDEN`; a person of another branch gets `NOT_FOUND`; a person who outranks the actor gets `ROLE_GRANT_FORBIDDEN`; the actor's own record gets `FORBIDDEN`; an unknown city gets `DETAILS_INVALID`; a street without a city gets `DETAILS_INCOMPLETE`; a direct `UPDATE` of `email` by `app_api` is still `FORBIDDEN`; `app_api` may insert the `staff.contact_changed` outbox row as a `staff.admin` holder and may not as a trainer.
- [ ] **Step 2:** Run the file. Expected: FAIL, the function does not exist.
- [ ] **Step 3:** Write the migration. Run `npx supabase db reset >/dev/null 2>&1`, then the file. Expected: PASS.
- [ ] **Step 4: API tests first** in `apps/api/test/staff-admin.test.ts`:
  - a vice manager sets `email` and `home_address`: 200, the row answers both, `version` advanced, one `staff.details` audit row whose `before`/`after` hold exactly the changed keys, one `staff.contact_changed` outbox row whose payload is `{ staff_id }`;
  - `home_address: null` clears the address; `email: null` for a person with a stored email is 400 `DETAILS_INCOMPLETE` and writes nothing; for a person with none it changes nothing;
  - the same values again: 200, no new audit row, no new outbox row;
  - only `gender` changed: no outbox row;
  - `email: 'not-an-email'`: 400 `DETAILS_INVALID`; a street without a city: `DETAILS_INCOMPLETE`; nothing written;
  - the own row with `email`: 403 `FORBIDDEN`, and the own row without those keys still saves gender;
  - a person who outranks the actor: `ROLE_GRANT_FORBIDDEN`, no outbox row;
  - a stale `expected_version`: `VERSION_CONFLICT`, nothing written;
  - a replay with the same idempotency key answers the same row and writes no second outbox row.
- [ ] **Step 5:** Run them. Expected: FAIL (the strict body refuses `email`).
- [ ] **Step 6:** Change the contract and `updateStaffDetails`; regenerate (`openapi:generate`, `openapi:kotlin`). Run the file. Expected: PASS.
- [ ] **Step 7: Notice tests first:** `messages.test.ts` renders `staff_contact_changed` in Hebrew (three forms) and English with the exact texts above; the worker test: the event writes one inbox row for the person with template `staff_contact_changed`, a replay writes no second row, a person whose account access is revoked gets none, and neither the stored arguments nor the rendered text contain the email or the street. An inbox read by that person answers the notice.
- [ ] **Step 8:** Run them (FAIL), implement the template and the handler, run again (PASS).
- [ ] **Step 9:** `npx -y pnpm@12.4.1 typecheck` and `npx -y pnpm@12.4.1 openapi:check`. Expected: exit 0, current. Report the files changed; do not commit (the session commits after checking).

### Task 3: The person's branches on the staff row

**Files:**
- Create: `supabase/migrations/20261125000300_staff_row_branches.sql`
- Modify: `packages/api-contract/src/staff.ts` (`StaffRow`), `apps/api/src/staff/admin.ts` (`loadRows`)
- Test: `tests/integration/db/` (new file), `apps/api/test/staff-admin.test.ts`
- Generated: OpenAPI manifest and Kotlin models

**Interfaces:**
- Produces, database: `app.staff_branches_for_actor() RETURNS TABLE (staff_id uuid, branch_id uuid, name_he text, name_en text)`, `LANGUAGE sql STABLE SECURITY DEFINER`, `EXECUTE` for `app_api` only.
- Produces, contract: `StaffRow.branches?: { id: string; name_he: string; name_en: string | null }[]`, the last key of `StaffRow` (the generated Kotlin constructor keeps its order).

**Rules:**
- A row `(staff, branch)` is returned when: the actor holds `staff.admin` (`app.actor_can('staff.admin')`); the person is in the actor's organization and `app.staff_in_actor_branch(staff)`; the person holds a live grant in that branch; and the actor's own staff record holds a live grant in that branch whose role has `staff.admin` in `app.role_permissions`, with the actor's access to that branch on (`app.staff_access_on`).
- `loadRows` fills `branches` for every row: the branch of the path first, then by `name_he`. A person with no live grant has an empty list.

- [ ] **Step 1: Database tests first:** a person with grants in branches A and B; a branch manager of A sees only A; an actor with `staff.admin` grants in A and B sees both; an actor whose access to B is off sees only A; a trainer of A gets no rows; another organization's person never appears; a revoked grant is not listed.
- [ ] **Step 2:** Run (FAIL: no function), write the migration, `npx supabase db reset >/dev/null 2>&1`, run (PASS).
- [ ] **Step 3: API tests first:** the list answers `branches` with names for a manager; the two-branch person shows two entries to the two-branch actor and one to the branch manager (Review Focus 5); the order rule; the key list test of `StaffRow` gains `branches`.
- [ ] **Step 4:** Run (FAIL), change the contract and `loadRows`, regenerate, run (PASS). `typecheck` and `openapi:check` exit 0. Report; do not commit.

### Task 4: Windows, the read view

**Files:**
- Create: `apps/desktop/src/renderer/staff/StaffPanel.tsx`
- Modify: `apps/desktop/src/renderer/staff/StaffPage.tsx`, `apps/desktop/src/renderer/staff/staff.css`
- Test: `apps/desktop/test/renderer/staff/staff.test.tsx` (or a new `panel.test.tsx` beside it using the same helpers)

**Interfaces:**
- Consumes: `StaffRow.branches` (Task 3), the strings of Task 1.
- Produces test ids, used again by Tasks 5 to 7 with the same names on the phone:
  - `staff-row-open`: the panel; `staff-panel-head`: its heading (collapses the card); `staff-panel-photo`;
  - `staff-edit`: the corner pencil;
  - `staff-field-access`, `staff-field-roles`, `staff-field-phone`, `staff-field-name-he`, `staff-field-name-en`, `staff-field-gender`, `staff-field-birth`, `staff-field-started`, `staff-field-address`, `staff-field-email`, `staff-field-branches`: one read-only field each, in this order.

**Behaviour:**
- Every row opens, also one with no control for the viewer. One row is open at a time. While a row is open its small head is replaced by the panel: the photo at 96 px in the top middle (the full picture, not the small rendition; `keep` and `onExpired` exactly as the row's photo today, through `useExpiryReload`), then name, staff number, "you" mark, inactive tag, roles and tenure as on the row, without the phone. The heading is a button with `aria-expanded="true"` that collapses the card.
- The pencil shows only when the viewer may edit the person (`!outranks(row.roles, role)`); in this task pressing it does nothing yet beyond calling the handler Task 5 fills (keep the interim controls of S05 working until Task 5 replaces them: the names button, the roles button and the access switch stay in the panel under the fields for now).
- Fields: a muted label over plain text that can be selected with the mouse (not inside a button). Labels: `staff.access.label`, `staff.roles`, `staff.phone`, `names.he`, `names.en`, `details.gender`, `details.birthDate`, `staff.startedOn`, `details.homeAddress`, `details.email`, `staff.branches`. Values: access `staff.access.onValue` or `staff.access.offTag`; roles as `RoleLine`; phone and email left-to-right; gender through the `gender.*` keys; dates as the app shows dates elsewhere; the address as one line (street and house number, then the city in the reader's language); branches by the reader's language (`name_en`, else `name_he`), joined by commas; an empty or absent value `staff.emptyValue`.
- The invited note of the row stays where the row shows it.
- The inbox shows a notice of kind `account` with the target kind `staff` (Task 2) like any other notice, and pressing it opens nothing. If the inbox needs a change for that, make it here; either way pin it with a test.

- [ ] **Step 1: Tests first:** a row with no control opens; opening a second row closes the first; the panel's heading closes it; the eleven fields appear in order with the values of a full row and with `—` for an empty one; the phone is not inside any `button`; the photo asks for the full picture and a failing link reads the list once (the existing loop test, moved to the large photo); no pencil for a person who outranks the viewer; the pencil's accessible name is `details.edit`; the two-branch row shows both names in English mode and Hebrew mode.
- [ ] **Step 2:** `cd apps/desktop && npx vitest run test/renderer/staff`. Expected: the new tests FAIL.
- [ ] **Step 3:** Build `StaffPanel` and wire it in `StaffPage` (load `frontend-design` first; white, black and yellow; nothing yellow as text on white).
- [ ] **Step 4:** Run the staff tests (PASS), then `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass, exit 0. Report; do not commit.

### Task 5: Windows, edit mode

**Files:**
- Modify: `apps/desktop/src/renderer/staff/StaffPanel.tsx`, `StaffPage.tsx`, `staff.css`, `apps/desktop/src/renderer/members/EditNamesDialog.tsx` (its form and save order move to a shared place), `apps/desktop/src/renderer/staff/api.ts`, `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS` gains `'revokeStaffSessions'`), `packages/client-core/src/staff.ts` only if a sign-out permission flag is missing from `StaffPowers`
- Create: `apps/desktop/src/renderer/staff/SessionsRevokeDialog.tsx`
- Test: `apps/desktop/test/renderer/staff/`, the bridge allowlist test, the members names-dialog test (still green for members)

**Interfaces:**
- Consumes: `UpdateStaffDetailsBody.email` / `.home_address` (Task 2); `HomeAddressFields`, `useLocalities`, `addressErrors`, `withExactCity` (the Settings page's own parts); `revokeStaffSessions(branchId, staffId, body, role, m)` of `@omni/api-client`.
- Produces test ids: `staff-save`, `staff-cancel`, `staff-email`, address inputs with the prefix `staff-address`, `staff-roles` (pencil), `staff-access` (switch), `staff-revoke-sessions`, `staff-discard`, `staff-discard-keep`, `staff-discard-confirm`. The name, gender, birth date and start date inputs keep the ids the names window gives them.

**Behaviour:**
- The pencil turns the panel's fields into inputs: both names, gender, birth date, start date, and (not on the own row) email and the home address fields. Phone and branches stay text. One validation and one save order shared with the names window: no second copy.
- Save (`cardEdit.save`) and Cancel (`common.cancel`) sit at the bottom. Save is disabled until something typed changed. Save sends names when changed, then details when changed with the version the names call answered and the idempotency key suffix `:details`; `email` and `home_address` are sent only when changed and never on the own row. Success: edit mode ends, the row stays open, the list is read again, feedback `staff.detailsSaved`.
- A refusal keeps edit mode and the draft and shows the server's text in a danger banner inside the panel; the list is read again so a saved names step is not sent twice (Review Focus 2 and 3).
- In edit mode only: the roles field shows the D496 pencil (`staff.changeRoles`) opening today's roles window; the access field shows today's switch with its confirmation for a viewer who may use it, else stays text; under the access field the button `sessions.revoke` opens `SessionsRevokeDialog` (confirm text `sessions.revokeConfirm`, success feedback `sessions.revoked`), shown under the rule the phone app uses for `mayRevokeSessions` (`StaffListModel.kt`). None of the three on the own row. The S05 interim buttons are removed.
- Cancel, Escape (when no dialog is open), the panel heading and another row's head: with a changed draft they open the discard question (`staff.discard.*`); "keep" returns to the draft, "discard" leaves edit mode (and then collapses or opens the other row, whichever was asked). With nothing changed they act at once.
- A list re-read keeps edit mode and the draft (Review Focus 1). A person who now outranks the viewer or left the list: edit mode ends and the draft is dropped (Review Focus 4).

- [ ] **Step 1: Tests first**, one behaviour each: Save disabled until a change; names then details with the chained version and the `:details` key; email and address in the details body only when changed; the own row has no email or address input and sends neither key; an invalid email shows `details.emailInvalid` and sends nothing; an emptied email that was stored shows `details.required` and sends nothing; a street without a city shows the address error and sends nothing; success ends edit mode and shows the feedback; `VERSION_CONFLICT` keeps the draft and the next Save succeeds; names saved and details refused, then the next Save sends only details; the list re-read during edit mode keeps the draft; promotion above the viewer ends edit mode; Cancel with no change leaves at once; Cancel, Escape, the heading and another row with a change open the discard question and both answers do what they say; roles pencil, access switch and sign-out are absent in the read view and present in edit mode; the sign-out dialog calls `revokeStaffSessions` once and shows the feedback; the vice manager sees access as text in edit mode; the bridge allows `revokeStaffSessions`.
- [ ] **Step 2:** Run the staff tests. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement (load `frontend-design` first).
- [ ] **Step 4:** Run the staff and members tests (PASS), then `npx -y pnpm@12.4.1 test:desktop` and `typecheck`. Expected: all pass, exit 0. Report; do not commit.

### Task 6: Phone, the read view

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffPanel.kt`
- Modify: `.../staff/StaffViews.kt`, `.../staff/StaffScreen.kt`, `.../staff/StaffListModel.kt` (`hasControl` and the row's `canOpen` go away)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/staff/StaffScreenTest.kt`, `StaffFixtures.kt`

**Interfaces:**
- Consumes: `StaffRow.branches` (generated in Task 3), the strings of Task 1, the test tags of Task 4 (the same names).

**Behaviour:** as Task 4, in Compose: every row opens; the open row shows the panel in place of the small head, with a 96 dp round photo in the top middle (`targetPx = 288`, the same `image/` guard, alpha 0.6 when access is off, `onExpired` through the screen's guarded reload), the heading as the tap target with the `collapse` semantics action, the D496 `EditButton` at the heading's end for `mayEditNames(row)`, then the eleven fields (text is selectable). The S05 interim controls stay under the fields until Task 7. The clearing effect drops an open row only when the person left the list. Back collapses an open card before leaving the screen.

The phone's inbox and the push tap (`push/Notifier.kt`) treat a notice of kind `account` with the target kind `staff` like any other notice and open nothing; pin it with a test, and change the code only if the test shows a need.

- [ ] **Step 1: Tests first:** the Task 4 list, in `StaffScreenTest` style, plus: a row whose person is promoted above the viewer stays open and loses its pencil; Back collapses the card and a second Back is not swallowed.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: the new tests FAIL (compile errors count as failing only for symbols the tests introduce).
- [ ] **Step 3:** Implement (load `frontend-design` first).
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: exit 0. Report the test count; do not commit.

### Task 7: Phone, edit mode

**Files:**
- Modify: `.../staff/StaffPanel.kt`, `StaffViews.kt`, `StaffScreen.kt`, `StaffListModel.kt`, `.../members/EditNamesModel.kt`, `.../members/EditNamesDialog.kt` (its form becomes a shared composable)
- Test: `StaffScreenTest.kt`, the names model's test file

**Interfaces:**
- Consumes: `UpdateStaffDetailsBody(gender, birth_date, expected_version, started_on, email, home_address)` (generated in Task 2), `HomeAddressFields`, `addressErrors`, `addressChanged`, `PersonDetails.isEmail`, `api.localities()`, the test tags of Task 5 (the phone's switch keeps `staff-access-switch`; the number change keeps `staff-recover`).

**Behaviour:** as Task 5, with: the staff subject of `EditNamesModel` gains email and the address draft (localities are read when edit mode opens); the panel draws the shared form inline with Save and Cancel at the bottom; in edit mode only, the roles pencil, the access switch, `staff-recover` (today's `RecoveryDialog`, under `mayRecover`) and `staff-revoke-sessions` (under `mayRevokeSessions`) appear, each opening today's window; `BackHandler(enabled = editing)` acts as Cancel, before the handler that collapses the card. The model and the draft are held by the screen, not inside the lazy item.

- [ ] **Step 1: Tests first:** the Task 5 list in `StaffScreenTest` style (the bridge test has no counterpart), plus: Back in edit mode with a change asks the discard question; Back with no change leaves edit mode and the next Back collapses the card; `staff-recover` opens the number-change window only from edit mode.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: exit 0. Report; do not commit.

### Task 8: Documents

**Files:**
- Modify: `docs/DECISIONS.md` (D512 row: built, with the date; D467 and D513: a revision note each; an implementation note "The expanding staff card (D512…)" carrying the eleven rulings above), `docs/API.md`, `docs/pilot/DATA_MODEL_AND_API.md`, `docs/PERMISSIONS.md` (the new function and the outbox branch), `docs/FRONTEND_PLAN.md`, `docs/STATUS.md` (one line), `docs/WORKLOG.md` (one entry in the `docs/COLLABORATION.md` format: changed files, decision sources, verification with real output, the draft Hebrew strings, what was not paired, open questions, next action)

- [ ] **Step 1:** Edit with a byte-preserving Python script saved by the Write tool (the documents mix CRLF and LF).
- [ ] **Step 2:** `git add` the files by path, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, then commit in a separate command.
- [ ] **Step 3:** `bash scripts/gate.sh` and `bash scripts/android-gate.sh`. Expected: exit 0 for both.
