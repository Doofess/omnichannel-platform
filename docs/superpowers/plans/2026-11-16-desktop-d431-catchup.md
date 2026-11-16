# Windows catch-up with the Android change list (D431) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Windows app takes over the Android change-list items the user chose on 2026-11-16 (D415, D418, D421 hours, D425, D426), and a picture kept on the PC expires after 7 days.

**Architecture:** Renderer-only changes in `apps/desktop/src/renderer` (a shared `Button` icon prop, calendar styles, the account page), plus one main-process change in `apps/desktop/src/main/image-cache.ts`. No API, database or string-catalog change: every string already exists for Android.

**Tech Stack:** Electron (electron-vite), React DOM, CSS, Vitest, `@playwright/test`.

**Spec:** `docs/DECISIONS.md` rows D411-D426, D431, D432 and the new rows D433, D434 (task 5). The user's answers of 2026-11-16 (AskUserQuestion) are quoted in D433 and D434.

## Global Constraints

- Stay within the Windows app's existing layout (D431). Not carried over, by the user's answers: the Members card on Home (D417), the Outlook-like calendar top (D423), the month chips (D421), the branch page's one edit button and picture row (D413).
- Yellow is a fill, never text on white (D143, D144). Use `var(--accent)` with `var(--on-accent)`; no colour literals.
- No new strings. Reuse `tabs.settings`, `settings.title`, `settings.display`, `account.role.*`. Do not reword Hebrew.
- Load the `frontend-design` skill before any style or layout change (`.claude/rules/tools.md`).
- RTL first: use logical properties (`margin-inline`, `padding-inline`, `gap`), never left/right.
- pnpm runs as `npx -y pnpm@12.4.1`. Desktop tests: `npx -y pnpm@12.4.1 --filter @omni/desktop test`. Types: `npx -y pnpm@12.4.1 typecheck`. End-to-end: `npx -y pnpm@12.4.1 --filter @omni/desktop test:e2e`.
- Do not edit `docs/` in tasks 1-4; task 5 owns the documents.

## Review Focus

1. Hebrew (RTL) and English (LTR): a button's icon sits on the start side of its text in both. Test in task 2.
2. A busy button shows the spinner in place of the icon, never both. Test in task 2.
3. A staff member with one role, with several roles, and after switching the acting role: the role line always names the acting role. A missing display name leaves the role line alone on the page. Tests in task 3.
4. The 72 px hour: booking by click, drag and drop and the now-line all compute from `PX_PER_HOUR`; no literal 56 remains in code or CSS. Check in task 1.
5. A kept picture exactly at the age limit, one read often (reads must not extend its life), and files written by the previous version (their modified time is the last read). Tests in task 4.

---

### Task 1: Calendar: accent arrows and Today, 72 px hours (D418, D421)

**Files:**
- Modify: `apps/desktop/src/renderer/calendar/calendar.css` (`.cal-iconbtn`, `.cal-today`, lines 57-75)
- Modify: `apps/desktop/src/renderer/calendar/TimeGrid.tsx:14`
- Test: `apps/desktop/test/renderer/calendar/calendar.test.tsx`

- [ ] **Step 1:** Add a test `the_hour_is_72_px_tall`: `expect(PX_PER_HOUR).toBe(72)`. Run it; it fails with 56.
- [ ] **Step 2:** Set `PX_PER_HOUR = 72`. Search `apps/desktop/src` and `apps/desktop/test` for a literal `56` used as hour height (code, CSS, tests) and replace each with the constant or `var(--px-hour)`.
- [ ] **Step 3:** `.cal-iconbtn` and `.cal-today` get the primary look: `background: var(--accent)`, `color: var(--on-accent)`, `border-color: var(--accent)`, and the same hover, active, focus-visible and disabled treatment as `.btn-primary` in `ui/ui.css`. `.cal-seg` and `.cal-select` keep today's look.
- [ ] **Step 4:** Run the desktop tests and typecheck; all pass.
- [ ] **Step 5:** Commit `feat(desktop): accent calendar arrows and Today, 72 px hours (D418, D421)`.

### Task 2: Plus and pencil on buttons (D415)

