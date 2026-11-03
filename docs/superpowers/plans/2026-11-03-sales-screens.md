# Purchase history, monthly totals and price list on both apps Implementation Plan (plan 35)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** on the Windows and Android staff apps:
- a Sales section shows monthly branch totals and the price list. The chain admin edits the price list there;
- the member page shows the member's purchase totals, with a button that opens the full purchase history.

**Architecture:** plan 31 built every server route this plan uses:
- `GET B/price-list`, `POST B/price-list`, `PATCH B/price-list/{id}` and `POST B/price-list/{id}/retire`;
- `GET B/members/{id}/purchases`;
- `GET B/reports/monthly?from&to`.

The contract and the generated Kotlin models are already current, so this plan adds no server or contract change. Every gate is a pure function of the acting role's `role_permissions` from `/me`. The gates, month arithmetic and money helpers live in `@omni/client-core/sales`, and Android ports them case for case in `sales/SalesRules.kt`. Writes go through the existing one-intent-one-key paths (desktop `useSubmit`, Android `ConfirmedWrite`).

**Tech Stack:**
- TypeScript, pnpm (`npx -y pnpm@12.4.1`), Zod;
- Electron + React DOM (desktop, its own vitest suite);
- Kotlin + Compose (Android, `scripts/android-gate.sh`);
- Vitest (`packages/client-core`, `packages/api-client`).

