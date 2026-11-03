# Requests and free workouts on both apps Implementation Plan (plan 34)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the Windows and Android staff apps, deciders see a Requests list and approve or reject each request in a centred confirmation window. Requesters see their own open requests and can withdraw them. A push or inbox notice opens its request. The member page gives a free workout, or asks for one. A requester's workout cancel can ask for the workout back.

**Architecture:** the server side is plan 32. This plan adds three small things to it: one read route (`GET B/credit-requests/{id}`), `requested_role` on `CreditRequest`, and the writable-grant check that turns a read-only withdraw into `FORBIDDEN` (a read-only decider never sees the row: `NOT_FOUND`). Every gate is a pure function of the acting role's `role_permissions` from `/me` and the own `MeBranch.staff_id`. That covers who sees the list, who decides a row, who may withdraw, who gives or asks for a free workout, and who may ask for a no-charge cancel. The functions live in `@omni/client-core/requests`, and Android ports them case for case in `requests/RequestRules.kt`. Both apps send every write through their existing one-intent-one-key paths (desktop `useSubmit`, Android `ConfirmedWrite`), so a retry after a dropped connection replays and doesn't decide twice.

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Hono API host on Next.js, Vitest (projects `domain`, `db`, `api`), Electron + React DOM (desktop, its own vitest suite), Kotlin + Compose (Android, `scripts/android-gate.sh`).

**Spec:** `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §2, §3 (permission matrix) and §7. Decisions D131, D148, D191, D278, D291, D292, D293, D299, D301, D303, D308, D309, D311-D314, the "Plan 32 rulings" note in `docs/DECISIONS.md`, and D325-D327 (the user's answers of 2026-11-03, recorded by Task 1):

| D325 | Client screens split by feature | Explicit user answer, 2026-11-03; revises the plan split in `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §1 | The client screens for plans 30-32 are split by feature across both apps (Android in `apps/android`, Windows in `apps/desktop`), not by app. Plan 34: credit requests and free workouts. Plan 35: purchase history, monthly totals and price-list editing. Plan 36: staff management and the remaining role-literal gates. The native Android branch tab moves to plan 37. |
| D326 | Requests first | Explicit user answer, 2026-11-03 | Requests and free workouts (plan 34) come first among the client screens of D325. |
| D327 | Requests list and its notice | Explicit user answer, 2026-11-03; confirms D299 | Staff who may decide see a Requests list: open requests first, each with its age. They approve or reject each one in a centred confirmation window (D278). The existing push and inbox notice opens that request. |

## Global Constraints