**Files:**
- Create: `apps/desktop/src/renderer/ui/ButtonIcon.tsx`
- Modify: `apps/desktop/src/renderer/ui/Button.tsx`, `apps/desktop/src/renderer/ui/ui.css`
- Modify (call sites): see the list below
- Test: `apps/desktop/test/renderer/ui/button.test.tsx` (create, or extend the existing Button test if one exists)

**Interfaces:**
- Produces: `Button` prop `icon?: 'add' | 'edit'`; `ButtonIcon({ name }: { name: 'add' | 'edit' })`, a 16 px inline SVG with `aria-hidden="true"`, `focusable="false"`, `fill="currentColor"`, `data-icon={name}`, `viewBox="0 0 24 24"`.
- Paths (Material core set, the set the Android app uses): add `M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z`; edit `M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a.996.996 0 0 0 0-1.41l-2.34-2.34a.996.996 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z`.

- [ ] **Step 1: Failing tests** in the Button test file:
  - `an_icon_comes_before_the_text`: `<Button icon="add">New</Button>` renders `[data-icon="add"]` as the button's first child and the accessible name is exactly `New`.
  - `a_busy_button_shows_the_spinner_not_the_icon`: with `busy`, no `[data-icon]` is in the button.
  - `a_button_without_icon_is_unchanged`: no `[data-icon]`.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** Implement `ButtonIcon` and the `icon` prop. The icon and text are spaced with `gap` on `.btn` (check `.btn` is already a flex row because of the spinner; add nothing if so), so the icon is on the start side in RTL and LTR.