**Spec:** `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §3 (permission matrix) and §6. Decisions:
- D278 (centred windows), D294, D295, D300, D302, D310, D319 and D325;
- D328-D331, the user's answers of 2026-11-03, which Task 1 records:

| D328 | One Sales section | Explicit user answer, 2026-11-03 (recommended option) | Monthly totals and the price list share one Sales section, shown by permission. On Windows it is a sidebar section; on Android it is a card on Home. It has two tabs, Monthly totals and Price list, and each tab shows only to a role that may see it. |
| D329 | Purchase totals on the member page | Explicit user answer, 2026-11-03 (recommended option) | The member page shows the member's purchase totals: packages, workouts and NIS, personal and couples apart, plus free workouts. A "Purchase history" button opens the full list, newest first. On Windows the list opens in a centred window; on Android it is its own screen. |
| D330 | Monthly totals range | Explicit user answer, 2026-11-03 (recommended option) | Monthly totals open on the last 12 months, newest first, with a total row. A from/to month picker changes the range, up to 24 months (the server's limit). |
| D331 | Price edits are confirmed | Explicit user answer, 2026-11-03 (recommended option) | The chain admin adds, changes and retires price-list entries through centred windows (D278). Each takes a required reason, and a confirmation step shows the change (old → new price, the new entry, or the entry removed) before anything is sent. |

## Global Constraints

- **Permissions** (`packages/booking-domain/src/roles.ts:70-75`; don't change the matrix). "The manager family" is manager, vice manager, fitness manager, area manager and chain admin.
  - `price_list.read`: consultant, receptionist and the manager family.
  - `price_list.edit`: the chain admin only (D310).
  - `history.read_amounts`: consultant, receptionist and the manager family.
  - `history.read_counts`: trainer, consultant, receptionist and the manager family.
  - `reports.branch_totals`: the manager family.

  The clients read only the acting role's `role_permissions` entry in `/me`, never a union and never a role literal. A missing list means no permission.
- **Sales section:** it shows when the role holds `reports.branch_totals` or `price_list.read`.
  - The Monthly totals tab needs `reports.branch_totals`. The Price list tab needs `price_list.read` or `price_list.edit`.
  - The section opens on the first tab the role may see.
  - Windows: section key `sales`, placed after `members` in `SECTIONS`, labelled `sales.title`.
  - Android: a Home card (tag `home-sales`) that opens route `sales`.
- **Monthly totals:**
  - Opening range: `to` is the current Asia/Jerusalem month, and `from` is `to` minus 11 months.
  - Two month steppers, From and To, each with back and forward buttons. The aria labels reuse `packages.monthBack` and `packages.monthFwd`.
  - A range with `from` after `to` shows `sales.rangeOrder`. A range longer than 24 months shows `sales.rangeTooLong`. Neither sends a request.
  - Months are listed newest first, and each month shows:
    - personal packages and personal NIS;
    - couples packages and couples NIS;
    - free workouts, as `personal + couples` added into one number.
  - The total row (desktop, at the bottom) and the total card (Android, at the top) add up the listed months.
- **Price list:**
  - Live entries are grouped personal first, then couples, sorted by size, then level.
  - A row reads `prices.item` and the price.
  - With `price_list.edit`:
    - each row has Change (`price-change`) and Remove (`price-retire`);
    - the list has Add entry (`price-add`);
    - each action opens a centred window: a form, then a confirmation step, then the send.
  - Every write body carries the required `reason`, trimmed, 1 to 500 characters. Change and retire carry `expected_version` = the version as last read.
  - Add takes the kind (personal or couples), the size (1, 6, 12, 24 or 48), the level (1-9) and the price. A combination already live is refused in the form with `prices.takenHint`.
- **Money:** amounts are integer agorot.
  - `parseNis` accepts digits with optional thousands commas, up to 2 decimals and an optional `₪`. It refuses anything ≤ 0 or above 1,000,000 ₪ (100,000,000 agorot), and the refusal text is `packages.priceInvalid`.
  - `formatNis` uses `Intl.NumberFormat` (desktop) or `NumberFormat.getCurrencyInstance` (Android) with currency ILS, locale `he-IL` or `en-IL`, 0-2 fraction digits.
- **Price write errors** (existing `errors.ts` texts):
  - `PRICE_TAKEN` (add): the window goes back to the form with the error, and the list reloads.
  - `PRICE_RETIRED` and `NOT_FOUND` (change, retire): the window shows the error, Confirm turns off, and the list reloads.
  - `VERSION_CONFLICT`: the list reloads.
    - If the entry is still live, the window takes the new version and the new current price. It stays on the confirmation step with the error and the updated old → new text. The next press sends the new version under a new key.
    - If the entry is gone, it is handled as `PRICE_RETIRED`.
  - Any other problem shows in the window, which stays open.
- **Purchases on the member page:** the section shows with `history.read_counts`. The amount column and the price lines show only when the reply carries `total_minor` or `price_minor`. The server leaves both out for a trainer, so the client never prints 0 or a blank amount.
  - `FORBIDDEN` (a trainer opening a non-trainee) renders nothing: no banner and no button.
  - Other failures show the failure text with a retry button.
  - The summary reloads after a successful sale or free-workout give on that page.
- **History rows**, newest first as the server sends them:
  - the date (`sold_on`, shown as a local date);
  - the item: `prices.item`, or `purchases.freeItem` for `source = free_workout`;
  - the price, when present;
  - who: `purchases.soldBy`, `purchases.imported` when `sold_by` is null, or `purchases.givenBy` plus `purchases.reason`;
  - `purchases.with` for a couples row.
- **Strings:** every new key is added in Task 2 to both `packages/strings/src/catalog.{en,he}.ts`. Task 2 then runs `npx -y pnpm@12.4.1 run strings:kotlin` and commits `Generated.kt`. Hebrew follows `.claude/rules/strings.md`. The new Hebrew is listed in the PR for the user's later review (D319), which doesn't block merging. No key is removed.
- **Commits:** after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`. Commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, or `Claude Sonnet 5.5` for a Sonnet worker. Synthetic data only.
- **Green between tasks:** `npx -y pnpm@12.4.1 run typecheck`, the desktop suite (`npx -y pnpm@12.4.1 --filter desktop test`) and `bash scripts/android-gate.sh` pass after each task.

## Review Focus

