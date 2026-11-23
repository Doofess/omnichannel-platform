# No move to staff for a linked client (D501) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A phone number cannot move to the staff pool while its client card is linked to a partner; the manager removes the couple link first.

**Architecture:** The refusal is checked twice. The API refuses before the "move to staff?" question on all four staff paths (create, create for an existing staff member, roles, access on). `app.member_hide_for_staff` refuses again after it holds the member row lock, so a link that commits between the API read and the hide cannot slip through. Everything D500 built for a hidden card inside a live couple stays as a backstop; only test setups change, because they reached that state through the move.

**Tech Stack:** PostgreSQL (Supabase CLI local stack), Drizzle SQL in the Hono API, Vitest, Kotlin (Android), React DOM (Windows app).

**Spec:** The user's ruling of 2026-11-23, given in place of the round-2 question on PR #183 about a hidden partner's name: "don't let managers move a number to staff before they remove the link to the couple", with the refusal text they chose (below). It follows D500 (`docs/DECISIONS.md`, the row starting `| D500`; plan `docs/superpowers/plans/2026-11-22-phone-pools-per-branch.md`).

## Global Constraints

- New error code, exact name: `CLIENT_LINKED_TO_PARTNER`, HTTP 409.
- Copy, exact (user-approved 2026-11-23, do not reword):
  - he: `המספר שייך למתאמן שמקושר לבן/בת זוג. צריך לבטל את הקישור לפני ההעברה לצוות.`
  - en: `This number belongs to a client who is linked to a partner. Remove the link before moving the number to staff.`
- "Linked" means `app.member_records.couple_id IS NOT NULL` on the card the move would hide (the live card of the phone in the context branch).
- The refusal comes before the confirmation: a linked client answers `CLIENT_LINKED_TO_PARTNER` with or without `move_client: true`, never `CLIENT_MOVE_CONFIRMATION_REQUIRED`, and nothing is written.
- No new screen, no client name in the text. Both apps show the refusal the way they show any other error code on those forms.
- `supabase/migrations/20261122000400_phone_pools_per_branch.sql` is on `main`: never edit it. The new file is `supabase/migrations/20261123000100_no_staff_move_for_linked_client.sql`.
- `app.member_restore`, `app.member_partner()`, `apps/api/src/couples/link.ts`, `apps/api/src/members/packages.ts` and Android's `InboxDetailViewModel` keep their D500 handling of a hidden partner unchanged.
- Project rules apply: `.claude/rules/migrations.md` (definer functions, lock order, tests first), `.claude/rules/android.md` (never edit generated files), pnpm as `npx -y pnpm@12.4.1`. Only one job at a time resets the local database.
- Never commit `docs/research/SLICE_2_UX_RESEARCH.md` (untracked, belongs to other work).

## Review Focus