- [ ] **Step 4:** Add `icon="add"` to every button that adds or creates, and `icon="edit"` to every button that opens an editor. Pair with Android by string key:
  - add: `calendar.newAppointment`, `tours.new` (`calendar/CalendarPage.tsx`, `desk/DeskPage.tsx`), `appointments.bookTitle` on `desk/DeskPage.tsx` (the Home shortcut only, not a dialog's submit), `staff.add`, `memberAdmin.register`, `packages.add`, `prices.add`, the certificate add button, the standing-time add button, the series add button.
  - edit: `branch.edit`, `branchEdit.gallery`, `branchEdit.location` (`branch/BranchPage.tsx`), the staff card's edit button (`branch/StaffCard.tsx`), the staff page's change-roles button, the price list's change button, the standing-time edit button.
  - Find each by its key with Grep under `apps/desktop/src/renderer`; a key with no desktop button is skipped and named in the report. Save, Cancel, Delete, Book, Close and every dialog's confirm button stay words. Buttons that are not the shared `Button` component stay as they are and are named in the report.
- [ ] **Step 5:** Run the desktop tests and typecheck; fix tests that asserted a button's exact child nodes. All pass.
- [ ] **Step 6:** Commit `feat(desktop): plus and pencil icons on add and edit buttons (D415)`.

### Task 3: Account becomes Settings, with the name and role (D425, D426)

**Files:**
- Modify: `apps/desktop/src/renderer/app/routes.ts:16` (`account: 'tabs.settings'`)
- Modify: `apps/desktop/src/renderer/account/AccountPage.tsx`, its CSS, and `apps/desktop/src/renderer/app/App.tsx:207` if a new prop is needed
- Test: `apps/desktop/test/renderer/account.test.tsx`, `apps/desktop/test/renderer/app.test.tsx`, any `apps/desktop/e2e` spec that finds the page by the word Account / חשבון

**Interfaces:**
- The section id stays `account` (routes, test ids and `data-*` hooks keep their names); only labels change.
- The name is the acting branch's `staff_display_name` from the `/me` answer (the field the Android `account/SettingsScreen.kt:104` reads). Find its type in `packages/api-contract`; pass it to `AccountPage` as `displayName: string | null`.

- [ ] **Step 1: Failing tests** in `account.test.tsx`:
  - `the_page_is_called_settings`: the heading reads the `settings.title` text.
  - `the_name_and_acting_role_show_first`: `[data-testid="account-name"]` has the display name and `[data-testid="account-role"]` the `account.role.<acting role>` text, for a person with ONE staff role (no `[data-acting-role]` buttons).
  - `the_role_line_follows_the_switch`: two roles; after clicking the other `[data-acting-role]`, `account-role` shows that role (rerender with the new `acting.role`).
  - `no_name_still_shows_the_role`: `displayName: null` renders no `account-name` and still renders `account-role`.
  - `display_heads_appearance_and_language`: a heading with the `settings.display` text precedes the theme and language groups in document order.
  - `sections_are_in_order`: document order is name, role, phone, form of address, role buttons, Display (appearance, language), appointment colours, PIN change, idle time, sign out.
  - In `app.test.tsx`: the sidebar entry reads the `tabs.settings` text.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** Implement. The order above is D426's with the two Windows-only parts (PIN change, idle time) before sign out. `account.title` is no longer used by the desktop; leave the catalog alone (Android or tests may read it; report whether it is now unused everywhere).
- [ ] **Step 4:** Run the desktop tests, typecheck and the end-to-end tests; all pass.
- [ ] **Step 5:** Commit `feat(desktop): Settings page with name and acting role (D425, D426)`.

### Task 4: A kept picture expires after 7 days (D434)

**Files:**
- Modify: `apps/desktop/src/main/image-cache.ts`
- Test: `apps/desktop/test/main/image-cache.test.ts`

**Interfaces:**
- Produces: `export const IMAGE_CACHE_MAX_AGE_MS = 604_800_000;` and option `maxAgeMs?: number` on `createDiskImageCache`. No change to the `DiskImageCache` methods or to `src/main/index.ts`.
- On disk: a file's modified time is when it was stored (set by `put` only); its access time is the last read (set by `get`, which keeps the modified time). Eviction orders by access time.

- [ ] **Step 1: Failing tests** (fake `now`):
  - `a_picture_older_than_seven_days_is_a_miss_and_is_deleted`: put at T, `get` at T + 604_800_000 returns null and the file is gone; `get` at T + 604_799_999 returns the bytes.
  - `reading_does_not_extend_a_pictures_life`: put at T, get at T + 6 days (hit), get at T + 7 days + 1 ms returns null.
  - `storing_again_starts_a_new_seven_days`: put at T, put again at T + 6 days, get at T + 12 days is a hit.
  - `expired_pictures_are_swept_without_being_read`: put A at T; at T + 8 days put B; A's file is gone though nobody read A. And: put A at T; at T + 8 days a `get` of another id (a miss) also removes A's file.
  - `the_least_recently_read_still_goes_first`: the existing eviction-order test keeps passing with reads at different times (add one if it only used writes).
  - `a_file_of_the_previous_version_expires_by_its_modified_time`: write a valid file through `put`, set both its times to T - 8 days with `utimes`, `get` at T returns null.
- [ ] **Step 2:** Run; they fail.
- [ ] **Step 3:** Implement: `get` stats the file first and treats `now() - mtimeMs >= maxAgeMs` as a miss that deletes the file; a hit sets the access time to now and keeps the modified time. `evict()` first deletes expired files, then orders by access time. A sweep (the expired part of `evict`) also runs inside `get` after the owner is claimed, at most once per hour of `now()` and on the first call; a missing folder is not an error.
- [ ] **Step 4:** Run the desktop tests and typecheck; all pass.
- [ ] **Step 5 (red check by hand):** change `>=` to `>` and then remove the sweep; each time the matching test must fail. Restore.
- [ ] **Step 6:** Commit `feat(desktop): kept pictures expire after 7 days (D434)`.

### Task 5: Documents

**Files:** `docs/DECISIONS.md` (rows D433, D434 after D432; a note on D432), `docs/STATUS.md` (one line), `docs/WORKLOG.md` (handoff), `AGENTS.md` (the "Account" wording where both apps now say Settings), `FILE_MANIFEST.json` through `node scripts/update-manifest.mjs`.

- [ ] **Step 1:** Edit with a byte-preserving Python script (existing line endings stay).
- [ ] **Step 2:** `git add`, run `node scripts/update-manifest.mjs`, commit `docs: D433, D434 and the Windows catch-up handoff`.
