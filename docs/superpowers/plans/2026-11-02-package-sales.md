# Price list, sales, free workouts and purchase history Implementation Plan (plan 31)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a per-branch package price list, personal and couples sales recorded at list price, free workouts given directly by the manager family, each member's purchase history, and monthly branch totals.

**Architecture:** `app.package_prices` holds the live list; a sale copies the price into an immutable `app.package_sales` row, and the `workout_packages` rows it credits point back to it through `sale_id`. History and totals are read only from `package_sales`, so later list changes never alter them. A personal or couples package is now created from a `price_id`; counselling packages keep today's count-only body. The API checks permissions through `can()`; RLS through `app.actor_can()`; the operator edits prices through two owner functions that write their own audit rows.

**Tech Stack:** TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod, Next.js/Hono API host, SQL migrations on Supabase PostgreSQL, Vitest (projects `domain`, `db`, `api`), Kotlin (Android), Electron + React DOM (desktop).

**Spec:** `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §1, §3 (rows `price_list.*`, `packages.sell*`, `credits.grant_free_workout`, `history.*`, `reports.branch_totals`) and §6. Decisions D294, D295, D300, D302, D303, and D308-D310 (added in Task 1, the user's answers of 2026-11-02).

## Global Constraints

- Prices are integer agorot (`bigint`, `> 0` in the list). Landmark TLV's list (D294), in agorot: personal 1×L1 20000, 1×L2 25000, 6×L1 108000, 12×L2 210000, 12×L3 222000, 24×L2 408000, 24×L3 432000, 48×L1 744000, 48×L2 768000, 48×L3 840000; couples 1×L1 30000, 6×L1 162000, 12×L1 288000, 24×L1 552000, 48×L1 1032000.
- Sizes are exactly 1, 6, 12, 24, 48; levels 1-9; kinds `personal`, `couples`. Counselling is never in the price list and never creates a sale.
- `price_list.edit` is chain admin only (D310); the operator edits through `app.operator_set_price` / `app.operator_retire_price`. The branch manager only reads.
- A couples price is per couple: one sale, one `package_sales` row with `couple_id`, two `workout_packages` rows (one per partner, `size` workouts each) sharing `couple_purchase_id` and `sale_id` (D300).
- A free workout: `source 'free_workout'`, size 1, `level` null, `price_minor` 0, `reason` required, optional `expires_on` (D309), no trainer needed (D308); couples gives each partner one couples workout.
- `sold_on` is the Asia/Jerusalem local date of the sale (the route's `today`); monthly totals group by it.
- NIS fields (`price_minor`, `total_minor`) appear only for `history.read_amounts`; trainers read their current trainees' history without them; members never read it.
- Migrations: `supabase/migrations/20261102000100_*.sql` onward, one number per task.
- New error codes go into `packages/booking-domain/src/errors.ts` and `packages/strings/src/errors.ts` (en + he); regenerate Kotlin strings and models (`strings:kotlin`, `openapi:generate`, `openapi:kotlin`).
- After `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Android and desktop keep building and passing their tests after every task. Synthetic data only.

## Review Focus

