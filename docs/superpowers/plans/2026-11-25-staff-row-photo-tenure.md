# Staff list row: photo and tenure, no buttons (S05, D511) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** In both apps the staff list's row shows the name line, the roles with tenure, the phone and a round photo on the end side, with no buttons; tapping a row opens a section under it that holds the controls the row has today.

**Architecture:** The staff list answer (`GET /branches/{branch_id}/staff`) gains each person's photo from their staff card in the branch of the path, signed after the transaction like the team list. Tenure is computed in the apps from `started_on` by one shared rule with shared test vectors. Each app keeps "which row is open" on the screen, one row at a time, and moves the existing controls, unchanged, into the open section. S06 (D512) later turns that section into the real card with edit mode.

**Tech Stack:** Hono API (`apps/api`), Zod contract and OpenAPI generation, strings catalogs, Kotlin/Compose (Robolectric), React DOM (Vitest). No migration.

**Spec:** decision rows D511, D510, D514 and D432 in `docs/DECISIONS.md`; `docs/research/SLICE_2_UX_RESEARCH.md`, section "### S05: Staff list card with photo and tenure, no buttons" (untracked working file, never commit it).

## Decided

| Question | Answer | Source |
|---|---|---|
| Where does the access switch go? | Only in the opened card; the small row shows the greyed look and the "not active" tag. | User, 2026-11-25, "Only in the expanded card (Recommended)" |
| Where do "change phone number" and "sign out of all devices" go? | Inside the opened card, after the corner pencil turns on edit mode. | User's own words, 2026-11-25; the edit mode itself is S06 and S07 |
| The row | Name line, roles with role icons and tenure, phone, round photo on the end side, no buttons. | D511 |

## Coordinator rulings (Claude's; each goes to the user in the final report)

1. This plan builds the row and a plain open section; the card with a larger photo, read-only fields and edit mode is S06. Until S06 the open section shows today's controls without an edit mode, so no control is lost between the two pull requests.
2. The photo is the one on the person's staff card in the branch of the path. A person in two branches may show a different photo in each.
3. Photo visibility follows the team list: a reader who manages cards (`cards.manage`) or the person themselves gets a hidden picture together with `photo_hidden: true`; any other reader gets no picture. A hidden card counts as a hidden picture here, because the staff list always shows the person.
4. Only the list answer carries the photo. Answers of writes (add, roles, names, details, access) carry no `photo` key; both apps reload the list after a write.
5. Tenure counts whole years and months from the start date to today in Asia/Jerusalem, rounded down. Under one month it says "less than a month". A missing date or a date after today shows nothing.
6. Tenure follows the last role on the same line, after the same separator.
7. A row opens only when it has at least one control for this viewer; other rows are not tappable until S06 gives every row a card.
8. One row is open at a time. On the phone, Back closes the open row before it leaves the screen.
9. In the open section the two pencils become word buttons with the words the pencils already carry for screen readers ("Edit details", "Change roles"); no new words.
10. Photo size: 48 dp on the phone, 40 px on Windows.
11. The "not signed in yet" line stays on the row; S07 replaces it with the "unverified" marker.

## Global Constraints

- New strings are only the tenure keys of Task 1. Hebrew drafts need the user's check (D319); never write Hebrew through a shell heredoc.
- Yellow is never text on white (D143). Load the `frontend-design` skill before any layout or styling change in `apps/desktop` or `apps/android`.
- Gates follow permissions, never role names (D335).
- The Windows app keeps no hidden picture on the PC (D432): `keep` is false when `photo_hidden` is true.
- Existing test tags stay: `staff-row-<id>`, `staff-names`, `staff-roles`, `staff-access-switch`, `staff-recover`, `staff-revoke-sessions`, `staff-access-tag` (phone); `staff-names`, `staff-roles`, `staff-access`, `staff-off-tag` (Windows).
- Android is built and tested only by `bash scripts/android-gate.sh`, one run at a time, in the foreground. pnpm runs as `npx -y pnpm@12.4.1`.
- Generated files (`packages/api-contract/openapi.json`, `apps/android/.../api/model/*.kt`, `strings/Generated.kt`) change only through their generators: `pnpm openapi:generate`, `pnpm openapi:kotlin`, `pnpm strings:kotlin`.
- Do not commit; the coordinator commits after checking each task.

## Review Focus