1. **A trainer opens a member who is not their trainee.** The purchases call answers `FORBIDDEN`, and the page shows no purchases section and no error. On the trainee's page, no NIS appears anywhere. Tests: Task 5 and Task 8.
2. **Two chain admins change the same price.** The loser gets `VERSION_CONFLICT`, and the window shows the winner's price as "old". Pressing Confirm again sends the new version under a new key. If the winner retired the entry instead, Confirm turns off. Tests: Task 4 and Task 7.
3. **Price typing:** `1,080` → 108000 agorot, `1080.5` → 108050, and `₪ 200` → 20000. `0`, `-5`, `abc`, `1.234` and `1000000.01` are refused, with no request sent. Test: Task 2 (`parseNis`), with one form case in Task 4 and Task 7.
4. **Month edges:**
   - the opening range at 2026-01-15 is 2025-02 to 2026-01;
   - `2026-11-30T22:30:00Z` is already December in Jerusalem;
   - a 25-month range is refused;
   - stepping back from January gives December of the previous year.
   Tests: Task 2, plus the request query in Task 3 and Task 6.
5. **Add over a dropped connection:** a second press sends the same body with the same Idempotency-Key, and exactly one entry results. Tests: Task 4 and Task 7.

---

### Task 1: Decisions and plan

**Files:** `docs/DECISIONS.md` (D328-D331 after D327, verbatim from the table above), `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §1 (the plan 35 row cites D328-D331), this plan, `FILE_MANIFEST.json`.

- [ ] **Step 1:** Insert the four rows and update §1.
- [ ] **Step 2:** Commit `docs: plan 35 sales screens and decisions D328-D331`.

### Task 2: Client methods, sales rules, bridge and strings

**Files:**
- Create: `packages/client-core/src/sales.ts`, `packages/client-core/test/sales.test.ts`
- Modify:
  - `packages/client-core/package.json` (export `./sales`);
  - `packages/api-client/src/client.ts` (five methods after `giveFreeWorkout`), `packages/api-client/test/client.test.ts`;
  - `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS` gains the five names);
  - `packages/strings/src/catalog.en.ts`, `catalog.he.ts`, and the regenerated `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`.

**Interfaces (produces):**
- API client:
  - `createPrice(branchId: string, b: CreatePriceBody, role: ActingRole, m?: Mutation): Promise<PriceEntry>`: `POST B/price-list`;
  - `updatePrice(branchId: string, priceId: string, b: UpdatePriceBody, role, m?): Promise<PriceEntry>`: `PATCH B/price-list/{id}`;
  - `retirePrice(branchId, priceId, b: RetirePriceBody, role, m?): Promise<PriceEntry>`: `POST B/price-list/{id}/retire`;
  - `purchases(branchId: string, memberId: string, role): Promise<PurchaseHistory>`;
  - `monthlyTotals(branchId: string, q: MonthlyQuery, role): Promise<MonthlyReport>`: query `from` and `to`.
- `@omni/client-core/sales`:
  - `type SalesPowers = { seesTotals; seesPrices; editsPrices; seesHistory; seesAmounts }` (booleans). They come from `reports.branch_totals`, `price_list.read || price_list.edit`, `price_list.edit`, `history.read_counts` and `history.read_amounts`;
  - `salesPowers(permissions: readonly string[] | undefined): SalesPowers` and `seesSales(p: SalesPowers): boolean` (`seesTotals || seesPrices`);
  - `currentMonth(now: Temporal.Instant): string` (Asia/Jerusalem `YYYY-MM`), `defaultRange(now): { from: string; to: string }`, `addMonths(ym: string, n: number): string`, `monthCount(from, to): number` (inclusive), and `rangeProblem(from, to): 'order' | 'tooLong' | null`;
  - `newestFirst(months: MonthTotals[]): MonthTotals[]` and `sumMonths(months: MonthTotals[]): { personal: MonthKindTotals; couples: MonthKindTotals; free: number }`;
  - `formatNis(minor: number, lang: 'he' | 'en'): string`, `parseNis(text: string): number | null` and `formatMonth(ym: string, lang): string` (month name and year, `Intl`);
  - `sortPrices(prices: PriceEntry[]): PriceEntry[]` and `isLive(prices: PriceEntry[], kind: string, size: number, level: number): boolean`.
- Strings (English → Hebrew):

| Key | English | Hebrew |
|---|---|---|
| `sales.title` | Sales | מכירות |
| `sales.tabTotals` | Monthly totals | סיכום חודשי |
| `sales.tabPrices` | Price list | מחירון |
| `sales.from` | From | מחודש |
| `sales.to` | To | עד חודש |
| `sales.month` | Month | חודש |
| `sales.total` | Total | סה״כ |
| `sales.kindPersonal` | Personal | אישי |
| `sales.kindCouples` | Couples | זוגי |
| `sales.personalPackages` | Personal packages | חבילות אישיות |
| `sales.personalAmount` | Personal (₪) | אישי (₪) |
| `sales.couplesPackages` | Couples packages | חבילות זוגיות |
| `sales.couplesAmount` | Couples (₪) | זוגי (₪) |
| `sales.freeWorkouts` | Free workouts | אימוני מתנה |
| `sales.rangeOrder` | The start month is after the end month. | חודש ההתחלה מאוחר מחודש הסיום. |
| `sales.rangeTooLong` | Up to 24 months. | עד 24 חודשים. |
| `prices.item` | {kind}, pack of {size}, level {level} | {kind}, חבילת {size}, רמה {level} |
| `prices.empty` | The price list is empty. | המחירון ריק. |
| `prices.add` | Add entry | הוספת פריט |
| `prices.change` | Change price | שינוי מחיר |
| `prices.retire` | Remove | הסרה |
| `prices.addTitle` | New price list entry | פריט חדש במחירון |
| `prices.changeTitle` | Change price | שינוי מחיר |
| `prices.retireTitle` | Remove from the price list | הסרה מהמחירון |
| `prices.kind` | Kind | סוג |
| `prices.size` | Package size | גודל חבילה |
| `prices.level` | Level | רמה |
| `prices.price` | Price (₪) | מחיר (₪) |
| `prices.reason` | Reason | סיבה |
| `prices.reasonRequired` | A reason is required. | צריך לכתוב סיבה. |
| `prices.takenHint` | Already on the list. | כבר קיים במחירון. |
| `prices.next` | Continue | המשך |
| `prices.back` | Back | חזרה |
| `prices.confirm` | Confirm | אישור |
| `prices.confirmAdd` | {item} will be added at {price}. | {item} יתווסף במחיר {price}. |
| `prices.confirmChange` | {item}: the price changes from {old} to {new}. Sales already made keep their price. | {item}: המחיר הקודם {old}, המחיר החדש {new}. מכירות קודמות שומרות על המחיר שלהן. |
| `prices.confirmRetire` | {item} will no longer be sold. Sales already made are kept. | {item} לא יימכר יותר. מכירות קודמות נשמרות. |
| `feedback.priceAdded` | Entry added | הפריט נוסף |
| `feedback.priceChanged` | Price changed | המחיר עודכן |
| `feedback.priceRetired` | Entry removed | הפריט הוסר |
| `purchases.title` | Purchases | רכישות |
| `purchases.open` | Purchase history | היסטוריית רכישות |
| `purchases.packages` | Packages | חבילות |
| `purchases.workouts` | Workouts | אימונים |
| `purchases.amount` | Amount (₪) | סכום (₪) |
| `purchases.freeCounts` | {personal} personal · {couples} couples | {personal} אישיים · {couples} זוגיים |
| `purchases.empty` | No purchases yet. | אין רכישות עדיין. |
| `purchases.freeItem` | Free workout, {kind} | אימון מתנה, {kind} |
| `purchases.soldBy` | Sold by {name} | נמכר על ידי {name} |
| `purchases.givenBy` | Given by {name} | ניתן על ידי {name} |
| `purchases.imported` | Imported from the previous system | יובא מהמערכת הקודמת |
| `purchases.reason` | Reason: {reason} | סיבה: {reason} |
| `purchases.with` | With {name} | יחד עם {name} |

- [ ] **Step 1: Write the failing tests:**
  - `sales.test.ts`:
    - `salesPowers` gives the manager family all five. A receptionist gets `seesPrices`, `seesHistory` and `seesAmounts`, but not `seesTotals` or `editsPrices`. A trainer gets only `seesHistory`. `undefined` gives all false. A chain admin gets `editsPrices`;
    - Review Focus 4, every line: `defaultRange` at `2026-01-15T10:00:00Z` → `{ from: '2025-02', to: '2026-01' }`; `currentMonth('2026-11-30T22:30:00Z')` → `'2026-12'`; `addMonths('2026-01', -1)` → `'2025-12'`; `rangeProblem('2024-11', '2026-11')` → `'tooLong'` (25 months); `rangeProblem('2025-01', '2026-12')` → `null` (24); `rangeProblem('2026-05', '2026-04')` → `'order'`;
    - Review Focus 3, every value: `parseNis('1,080')` → 108000, `'1080.5'` → 108050, `'₪ 200'` → 20000, `'1000000'` → 100000000; `'0'`, `'-5'`, `'abc'`, `'1.234'` and `'1000000.01'` → null;
    - `sumMonths` adds two months, and `free` is the personal plus couples sum. `newestFirst` reverses the server's order;
    - `sortPrices` puts personal before couples, then sorts by size, then level. `isLive` finds a live triple.
  - `client.test.ts`: the five methods send the right method, path, query and body, and a write sends `idempotency-key`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter @omni/client-core test` and the api-client test. Expected: FAIL (missing exports).