- **Permissions** (`packages/booking-domain/src/roles.ts:61-66`; don't change the matrix):
  - `credits.cancel_no_charge`: M, A, X.
  - `credits.request_no_charge`: T, C, V, F.
  - `credits.grant_free_workout` and `requests.decide_free_workout`: the manager family.
  - `credits.request_free_workout`: T, C, R.
  - `requests.decide_no_charge`: M, A, X.
  The clients read only the acting role's `role_permissions` entry in `/me`, never a union and never a role literal. A missing list means no permission (desktop `App.tsx:66-71`, Android `ActingContext`).
- **Own request** = `request.requested_by.staff_id == MeBranch.staff_id` for the pilot branch. Approve and reject never show on an own request (D313), whatever the acting role. Withdraw shows only on an own open request, in the role it was filed in (`requested_role` == acting role), while that role holds the request permission for its kind (D314).
- **Requests list:** `GET B/credit-requests` (`state` default `open`, newest first, at most 100) returns the rows the acting role may decide plus the caller's own.
  - The list shows open requests oldest first, each with its age in whole Asia/Jerusalem calendar days ("today", "yesterday", "{n} days").
  - Below them, "Recent decisions" shows `approved` and `rejected` merged, newest `decided_at` first, at most 20, read-only.
  - The open count (desktop badge, Android section header) counts open rows the acting role may decide.
  - A role holding none of `requests.decide_free_workout`, `requests.decide_no_charge`, `credits.request_free_workout` or `credits.request_no_charge` sees no list and makes no call.
- **Decision window** (D278): centred. Approve and reject take an optional note (trimmed, at most 500). Approving a `free_workout` also takes an optional expiry: "no expiry" is checked by default, and a past date is refused on the client with `packages.expiryPast` (D309). A no-charge approval never sends `expires_on`. Every body carries `expected_version` = the version of the row as last read.
  - `REQUEST_CLOSED`: the window shows the error text, Confirm turns off, and the list reloads.
  - `VERSION_CONFLICT`: the list reloads and the window takes the new version. If the row is no longer open, it shows `REQUEST_CLOSED` and Confirm stays off.
  - Any other problem shows in the window, which stays open.
- **Notice:** inbox target kind `credit_request`, id = request id (`apps/api/src/worker/handlers.ts:691`, `:719`). Staff get an "open request" action that reads `GET B/credit-requests/{id}`. An open row shows its buttons by the rules above. A decided row is read-only (state, decider, note). `NOT_FOUND` (another branch, or hidden from the acting role) shows `requests.gone`.
- **Free workout on the member page:**
  - `credits.grant_free_workout` gives directly (`giveFreeWorkout`, body `{ kind, reason, expires_on?, expected_member_version }`). The form takes the kind, a required reason and an optional expiry. Then a centred confirmation window names the member, or both partners for couples, before anything is sent.
  - Otherwise `credits.request_free_workout` asks (`requestFreeWorkout`, body `{ kind, reason }`): the same form without expiry, sent by its own button with no second window.
  - The couples kind is offered only while `member.partner` is set. Neither action depends on the member being active or having a trainer (D308).
- **No-charge cancel** (D292, D301, D311, D312): the cancel window offers "ask to return the workout" (off by default) only when all of these hold:
  - the provider kind is `trainer` (personal and couples sessions);
  - the role lacks `credits.cancel_no_charge` and holds `credits.request_no_charge`;
  - `credit.source == 'package'`.
  With it on, the body is `return_credit: false, no_charge_request: { reason }`, where `reason` is the cancel's own required reason. Every other case sends exactly what plan 32 sends today.
- **Errors** shown through the existing failure text: `REQUEST_CLOSED`, `REQUEST_OWN`, `COUPLE_REQUIRED`, `VERSION_CONFLICT`, `FORBIDDEN`, `NOT_FOUND`, `PACKAGE_INVALID`. No new error code.
- **Strings:** every new key is added in Task 3 to both `packages/strings/src/catalog.{en,he}.ts`, followed by `npx -y pnpm@12.4.1 run strings:kotlin` and committing `apps/android/.../strings/Generated.kt` in the same task (`packages/strings/test/generated-kotlin.test.ts` fails on a stale file). No key is removed.
  - Hebrew follows `.claude/rules/strings.md`: short sentences, "ניתן", gerund buttons, "אימון מתנה", impersonal phrasing, so no `g()` member forms are needed. No prefix letter is attached to a `{name}` ("בקשה של {name}", "עבור {a} ועבור {b}").
  - The new Hebrew is listed in the PR for the user's later review (D319). The review doesn't block merging.
- **Kotlin models:** Task 2 changes the contract, so Task 2 runs `npx -y pnpm@12.4.1 run openapi:kotlin` and commits the regenerated `api/model/*` (the android gate's `kotlin.mjs --check`). No later task changes the contract.
- **Commits:** after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Synthetic data only.
- **Green between tasks:** after each task, `npx -y pnpm@12.4.1 run typecheck`, the desktop suite (`npx -y pnpm@12.4.1 --filter desktop test`) and `bash scripts/android-gate.sh` pass.

## Review Focus

The server side of each case is already pinned by plan 32 (`apps/api/test/credit-requests.test.ts`): two concurrent approvals at `:443`, replay at `:443`, own request at `:479-505`, unlinked couple at `:297`, expired package at `:364`, and lost role at `:540`. This plan pins what a person sees:

1. **Two deciders approve the same request at once:** the loser's window shows "The request is no longer open.", its Confirm turns off, and the row leaves the reloaded open list. It shows under Recent decisions with the winner's name. Test: Task 4, step 1 (desktop) and Task 6, step 2 (Android).
2. **A requester who later gains decide power, or who acts as manager on a request filed as receptionist:** the row shows "Your request", with no approve or reject. Withdraw shows only while acting in the filing role. Test: Task 3, step 1 (rules), Task 4, step 1 and Task 6, step 2 (rendering).
3. **A notice opening a request that was decided meanwhile, belongs to another branch, or is hidden from the acting role:** a decided one opens read-only with its state, decider and note. `NOT_FOUND` shows "This request is not available." and nothing else. Test: Task 2, step 1 (server), Task 4, step 1 and Task 6, step 2.
4. **Approve over a dropped connection:** the second press sends the same body with the same Idempotency-Key, and the server's replay answer closes the window as a success with one decision. Test: Task 4, step 1 and Task 6, step 2.
5. **The couple was unlinked between page load and confirm:**
   - A couples give answers `COUPLE_REQUIRED` inside the confirmation window. The page reloads, and the couples choice disappears from the form.
   - Approving a couples free-workout request answers `COUPLE_REQUIRED` in the decision window, and the row stays open, so a decider can still reject it.
   - A member who became inactive since still gets the free workout on approval (ruling 7). Test: Task 2, step 1.
   Tests: Task 4, step 1, Task 5, step 1, Task 6, step 2 and Task 7, step 2.

---

### Task 1: Decisions and spec

**Files:**
- Modify: `docs/DECISIONS.md` (the three rows above, inserted after D324, same columns), `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md`:
  - §1 table: rows 34-36 become D325's split; add row 37 (Android branch tab);
  - row 33 becomes "Couples direct link (D315-D324)". The member importer has no plan number until it is scheduled, so check `docs/STATUS.md` for its current wording and match it;
  - the sentence under the table: "plan 36" becomes "plan 37".

- [ ] **Step 1:** Make the spec edit with a byte-preserving script (`.claude/rules/docs.md`).
- [ ] **Step 2:** `git add` both files, run `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, and commit `docs: plan 34 decisions D325-D327`.

### Task 2: Server alignment (one request read, `requested_role`, read-only grants)

> Revised 2026-11-03 after the RED run: `app.actor_can` already requires `can_write`, so the select policy hides every request from a read-only decider. Their approve and reject (like their list and GET) are `NOT_FOUND`; only withdraw, where the requester sees their own row, becomes `FORBIDDEN`.

**Files:**
- Modify:
  - `packages/api-contract/src/credit-requests.ts` (`CreditRequest.requested_role: z.string()`, the role it was filed in);
  - `packages/api-contract/src/openapi/manifest.ts`: operation `creditRequest`, `GET /branches/{branch_id}/credit-requests/{id}`, `...branchRead`, response `CreditRequest`. Its summary is "One credit request as the acting role's row policy shows it";
  - `packages/api-contract/openapi.json` (regenerated);
  - `apps/api/src/credit-requests/list.ts` (select and map `r.requested_role`);
  - `apps/api/src/credit-requests/decide.ts` (`requireWritable`);
  - `apps/api/src/routes/credit-requests.ts` (the GET route);
  - regenerated `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/CreditRequest.kt`.
- Test: `apps/api/test/credit-requests.test.ts`, `apps/api/test/contract-responses.test.ts` and `packages/api-contract/test/openapi.test.ts` (wherever they enumerate operations).

**Interfaces:**
- Produces:
  - `GET B/credit-requests/{id}` → `CreditRequest`. A non-staff acting role gets `STAFF_GRANT_REQUIRED`; a hidden or unknown id gets `NOT_FOUND`.
  - `CreditRequest.requested_role: string`.
  - `requireWritable(tx: Tx, p: Permission): Promise<void>` in `decide.ts`. It runs `select app.actor_can(${p})` and throws `FORBIDDEN` unless the answer is `true`.

- [ ] **Step 1: Write the failing tests** in `credit-requests.test.ts`:
  - In `describe('withdrawing a request (D314)')`: a receptionist's open request; owner SQL sets that grant's `can_write = false` (as `tests/integration/db/credit-requests.test.ts:686`). Then `withdraw` → 403 `FORBIDDEN`, and the row stays `open` at version 1.
  - In `describe('deciding a no-charge request')`: the manager's grant set to `can_write = false`; then `approve` → 404 `NOT_FOUND` and `reject` → 404 `NOT_FOUND` (the row policy hides it), with no ledger row and the request still open.
  - A new `describe('one request (plan 34)')`:
    - the requester reads their own request after a manager approved it: 200, `state: 'approved'`, `decided_by.display_name` set, `requested_role: 'receptionist'`;
    - a manager reads a trainer's no-charge request (`appointment` set);
    - another branch's manager reads it: `NOT_FOUND`;
    - a vice manager reads a no-charge request (the policy hides it): `NOT_FOUND`;
    - a malformed id: `NOT_FOUND`;
    - acting as member: `STAFF_GRANT_REQUIRED`.
  - A list row carries `requested_role` (one assertion on the existing trainer-list test, `:597`).
  - Approving a free-workout request after the member was switched inactive (owner SQL `active = false`) grants the package: 200, `sale_id` set (ruling 7). This test pins today's behaviour and should pass before any change. If it fails, a database guard refuses the grant: stop and report it, because ruling 7 is then wrong. Don't add server code to make it pass.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project api apps/api/test/credit-requests.test.ts`. Expected: FAIL. Today the withdraw and approve cases give `REQUEST_CLOSED`, and the GET gives 404 for the route. The inactive-member test passes.
- [ ] **Step 3: Implement.**
  - `withdrawCreditRequest`: add `requireWritable(tx, REQUEST[row.kind] ?? 'credits.request_no_charge')` after the existing `FORBIDDEN` condition and before the `state` check.
  - `forDecision`: call `requireWritable(tx, DECIDE[row.kind] ?? 'requests.decide_no_charge')` right after `requirePermission`, so `NOT_FOUND` still comes first and `REQUEST_OWN` after. It is defence in depth: the row policy already hides the row from a read-only decider, so no test claims it fires.
  - The route uses `withActor(deps.db, actor, (tx) => loadCreditRequest(tx, id))` and `ok(c, …)`.
  - Update the header comments in `decide.ts` and the route file.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run openapi:generate`, `npx -y pnpm@12.4.1 run openapi:kotlin`, then the api and domain projects and `bash scripts/android-gate.sh`. Expected: all pass, and `openapi:check` and the kotlin models check are current.
- [ ] **Step 5:** Commit `feat(api): one credit request read, requested_role, read-only grants are FORBIDDEN`.

### Task 3: Client methods, bridge, request rules and strings

**Files:**
- Modify:
  - `packages/api-client/src/client.ts` (seven methods after `stopSeries`, comment "Credit requests and free workouts (plan 34)");
  - `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS` gains the seven names);
  - `packages/client-core/package.json` (export `"./requests": "./src/requests.ts"`);
  - `packages/strings/src/catalog.{en,he}.ts` (every key in the table below);
  - `apps/android/.../strings/Generated.kt` (regenerated).
- Create: `packages/client-core/src/requests.ts`, `packages/client-core/test/requests.test.ts`
- Test: `packages/api-client/test/client.test.ts`, `apps/desktop/test/main/api-bridge.test.ts` (one allowlisted call goes through)

**Interfaces:**
- Produces (api-client, argument order as the existing writes):
  - `creditRequests(branchId: string, role: ActingRole, q?: { state?: 'open' | 'approved' | 'rejected' | 'withdrawn' }): Promise<CreditRequest[]>` (unwraps `{ requests }`, as `standingSeries` does);
  - `creditRequest(branchId: string, id: string, role: ActingRole): Promise<CreditRequest>`;
  - `approveCreditRequest(branchId: string, id: string, b: ApproveCreditRequestBody, role: ActingRole, m?: Mutation): Promise<CreditRequest>`;
  - `rejectCreditRequest(branchId, id, b: RejectCreditRequestBody, role, m?)` and `withdrawCreditRequest(branchId, id, b: WithdrawCreditRequestBody, role, m?)`, each `Promise<CreditRequest>`;
  - `requestFreeWorkout(branchId: string, memberId: string, b: FreeWorkoutRequestBody, role: ActingRole, m?: Mutation): Promise<CreditRequest>`;
  - `giveFreeWorkout(branchId: string, memberId: string, b: FreeWorkoutBody, role: ActingRole, m?: Mutation): Promise<CreatePackageResult>`.
- Produces (`@omni/client-core/requests`):
  - `type RequestPowers = { decideFree: boolean; decideNoCharge: boolean; requestFree: boolean; requestNoCharge: boolean; giveFree: boolean; cancelNoCharge: boolean }`;
  - `requestPowers(permissions: readonly string[] | undefined): RequestPowers`;
  - `seesRequests(p: RequestPowers): boolean`;
  - `mayDecide(r: Pick<CreditRequest, 'kind' | 'state' | 'requested_by'>, p: RequestPowers, ownStaffId: string | undefined): boolean`;
  - `mayWithdraw(r: Pick<CreditRequest, 'kind' | 'state' | 'requested_by' | 'requested_role'>, p: RequestPowers, ownStaffId: string | undefined, actingRole: string): boolean`;
  - `isOwn(r, ownStaffId): boolean`;
  - `requestAge(createdAt: string, now: Temporal.Instant): { unit: 'today' } | { unit: 'yesterday' } | { unit: 'days'; n: number }` (Asia/Jerusalem dates);
  - `openOldestFirst(rs: readonly CreditRequest[]): CreditRequest[]`;
  - `recentDecisions(approved: readonly CreditRequest[], rejected: readonly CreditRequest[]): CreditRequest[]` (newest `decided_at` first, at most 20);
  - `mayAskNoCharge(appt: Pick<Appointment, 'provider' | 'credit'>, p: RequestPowers): boolean`.

- [ ] **Step 1: Write the failing tests.**
  - `client.test.ts`, one `it` per method: the method and path (`/api/v1/branches/b1/credit-requests?state=approved`, `/credit-requests/r1`, `/r1/approve`, `/r1/reject`, `/r1/withdraw`, `/members/m1/free-workout-requests`, `/members/m1/free-workouts`); the JSON body; the `idempotency-key` and `x-acting-role` headers; `creditRequests` returns the array.
  - `requests.test.ts`:
    - `requestPowers(undefined)` is all false. A receptionist's list gives `requestFree` only. A vice manager's gives `decideFree`, `giveFree` and `requestNoCharge`, without `decideNoCharge`.
    - `mayDecide` is false on an own row even with both decide powers, false on a non-open row and false on an unknown kind. It is true for a manager on another person's open `no_charge_cancel`, and false for a vice manager on it.
    - `mayWithdraw` is true for an own open row in its `requested_role` with the matching request power. It is false in another role, false after the power is gone (D314) and false on a closed row.
    - `requestAge`: created 2026-11-03T22:30Z (00:30 Jerusalem on the 4th, UTC+2) with now 2026-11-04T08:00Z is `today`. Created on the 2nd at 10:00 Jerusalem is `yesterday` on the 3rd and `{ days, 2 }` on the 4th. Add a DST case across 2026-10-25.
    - `openOldestFirst` orders by `created_at` ascending; `recentDecisions` caps at 20.
    - `mayAskNoCharge`:
      - true: a trainer session, `credit.source` `package`, a trainer role;
      - false: an override credit (`manager_override`);
      - false: a consultant meeting;
      - false: a manager (has `cancelNoCharge`);
      - false: a receptionist (no `requestNoCharge`).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 exec vitest run --project domain packages/client-core/test/requests.test.ts packages/api-client/test/client.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the strings, all of them now, so later tasks only use them:

  | key | he | en |
  |---|---|---|
  | `requests.title` | בקשות | Requests |
  | `requests.openCount` | {n} פתוחות | {n} open |
  | `requests.empty` | אין בקשות פתוחות. | No open requests. |
  | `requests.recent` | החלטות אחרונות | Recent decisions |
  | `requests.kindFree` | אימון מתנה | Free workout |
  | `requests.kindFreeCouples` | אימון זוגי מתנה | Couples free workout |
  | `requests.kindNoCharge` | החזרת אימון | Workout return |
  | `requests.by` | בקשה של {name} | Requested by {name} |
  | `requests.mine` | הבקשה שלך | Your request |
  | `requests.ageToday` | נפתחה היום | Opened today |
  | `requests.ageYesterday` | נפתחה אתמול | Opened yesterday |
  | `requests.ageDays` | פתוחה {n} ימים | Open {n} days |
  | `requests.session` | האימון שבוטל: {when} | Cancelled session: {when} |
  | `requests.approve` | אישור | Approve |
  | `requests.reject` | דחייה | Reject |
  | `requests.withdraw` | ביטול הבקשה | Withdraw |
  | `requests.note` | הערה (לא חובה) | Note (optional) |
  | `requests.approveTitle` | אישור הבקשה | Approve the request |
  | `requests.rejectTitle` | דחיית הבקשה | Reject the request |
  | `requests.withdrawTitle` | ביטול הבקשה | Withdraw the request |
  | `requests.approveFree` | יתווסף אימון מתנה עבור {name}. | A free workout will be added for {name}. |
  | `requests.approveFreeCouples` | יתווסף אימון זוגי מתנה עבור {a} ועבור {b}. | A couples free workout will be added for {a} and {b}. |
  | `requests.approveNoCharge` | האימון של {name} יוחזר לחבילה. | {name}'s workout will go back to the package. |
  | `requests.approveNoChargeCouples` | האימונים של {a} ושל {b} יוחזרו לחבילות. | The workouts of {a} and {b} will go back to their packages. |
  | `requests.rejectBody` | לא יתווסף ולא יוחזר אימון. | No workout will be added or returned. |
  | `requests.withdrawBody` | הבקשה תיסגר. | The request will be closed. |
  | `requests.stateApproved` | אושרה | Approved |
  | `requests.stateRejected` | נדחתה | Rejected |
  | `requests.stateWithdrawn` | בוטלה | Withdrawn |
  | `requests.decidedBy` | החלטה של {name} | Decided by {name} |
  | `requests.gone` | הבקשה לא זמינה. | This request is not available. |
  | `requests.open` | פתיחת הבקשה | Open request |
  | `free.give` | אימון מתנה | Free workout |
  | `free.ask` | בקשת אימון מתנה | Request a free workout |
  | `free.kindPersonal` | אימון אישי | Personal workout |
  | `free.kindCouples` | אימון זוגי | Couples workout |
  | `free.confirmTitle` | הוספת אימון מתנה | Add a free workout |
  | `free.confirmBody` | אימון מתנה עבור {name}. | A free workout for {name}. |
  | `free.confirmBodyCouples` | אימון זוגי מתנה עבור {a} ועבור {b}. | A couples free workout for {a} and {b}. |
  | `free.confirm` | הוספה | Add |
  | `free.send` | שליחת הבקשה | Send request |
  | `appointments.askNoCharge` | בקשה להחזיר את האימון | Ask to return the workout |
  | `appointments.askNoChargeHelp` | האימון נחשב מנוצל עד לאישור. | The workout counts as used until approved. |
  | `feedback.requestApproved` | הבקשה אושרה | Request approved |
  | `feedback.requestRejected` | הבקשה נדחתה | Request rejected |
  | `feedback.requestWithdrawn` | הבקשה בוטלה | Request withdrawn |
  | `feedback.requestSent` | הבקשה נשלחה | Request sent |
  | `feedback.freeGiven` | אימון המתנה נוסף | Free workout added |
  | `feedback.cancelledRequested` | התור בוטל והבקשה נשלחה | Cancelled; request sent |

  Reused unchanged: `appointments.reason`, `common.reasonRequired`, `common.cancel`, `packages.expiry`, `packages.noExpiry`, `packages.expiryPast`.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 run strings:kotlin`, then the domain project, `typecheck`, the desktop suite and `bash scripts/android-gate.sh`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(clients): credit request and free workout client methods, request rules, strings`.

### Task 4: Windows Requests section, decision windows and the notice link

**Files:**
- Create in `apps/desktop/src/renderer/requests/`:
  - `api.ts` (the seven bridge calls, as `members/api.ts`);
  - `useRequests.ts` (`useOpenRequests`, `useRecentDecisions`);
  - `RequestCard.tsx`;
  - `DecideDialog.tsx`;
  - `RequestsPage.tsx`;
  - `RequestWindow.tsx`;
  - `requests.css`.
- Create `apps/desktop/src/renderer/members/ExpiryInput.tsx`: the date field and the `packages.noExpiry` checkbox, moved out of `AddPackageDialog.tsx`, which then uses it with no change in behaviour.
- Modify:
  - `app/routes.ts`: `SECTIONS` gains `requests` after `desk`; `SECTION_LABEL.requests = 'requests.title'`; `sectionsFor(role, opts?: { requests?: boolean })`;
  - `app/Sidebar.tsx`: a `requestsOpen` badge on `requests`, like `unread`;
  - `app/Shell.tsx`: passes the badge;
  - `app/App.tsx`: `powers = requestPowers(actingPermissions)`, the section, the badge, and `onOpenRequest` for `InboxPage`;
  - `inbox/InboxPage.tsx`: new prop `onOpenRequest?: (id: string) => void`; a `requests.open` button when `detail.target.kind === 'credit_request'`; it renders `RequestWindow` itself.
- Test: `apps/desktop/test/renderer/requests.test.tsx` (new), `inbox.test.tsx`, `shell.test.tsx`, the add-package tests (unchanged expectations).

**Interfaces:**
- Consumes: Task 3's methods and rules; `Dialog`, `useSubmit`, `useFeedback`.
- Produces:
  - `useOpenRequests(branchId: string, role: ActingRole, powers: RequestPowers, ownStaffId: string | undefined): { open: CreditRequest[]; decidable: number; failure: Failure | null; reload: () => Promise<void> }`. It uses the react-query key `['credit-requests', branchId, role, 'open']` and fetches `open` only. It refetches on window focus and every 60 s, and is disabled when `!seesRequests(powers)`. App's badge and `RequestsPage` share it.
  - `useRecentDecisions(branchId, role, enabled: boolean): { recent: CreditRequest[]; reload }`. It fetches `approved` and `rejected` when `RequestsPage` mounts and after each decision, with no polling.
  - `type DecideMode = 'approve' | 'reject' | 'withdraw'`.
  - `RequestCard({ request, role, powers, ownStaffId, now, onAct }: { …; onAct: (mode: DecideMode) => void })`.
  - `DecideDialog({ branchId, role, request, mode, onDone, onStale, onClose }: { request: CreditRequest | null; onDone: (r: CreditRequest) => void; onStale: () => Promise<void>; … })`. It is built on `Dialog` with its own Cancel and Confirm actions, as `CancelDialog` is. `ConfirmDialog` wraps its body in a `<p>`, which can't hold the note `TextArea` or `ExpiryInput`. A `request` that is null or not open shows the `REQUEST_CLOSED` text with Confirm off.
  - `RequestWindow({ branchId, role, id, powers, ownStaffId, onClose })`.
  - `ExpiryInput({ value, noExpiry, min, error, onChange }: { value: string; noExpiry: boolean; min: string; error?: string; onChange: (v: { value: string; noExpiry: boolean }) => void })`.

- [ ] **Step 1: Write the failing tests** (`requests.test.tsx`, fake bridge as `members/couples.test.tsx`):
  - **Visibility:**
    - acting as vice manager, the sidebar shows `requests.title`;
    - a receptionist sees it (they may ask), with no badge for their own rows;
    - a role whose list has none of the four permissions doesn't see it, and `creditRequests` is never called;
    - with three open rows, two of them decidable by a manager, the badge shows 2.
  - **List:**
    - open rows oldest first, each with kind, member (and partner for couples), `requests.by` with the requester, the age text and the reason;
    - a no-charge row shows `requests.session` with the Jerusalem date and time;
    - Recent decisions lists approved and rejected rows with state and `requests.decidedBy`, and no buttons;
    - an empty open list shows `requests.empty`.
  - **Rules on rows:**
    - as manager, another person's row shows approve and reject, and an own row (filed as receptionist) shows `requests.mine` and neither;
    - as vice manager, a no-charge row shows neither;
    - acting as receptionist, an own open row shows withdraw; acting as trainer on the same person's receptionist-filed row, no withdraw.
  - **Approve:**
    - pressing approve opens a centred window titled `requests.approveTitle` whose body is `requests.approveFree` naming the member. Nothing is sent before Confirm;
    - Confirm sends `approveCreditRequest('b1', id, { expected_version: 1 }, 'manager', …)`. With a note "ok", it sends `note: 'ok'`;
    - with "no expiry" unchecked and a date set, it sends `expires_on`; a past date shows `packages.expiryPast` and sends nothing;
    - a no-charge approval shows no expiry input, and its body has no `expires_on`;
    - success closes the window, shows `feedback.requestApproved` and reloads.
  - **Reject and withdraw:** reject sends `rejectCreditRequest` with its note and shows `feedback.requestRejected`. Withdraw has no note field and sends `{ expected_version }`.
  - **Races (Review Focus 1 and 5):**
    - `REQUEST_CLOSED` shows "The request is no longer open." in the window, Confirm is disabled, the list reloads and the row is gone from the open list;
    - `VERSION_CONFLICT` reloads, and the next Confirm sends the reloaded `version`;
    - a couples approval answering `COUPLE_REQUIRED` shows its text, and the row stays open.
  - **Replay (Review Focus 4):** the first approve answers a network failure; the second press sends the same body with the same `idempotencyKey`, and its success closes the window.
  - **Inbox (Review Focus 3):**
    - a `credit_request` notice shows `requests.open`. Pressing it opens `RequestWindow`, which calls `creditRequest('b1', id, role)`;
    - an open row there acts as in the list;
    - an approved row shows `requests.stateApproved`, the decider and the note, with no buttons;
    - `NOT_FOUND` shows `requests.gone`;
    - an appointment notice still shows no button (App passes no `onOpenTarget`; unchanged).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter desktop test`. Expected: FAIL.
- [ ] **Step 3: Implement.** `RequestsPage` applies `openOldestFirst` to `useOpenRequests` and `recentDecisions` to `useRecentDecisions`. The decision window looks its row up again in the reloaded data by id, so a press after a conflict sends the new version. Styles follow `frontend-design` and `members.css` tokens; yellow never carries text.
- [ ] **Step 4:** The desktop suite and `typecheck`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(desktop): Requests section, decision windows, notice opens its request (D327)`.

### Task 5: Windows free workout and no-charge cancel

**Files:**
- Create: `apps/desktop/src/renderer/members/FreeWorkoutDialog.tsx`
- Modify:
  - `members/MemberPane.tsx`: a `free.give` button when `powers.giveFree`, else a `free.ask` button when `powers.requestFree`;
  - `members/MemberDialogs.tsx`: `MemberAction` gains `{ kind: 'freeWorkout' }`; the guard repeats the page's;
  - `members/MembersPage.tsx` and `app/App.tsx`: pass `powers`;
  - `appointments/CancelDialog.tsx`: new prop `askNoCharge?: boolean`; `onDone(appt, requested: boolean)`;
  - `calendar/DetailPane.tsx`: `feedback.cancelledRequested` when `requested`;
  - `calendar/CalendarPage.tsx`: passes `askNoCharge = powers.requestNoCharge && !powers.cancelNoCharge`.
- Test: `apps/desktop/test/renderer/members/freeWorkout.test.tsx` (new), `test/renderer/appointments/actions.test.tsx`

**Interfaces:**
- Consumes: `giveFreeWorkout`, `requestFreeWorkout` (Task 4 `requests/api.ts`), `mayAskNoCharge`, `ExpiryInput`.
- Produces: `FreeWorkoutDialog({ branchId, role, member, mode, onDone, onConflict, onClose }: { mode: 'give' | 'ask'; onDone: (title: string) => void; onConflict: () => void; … })`.

- [ ] **Step 1: Write the failing tests:**
  - **Gates:** a manager sees `free.give` and a trainer sees `free.ask`. A role with neither permission sees neither. Both show for an inactive member and for a member with no trainer.
  - **Give:**
    - the kind chips show `free.kindCouples` only when `member.partner` is set;
    - a blank reason shows `common.reasonRequired` and sends nothing;
    - pressing `free.confirm` opens a centred `ConfirmDialog` titled `free.confirmTitle`, with `free.confirmBody` naming the member, or `free.confirmBodyCouples` naming both;
    - Confirm sends `giveFreeWorkout('b1', 'M1', { kind, reason, expected_member_version: member.version }, 'manager', …)`, plus `expires_on` when set;
    - success shows `feedback.freeGiven` and reloads the page;
    - `COUPLE_REQUIRED` shows in the window, and the page reloads. Once the reloaded member has no partner, the couples chip is gone and personal is selected (Review Focus 5);
    - `VERSION_CONFLICT` reloads, and the next Confirm sends the new version.
  - **Ask:** no expiry input and no confirmation window. `free.send` sends `requestFreeWorkout('b1', 'M1', { kind: 'personal', reason }, 'trainer', …)` and shows `feedback.requestSent`.
  - **Cancel** (`actions.test.tsx`):
    - acting as trainer on a package-funded trainer session, the window shows `appointments.askNoCharge` (unchecked) with `appointments.askNoChargeHelp`. Checked, it sends `{ expected_version, confirmed: true, reason, return_credit: false, no_charge_request: { reason } }` and shows `feedback.cancelledRequested`. Unchecked, it sends what plan 32 sends;
    - acting as manager: no ask toggle (the return choice as today);
    - a consultant meeting: no ask toggle, the counselling choice as today;
    - an override-funded session: no ask toggle;
    - a receptionist: no ask toggle.
- [ ] **Step 2:** The desktop suite. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** The desktop suite and `typecheck`. Expected: all pass.
- [ ] **Step 5:** Commit `feat(desktop): free workout give or ask, no-charge cancel request`.

### Task 6: Android requests on Home, decision windows and the notice link

**Files** (app paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Modify:
  - `api/Endpoints.kt` (seven functions after `stopSeries`);
  - `appointments/ActingContext.kt`: `val staffId: String?` from `MeBranch.staff_id`; `val powers: RequestPowers` from the same `permissions` set;
  - `home/HomeScreen.kt`: the requests section renders for `requests.shows` whether or not `showsNext`. "Coming soon" shows only when neither shows;
  - `shell/AppRoot.kt` (`requests(acting)`, `requestDetail(acting, id)`);
  - `shell/Tabs.kt`: route `REQUEST_DETAIL` (`request/{id}`) in the Home and Inbox stacks, and `nav.openRequest(id)`;
  - `inbox/InboxDetailScreen.kt`: `onOpenRequest: (String) -> Unit`; button `inbox-open-request` (`K.REQUESTS_OPEN`) for staff when `target.kind == "credit_request"`;
  - `inbox/NotificationTap.kt`: `val requestId: String?` (target kind `credit_request`); `routeTap` gains `openRequest: (String) -> Unit` and treats a request push like an appointment push: mark it read (a failure doesn't stop the tap), then open the request.
- Create in `requests/`:
  - `RequestRules.kt` (port of `@omni/client-core/requests`: `RequestPowers`, `requestPowers`, `mayDecide`, `mayWithdraw`, `isOwn`, `requestAge`, `openOldestFirst`, `recentDecisions`, `mayAskNoCharge`);
  - `RequestsModel.kt` (`RequestsModel`, `RequestDetailModel`, `object RequestChanges`);
  - `DecideModel.kt`;
  - `RequestViews.kt` (`RequestsSection`, `RequestCard`, `DecideDialog`);
  - `RequestScreen.kt`.
- Test: `requests/RequestRulesTest.kt`, `RequestsModelTest.kt`, `DecideModelTest.kt`, `RequestViewsTest.kt` (new), `home/HomeScreenTest.kt`, `inbox/InboxDetailScreenTest.kt`, `api/MemberEndpointsTest.kt` (the seven paths), `appointments/ActingContextTest.kt`, `inbox/NotificationTapTest.kt`, `testing/FakeApi.kt`

**Interfaces:**
- Consumes: Task 2's model (`CreditRequest.requested_role`), Task 3's `Generated.kt` keys.
- Produces:
  - `suspend fun ApiClient.creditRequests(branchId: String, role: ActingRole, state: String = "open"): List<CreditRequest>`;
  - `creditRequest(branchId, role, id: String): CreditRequest`;
  - `approveCreditRequest(branchId, role, id, body: ApproveCreditRequestBody, m: Mutation): CreditRequest`;
  - `rejectCreditRequest(…, body: RejectCreditRequestBody, m)` and `withdrawCreditRequest(…, body: WithdrawCreditRequestBody, m)`;
  - `requestFreeWorkout(branchId, role, memberId: String, body: FreeWorkoutRequestBody, m): CreditRequest`;
  - `giveFreeWorkout(branchId, role, memberId, body: FreeWorkoutBody, m): CreatePackageResult`;
  - `data class RequestPowers(val decideFree: Boolean, val decideNoCharge: Boolean, val requestFree: Boolean, val requestNoCharge: Boolean, val giveFree: Boolean, val cancelNoCharge: Boolean)` with `val sees: Boolean`;
  - `class RequestsModel(api: ApiClient, acting: ActingContext, clock: () -> Instant)`:
    - `state: StateFlow<RequestsState>`, where `RequestsState(open: List<CreditRequest>, recent: List<CreditRequest>, decidable: Int, loaded: Boolean, error: String?)`;
    - `suspend fun refresh()`, `suspend fun watch()` (collects `RequestChanges.events`), `fun current(id: String): CreditRequest?`;
  - `class RequestDetailModel(api, acting, id)`: `state: StateFlow<RequestDetailState>` (Loading, Gone, `Failed(error)`, `Loaded(request)`), and `suspend fun load()`;
  - `enum class DecideMode { Approve, Reject, Withdraw }`;
  - `class DecideModel(api: ApiClient, acting: ActingContext, scope: CoroutineScope, mode: DecideMode, request: () -> CreditRequest?, onStale: suspend () -> Boolean, newKey: () -> String = ::newIdempotencyKey)`:
    - `state: StateFlow<DecideState>`, where `DecideState(note: String, noExpiry: Boolean = true, expiresOn: LocalDate?, expiryError: Boolean, busy: Boolean, error: String?, closed: Boolean)`;
    - `fun setNote`, `fun setExpiry`, `fun submit()`, built on `ConfirmedWrite`.

- [ ] **Step 1:** `node scripts/openapi/kotlin.mjs --check` and `npx tsx packages/strings/scripts/generate-kotlin.ts --check`. Expected: both current (Tasks 2 and 3 regenerated).
- [ ] **Step 2: Write the failing tests:**
  - `RequestRulesTest`: the Task 3 `requests.test.ts` cases, one for one, with the same instants.
  - `ActingContextTest`: `staffId` comes from `/me`; a vice manager's `powers` has `decideFree` and not `decideNoCharge`; a missing `role_permissions` gives all false.
  - `RequestsModelTest`:
    - a role with `sees` false makes no call;
    - `refresh` loads open, approved and rejected, orders open oldest first, caps recent at 20 and counts `decidable` without own rows;
    - a `RequestChanges.changed(id)` refreshes.
  - `DecideModelTest`:
    - approve sends `ApproveCreditRequestBody(expected_version = 1, note = "ok")`. A free-workout approval with `noExpiry = false` and a date sends `expires_on`; a past date sets `expiryError` and sends nothing. A no-charge approval never sends `expires_on`;
    - reject and withdraw bodies, and success announces `K.FEEDBACK_REQUEST_*` and emits `RequestChanges`;
    - `REQUEST_CLOSED` sets `error` and `closed`, calls `onStale`, and a later `submit` sends nothing;
    - `VERSION_CONFLICT` calls `onStale`, and the next press sends the reloaded version under a new key;
    - a dropped connection, then a second press, sends the same key and body (Review Focus 4);
    - `COUPLE_REQUIRED` leaves `closed` false.
  - `RequestViewsTest`:
    - the section header shows `K.REQUESTS_OPEN_COUNT` with `decidable`;
    - each card shows kind, member, `requests.by`, age and reason;
    - an own card shows `K.REQUESTS_MINE` and no `request-approve` or `request-reject` tags (Review Focus 2);
    - an own card in the filing role shows `request-withdraw`;
    - a vice manager's no-charge card shows no decision buttons;
    - pressing `request-approve` opens the centred `decide-dialog` with `K.REQUESTS_APPROVE_FREE` naming the member.
  - `HomeScreenTest`:
    - a manager's Home shows the requests section and no "coming soon";
    - a trainer's Home shows the next-appointment card and their own open requests;
    - a role with no request permission keeps today's Home.
  - `InboxDetailScreenTest`: staff on a `credit_request` notice see `inbox-open-request`, and pressing it calls `onOpenRequest(id)`; a member never sees it.
  - `NotificationTapTest`:
    - a tap with target `credit_request`/`r1` marks it read, then calls `openRequest("r1")`, not `openInbox`;
    - a failed mark still opens the request;
    - a blank target id falls back to `openInbox`.
  - `RequestScreen` via `RequestDetailModel`: an approved request shows `K.REQUESTS_STATE_APPROVED`, the decider and the note, with no buttons; `NOT_FOUND` gives `Gone` and `K.REQUESTS_GONE` (Review Focus 3).
- [ ] **Step 3:** Implement. Ages use `requestAge` against the injected clock. The session time uses `JerusalemTime`. The decision window is an `OmniDialog`.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: tests, lint, APK, and the drift, models and strings checks are ok.
- [ ] **Step 5:** Commit `feat(android): requests on Home, decision windows, notice opens its request (D327)`.

### Task 7: Android free workout and no-charge cancel

**Files** (app paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Create: `members/FreeWorkoutModel.kt`, `members/FreeWorkoutDialog.kt`
- Modify:
  - `members/MemberGates.kt`: `canGiveFree` and `canAskFree`; `memberGates` gains `mayGiveFree: Boolean, mayAskFree: Boolean`, with `canAskFree = mayAskFree && !mayGiveFree`;
  - `members/MemberPageScreen.kt`: buttons `member-free-give` and `member-free-ask`;
  - `members/MemberPageViewModel.kt`: `PackageWindow.Free(model)`;
  - `members/PackageWindows.kt`;
  - `appointments/detail/AppointmentDetailViewModel.kt`: `CancelForm.askNoCharge: Boolean = false`; `setAskNoCharge`; `edit()` treats a change of `askNoCharge` as a new intent; the body when on; `val askNoChargeOffered: Boolean` from `mayAskNoCharge`;
  - `appointments/detail/CancelDialog.kt`: tag `cancel-ask-no-charge`, help line;
  - `appointments/detail/AppointmentDetailScreen.kt`: passes them.
- Test: `members/FreeWorkoutModelTest.kt`, `FreeWorkoutDialogTest.kt` (new), `MemberGatesTest.kt`, `MemberPageScreenTest.kt`, `appointments/detail/AppointmentDetailViewModelTest.kt`, `AppointmentDetailScreenTest.kt`

**Interfaces:**
- Consumes: `giveFreeWorkout`, `requestFreeWorkout`, `acting.powers`, `mayAskNoCharge` (Task 6).
- Produces: `class FreeWorkoutModel(api: ApiClient, acting: ActingContext, scope: CoroutineScope, member: () -> Member, onConflict: suspend () -> Boolean = { true }, newKey: () -> String = ::newIdempotencyKey)`:
  - `state: StateFlow<FreeWorkoutState>`, where `FreeWorkoutState(kind: String = "personal", reason: String, reasonError: Boolean, noExpiry: Boolean = true, expiresOn: LocalDate?, confirming: Boolean, busy: Boolean, error: String?, focusTick: Int)`;
  - `val gives: Boolean`;
  - `fun setKind`, `fun setReason`, `fun setExpiry`, `fun submit()` and `fun confirm()`. For a giver, `submit` opens `confirming`, as `AddPackageModel`'s `linkWindow` does through `allowHeld`.

- [ ] **Step 1: Write the failing tests:**
  - **`MemberGatesTest`:** a manager gets `canGiveFree` and not `canAskFree`. A trainer, consultant or receptionist gets `canAskFree`. A member role gets neither. Both are independent of `bookable` and of the trainer.
  - **`FreeWorkoutModelTest`:**
    - `couples` can be chosen only while `member().partner != null`;
    - a blank reason sets `reasonError` and sends nothing;
    - a giver's `submit` sets `confirming` and sends nothing, and `confirm` sends `FreeWorkoutBody(kind, reason, expected_member_version = version)`, plus `expires_on` when set;
    - success shows `K.FEEDBACK_FREE_GIVEN`, emits `MemberChanges`, and closes;
    - `COUPLE_REQUIRED` keeps the window with the error and calls `onConflict`. When the reloaded member has no partner, `kind` falls back to `personal` (Review Focus 5);
    - `VERSION_CONFLICT` follows `ConfirmedWrite`;
    - an asker's `submit` sends `FreeWorkoutRequestBody(kind, reason)` with no confirmation and shows `K.FEEDBACK_REQUEST_SENT`;
    - a dropped connection, then another press, reuses the key.
  - **`FreeWorkoutDialogTest`:** the confirmation step shows `K.FREE_CONFIRM_BODY` naming the member, or `K.FREE_CONFIRM_BODY_COUPLES` naming both.
  - **`AppointmentDetailViewModelTest`:**
    - acting as trainer on a package-funded trainer session, `askNoChargeOffered` is true. With `askNoCharge` on, `confirmCancel` sends `return_credit = false` and `no_charge_request = CancelBodyNoChargeRequest(reason)`, and shows `K.FEEDBACK_CANCELLED_REQUESTED`;
    - turning it on after a dropped connection makes a new key;
    - off sends exactly what it sends today;
    - a manager, a consultant meeting, an override-funded session and a receptionist each give `askNoChargeOffered = false`.
  - **`AppointmentDetailScreenTest`:** `cancel-ask-no-charge` shows only when offered.
- [ ] **Step 2:** Run the new tests through `bash scripts/android-gate.sh` (or the Gradle unit test task it calls). Expected: FAIL.
- [ ] **Step 3:** Implement. `FreeWorkoutDialog` reuses `ExpiryField`, `ChoiceChip` and `OmniDialog`.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: all ok.
- [ ] **Step 5:** Commit `feat(android): free workout give or ask, no-charge cancel request`.

### Task 8: Docs, gate and handoff

**Files:**
- `docs/pilot/DATA_MODEL_AND_API.md`: §5, the new `GET B/credit-requests/{id}` route and `requested_role`;
- `docs/API.md`;
- `docs/FRONTEND_PLAN.md`: the Requests section on Home and on the desktop sidebar, the member-page free workout, the cancel ask;
- `docs/STAFF_MEMBER_FLOWS.md` (if it describes cancels or requests);
- `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`;
- `docs/DECISIONS.md`: a "Plan 34 rulings" note with the rulings below; D327 marked "Built in plan 34"; the plan 32 deferred finding marked fixed.

- [ ] **Step 1:** Write the docs. The WORKLOG entry lists the new Hebrew.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0. Record the counts.
- [ ] **Step 3:** Commit, push the branch, and open the PR. The body includes:
  - the Hebrew table from Task 3, marked for the user's later review (D319);
  - the existing notice text "בקשה מ{name}" in `credit_request_*` (`messages.ts:735`, `:748`), flagged as a D319 prefix-letter follow-up and not changed here;
  - the rulings.
  Arm auto-merge (`gh pr merge --auto --merge`). The Hebrew review doesn't block (D319).

**Plan 34 rulings (where the decisions are silent):**
1. A single-request read, `GET B/credit-requests/{id}`, is added so a notice can open a request that was decided since, or show "not available" for one in another branch or hidden from the acting role. The list alone holds only one state and at most 100 rows. (Cost if wrong: one extra route to maintain.)
2. `CreditRequest.requested_role` is added, so Withdraw shows only in the role the request was filed in, the only role the server accepts (D314). (Cost if wrong: one additive response field.)
3. A read-only grant (`can_write = false`) gets `FORBIDDEN` on withdraw, not `REQUEST_CLOSED` (plan 32 deferred finding). The check is `app.actor_can`, as `branch-info/save.ts` does. A read-only decider never sees the row, because `app.actor_can` in the select policy already requires `can_write`: their list is empty and their GET, approve and reject are `NOT_FOUND` (revised after the Task 2 RED run; the client tests of Tasks 4 and 6 expect an empty list, not read-only rows). (Cost if wrong: an error code only.)
4. On Windows, Requests is its own sidebar section, shown by permission. The desk is Home only for receptionists and managers, by role literal, until plan 36. On Android it is a section on Home. (Cost if wrong: the list moves onto the desk in plan 36.)
5. Open requests are listed oldest first, so the longest-waiting one is on top. Recent decisions (approved and rejected, at most 20) follow, read-only. Withdrawn requests aren't listed. (Cost if wrong: a reorder, or a section dropped later.)
6. A request's age is counted in whole Asia/Jerusalem calendar days: today, yesterday, or {n} days. (Cost if wrong: copy and one helper.)
7. Approving a free workout for a member who has become inactive still grants it. A free workout is a package, not a booking (D098 blocks bookings), and `applyFreeWorkout` has no active check. (Cost if wrong: a server check plus a test.)
8. The cancel's required reason is also the no-charge request's reason, as the series stop already does (plan 32 ruling). The "ask to return" switch is off by default. (Cost if wrong: a second reason field, or a flipped default.)
9. Giving a free workout goes through a form and then a confirmation window. Asking for one is sent from the form without a second window, since it changes no balance until someone approves. (Cost if wrong: an extra confirmation window later.)
10. Both free-workout actions show for inactive members and members without a trainer (D308). Couples shows only while the member has a live partner. (Cost if wrong: a client gate.)
11. The Windows badge and the Android count include only the open requests the acting role may decide, so the requester's own rows aren't counted. (Cost if wrong: a counting rule.)
12. On Android, a push about a credit request opens the request screen directly, as an appointment push opens the appointment. The inbox detail keeps its "open request" button. (Cost if wrong: one routing branch.)