- A link that commits while a move is in flight: the hide must see it (the function reads `couple_id` under the row lock). Pinned in Task 1.
- A card that is already hidden and (by older data or a test) still linked: a repeated hide stays a no-op, not a refusal. Pinned in Task 1.
- A linked client of another branch: untouched by a move in this branch, as before (the card is not in this branch's pool). Pinned in Task 2.
- A client who was unlinked earlier and still owns a couples purchase: the move is allowed and the restore still shifts both rows. Pinned in Task 1 by one restore test that hides through the function after an unlink.
- The access switch and the roles path, not only "new staff member": each refuses a linked client. Pinned in Task 2.

---

### Task 1: The database refuses to hide a linked card

**Files:**
- Create: `supabase/migrations/20261123000100_no_staff_move_for_linked_client.sql`
- Test: `tests/integration/db/phone-pools.test.ts`

**Interfaces:**
- Produces: `app.member_hide_for_staff(p_member uuid, p_staff uuid)` (same signature, same grants) raises `P0001` with message `CLIENT_LINKED_TO_PARTNER` when the locked card has `couple_id IS NOT NULL` and is not already hidden.

- [ ] **Step 1: Write the failing tests** in a new `describe('D501: a linked card is not hidden for staff')` in `tests/integration/db/phone-pools.test.ts`, using the file's helpers (`coupleWorld`, `hide`, `expectRule`, `owner`):
  - `'member_hide_for_staff refuses a card linked to a partner'`: `coupleWorld()`, then `expectRule(hide(a, first.memberId, firstStaff), 'CLIENT_LINKED_TO_PARTNER')`; the card's `hidden_at` is still null and `active` unchanged; no `member.hidden_for_staff` row in `app.audit_log` for it.
  - `'a card already hidden stays as it is when it is still linked'`: set the state with the owner helper of Step 3, call `hide` again: resolves, `hidden_at` unchanged.
  - `'after the link is removed the card can be hidden, and its couples purchase still pauses as a whole'`: `coupleWorld()`, `seedCouplesPackage(... expiresOn: localDay(5))`, remove the link as the owner the way the file's or `couples.test.ts`'s helpers do it (couple row `unlinked_at`, both `couple_id` null), `hide` first through the function, `backdate` 10, `restore` returns 10, both rows expire on `localDay(15)`.
  - `'a link that commits first is seen by a waiting hide'`: park a backend that holds the member row inside an open transaction that sets the link (the existing parking helpers in `tests/integration/db`), start `hide`, commit the link, expect `CLIENT_LINKED_TO_PARTNER`. If the file's link helper cannot run inside a parked transaction, do the two `couple_id` updates and the couple insert by hand in that transaction.
- [ ] **Step 2: Run them and see them fail.** `npx vitest run --project db tests/integration/db/phone-pools.test.ts -t "D501"`. Expected: the first test fails because the hide succeeds.
- [ ] **Step 3: Give the existing couple tests their state without the function.** Add beside `hide`:

```ts
/** D501: a linked card cannot be hidden through the function any more. The backstop tests set that state as the owner
 * (the hidden-column guard refuses only app_api), with the same columns app.member_hide_for_staff writes. */
const hideLinked = (memberId: string, staffId: string) =>
  owner`update app.member_records set hidden_at = now(), hidden_staff_id = ${staffId}, active = false, activity_changed_at = now()
        where id = ${memberId}`;
```

  Use it in place of `hide` in `describe('phone pools review: a couples purchase pauses as a whole')` (every call) and in `'app.member_partner() names a visible partner and leaves a hidden one out'`. Do not change their assertions.
- [ ] **Step 4: Write the migration.** `CREATE OR REPLACE FUNCTION app.member_hide_for_staff(p_member uuid, p_staff uuid)` with the body copied whole from section 5 of `20261122000400_phone_pools_per_branch.sql` (keep `SECURITY DEFINER`, `SET search_path = ''`), plus: the `FOR UPDATE` select also reads `m.couple_id` into a new `v_couple uuid`; after the `IF v_hidden IS NOT NULL THEN RETURN; END IF;` block add

```sql
  -- D501: a card linked to a partner is not hidden. The manager removes the couple link first. Read under the row lock,
  -- which a link also takes, so a link that committed first is seen.
  IF v_couple IS NOT NULL THEN
    RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'CLIENT_LINKED_TO_PARTNER';
  END IF;
```

  Header comment: what changed and that the grants stay (same signature). No `REVOKE`/`GRANT` lines are needed for `CREATE OR REPLACE` with an unchanged signature.
- [ ] **Step 5: Run.** `npx supabase db reset >/dev/null 2>&1; npx vitest run --project db tests/integration/db/phone-pools.test.ts`. Expected: every test in the file passes.
- [ ] **Step 6: Commit** `feat(db): D501 a linked card is not hidden for staff`.

### Task 2: The error code, the API refusal and its tests

**Files:**
- Modify: `packages/booking-domain/src/errors.ts` (add `CLIENT_LINKED_TO_PARTNER: 409,` after `CLIENT_MOVE_CONFIRMATION_REQUIRED`), `packages/booking-domain/test/errors.test.ts` (the length assertion goes up by one)
- Modify: `packages/strings/src/errors.ts` (both halves, the exact copy above, placed after `CLIENT_MOVE_CONFIRMATION_REQUIRED`)
- Modify: `apps/api/src/staff/admin.ts` (`LiveClient`, `liveClientOf`, `assertMoveConfirmed`)
- Modify: `apps/api/test/phone-pools.test.ts`
- Regenerate: `npx -y pnpm@12.4.1 strings:kotlin` (Android `Generated.kt`); run `npx -y pnpm@12.4.1 openapi:generate` and `openapi:kotlin` only if a contract file lists error codes and changed (find out with a search for `CLIENT_MOVE_CONFIRMATION_REQUIRED` under `packages/api-contract`; if it is listed there, list the new code the same way).

**Interfaces:**
- Consumes: Task 1's database refusal (the API maps a `P0001` message that is a known code to that code; no new mapping).
- Produces: `type LiveClient = { member_id: string; name: string; workouts_left: number; linked: boolean }`; `function assertMoveAllowed(client: LiveClient | null, confirmed: boolean | undefined): void` (renamed from `assertMoveConfirmed`, all four call sites), which throws `new DomainError('CLIENT_LINKED_TO_PARTNER')` when `client?.linked`, before the confirmation check.

- [ ] **Step 1: Write the failing API tests** in a new `describe('D501: a linked client is not moved to staff')` in `apps/api/test/phone-pools.test.ts`, with the file's helpers (`seedMemberActor`, `assignTrainer`, `linkDirect`, `createStaff`, `setAccess`, `asManager`, `owner`, `card`):
  - `'a new staff member with a linked client's number: CLIENT_LINKED_TO_PARTNER, with and without move_client'`: both calls answer `[409, 'CLIENT_LINKED_TO_PARTNER']`; no staff row with the phone exists; the card is `{ hidden_at: null }`.
  - `'an existing staff member of another branch getting a first grant here is refused the same way'` (the `existing !== undefined` branch of create).
  - `'the roles change that brings the phone into this branch's pool is refused'` and `'switching access on is refused'`: build each the way the file's existing D500 tests reach `CLIENT_MOVE_CONFIRMATION_REQUIRED` on those paths, with the client linked; expect 409 `CLIENT_LINKED_TO_PARTNER` and the grant or switch unchanged.
  - `'after the link is removed the move asks for the confirmation and then hides the card'`: unlink through `POST couples/{id}/unlink`, then `createStaff(phone)` is 409 `CLIENT_MOVE_CONFIRMATION_REQUIRED` and `createStaff(phone, { move_client: true })` is 201 with the card hidden.
  - `'a linked client of another branch is untouched'`: as the file's `'a client of another branch keeps their card when made staff here'`, with that client linked in the other branch: 201, card visible.
- [ ] **Step 2: Run them and see them fail.** `npx vitest run --project api apps/api/test/phone-pools.test.ts -t "D501"`.
- [ ] **Step 3: Register the code** (errors.ts, the length test, both string halves) and **implement the API check**: `liveClientOf` selects `m.couple_id is not null as linked`; `assertMoveAllowed` as in Interfaces; update the doc comments (`D501` beside `D500`).
- [ ] **Step 4: Keep the backstop tests.** In `describe('a couple whose partner card is hidden')` the `hiddenPartner()` helper and the tests at "both cards hidden" and "a restored card's couples purchase" can no longer move a linked client through `createStaff`. Add one helper in the test file that sets the state as the owner and then gives the number to staff through the API:

```ts
/** D501: the API no longer moves a linked client, so the backstop tests hide the linked card as the owner (the guard
 * refuses only app_api) for a staff row that owns the phone, then give that staff member their grant through the API. */
async function hideLinkedForStaff(memberId: string, phone: string): Promise<{ staffId: string; status: number; body: Json }>
```

  Order inside: an owner-inserted `app.staff_members` row with the phone and no grant (use the shared seed helper the DB tests call `seedStaff` if the API test utilities export one, else a plain insert with the columns `createStaff` writes), the owner update of the card (`hidden_at`, `hidden_staff_id`, `active = false`, `activity_changed_at`), then `createStaff(phone)` which now finds no live client and answers 200 for the existing staff row. Replace the `createStaff(..., { move_client: true })` calls on linked clients in that describe with it and adjust only the status expectations that depended on 201. Keep every other assertion.
- [ ] **Step 5: Run.** `npx -y pnpm@12.4.1 typecheck`, `npx vitest run --project api`, `npx vitest run --project domain`, `npx -y pnpm@12.4.1 strings:kotlin`. Expected: all pass; `git status` shows `Generated.kt` changed by the generator only.
- [ ] **Step 6: Commit** `feat(api): D501 a linked client's number is not moved to staff`.

### Task 3: Both apps show the refusal; documents

**Files:**
- Test: the Android test file that covers the staff form's `CLIENT_MOVE_CONFIRMATION_REQUIRED` answer (search `apps/android/app/src/test` for it) and the Windows one (`apps/desktop/test/renderer`, same search)
- Modify only if a test fails: `apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffViews.kt` or its model, `apps/desktop/src/renderer/staff/StaffPage.tsx`
- Modify: `docs/DECISIONS.md` (new row D501 after D500, same column format), `docs/DATABASE.md` (the "Phone pools per branch" section: the hide function's new refusal, the new migration), `docs/API.md` and `docs/pilot/DATA_MODEL_AND_API.md` (the staff create, roles and access rows that list `CLIENT_MOVE_CONFIRMATION_REQUIRED` gain the new code and its meaning), `docs/STAFF_MEMBER_FLOWS.md` (the phone rule paragraph near "A phone is a client's or a staff member's"), `docs/STATUS.md` (one line under the D500 entry), `docs/WORKLOG.md` (handoff in the `docs/COLLABORATION.md` format, appended)

- [ ] **Step 1: Write one test per app**: the staff create call answers 409 `CLIENT_LINKED_TO_PARTNER`; the form shows the catalog text for that code (he) and does not open the move question; the same for the access switch if the file already tests that path for the confirmation.
- [ ] **Step 2: Run them.** Android: `apps/android/gradlew -p apps/android testDebugUnitTest --tests "<the test class>"`; Windows: `npx -y pnpm@12.4.1 test:desktop -- <file>`. If a test fails because the form swallows an unknown code, make the form show the error text by code as it does for its other refusals, in both apps (D431), and rerun.
- [ ] **Step 3: Documents.** D501 row: the rule, that it is the user's explicit requirement of 2026-11-23 replacing the question about the hidden partner's name on the couple record, the code and status, the exact copy with "user-approved", the two places it is checked and why (row lock), that unlinking is itself refused while future couples workouts are booked (`COUPLE_HAS_FUTURE_SESSIONS`) so the order is: move or cancel those, remove the link, move the number, and that D500's handling of a hidden partner stays as a backstop for a state the rule now prevents (the couples purchase pause stays reachable after an unlink). Also record there the user's second ruling of the same day: registering a number whose hidden card exists always restores that card (D500 as built). Plain wording, no new terms.
- [ ] **Step 4: Full gate.** `npx supabase db reset >/dev/null 2>&1; GATE_ANDROID=1 bash scripts/gate.sh`. Expected: `typecheck ok`, every suite passed, `android: tests ok`, exit 0. Quote the counts in the WORKLOG entry.
- [ ] **Step 5: Commit** `test+docs: D501 both apps show the refusal; decision and handoff`.