- [ ] **Step 3:** Implement. Add the strings, then run `npx -y pnpm@12.4.1 run strings:kotlin`.
- [ ] **Step 4:** Run the two suites, the strings tests, typecheck, the desktop suite and the android gate. Expected: all pass.
- [ ] **Step 5:** Commit `feat(clients): price, purchases and monthly client methods, sales rules, strings`.

### Task 3: Windows Sales section and monthly totals

**Files** (under `apps/desktop/src/renderer/`):
- Create: `sales/api.ts` (bridge wrappers for the Task 2 methods), `sales/SalesPage.tsx` (the tabs), `sales/MonthlyTotals.tsx`, `sales/MonthStepper.tsx`, `sales/sales.css`
- Modify: `app/routes.ts` (`SECTIONS` gains `sales` after `members`, `SECTION_LABEL.sales = 'sales.title'`, `sectionsFor` opts gain `sales?: boolean`), `app/App.tsx` (`salesPowers(actingPermissions)`, page choice, and a hidden section falls back to `calendar` as `requests` does), `app/Shell.tsx`, `app/Sidebar.tsx`
- Test: `apps/desktop/test/renderer/sales/monthly.test.tsx`, `test/renderer/app/routes.test.ts` (or wherever `sectionsFor` is tested)

**Interfaces:**
- Consumes: Task 2's `salesPowers`, `seesSales`, `defaultRange`, `addMonths`, `rangeProblem`, `newestFirst`, `sumMonths`, `formatNis`, `formatMonth` and `monthlyTotals`.
- Produces:
  - `SalesPage({ branchId, role, powers: SalesPowers })`;
  - `MonthStepper({ label, value: string, onChange(ym: string) })`;
  - `sales/api.ts` exports `priceList`, `createPrice`, `updatePrice`, `retirePrice` and `monthlyTotals` for Task 4.

