# Staff link couples directly Implementation Plan (plan 33)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** consultants and the manager family link two members directly after a centred confirmation window; a couples sale to an unlinked member links the pair and records the sale in one transaction; both members get a notice; the link request flow is removed and its rows stay as history.

**Architecture:** `POST B/couples` comes back (plan 15's shape, `851a8cb:apps/api/src/couples/link.ts`), built on one shared `linkPair()` that the couples sale also calls inside its own transaction. The write is the same as before: the couple row, both `member_records.couple_id`, an audit row per member and one `couple.linked` outbox event. The deferred `app.check_couple_link()` trigger stays the final guard. The worker turns `couple.linked` into a `couple_linked` notice for each member after checking the payload against `app.couples`. One migration closes the open requests (D318), makes `app.couple_link_requests` owner-only history, and drops the answer functions. No RLS change is needed for linking: `couples_insert`, `couples_update` and `guard_member_admin_update` already check `actor_can('members.couples')` (`20261101000210`, `20261101000200`), and the outbox `couple.linked` branch already allows consultants and the manager family (`20261102000600`).

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Hono API host on Next.js, SQL migrations on Supabase PostgreSQL, Vitest (projects `domain`, `db`, `api`), Kotlin (Android), Electron + React DOM (desktop).

**Spec:** decisions D315, D316, D317, D318, D320, D321, D322, D323 (the user's answers of 2026-11-03; D320-D323 are in `docs/DECISIONS.md`, uncommitted, and Task 1 commits them), read together with D224 (same trainer; reassigning one partner moves both), D225, D098/D206 (inactive members), D124, D241/D243 (superseded) and D278 (centred confirmation windows). There is no separate spec file.

## Global Constraints

- Who links (D323): permission `members.couples` = consultant + manager family (`roles.ts:79`, `app.role_permissions`). Trainers and receptionists get `FORBIDDEN`. The clients read the acting role's `role_permissions` from `/me`, the way `noChargeCancel` already works (desktop `App.tsx:66-71`, Android `ActingContext.noChargeCancel`), not `consultant || manager`. `mayCouples` (`members.couples`) gates link, unlink and the couples chip; `maySell` (`packages.sell`) gates the personal add-package entry. This applies to the buttons and to the dialog guards behind them (desktop `MemberDialogs` `mayReassign`/`mayAdd`, Android `MemberGates.canAdd`). A missing list means no permission.
- Check order after both member rows are locked `FOR UPDATE` in ascending id order (each side's `couple_id`, `version`, `admission_state`, `active` and `membership_expires_on` come from its locked row):
  1. same member twice → `INVALID_REQUEST` (field `member_ids`);
  2. not `registered` → `INVALID_REQUEST`;
  3. either side has a `couple_id` → `MEMBER_ALREADY_LINKED`;
  4. version mismatch → `VERSION_CONFLICT`;
  5. either side inactive on today's Asia/Jerusalem date (`memberActiveOn`, expiry inclusive) → `COUPLE_MEMBER_INACTIVE` (new, 422);
  6. no trainer, or different current trainers → `COUPLE_TRAINER_MISMATCH` (D322; existing code, also raised by the db trigger).
  Linking never changes a trainer.
- A member id the actor can't see (another branch or org) is `NOT_FOUND`, and nothing is written.
- Link body: `LinkCoupleBody = { member_ids: [guid, guid], expected_member_versions: [int ≥ 1, int ≥ 1] }`; versions follow `member_ids`. Response `CoupleResult` (201), members in the order named. Idempotency scope `couple.link`.
- Sale body (D316): `CreatePackageBody` gains `partner_member_id?: guid` and `expected_partner_version?: int ≥ 1`. They are sent together, only with a couples price entry, and only for a member with no live partner. Breaking any of these is `PACKAGE_INVALID`, except a member who already has a live partner, which is `MEMBER_ALREADY_LINKED`.
  - Without the fields, the sale is unchanged: an unlinked member gets `COUPLE_REQUIRED` (D317).
  - Sale lock order: the price entry (`lockEntryForSale`), then `linkPair`, then `lockCouplePair(tx, memberId, undefined)` (the link already moved both versions), then the sale and its packages. Any refusal rolls back the link as well.
- Every link writes audit action `couple.link` for each member: before `{ couple_id: null }`, after `{ couple_id, partner_member_id, via: 'direct' | 'sale' }`. It also writes one outbox event: aggregate `couple`, version 1, kind `couple.linked`, dedup `couple.linked:{couple_id}`, payload `{ couple_id, member_a, member_b, trainer_staff_id, linked_by_staff_id, via }`.
- Notices (D320): each member gets the existing `couple_linked` template (`{ partner_name }`, category `couple`, target `couple`). The linking staff member gets nothing.
- Kept as history (D321): the `app.couple_link_requests` rows, the `couple_link_request`, `couple_link_declined` and `couple_link_done` templates (old inbox rows render from them), and the error codes `COUPLE_REQUEST_OPEN`, `COUPLE_REQUEST_CLOSED` and `COUPLE_REQUEST_ANSWERED` (old migrations still raise them).
- Removed (D321): the six request routes, `Member.open_couple_request`, `mayAnswerAtDesk`, the api-client request methods, the desktop request row and window, and the Android Home card, request row and answer window.
- New Hebrew is minimal and follows `.claude/rules/strings.md` (ניתן, slash forms). It is listed in the PR for the user's later review (D319) and doesn't block merging.
- Migrations: `supabase/migrations/20261103000100_couple_linked_worker.sql` (Task 3) and `20261103000200_couple_requests_closed.sql` (Task 6).
- Kotlin models and strings are regenerated in Task 7 only (`openapi:kotlin`, `strings:kotlin`). Tasks 2-6 leave Android compiling against the old models.
- Commits: after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Synthetic data only.

## Review Focus

1. **Two staff link overlapping pairs at once (A+B and B+C):** exactly one gets 201. The other gets `MEMBER_ALREADY_LINKED` from B's locked row, B has one live couple, and there is one `couple.linked` event. Test: Task 2, step 1.
2. **Sale+link where the partner was linked elsewhere after the window opened** (B linked to C, then A's sale names B): `MEMBER_ALREADY_LINKED`. No sale, packages, couple or event is written for A. Test: Task 4, step 1.
3. **A link with an inactive member** (the switch is off, or the membership expired yesterday): `COUPLE_MEMBER_INACTIVE`, nothing written. An expiry of today still links. Sale+link refuses the same way. Test: Task 2, step 1 and Task 4, step 1.
4. **Idempotent replay:** the same Idempotency-Key returns the first 201 body, with one couple row, one event and two audit rows. A fresh key gets `MEMBER_ALREADY_LINKED`. A sale+link replay records one sale. Test: Task 2, step 1 and Task 4, step 1.
5. **Forged event or other-branch id:** an other-branch member id is `NOT_FOUND` with nothing written. A hand-inserted `couple.linked` whose `couple_id` is missing, unlinked, in another branch, or names other members sends no notice. Test: Task 2, step 1 and Task 3, step 1.

---

### Task 1: Decisions

**Files:**
- Modify: `docs/DECISIONS.md` (D320-D323 already inserted after D319)

- [ ] **Step 1:** `git add docs/DECISIONS.md`, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit `docs: plan 33 decisions D320-D323`.

### Task 2: Direct link API

**Files:**
- Modify: `packages/api-contract/src/couples.ts` (add `LinkCoupleBody`), `packages/api-contract/src/openapi/manifest.ts` (operation `linkCouple`: `POST /branches/{branch_id}/couples`, body `LinkCoupleBody`, response `CoupleResult` 201), `packages/api-contract/openapi.json` (regenerated), `apps/api/src/couples/link.ts`, `apps/api/src/routes/couples.ts`, `packages/api-client/src/client.ts` (`linkCouple`), `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts` (`COUPLE_MEMBER_INACTIVE`), `apps/api/test/support/couples.ts`
- Test: `apps/api/test/couples.test.ts` (`link` describe rewritten; start from `851a8cb:apps/api/test/couples.test.ts`), callers of `linkViaRequest` in `free-workouts`, `member-assignments`, `member-packages` and `worker-events` (`apps/api/test/*.test.ts`), `packages/api-client/test/client.test.ts`, `packages/booking-domain/test/errors.test.ts`

**Interfaces:**
- Produces:
  - `type LinkSide = { memberId: string; expectedVersion: number }`;
  - `linkPair(tx: Tx, actor: ActorContext, sides: readonly [LinkSide, LinkSide], via: 'direct' | 'sale', operationId: string, today: Temporal.PlainDate): Promise<{ coupleId: string; memberA: string; memberB: string; trainerStaffId: string }>` in `link.ts`. It checks `members.couples` and the staff grant (`whoIs`), takes the locks, runs the Global Constraints checks and writes the couple, both `couple_id`s, the audit rows and the event. `memberA` < `memberB`.
  - `linkCouple(tx, actor, body: LinkCoupleBody, operationId, today): Promise<CoupleResult>`;
  - the test helper `linkDirect(app, branchId, requester: Requester, a: MemberActor, b: MemberActor): Promise<{ coupleId: string; couple: Json }>`, which reads both versions first and replaces `linkViaRequest` everywhere except `couple-requests.test.ts` (Task 6 deletes that file).

- [ ] **Step 1: Write the failing tests** in `couples.test.ts` `describe('link')`:
  - a consultant links A+B: 201, `couple.member_a` < `member_b`, `members` in the named order with `partner` set, both versions moved; two `audit_log` rows `couple.link` with `after.via = 'direct'`; one outbox row `couple.linked` whose payload has `linked_by_staff_id` = the consultant's staff id and no `request_id`;
  - manager, vice manager, fitness manager, area manager and chain admin each link (D323); a trainer and a receptionist get `FORBIDDEN`;
  - each refusal in the Global Constraints order writes nothing (no `app.couples` row, both `couple_id` null, no outbox row): the same id twice, an unregistered member, an already linked member, a stale version, `active = false`, `membership_expires_on` yesterday (Asia/Jerusalem), different trainers, a member with no trainer. With `membership_expires_on` = today the link succeeds;
  - a member id from another branch is `NOT_FOUND`, and nothing is written;
  - replay with the same Idempotency-Key: the same body, one couple, one event, two audit rows; then a fresh key: `MEMBER_ALREADY_LINKED`;
  - concurrent A+B and B+C (`Promise.all`, as in `credit-requests.test.ts:457`): statuses sorted `[201, 409]`, the 409 is `MEMBER_ALREADY_LINKED`, B has one live couple, one `couple.linked` row.
  Delete the `POST /couples is gone (404)` test in `couple-requests.test.ts:385`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/couples.test.ts`. Expected: FAIL (404 on `POST couples`).
- [ ] **Step 3: Implement.** Extend `lockMembers` in `link.ts` to return `active` and `membership_expires_on`. Trainers come from `currentTrainers`. Add the route (`requirePermission(actor.role, 'members.couples')`, `runIdempotent(c, 'couple.link', body, …)`, status 201). The error is `COUPLE_MEMBER_INACTIVE: 422`, en "An inactive member can't be linked.", he "לא ניתן לקשר מנוי לא פעיל.". Update the file header comments in `link.ts` and `routes/couples.ts`.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run openapi:generate`, then the api and domain projects. Expected: all pass, `openapi:check` current.
- [ ] **Step 5:** Commit `feat(api): staff link couples directly (D315)`.

### Task 3: Link notices

**Files:**
- Create: `supabase/migrations/20261103000100_couple_linked_worker.sql`
- Modify: `apps/api/src/worker/handlers.ts` (`coupleLinked`, :658-671), `tests/integration/db/roles-permissions.test.ts` (policy inventory)
- Test: `apps/api/test/couples.test.ts` (`describe('link notices')`, worker run with `processOutbox` as `couple-requests.test.ts:7,17` does)

**Interfaces:**
- Consumes: `linkPair`'s event (Task 2).
- Produces: `app_worker` may `SELECT (id, organization_id, branch_id, member_a, member_b, unlinked_at)` on `app.couples` (policy `couples_worker_select … USING (true)`, as `couple_link_requests_worker_select`).

- [ ] **Step 1: Write the failing tests:**
  - after a direct link and one worker run, each member has exactly one inbox row `couple_linked` whose `partner_name` is the other member, category `couple`, target `couple`/couple id. The linking staff member has none;
  - a second worker run, or a replayed event, adds no row;
  - push (D320) comes from the generic dispatcher, which pushes every visible inbox row (`worker/push.ts` `plan`); with an active granted device token for A, one push pass plans one `push_attempts` row for A's `couple_linked` row;
  - an owner-inserted `couple.linked` with `linked_by_staff_id` sends nothing when: `couple_id` is unknown; the couple is unlinked; `member_a`/`member_b` differ from the couple's; or the event's branch differs from the couple's. The event is still marked processed;
  - an event with neither `request_id` nor `linked_by_staff_id` (plan 15 shape) sends nothing; one with `request_id` still sends `couple_link_done` to `requested_by_staff_id`, as before.
- [ ] **Step 2:** Run the file. Expected: FAIL (no rows for a direct link).
- [ ] **Step 3: Implement** the grant and the policy. In `coupleLinked`: with neither id it returns. Otherwise it reads the couple by `couple_id` with the event's org and branch, and returns unless the couple is live and names the payload's two members. Then it sends `couple_linked` to both members. With `request_id` it also sends `couple_link_done` as before.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run db:reset`, then the db and api projects. Expected: all pass.
- [ ] **Step 5:** Commit `feat(worker): couple_linked notices for direct links (D320)`.

### Task 4: A couples sale links the couple

**Files:**
- Modify: `packages/api-contract/src/members.ts:180-189` (the two fields, doc comment), `apps/api/src/members/packages.ts` (`createPackage`, :222-262, and `createCouplesPackage`, :376-392), `packages/api-contract/openapi.json`
- Test: `apps/api/test/member-packages.test.ts` (`describe('couples sale with a new partner')`)

**Interfaces:**
- Consumes: `linkPair(…, 'sale', …)` (Task 2), `lockCouplePair` (`packages.ts:150`).
- Produces: `CreatePackageBody.partner_member_id` and `.expected_partner_version`, which the clients send in Tasks 5 and 7.

- [ ] **Step 1: Write the failing tests:**
  - a consultant sells a couples entry to unlinked A, naming B with both versions: 201. One live couple A+B; one `package_sales` row with that `couple_id`; two packages sharing a `couple_purchase_id` and `sale_id`; audit `couple.link` with `via: 'sale'` for both; one `couple.linked` event. A vice manager can do the same;
  - an unlinked member without the fields is `COUPLE_REQUIRED` (unchanged);
  - each of these is `PACKAGE_INVALID`, with nothing written: only one of the two fields; the fields with a personal entry; the fields with a counselling entry; `partner_member_id` = the member;
  - B linked to C before A's sale (the window opened earlier): `MEMBER_ALREADY_LINKED`, and A has no sale, no packages and no couple;
  - A already linked to B and the fields name B: `MEMBER_ALREADY_LINKED`, nothing written;
  - a stale `expected_partner_version` is `VERSION_CONFLICT`; different trainers are `COUPLE_TRAINER_MISMATCH`; an inactive partner is `COUPLE_MEMBER_INACTIVE`. Nothing is linked or sold in any of these cases;
  - a retired price entry (`PRICE_RETIRED`) leaves A and B unlinked;
  - a replay with the same key gives one sale, one couple and the same body;
  - a sale to an already linked member without the fields is unchanged (the existing tests stay green).
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3: Implement.** In `createPackage`'s shape block (next to `if (priced) {…} else if (body.kind !== 'counselling' …)`): only one of the two fields, or the fields without a `price_id`, is `PACKAGE_INVALID`. After `lockEntryForSale`, the fields with a personal entry are `PACKAGE_INVALID`. In `createCouplesPackage`: `partner_member_id` = the member is `PACKAGE_INVALID`. When the fields are present, call `linkPair` with `[{ memberId, expectedVersion: body.expected_member_version }, { memberId: partner, expectedVersion: body.expected_partner_version }]`, then `lockCouplePair(tx, memberId, undefined)`; otherwise keep today's path. The sale's own audit rows are unchanged.
- [ ] **Step 4:** `openapi:generate`, then the api and domain projects. Expected: all pass.
- [ ] **Step 5:** Commit `feat(api): a couples sale links the couple in one step (D316)`.

### Task 5: Windows app links directly

**Files:**
- Modify: `apps/desktop/src/renderer/members/LinkPartnerDialog.tsx`, `MemberDialogs.tsx` (drop `withdrawRequest` and `deskAnswer`), `MemberPane.tsx` (drop the request branch, :85, :170-177), `AddPackageDialog.tsx`, `members/api.ts` (`linkCouple` in, the three request calls out), `src/shared/bridge.ts` (the allowlist the same way), `src/renderer/app/App.tsx` (`mayCouples` and `maySell`, passed down like `noChargeCancel`), `packages/strings/src/catalog.{en,he}.ts`
- Delete: `apps/desktop/src/renderer/members/CoupleRequestRow.tsx`
- Test: `apps/desktop/test/renderer/members/couples.test.tsx`, the add-package dialog tests

**Interfaces:**
- Consumes: `linkCouple` (Task 2), the sale fields (Task 4).
- Produces: `partnerBlockReason(candidate: Member, member: Member): string | null` (self, already linked, inactive; the reasons `LinkPartnerDialog` already shows), exported from `LinkPartnerDialog.tsx` and reused by the sale picker.

- [ ] **Step 1: Write the failing tests:**
  - **Link:** choosing a partner and pressing `partner.confirm` opens a centred `ConfirmDialog` titled `partner.link` with body `partner.summary` naming both members. Nothing is sent before confirming. Confirming sends `linkCouple` with `member_ids` and both versions, and ends with the `feedback.linked` summary. Cancelling sends nothing. A `MEMBER_ALREADY_LINKED` answer shows in the window, and the page reloads;
  - **Gating:** the link and unlink buttons show only when the acting role's `role_permissions` include `members.couples`, and the personal "add package" button only with `packages.sell`. Acting as vice manager, clicking link opens the link dialog and clicking add opens the sale dialog with the couples chip. A receptionist sees neither. No request row, withdraw or reception-answer button exists any more;
  - **Sale:** for an unlinked member with a trainer, the couples chip shows when the role has `members.couples`. The partner picker is `MemberSearch` narrowed to the trainer, with `partnerBlockReason`. A press with no partner picked shows `partner.choose` under the picker and sends nothing (D238). Confirm opens the same window naming both. Then `createPackage` carries `partner_member_id` and `expected_partner_version` = the picked member's `version`. Without a trainer, no couples chip shows. A linked member's couples sale has no picker and no window, as today.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter desktop test`. Expected: FAIL.
- [ ] **Step 3: Implement.** The strings, in both catalogs:
  - `partner.confirm` becomes he "קישור", en "Link";
  - remove these keys (Android keeps compiling on its old `Generated.kt` until Task 7 regenerates it and deletes their users): `partner.window`, `feedback.linkRequested`, `partner.pending`, `partner.sideState`, `partner.answered`, `partner.waiting`, `partner.expiresOn`, `partner.withdraw`, `partner.deskConfirm`, `partner.deskDecline`, `feedback.linkWithdrawn`, `feedback.deskAnswered`. Leave the Android-only keys (`couple.card.*`, `couple.decline.*`, `feedback.couple*`) for Task 7.
  Reuse `feedback.linked`, `partner.summary`, `partner.choose` and `partner.sameTrainer` unchanged.
- [ ] **Step 4:** The desktop suite and `npx -y pnpm@12.4.1 run typecheck`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(desktop): link couples directly, link inside a couples sale`.

### Task 6: The request flow becomes history

**Files:**
- Create: `supabase/migrations/20261103000200_couple_requests_closed.sql`, `tests/integration/db/couple-requests-closed.test.ts`
- Delete: `apps/api/src/couples/requests.ts`, `apps/api/src/routes/couple-requests.ts`, `apps/api/test/couple-requests.test.ts`, `tests/integration/db/couple-requests.test.ts`
- Modify: `apps/api/src/app.ts` (:21, :147), `apps/api/src/auth/permissions.ts` (drop `mayAnswerAtDesk`), `apps/api/src/members/project.ts` (drop `openRequestsOf`, :195-240, and the field), `apps/api/src/worker/handlers.ts` (`couple_request.created` and `couple_request.declined` → `coupleRecorded`; delete `coupleRequestCreated` and `coupleRequestDeclined`), `packages/api-contract/src/couples.ts` and `members.ts` (drop the request schemas and `open_couple_request`), `packages/api-contract/src/openapi/manifest.ts`, `openapi.json`, `packages/api-client/src/client.ts` (:493-504), `apps/api/test/support/couples.ts` (drop `linkViaRequest`)
- Test: `apps/api/test/contract-responses.test.ts`, `number-leak.test.ts`, `worker-events.test.ts`, `packages/api-client/test/client.test.ts`, `packages/api-contract/test/openapi.test.ts`, `tests/integration/db/rls.test.ts`, `roles-permissions.test.ts`, `apps/desktop/test/renderer/appointments/bookFixtures.tsx` (drop `open_couple_request`)

**Interfaces:**
- Produces: `app.close_open_couple_requests() RETURNS integer` (the number of rows closed), owner only (`REVOKE ALL … FROM PUBLIC`, no grant). The migration runs it once.

- [ ] **Step 1: Write the failing db tests** in `couple-requests-closed.test.ts`:
  - **Cutover (D318):** as owner, seed an open unexpired request, an open past-due request (`requested_at` = now − 8 days) and a declined one, then call the function. The result is 2. The unexpired row is `withdrawn`, with `withdrawn_by_staff_id` = `requested_by_staff_id` and `closed_at` set. The past-due row is `expired`. The declined row is untouched. No row is left `open`;
  - **History only:** `app_api` and `app_worker` can't select, insert or update `couple_link_requests` (`42501`); `app.couple_request_answer` and `app.member_couple_requests` don't exist; `app_api` can't execute the cutover function. The immutable and no-delete triggers still fire for the owner;
  - **`couples_insert`:** `app_api` can insert a couple only with `linked_by_staff_id` = the acting staff member and `unlinked_at` null;
  - **Outbox:** `app_api` can no longer insert `couple_request.created`, while `couple.linked` still works for a vice manager.
  API: a pending `couple_request.created` and a pending `couple_request.declined` are processed with no inbox rows. `GET B/me/couple-requests` and `POST B/couple-requests` are 404, and a Member card has no `open_couple_request`.
- [ ] **Step 2:** Run both new files. Expected: FAIL.
- [ ] **Step 3: Write the migration:**
  - the function, then `SELECT app.close_open_couple_requests();`;
  - `REVOKE SELECT, INSERT, UPDATE ON app.couple_link_requests FROM app_api` and `REVOKE SELECT … FROM app_worker`; drop `couple_link_requests_select`, `_insert`, `_update` and `_worker_select`;
  - `DROP FUNCTION app.couple_request_answer(uuid, uuid, text, text, uuid)` and `app.member_couple_requests()`;
  - recreate `outbox_events_insert` from `20261102000600:10-11` without the `couple_request` branch;
  - recreate `couples_insert` from `20261101000210:124-126` and add `linked_by_staff_id = (SELECT app.actor_staff_id()) AND unlinked_at IS NULL AND unlinked_by_staff_id IS NULL`.
  Then remove the API code listed above.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run db:reset`, then the db, api and domain projects, `openapi:generate`, `npx -y pnpm@12.4.1 run typecheck` and the desktop suite. Expected: all pass.
- [ ] **Step 5:** Commit `feat: couple link requests closed and kept as history (D318, D321)`.

### Task 7: Android links directly

**Files:**
- Modify:
  - generated: `api/model/*` (`LinkCoupleBody.kt` is added; the request models and `MemberOpenCoupleRequest.kt` go; `CreatePackageBody.kt` and `Member.kt` change), `strings/Generated.kt`;
  - `api/Endpoints.kt` (`linkCouple` in, :400-417 out);
  - `appointments/ActingContext.kt` (`mayCouples` and `maySell`: `members.couples` and `packages.sell` in the acting role's `role_permissions`);
  - `members/MemberGates.kt` (drop `canWithdraw` and `canDesk`; `canLink` and `canUnlink` come from `mayCouples`, and `"personal"` in `canAdd` from `maySell`; `memberGates` gains `mayCouples: Boolean, maySell: Boolean`);
  - `members/LinkPartnerViewModel.kt`, `LinkPartnerScreen.kt` (drop the `K.PARTNER_WINDOW` line), `MemberPageScreen.kt`, `MemberPageViewModel.kt`, `AddPackageModel.kt`, `AddPackageDialog.kt`;
  - `home/HomeScreen.kt`, `shell/Tabs.kt` (:343), `shell/AppRoot.kt` (:36, :105);
  - `inbox/InboxDetailScreen.kt` (:65: no "open Home" for `couple_request`);
  - `packages/strings/src/catalog.{en,he}.ts` (drop `couple.card.*`, `couple.decline.*`, `feedback.coupleLinked`, `feedback.coupleConfirmed`, `feedback.coupleConfirmedLine` and `feedback.coupleDeclined` once nothing uses them).
  All app paths are under `apps/android/app/src/main/kotlin/dev/omni/pilot/`.
- Create: `members/PartnerSearch.kt` (the search, debounce and query moved out of `LinkPartnerViewModel`, used by it and by `AddPackageModel`)
- Delete: `members/CoupleRequestRow.kt`, `RequestAnswerDialog.kt`, `RequestAnswerModel.kt`, `home/CoupleRequestCard.kt`, `home/CoupleRequestsViewModel.kt`, and their tests
- Test: `LinkPartnerViewModelTest.kt`, `LinkPartnerScreenTest.kt`, the `AddPackageModel` tests, `MemberGates` tests, `InboxDetailScreenTest.kt`, `MemberEndpointsTest.kt`, `ModelsTest.kt`, the fixtures

**Interfaces:**
- Consumes: Tasks 2, 4 and 6 (the contract as it ends).
- Produces: `ApiClient.linkCouple(branchId: String, role: ActingRole, body: LinkCoupleBody, m: Mutation): CoupleResult`; `class PartnerSearch(api: ApiClient, acting: ActingContext, debounceMs: Long)` with `state: StateFlow<PartnerSearchState>`, `suspend fun first(trainerId: String)` and `suspend fun search(text: String, trainerId: String)`; `AddPackageState.partner: Member?` and `.linkWindow: Boolean`.

- [ ] **Step 1:** `npx -y pnpm@12.4.1 run openapi:kotlin` and `strings:kotlin`.
- [ ] **Step 2: Write the failing tests:**
  - **Link:** the pick opens the confirmation window naming both. Confirm sends `linkCouple` with both versions, under one idempotency key reused across retries of that window. On success, `MemberChanges` gets both ids and `Feedback` shows `K.FEEDBACK_LINKED` with `a` and `b`. `MEMBER_ALREADY_LINKED` shows in the window;
  - **Gates:** `canLink` and `canUnlink` follow `mayCouples`, and `canAdd` holds `personal` with `maySell` (a vice manager yes, a receptionist no). Acting as vice manager, the link action opens the link screen and the add action opens the sale window;
  - **Sale:** `canCouples` is true for an unlinked member with a trainer and `mayCouples`, and false without a trainer. The couples kind without a partner needs a pick: a press without one shows `partner.choose` under the picker (`reassign.pickRequired` says "trainer"). A press with one opens `linkWindow`, and confirming sends `partner_member_id` and `expected_partner_version`. A linked member's couples sale sends neither and has no window;
  - **Inbox:** a member's `couple_request` notice shows no `inbox-open-home`;
  - **Home:** no couple-request card and no `myCoupleRequests` call.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: tests, lint, APK, and the drift, models and strings checks are ok.
- [ ] **Step 5:** Commit `feat(android): link couples directly, link inside a couples sale; request screens removed`.

### Task 8: Docs, gate and handoff

**Files:**
- `docs/pilot/DATA_MODEL_AND_API.md`: the `app.couples` row (~157); the `couple_link_requests` row (~173: history only, closed by `20261103000200`); the routes (:532 `POST B/couples` restored; the request rows removed); §6 errors;
- `docs/API.md`, `docs/DATABASE.md`, `docs/FRONTEND_PLAN.md:137`, `docs/PERMISSIONS.md` (if it names the desk answer), `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`;
- `docs/DECISIONS.md`: a "Plan 33 rulings" implementation note listing the rulings below; D315, D316, D318, D320 and D321 marked "Built in plan 33".

- [ ] **Step 1:** Write the docs. The WORKLOG entry lists the Hebrew for review.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0; record the counts.
- [ ] **Step 3:** Commit, push, and open the PR. The PR body includes:
  - the Hebrew for review: new `COUPLE_MEMBER_INACTIVE` "לא ניתן לקשר מנוי לא פעיל."; changed `partner.confirm` "שליחת בקשת קישור" → "קישור"; reused unchanged but flagged: `feedback.linked` "{a} ו{b} קושרו כזוג" (a prefix letter on a name, D319 follow-up) and the `couple_linked` notice title "הקישור אושר";
  - the rulings.
  Arm auto-merge (`gh pr merge --auto --merge`). The Hebrew review doesn't block (D319).

**Plan 33 rulings (where the decisions are silent):**
1. Inactive members can't be linked (`COUPLE_MEMBER_INACTIVE`): D098/D206 only stop bookings and say nothing about links. Both clients' pickers already refuse an inactive partner, so the server now matches them. The rule is unresolved and this is the conservative choice.
2. No read route stays: nothing displays past requests, so `open_couple_request`, `GET /me/couple-requests` and the table grants go. The rows stay for the owner and operator.
3. Requests closed at cutover carry `withdrawn_by_staff_id` = their requester (the CHECK needs a staff id, and a migration has no actor). Past-due open rows become `expired` (ruling 8 of plan 21), not `withdrawn`.
4. Pending `couple_request.*` events are consumed without notices, so nobody hears of a request that no longer exists. Old inbox rows still render from the kept templates.
5. The linking staff member gets no `couple_link_done` notice, since they did the link themselves. Events from before the cutover that carry `request_id` still send it. That path reads `requested_by_staff_id` from the event payload, not from `couple_link_requests`, so Task 6's revoke doesn't break it.
6. Sale+link versions: `expected_member_version` for the member and `expected_partner_version` for the partner. Misuse of the fields is `PACKAGE_INVALID`, like the sale's other shape errors.
7. The client gates for link, unlink and the couples chip read `members.couples` from `/me`, and the personal add-package entry reads `packages.sell`, so the whole manager family can link and sell and link (D323). Other member-page gates (reassign, consultant, standing, extend) are unchanged.