1. **A couples sale** is counted once in the branch's monthly totals and once in each partner's history totals, and lists the partner on each side. Test: Task 6, step 1.
2. **A trainer reading a trainee's purchases** gets no `price_minor` or `total_minor` key anywhere in the raw JSON; a trainer reading a non-trainee gets `FORBIDDEN`. Test: Task 6, step 1.
3. **A price changed or retired after a sale** leaves the sale's `price_minor`, its history row and the month's NIS total unchanged. Test: Task 4, step 1.
4. **Selling from a stale list** (the entry was retired, or changed, between the client's read and the sale) answers `PRICE_RETIRED` for a retired entry and writes nothing; a changed price sells at the current list price, never a client-supplied one (the body has no price field). Test: Task 4, step 1.
5. **Month edges in Asia/Jerusalem**: sales with `sold_on` 2026-10-31 and 2026-11-01 land in October and November, and a requested month with no sales still appears with zeros. Test: Task 6, step 1.

---

### Task 1: Decisions and the `price_list.edit` change

**Files:**
- Modify: `docs/DECISIONS.md` (append D308-D310), `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` (§3 row `price_list.edit`: chain only, operator via functions; §6 rulings), `docs/PERMISSIONS.md`
- Modify: `packages/booking-domain/src/roles.ts:71` (`price_list.edit` → `[X]`)
- Create: `supabase/migrations/20261102000100_price_list_edit.sql`
- Test: `packages/booking-domain/test/roles.test.ts`, `tests/integration/db/roles-permissions.test.ts` (drift test, unchanged; must stay green)

**Interfaces:**
- Produces: `can('manager','price_list.edit') === false`, `can('chain_admin','price_list.edit') === true`; `app.role_permissions` without `('manager','price_list.edit')`.

- [ ] **Step 1: Record the decisions.** Append to `docs/DECISIONS.md`, source "Explicit user answer, 2026-11-02":
  - D308 Free workout without a trainer: allowed; no trainer is assigned; booking still needs one (revises nothing; fills a D303 gap).
  - D309 Free workout expiry: the giver may set an optional expiry date, as on a sale; none means no expiry; a couples free workout gives both partners the same date.
  - D310 Who edits the price list: the chain admin and the operator (the platform owner) add, change and retire entries; the branch manager reads only. Revises D294's "branch manager edits".
- [ ] **Step 2: Failing test.** In `roles.test.ts` the matrix row becomes `price_list.edit` → `['chain_admin']`.
- [ ] **Step 3: Run** `npx -y pnpm@12.4.1 exec vitest run --project domain packages/booking-domain/test/roles.test.ts` → FAIL on that row.
- [ ] **Step 4: Change `roles.ts`** and write the migration: `DELETE FROM app.role_permissions WHERE role = 'manager' AND permission = 'price_list.edit';`.
- [ ] **Step 5: Run** the domain test (PASS), `db:reset`, then `vitest run --project db tests/integration/db/roles-permissions.test.ts` (PASS, drift equal).
- [ ] **Step 6: Commit** `feat(roles): price list edits are chain admin and operator only (D310)` with the docs and manifest.

### Task 2: `package_prices`, defaults and the operator functions

**Files:**
- Create: `supabase/migrations/20261102000200_package_prices.sql`
- Modify: `tests/integration/db/support/fixtures.ts:20` (`seedBranch`)
- Test: `tests/integration/db/package-prices.test.ts`

**Interfaces:**
- Produces:
  - Table `app.package_prices(id uuid PK, organization_id, branch_id, kind text CHECK IN ('personal','couples'), size smallint CHECK IN (1,6,12,24,48), level smallint CHECK (level BETWEEN 1 AND 9), price_minor bigint CHECK (price_minor > 0), retired_at timestamptz, created_at, updated_at, version int)`, composite FK `(organization_id, branch_id)` to `branches`, `UNIQUE (organization_id, id)` for later composite FKs, unique live index `package_prices_live_key ON (branch_id, kind, size, level) WHERE retired_at IS NULL`, `app.touch_version()` trigger, a guard trigger refusing changes to `kind/size/level/branch_id` and un-retiring.
  - RLS (forced): select `actor_can('price_list.read') OR actor_can('packages.sell')`; insert/update `actor_can('price_list.edit')`; no delete.
  - `app.seed_default_prices(p_branch uuid) RETURNS integer` (owner only, revoked from `app_api`): inserts the 15 Landmark rows when the branch has no rows at all, returns rows inserted. The migration calls it for every existing branch.
  - `app.operator_set_price(p_branch uuid, p_kind text, p_size smallint, p_level smallint, p_price_minor bigint, p_reason text) RETURNS uuid` and `app.operator_retire_price(p_price_id uuid, p_reason text) RETURNS void`: SECURITY DEFINER, `EXECUTE` granted only to `app_operator`, refuse unless `app.actor_is_operator()`; set changes the live row's price (or inserts it), retire sets `retired_at`; each writes one `audit_log` row (`subject_kind 'price'`, actions `price.create`/`price.update`/`price.retire`, `actor_role 'operator'`, `actor_operator_id = app.ctx_operator()`, before/after, reason required).
  - `seedBranch(opts?: { prices?: boolean }): Promise<Branch>`: calls `app.seed_default_prices` unless `prices === false`.

- [ ] **Step 1: Failing tests** in `package-prices.test.ts`:
  - `seeded defaults`: a fresh `seedBranch()` has exactly the 15 rows with the agorot values above; a second `seed_default_prices` call returns 0.
  - `empty opt-out`: `seedBranch({ prices: false })` has 0 rows.
  - `one live entry per combination`: inserting a second live personal 12×L2 fails (unique); after retiring the first, it succeeds.
  - `size/level/kind checks`: size 5, level 0, kind `counselling`, price 0 are refused.
  - `who writes`: as `chain_admin` (write grant) insert and update succeed; as `manager`, `vice_manager`, `consultant` and `receptionist` they fail under RLS.
  - `who reads`: `receptionist` and `manager` see the 15 rows; `trainer` sees none.
  - `operator`: `operatorActor()` calls `operator_set_price` (update and insert paths) and `operator_retire_price`; each leaves one audit row with `actor_role 'operator'`; `app_api` cannot execute either function.
  - `immutable identity`: updating `size` or clearing `retired_at` is refused.
- [ ] **Step 2: Run** `vitest run --project db tests/integration/db/package-prices.test.ts` → FAIL (no table).
- [ ] **Step 3: Write the migration and change `seedBranch`.**
- [ ] **Step 4: Run** `db:reset`, the new file (PASS), then the full db suite (PASS; the RLS inventory tests may need the new table added to their forced-RLS list).
- [ ] **Step 5: Commit** `feat(db): branch package price list with defaults and operator edits`.

### Task 3: `package_sales` and `workout_packages.sale_id`

**Files:**
- Create: `supabase/migrations/20261102000300_package_sales.sql`
- Test: `tests/integration/db/package-sales.test.ts`

**Interfaces:**
- Consumes: `app.package_prices` (Task 2).
- Produces:
  - Table `app.package_sales(id uuid PK, organization_id, branch_id, source text CHECK IN ('sale','import','free_workout'), kind text CHECK IN ('personal','couples'), size smallint CHECK IN (1,6,12,24,48), level smallint NULL CHECK (level BETWEEN 1 AND 9), price_minor bigint NOT NULL CHECK (price_minor >= 0), price_id uuid NULL, sold_on date NOT NULL, member_id uuid NOT NULL, couple_id uuid NULL, sold_by_staff_id uuid NULL, reason text NULL, import_row_id uuid NULL, created_at)`, composite FKs to branches, `member_records`, `couples`, `staff_members`, `package_prices`, `import_rows`.
  - Row checks: `sale` ⇒ `price_id`, `level`, `sold_by_staff_id` not null and `price_minor > 0`; `free_workout` ⇒ `size = 1`, `level IS NULL`, `price_minor = 0`, `price_id IS NULL`, `reason` not blank, `sold_by_staff_id` not null; `import` ⇒ `import_row_id` not null, `price_id IS NULL`, `level` not null; `(kind = 'couples') = (couple_id IS NOT NULL)`.
  - Immutable: `package_sales_immutable` BEFORE UPDATE OR DELETE → `app.deny_change()`.
  - `workout_packages.sale_id uuid NULL` with composite FK `(organization_id, sale_id)`; a deferred constraint trigger `check_sale_packages` on both tables: a sale has exactly one package (personal: `member_id` = the sale's, `count = size`, kind personal) or exactly two (couples: the couple's two members, `count = size` each, same `couple_purchase_id`, same `expires_on`).
  - RLS (forced): select `actor_can('history.read_counts')`; insert `source='sale' AND actor_can('packages.sell')` or `source='free_workout' AND actor_can('credits.grant_free_workout')` or `source='import' AND actor_is_operator()`; staff inserts need `sold_by_staff_id = app.actor_staff_id()`.

- [ ] **Step 1: Failing tests** in `package-sales.test.ts`: each source's row checks (one valid, one invalid per rule); update and delete refused for every role, owner included; a personal sale with no package, or two, fails at commit; a couples sale whose two packages differ in count or expiry fails at commit; a trainer can't insert; a consultant can insert `sale` but not `free_workout`; a vice manager can insert both; a trainer can select (coarse; the API narrows to own trainees).
- [ ] **Step 2: Run** the file → FAIL.
- [ ] **Step 3: Write the migration.**
- [ ] **Step 4: Run** `db:reset`, the file, then the full db suite → PASS.
- [ ] **Step 5: Commit** `feat(db): immutable package sales linked to the packages they credit`.

### Task 4: Price list API and selling from the list

**Files:**
- Create: `apps/api/src/sales/prices.ts`, `apps/api/src/sales/sales.ts`, `apps/api/src/routes/price-list.ts` (pattern: `routes/staff-admin.ts`)
- Modify: `apps/api/src/app.ts` (register), `apps/api/src/members/packages.ts:153-335` (`createPackage`, `createCouplesPackage`), `packages/api-contract/src/members.ts:177-190`, new `packages/api-contract/src/prices.ts`, `packages/api-contract/src/openapi/manifest.ts`, `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts`; regenerate `openapi.json`, Kotlin models and strings
- Test: `apps/api/test/price-list.test.ts`, `apps/api/test/member-packages.test.ts` (update `create` and `couples packages`)

**Interfaces:**
- Consumes: Tasks 2-3 tables.
- Produces:
  - `PriceEntry = { price_id, kind: 'personal'|'couples', size, level, price_minor, version }`.
  - `GET /branches/{b}/price-list` → `{ prices: PriceEntry[] }`, live only, ordered kind, size, level (`price_list.read`).
  - `POST /branches/{b}/price-list` `{kind,size,level,price_minor,reason}` → 201 `PriceEntry`; `PATCH /branches/{b}/price-list/{id}` `{price_minor,reason,expected_version}` → `PriceEntry` (same price: no-op, no version bump); `POST /branches/{b}/price-list/{id}/retire` `{reason,expected_version}` → `PriceEntry` (already retired: `PRICE_RETIRED`). All three `price_list.edit`, idempotency key, audited `price.create/update/retire`.
  - New errors: `PRICE_TAKEN` (409, a live entry already has that kind, size and level), `PRICE_RETIRED` (409).
  - `CreatePackageBody` gains `price_id: z.guid().optional()`; `count` becomes optional. Server rules: personal/couples need `price_id` and refuse `count` and `price_per_workout_minor` (`PACKAGE_INVALID`); counselling needs `count` and refuses `price_id` (`PACKAGE_INVALID`); a `kind` that disagrees with the entry's kind is `PACKAGE_INVALID`; an id not live in this branch is `PACKAGE_INVALID`, a retired one `PRICE_RETIRED`. The entry is read `FOR SHARE`. The sale row is written (`source 'sale'`, `price_minor` copied, `sold_on = today`, `sold_by_staff_id`), the package(s) get `count = size`, `sale_id`, `price_per_workout_minor` null.
  - `insertSale(tx, s: { org, branch, source, kind, size, level, priceMinor, priceId, soldOn, memberId, coupleId, staffId, reason }): Promise<string>` exported from `apps/api/src/sales/sales.ts` for Tasks 5 and plan 33.

- [ ] **Step 1: Failing tests.**
  - `price-list.test.ts`: list for a receptionist returns the 15 defaults; a trainer gets `FORBIDDEN`; chain admin creates 6×L2 personal (201), creating it again is `PRICE_TAKEN`; manager and vice manager editing are `FORBIDDEN`; PATCH with a stale version is `VERSION_CONFLICT`; retire then PATCH is `PRICE_RETIRED`; each write leaves one audit row.
  - `member-packages.test.ts` `create`: a consultant sells personal 12×L2 → package `count` 12, a sale with `price_minor` 210000 and `sold_on` = the test clock's local date; then chain admin changes that entry to 230000 and the sale still reads 210000 (Review Focus 3); `count` with a `price_id`, or no `price_id` for personal, is `PACKAGE_INVALID`; a retired entry is `PRICE_RETIRED` with no package, sale or ledger row written (Review Focus 4); counselling with `count` still works and writes no sale.
  - `couples packages`: one couples 6×L1 sale creates one sale row (162000, `couple_id` set) and two packages of 6 with the same `sale_id`.
- [ ] **Step 2: Run** `vitest run --project api apps/api/test/price-list.test.ts apps/api/test/member-packages.test.ts` → FAIL.
- [ ] **Step 3: Implement** the contract, errors and strings, the handlers and routes; regenerate `openapi:generate`, `openapi:kotlin`, `strings:kotlin`. Existing API tests that sell personal or couples packages with `count` move to `price_id` (use the seeded defaults).
- [ ] **Step 4: Run** the two files, the full api suite, typecheck, `openapi:check`, desktop tests, and `bash scripts/android-gate.sh` → PASS (clients still send `count`; they compile because `count` is optional and are fixed in Tasks 7-8).
- [ ] **Step 5: Commit** `feat(api): branch price list and package sales at list price`.

### Task 5: Free workouts

**Files:**
- Create: `apps/api/src/sales/free-workout.ts`
- Modify: `apps/api/src/routes/members.ts` (route), `packages/api-contract/src/members.ts`, `manifest.ts`; regenerate
- Test: `apps/api/test/free-workouts.test.ts`

**Interfaces:**
- Consumes: `insertSale` (Task 4), the couples partner lookup in `createCouplesPackage`.
- Produces: `POST /branches/{b}/members/{id}/free-workouts` `FreeWorkoutBody = { kind: 'personal'|'couples', reason: REASON, expires_on?: LOCAL_DATE, expected_member_version }` → `CreatePackageResult` (personal `{package, member}`, couples `{packages:[a,b], member}`); `credits.grant_free_workout`; idempotency key; audit `package.free_workout`. `grantFreeWorkout(tx, actor, memberId, body, operationId, today)` exported for plan 32's approvals.

- [ ] **Step 1: Failing tests** in `free-workouts.test.ts`: a vice manager gives a personal free workout to a member with no trainer → 1 workout, no trainer assignment row (D308), a sale with `price_minor` 0, `level` null, the reason and the giver; with `expires_on` the package carries it, a past date is `PACKAGE_INVALID` (D309); couples gives each partner one couples workout and writes one sale; a consultant or trainer is `FORBIDDEN`; missing reason is `INVALID_REQUEST`; stale `expected_member_version` is `VERSION_CONFLICT`; replaying the same idempotency key returns the first result and writes no second sale; couples for an unlinked member answers the same error as a couples sale does today.
- [ ] **Step 2: Run** the file → FAIL.
- [ ] **Step 3: Implement**; the grant bumps the member version but does not change `workout_history_state`. Regenerate OpenAPI and Kotlin models.
- [ ] **Step 4: Run** the file, full api suite, typecheck, `openapi:check` → PASS.
- [ ] **Step 5: Commit** `feat(api): free workouts given by the manager family (D303, D308, D309)`.

### Task 6: Purchase history and monthly totals

**Files:**
- Create: `apps/api/src/sales/history.ts`, `apps/api/src/routes/reports.ts`
- Modify: `apps/api/src/routes/members.ts`, `apps/api/src/app.ts`, `packages/api-contract/src/sales.ts` (new), `manifest.ts`; regenerate
- Test: `apps/api/test/purchase-history.test.ts`

**Interfaces:**
- Consumes: `package_sales`, `workout_packages.sale_id`; the trainer rule in `assertMayRead` (`apps/api/src/members/packages.ts:441`).
- Produces:
  - `GET /branches/{b}/members/{id}/purchases` → `{ sales: PurchaseRow[], totals: PurchaseTotals }`, newest `sold_on, created_at` first, unpaginated. A sale belongs to the member when one of its packages does. `PurchaseRow = { sale_id, source, kind, size, level: number|null, price_minor?, sold_on, sold_by: {staff_id, display_name}|null, reason: string|null, partner: {member_id, display_name}|null }`. `PurchaseTotals = { personal: {packages, workouts, total_minor?}, couples: {packages, workouts, total_minor?}, free_workouts: {personal, couples} }`; `packages`/`workouts`/`total_minor` count `sale` and `import`, `free_workouts` counts `free_workout`. Readers: `history.read_counts`, a trainer only for a current trainee; `price_minor`/`total_minor` keys are absent without `history.read_amounts`; members `FORBIDDEN`.
  - `GET /branches/{b}/reports/monthly?from=YYYY-MM&to=YYYY-MM` (`reports.branch_totals`) → `{ months: { month: 'YYYY-MM', personal: {packages, total_minor}, couples: {packages, total_minor}, free_workouts: {personal, couples} }[] }`, every month from `from` to `to` inclusive, zeros included; `to < from` or more than 24 months is `INVALID_REQUEST`. A couples sale counts once.

- [ ] **Step 1: Failing tests** in `purchase-history.test.ts` (seed sales through the API or `insertSale` with explicit `sold_on`):
  - a consultant sees each row with `price_minor` and totals with `total_minor`;
  - a trainer on a current trainee: walk the raw JSON and assert no key `price_minor` or `total_minor` exists; on a non-trainee `FORBIDDEN`; a member `FORBIDDEN` (Review Focus 2);
  - a couples 6×L1 sale appears in both partners' histories with the other as `partner`, adds 1 package, 6 workouts and 162000 to each partner's couples totals, and counts once in the month (Review Focus 1);
  - free workouts list giver, date and reason and count only under `free_workouts`;
  - monthly: sales on 2026-10-31 and 2026-11-01 land in `2026-10` and `2026-11`; `from=2026-09&to=2026-11` returns three months with September zeros; `from=2026-11&to=2026-10` and a 25-month span are `INVALID_REQUEST`; a receptionist is `FORBIDDEN` (Review Focus 5).
- [ ] **Step 2: Run** the file → FAIL.
- [ ] **Step 3: Implement**; one SQL aggregate per endpoint, months from `generate_series` on dates.
- [ ] **Step 4: Run** the file, full api suite, typecheck, `openapi:check` → PASS.
- [ ] **Step 5: Commit** `feat(api): member purchase history and monthly branch totals (D295)`.

### Task 7: Windows app sells from the price list

**Files:**
- Modify: `apps/desktop/src/renderer/members/AddPackageDialog.tsx:104-111` and its data hook, `packages/api-client` (price-list call), `packages/strings/src/*` (labels)
- Test: `apps/desktop/test/**/AddPackageDialog.test.tsx` (existing or new)

**Interfaces:**
- Consumes: `GET .../price-list`, `CreatePackageBody.price_id` (Task 4).
- Produces: for personal and couples, the dialog replaces the count and price inputs with one select of live entries labelled "{size} workouts · level {level} · ₪{price}" (Hebrew default), sending `price_id`; counselling keeps count. Free workouts, history and the report screens are plan 35.

- [ ] **Step 1: Failing test:** choosing kind personal shows the price select fed by a mocked price list and submits `{ price_id, expected_member_version }` with no `count`; counselling still submits `count`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 test:desktop` → FAIL.
- [ ] **Step 3: Implement**; add the strings (en + he) and regenerate Kotlin strings.
- [ ] **Step 4: Run** desktop tests and typecheck → PASS.
- [ ] **Step 5: Commit** `feat(desktop): sell personal and couples packages from the price list`.

### Task 8: Android sells from the price list

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/AddPackageModel.kt:150-160`, its screen composable, the members API client for `GET price-list`
- Test: the existing `AddPackageModel` unit test (or new `AddPackageModelTest.kt`)

**Interfaces:**
- Consumes: generated `PriceEntry`, `CreatePackageBody.price_id` (Task 4); the strings from Task 7.
- Produces: same behaviour as Task 7 on Android.

- [ ] **Step 1: Failing test:** the model loads the price list, a personal submission builds `CreatePackageBody(price_id = …, count = null, price_per_workout_minor = null)`; counselling builds `count = n`.
- [ ] **Step 2: Run** `bash scripts/android-gate.sh` → FAIL in that test.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bash scripts/android-gate.sh` → "tests ok", drift, models, strings ok.
- [ ] **Step 5: Commit** `feat(android): sell personal and couples packages from the price list`.

### Task 9: Docs, gate and handoff

**Files:**
- Modify: `docs/pilot/DATA_MODEL_AND_API.md` (new §2.2b tables, §5.6b endpoints, §6 error rows `PRICE_TAKEN`, `PRICE_RETIRED`), `docs/API.md`, `docs/DATABASE.md`, `docs/STATUS.md`, `docs/WORKLOG.md`, the DECISIONS "Plan 31 rulings" bullet, `FILE_MANIFEST.json`

- [ ] **Step 1: Write the docs**, including the operator runbook lines for `operator_set_price` / `operator_retire_price` and the rulings: `GET purchases` is unpaginated; the free workout leaves `workout_history_state` alone; legacy packages without a sale don't appear in purchase history; monthly reports span at most 24 months.
- [ ] **Step 2: Run the full gate** after `db:reset`: `GATE_ANDROID=1 bash scripts/gate.sh` → every suite green; quote the counts in the WORKLOG entry.
- [ ] **Step 3: Commit** `docs: plan 31 price list, sales and purchase history`, then push and open the PR (stacked on #51 until it merges).