- [ ] **Step 1: Write the failing tests:**
  - A manager sees `Sales` in the sidebar. A receptionist sees it through `price_list.read` alone. A trainer, who holds neither permission, doesn't see it.
  - A receptionist's Sales opens on Price list with no Monthly totals tab.
  - A manager's first request, under a faked `Date` at `2026-11-10T10:00:00Z` with only `Date` faked as in plan 34's `requests.test.tsx`, is `from=2025-12&to=2026-11`.
  - The rows are newest first. The total row adds the months. Free workouts show personal plus couples. Amounts use `formatNis`.
  - Stepping From forward past To shows `sales.rangeOrder` and makes no call. Stepping From back to 25 months shows `sales.rangeTooLong` and makes no call.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement. The table is plain markup in the style of `members/MemberList.tsx`; there is no table component. Follow `frontend-design` and the existing `requests.css` tokens.
- [ ] **Step 4:** Desktop suite and typecheck. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): Sales section with monthly totals (D328, D330)`.

### Task 4: Windows price list and its windows

**Files:**
- Create: `apps/desktop/src/renderer/sales/PriceListTab.tsx`, `sales/PriceWindow.tsx`
- Modify: `sales/SalesPage.tsx`
- Test: `apps/desktop/test/renderer/sales/prices.test.tsx`

**Interfaces:**
- Consumes: Task 2's `sortPrices`, `isLive`, `parseNis` and `formatNis`, and Task 3's `sales/api.ts`.
- Produces: `PriceWindow({ branchId, role, mode: 'add' | 'change' | 'retire', entry?: PriceEntry, prices: PriceEntry[], onStale: () => Promise<PriceEntry[]>, onDone(text: string), onClose })`. `onStale` reloads the list and returns it, so the window can find its entry again.

- [ ] **Step 1: Write the failing tests:**
  - A receptionist sees grouped, sorted rows and no `price-add`, `price-change` or `price-retire`. A chain admin sees all three.
  - Change:
    - the form refuses `abc` with `packages.priceInvalid` and a blank reason with `prices.reasonRequired`;
    - Continue shows `prices.confirmChange` with old and new prices;
    - Confirm sends `{ price_minor, reason, expected_version }` and announces `feedback.priceChanged`.
  - Review Focus 2:
    - `VERSION_CONFLICT`, then the reload returns the entry at version 2 with a new price. The window shows the error and the new old price, and the next press sends `expected_version: 2` under a new key;
    - if the reload no longer has the entry, Confirm turns off.
  - Retire:
    - `prices.confirmRetire`, and the body is `{ reason, expected_version }`;
    - `PRICE_RETIRED` turns Confirm off and reloads.
  - Add:
    - a live triple shows `prices.takenHint` and keeps Continue off;
    - Confirm sends `{ kind, size, level, price_minor, reason }`;
    - `PRICE_TAKEN` returns to the form with the error;
    - Review Focus 5: a dropped connection, then a second press, sends the same key and body.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement with `Dialog` (centred) and `useSubmit`. After a success the list reloads.
- [ ] **Step 4:** Desktop suite and typecheck. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): price list with add, change and remove windows (D331)`.