1. A person with a card photo only in another branch: the list of this branch shows initials, never the other branch's picture.
2. A hidden card or hidden picture: a card manager sees it with `photo_hidden: true` and Windows does not keep it; a reader without `cards.manage` who is not the person gets `photo: null` and no `photo_hidden` key.
3. A list left open past the signed address's life (900 s): the picture's failure reloads the list once, and a reload that fails does not loop.
4. No start date, or a start date after today: the role line ends at the last role, with no stray separator and no empty tenure.
5. A row that is open while the list reloads (access turned off moves the person to the end; the person leaves the list): the open state follows the person or closes; it never opens another person's row.

---

### Task 1: Tenure strings

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts` (after the `staff.startedOn*` keys)
- Generated: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (`pnpm strings:kotlin`)

**Interfaces:**
- Produces: the keys below, and `K.STAFF_TENURE_*` in Kotlin.

| Key | Hebrew (draft) | English |
|---|---|---|
| `staff.tenure.label` | `ותק: {tenure}` | `Tenure: {tenure}` |
| `staff.tenure.lessThanMonth` | `פחות מחודש` | `less than a month` |
| `staff.tenure.yearOne` | `שנה` | `1 year` |
| `staff.tenure.yearTwo` | `שנתיים` | `2 years` |
| `staff.tenure.years` | `{n} שנים` | `{n} years` |
| `staff.tenure.monthOne` | `חודש` | `1 month` |
| `staff.tenure.monthTwo` | `חודשיים` | `2 months` |
| `staff.tenure.months` | `{n} חודשים` | `{n} months` |
| `staff.tenure.both` | `{years} ו{months}` | `{years}, {months}` |

`both` joins the two parts. The strings layer puts a hyphen between a one-letter Hebrew prefix and a value that starts with a number, so three months or more read "ו-3 חודשים" with no second key (a `bothCount` key was planned and dropped during execution).

- [ ] **Step 1:** Add the nine keys to both catalogs.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 strings:kotlin`, then the strings package's tests. Expected: pass; `Generated.kt` holds the ten `STAFF_TENURE_*` constants.

### Task 2: Contract and server

**Files:**
- Modify: `packages/api-contract/src/details.ts` (`tenure`), `packages/api-contract/src/staff.ts` (`StaffRow`), `packages/client-core/src/details.ts` (re-exports), `packages/client-core/test/details-vectors.json`, `packages/client-core/test/details.test.ts`
- Create: `apps/api/src/staff/photos.ts`
- Modify: `apps/api/src/routes/staff-admin.ts` (the list route only)
- Test: `apps/api/test/staff-admin.test.ts` (new describe "the photo on the staff list (D511)")
- Generated: `packages/api-contract/openapi.json`, Kotlin models

**Interfaces:**
- Produces (contract):
  - `export function tenure(startedOn: string | null | undefined, today: string): { years: number; months: number } | null` in `details.ts`. Whole months `m = (ty - sy) * 12 + (tm - sm) - (td < sd ? 1 : 0)`; `years = floor(m / 12)`, `months = m % 12`. `null` when `startedOn` is null, undefined, not a real date, or after `today`. Throws on a bad `today`, like `latestStartDate`.
  - `StaffRow` gains, last: `photo: MediaRef.nullable().optional()` and `photo_hidden: z.boolean().optional()` (import `MediaRef` from `./profiles.js`; check there is no import cycle).
  - `packages/client-core/src/details.ts` also re-exports `tenure`, `START_DATE_MIN`, `latestStartDate`, `isStartDate`.
  - Vectors: a new top-level array `tenure` in `details-vectors.json`, cases `{ "in": { "started": …, "today": … }, "out": { "years": …, "months": … } | null }`, run by `details.test.ts`:

| started | today | out |
|---|---|---|
| `2024-08-25` | `2026-11-25` | 2, 3 |
| `2015-06-07` | `2026-11-25` | 11, 5 |
| `2026-11-25` | `2026-11-25` | 0, 0 |
| `2026-10-26` | `2026-11-25` | 0, 0 |
| `2026-10-25` | `2026-11-25` | 0, 1 |
| `2025-11-25` | `2026-11-25` | 1, 0 |
| `2025-11-26` | `2026-11-25` | 0, 11 |
| `2026-01-31` | `2026-02-28` | 0, 0 |
| `2026-01-31` | `2026-03-01` | 0, 1 |
| `2024-02-29` | `2025-02-28` | 0, 11 |
| `2024-02-29` | `2025-03-01` | 1, 0 |
| `2026-11-26` | `2026-11-25` | null |
| `2026-02-30` | `2026-11-25` | null |
| null | `2026-11-25` | null |

  (The Kotlin runner for this array arrives in Task 4; until then the phone's "every array is run" test fails, and only Task 4 runs the Android gate.)
- Produces (server), in `apps/api/src/staff/photos.ts`:
  - `export type StaffPhotos = Map<string, { photo: MediaReadRow | null; photo_hidden?: boolean }>`
  - `export async function readStaffPhotos(tx: Tx, actor: ActorContext): Promise<StaffPhotos>`: one read of `app.staff_cards` of the acting branch with `app.media_objects` (the joins of `readTeam` in `apps/api/src/cards/load.ts:290-300`, without `app.branch_team()`). `privileged = mayManageCards(actor.role) || the row is the viewer's own staff id` (`loadViewer`). `hiddenAny = card hidden or photo hidden`. The entry's `photo` is the media row when it exists and (`privileged` or not `hiddenAny`), else null; `photo_hidden: hiddenAny` only for a privileged reader.
  - `export async function withStaffPhotos(store: ObjectStore, rows: StaffRow[], photos: StaffPhotos, now?: Date): Promise<StaffRow[]>`: signs with `toMediaRefs` and returns each row with `photo` (the signed reference, or null when there is no entry or signing gave none) and `photo_hidden` when the entry has it.
  - The list route reads rows and photos in the same `withActor` transaction and signs after it, as `routes/cards.ts:191-192` does for the team list. No other route changes.

- [ ] **Step 1: Write the failing tests.** Vectors and the `details.test.ts` runner. In `staff-admin.test.ts` (seed a card photo the way the cards tests do):
  - "the list carries the signed photo of the card in this branch": `photo.media_id` is the card's, `photo.url` is a signed address, another person without a card has `photo: null`.
  - "a card photo in another branch does not show here": `photo: null`.
  - "a hidden picture, and a hidden card, reach a card manager with photo_hidden true".
  - "a reader who does not manage cards gets no hidden picture and no photo_hidden key" (use a role that holds `staff.admin` without `cards.manage` if one exists in `packages/booking-domain/src/roles.ts`; if every `staff.admin` role holds `cards.manage`, test `readStaffPhotos` directly with such an actor and say so).
  - "the answer of a write carries no photo key" (add roles to the person with the photo).
- [ ] **Step 2:** Run them. Expected: FAIL (`tenure` is not exported; `photo` is undefined).
- [ ] **Step 3:** Implement `tenure`, the contract fields, the re-exports, `photos.ts` and the route change.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin`, `openapi:check`, `typecheck`; `npx vitest run packages/client-core packages/api-contract`; `npx vitest run --project api`. Expected: all pass.

### Task 3: Windows row

**Files:**
- Modify: `apps/desktop/src/renderer/staff/StaffPage.tsx`, `apps/desktop/src/renderer/staff/staff.css`, `apps/desktop/src/renderer/ui/RoleWord.tsx` (`RoleLine` gains `trailing?: string`)
- Create: `apps/desktop/src/renderer/staff/tenure.ts`
- Test: `apps/desktop/test/renderer/staff/staff.test.tsx`, new `apps/desktop/test/renderer/staff/tenure.test.ts`

**Interfaces:**
- Consumes: `tenure`, `StaffRow.photo`, `StaffRow.photo_hidden`, the Task 1 keys, `todayLocal()` (`packages/client-core/src/time.ts`), `RemoteImage` and `Avatar` as `branch/TeamList.tsx:43` uses them.
- Produces: `export function tenureText(parts: { years: number; months: number } | null, t: (key: StringKey, args?: Record<string, string | number>) => string): string | null` — null for null; `{0,0}` → `staff.tenure.lessThanMonth`; years part `yearOne` / `yearTwo` / `years{n}`; months part `monthOne` / `monthTwo` / `months{n}`; both parts joined by `both`; the result wrapped in `staff.tenure.label`.

Behaviour:
- The row's head is one `<button>` (`data-testid="staff-row-head"`, `aria-expanded`, `aria-controls`) holding the name line with the off tag, the role line with tenure as `RoleLine`'s `trailing`, the "not signed in yet" line and the phone, and at the end side the photo: `RemoteImage media={s.photo ?? null} variant="small" keep={s.photo_hidden !== true}` with `Avatar name size={40}` as fallback and `onExpired` reloading the list through `useExpiryReload` (once per cooldown, as the branch pages do; added after the whole-branch review). A row with no control for this viewer has a plain head (no button).
- The open section (`data-testid="staff-row-open"`) holds what the row has today: "Edit details" and "Change roles" as word buttons with the same test ids (`staff-names`, `staff-roles`), and the access switch (`staff-access`) with its label. Their handlers and conditions do not change.
- One row open at a time (`openId` state on the page); the head toggles it. After a reload, an `openId` that is no longer in the list is cleared.

- [ ] **Step 1: Write the failing tests.** `tenure.test.ts`: `{0,0}`, `{0,1}`, `{0,2}`, `{0,5}`, `{1,0}`, `{2,0}`, `{3,0}`, `{1,1}`, `{2,5}`, `{11,5}`, null, in English (and Hebrew cases for the join before a word and before a number). `staff.test.tsx`: a closed row shows no `staff-names`, `staff-roles` or `staff-access`; clicking the head opens them and sets `aria-expanded`; opening a second row closes the first; a row without controls has no head button; the role line ends with the tenure for a start date and has none without a date or with a future one (fix the clock); a row with `photo` renders the image and one with `photo: null` the initials; `photo_hidden: true` passes `keep` false; an open row that leaves the list after a reload leaves no open section. Existing tests open the row first (one helper).
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test:desktop`. Expected: the new tests FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 test:desktop` and `typecheck`. Expected: pass.

### Task 4: Phone row

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffViews.kt`, `ui/RoleIcons.kt` (`RoleLine` gains `trailing: String? = null`), `ui/PersonDetails.kt` (`tenure`)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/staff/Tenure.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/staff/StaffScreenTest.kt`, `StaffFixtures.kt`, new `staff/TenureTest.kt`, `ui/PersonDetailsTest.kt` (the `tenure` vectors runner)

**Interfaces:**
- Consumes: the generated `StaffRow.photo` / `photo_hidden`, `K.STAFF_TENURE_*`, `JerusalemTime.today()`, `RemoteImage` and `Avatar` as `branch/TeamList.kt:118-128` uses them.
- Produces:
  - `data class Tenure(val years: Int, val months: Int)` and `fun tenure(startedOn: String?, today: String): Tenure?` in `ui/PersonDetails.kt`, the contract's rule, run against the shared `tenure` vectors.
  - `fun tenureText(t: Tenure?, str: (String, Map<String, Any>) -> String): String?` in `staff/Tenure.kt`, the same composition as Task 3's `tenureText`.

Behaviour (the same as Task 3):
- `StaffRowCard` is a card whose click toggles the open state when the row has a control (`canEditNames || canChange || canAccess || canRecover || canRevoke`); semantics say expanded or collapsed. Inside: a row with the text column (name line with `staff-access-tag`, `RoleLine(..., trailing = tenure text)`, the "not signed in yet" line, the phone) and, at the end side, `RemoteImage` 48 dp, `targetPx = 144`, `fallback = { Avatar(row.display_name, 48.dp) }`, `onExpired` reloading the list through `StaffListModel.onMediaExpired` (an `ExpiryThrottle`, once a minute, as the team list does; added after the whole-branch review). A picture with a non-image content type shows the initials, as the team list does.
- The open section (tag `staff-row-open`) holds today's controls with the same tags and handlers: word buttons `staff-names` (`K.DETAILS_EDIT`) and `staff-roles` (`K.STAFF_CHANGE_ROLES`), the access switch row `staff-access-switch`, `staff-recover`, `staff-revoke-sessions`.
- `StaffWindows` gains `expandedId: String?`; one row open at a time; an id that left the list is cleared; `BackHandler(enabled = expandedId != null)` closes it.

- [ ] **Step 1: Write the failing tests.** `TenureTest` with Task 3's table; the vectors runner; in `StaffScreenTest`: a closed row shows none of the five controls; a tap opens them; opening a second row closes the first; a row without controls does not open; the role line carries the tenure (fixed clock) and none without a date; a row with a photo and one without; Back closes the open row. Existing tests open the row first (one helper).
- [ ] **Step 2:** `bash scripts/android-gate.sh > <log> 2>&1; echo "gate exit $?"`. Expected: the new tests FAIL (or a compile failure on the new names).
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** The gate again. Expected: `gate exit 0`.

### Task 5: Documents

**Files:** `docs/DECISIONS.md` (D511: the row is built, the card's edit mode is not; an implementation note with the rulings above), `docs/API.md`, `docs/pilot/DATA_MODEL_AND_API.md`, `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`.

- [ ] **Step 1:** Byte-preserving script; `git add`; `node scripts/update-manifest.mjs`; `git add FILE_MANIFEST.json`.
- [ ] **Step 2:** `bash scripts/gate.sh`. Expected: exit 0.