### Task 5: Windows purchases on the member page

**Files:**
- Create: `apps/desktop/src/renderer/members/PurchasesSummary.tsx`, `members/PurchaseHistoryDialog.tsx`, `members/usePurchases.ts`
- Modify: `members/api.ts` (`purchases` wrapper), `members/MemberPane.tsx` (the summary after the packages section, when `seesHistory`), and the success path in `members/MemberDialogs.tsx` that already reloads the member after a sale or free-workout give (it now also invalidates `['purchases', branchId, memberId]`)
- Test: `apps/desktop/test/renderer/members/purchases.test.tsx`

**Interfaces:**
- Consumes: Task 2's `purchases`, `salesPowers` and `formatNis`.
- Produces: `usePurchases(branchId, role, memberId, enabled)`, a react-query hook with key `['purchases', branchId, memberId]`.

- [ ] **Step 1: Write the failing tests:**
  - A consultant sees the totals table: personal and couples rows; packages, workouts and amount columns; and `purchases.freeCounts`.
  - `purchases.open` opens the centred window, which lists rows newest first:
    - a sale shows `prices.item`, the price and `purchases.soldBy`;
    - an import shows `purchases.imported`;
    - a free workout shows `purchases.freeItem`, `purchases.givenBy` and `purchases.reason`;
    - a couples row shows `purchases.with`.
  - Review Focus 1:
    - a trainer's reply without `total_minor` or `price_minor` shows no amount column, no `₪` and no `0`;
    - a `FORBIDDEN` reply renders no section, no button and no banner.
  - A role without `history.read_counts` makes no call. An empty history shows `purchases.empty`.
  - A successful free-workout give on the page re-reads the purchases.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Desktop suite and typecheck. Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): purchase totals and history on the member page (D329)`.

### Task 6: Android Sales screen and monthly totals

**Files** (app paths under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Create: `sales/SalesRules.kt` (port of `@omni/client-core/sales`, case for case), `sales/SalesScreen.kt` (tabs), `sales/MonthlyModel.kt`, `sales/MonthlyView.kt`
- Modify:
  - `api/Endpoints.kt`: five functions after `giveFreeWorkout`, using the generated `CreatePriceBody`, `UpdatePriceBody`, `RetirePriceBody`, `PriceEntry`, `PurchaseHistory` and `MonthlyReport`;
  - `appointments/ActingContext.kt`: `val sales: SalesPowers` from the same permission set;
  - `home/HomeScreen.kt`: card `home-sales` when `seesSales`;
  - `shell/Tabs.kt`: route `SALES = "sales"` in the Home stack, and `nav.openSales()`;
  - `shell/AppRoot.kt`.
- Test: `sales/SalesRulesTest.kt` (the Task 2 `sales.test.ts` cases, one for one, with the same instants and strings), `sales/MonthlyModelTest.kt`, `sales/SalesScreenTest.kt`, `home/HomeScreenTest.kt`, `api/MemberEndpointsTest.kt` (the five paths), `appointments/ActingContextTest.kt`

**Interfaces:**
- Produces:
  - `suspend fun ApiClient.createPrice(branchId: String, role: ActingRole, body: CreatePriceBody, m: Mutation): PriceEntry`, and the same shape for `updatePrice(…, id: String, body: UpdatePriceBody, m)` and `retirePrice(…, id, body: RetirePriceBody, m)`;
  - `purchases(branchId, role, memberId: String): PurchaseHistory` and `monthlyTotals(branchId, role, from: String, to: String): MonthlyReport`;
  - `data class SalesPowers(val seesTotals: Boolean, val seesPrices: Boolean, val editsPrices: Boolean, val seesHistory: Boolean, val seesAmounts: Boolean)` with `val sees: Boolean`;
  - `class MonthlyModel(api: ApiClient, acting: ActingContext, clock: () -> Instant)`:
    - `state: StateFlow<MonthlyState>`, where `MonthlyState(from: String, to: String, months: List<MonthTotals>, problem: RangeProblem?, loaded: Boolean, error: String?)`;
    - `suspend fun load()` and `fun stepFrom(n: Int)`, `fun stepTo(n: Int)`. A step reloads when the range is valid.

- [ ] **Step 1: Write the failing tests:**
  - `SalesRulesTest`: every Task 2 case.
  - `ActingContextTest`: a receptionist's `sales` matches Task 2. A missing `role_permissions` gives all false.
  - `MonthlyModelTest`:
    - at `2026-11-10T10:00:00Z`, the first call is `from=2025-12&to=2026-11`;
    - rows come newest first;
    - an invalid step sets `problem` and makes no call;
    - a failed reload keeps the rows and sets `error`.
  - `SalesScreenTest`: the total card comes first and adds the months. A receptionist sees only the Price list tab.
  - `HomeScreenTest`: a manager's Home shows `home-sales`, and a trainer's doesn't.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: FAIL (compile).
- [ ] **Step 3:** Implement. Month names use `DateTimeFormatter.ofPattern("LLLL yyyy", locale)`, and the Jerusalem zone uses `JerusalemTime.ZONE`.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: all ok.
- [ ] **Step 5:** Commit `feat(android): Sales screen with monthly totals (D328, D330)`.

### Task 7: Android price list and its windows

**Files:**
- Create: `sales/PriceListModel.kt`, `sales/PriceWindowModel.kt`, `sales/PriceViews.kt` (list, `OmniDialog` windows)
- Modify: `sales/SalesScreen.kt`
- Test: `sales/PriceListModelTest.kt`, `sales/PriceWindowModelTest.kt`, `sales/PriceViewsTest.kt`

**Interfaces:**
- Consumes: Task 6's endpoints and `SalesRules`.
- Produces: `enum class PriceMode { Add, Change, Retire }` and `class PriceWindowModel(api, acting, scope, mode, entry: () -> PriceEntry?, prices: () -> List<PriceEntry>, onStale: suspend () -> List<PriceEntry>, newKey: () -> String = ::newIdempotencyKey)`:
  - `state: StateFlow<PriceWindowState>`, where `PriceWindowState(kind: String = "personal", size: Int = 1, level: Int = 1, price: String, reason: String, priceError: Boolean, reasonError: Boolean, taken: Boolean, confirming: Boolean, busy: Boolean, error: String?, closed: Boolean, done: String?)`;
  - setters, `fun next()` (validate, then `confirming = true`) and `fun confirm()`, built on `ConfirmedWrite`.

- [ ] **Step 1: Write the failing tests:** the Task 4 cases, one for one, at model level, plus views:
  - tags `price-add`, `price-change` and `price-retire` only for `editsPrices`;
  - the confirmation texts.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: FAIL.
- [ ] **Step 3:** Implement. Size and kind use `ChoiceChip`, and level uses chips 1-9.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: all ok.
- [ ] **Step 5:** Commit `feat(android): price list with add, change and remove windows (D331)`.

### Task 8: Android purchases on the member page

**Files:**
- Create: `members/PurchasesModel.kt`, `members/PurchasesSummary.kt`, `members/PurchaseHistoryScreen.kt`
- Modify:
  - `members/MemberPageScreen.kt`: the summary after the packages, when `acting.sales.seesHistory`, and button `member-purchases`;
  - `shell/Tabs.kt`: route `PURCHASES = "appointments/member/{id}/purchases"`;
  - `shell/AppRoot.kt`.
- Test: `members/PurchasesModelTest.kt`, `members/PurchasesSummaryTest.kt`, `members/PurchaseHistoryScreenTest.kt`

**Interfaces:**
- Produces: `class PurchasesModel(api: ApiClient, acting: ActingContext, memberId: String)`:
  - `state: StateFlow<PurchasesState>`, with the states Loading, Hidden (FORBIDDEN or no permission, no call), `Failed(error)` and `Loaded(history)`;
  - `suspend fun load()` and `suspend fun watch()`, which reloads on `MemberChanges` for this member.

- [ ] **Step 1: Write the failing tests:** the Task 5 cases, one for one, including Review Focus 1 (`Hidden` on FORBIDDEN, no amount without `total_minor`), the row lines, and the reload after `MemberChanges`.
- [ ] **Step 2:** `bash scripts/android-gate.sh`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `bash scripts/android-gate.sh`. Expected: all ok.
- [ ] **Step 5:** Commit `feat(android): purchase totals and history on the member page (D329)`.

### Task 9: Docs, gate and handoff

**Files:**
- `docs/FRONTEND_PLAN.md`: the Sales section, the member-page purchases, the price windows;
- `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`;
- `docs/DECISIONS.md`: D328-D331 marked "Built in plan 35", and a "Plan 35 rulings" note with the rulings below.

**Plan 35 rulings (where the decisions are silent):**
1. A role sees the Sales section when it holds `price_list.read` (consultants and receptionists see the price list read-only). Monthly totals stay with the manager family. (Cost if wrong: one gate.)
2. Free workouts in the monthly totals and the member totals are one number, personal plus couples. The server's split stays available. (Cost if wrong: one more column.)
3. A trainer opening a non-trainee's page sees no purchases section and no error, because `FORBIDDEN` is expected there. (Cost if wrong: a banner.)
4. Add entry refuses a live combination in the form before sending, and the server's `PRICE_TAKEN` stays as the final guard. (Cost if wrong: one hint.)
5. On a change that meets `VERSION_CONFLICT`, the window shows the other person's new price and asks again. It never re-sends silently. (Cost if wrong: one more press.)
6. Amounts show as ILS currency in the app's language (`he-IL`, `en-IL`). Each app formats with its own platform library. (Cost if wrong: copy.)

- [ ] **Step 1:** Write the docs. The WORKLOG entry lists the new Hebrew.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0. Record the counts.
- [ ] **Step 3:** Commit, push, and open the PR with the Hebrew table and the rulings. Arm auto-merge (`gh pr merge --auto --merge`). The Hebrew review doesn't block the merge (D319).
