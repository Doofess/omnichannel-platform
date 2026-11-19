# Android change list, part 7 (L20) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every button that opens WhatsApp is WhatsApp green with WhatsApp's official logo before its existing words, on Android and Windows. The Google Maps and Waze buttons stay words while their approvals are requested (L20).

**Architecture:** One new button on each app: `WhatsAppButton` in `apps/android/.../ui/Button.kt`, and `WhatsAppButton` plus `WhatsAppLink` in `apps/desktop/src/renderer/ui/WhatsAppButton.tsx`. Each call site that opens WhatsApp swaps its plain button for it. The logo is the official file the user downloads. No server, contract, database or string change.

**Tech Stack:** Kotlin, Jetpack Compose Material 3, Robolectric; React DOM, CSS, Vitest and Testing Library (electron-vite).

**Spec:** row L20 of [2026-11-11-android-change-list.md](2026-11-11-android-change-list.md) and the user's answers of 2026-11-18, recorded as D460 in `docs/DECISIONS.md`. Earlier rules: D415, D416 (the map buttons wait for approval), D431 (pair with Windows), D433, D143/D144 (yellow is never text on white), D424 (dark grey).

## Global Constraints

- The user's answers, 2026-11-18: "Green, dark text (Recommended)"; "Every WhatsApp button (Recommended)"; "Not sent; draft them (Recommended)".
- The logo is WhatsApp's own file, downloaded by Claude on the user's instruction (2026-11-19, AskUserQuestion "You download it (Recommended)"); the user's answer accepts WhatsApp's brand terms for the business (D460 implementation note). It is used unchanged: no redrawing or recolouring, never in place of the word "WhatsApp", and nothing that implies partnership. Android needs a vector-format conversion, which keeps every shape and colour.
- The green is the logo file's own green (expected `#25D366`; Task 2 reads it from the file). The words, the spinner and a one-colour logo use the app's ink, `#111111` (about 9.5:1 on the green). The look is the same in light and dark mode and under the Gold's and GymBro themes.
- No new or changed strings: each button keeps its words. A screen reader reads only the words; the logo is decoration.
- Workers do not commit, push or touch `docs/`; the session owner commits after running the checks.
- Generated files are never edited by hand. Docs keep their line endings (byte-preserving script); after `git add`, `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.

## The look (frontend-design)

- **Shape:** the primary button's shape on each app. Android: 48 dp tall, full width, elevation 2/1 dp and the press depth. Windows: `.btn`, 40 px tall.
- **Fill:** the green. Hover on Windows: the green mixed with 10% black (`color-mix(in oklch, var(--whatsapp-green), black 10%)`), as `.btn-primary` does. Windows focus ring: `--text`, as primary.
- **Content:** the logo (Android 20 dp, Windows 18 px), an 8 dp / `--space-s` gap, then the words in ink.
- **Disabled:** the whole button at opacity 0.55. Windows already does this for every `.btn`, and Android does it for this button only. The fill and logo keep their colours, because the logo may not be recoloured.
- **Busy:** Android shows the ink spinner in place of the logo and words, as `OmniButton` does. On Windows the spinner replaces the logo, as `Button` does.
- **Not changed:** the couple's which-member choice under a reminder (Windows `detail-choose`; Android's centred pop-up), which names people; the Location editor's Google Maps check; the map buttons (D416).

## Review Focus

- A tour's two WhatsApp buttons side by side at a 1.3 font scale on a 360 dp screen: the Hebrew "וואטסאפ באנגלית" must wrap inside the button or fit; the logo must not be pushed out or squeezed.
- The staff card on Android, with the yellow Call button above the green WhatsApp one, in dark mode under Gold's theme: both readable, with no yellow text.
- A disabled or busy WhatsApp button (the Windows reminder while it is prepared; a tour button during a request): nothing opens twice, and the logo is never grey or tinted.
- Right to left: the logo sits at the start, which is the right in Hebrew, with the words after it; in English it sits on the left.
- A screen reader on each button reads its words once, with no "image" or file name.

### Task 1: decision, plan, request drafts (session owner)

**Files:** `docs/DECISIONS.md` (D460), this plan, `docs/pilot/MAP_BRAND_REQUESTS.md` (new), the L20 row of `2026-11-11-android-change-list.md`.

- [ ] **Step 1:** D460 row after D459, from the user's answers above.
- [ ] **Step 2:** `docs/pilot/MAP_BRAND_REQUESTS.md`: what each brand's own page says, and the text to send. For Waze: the answers to its brand request form, plus the content of the one-page PDF overview it asks for. For Google: the route, which is the Partner Marketing Hub application, because Google takes no exception requests for Maps. Leave placeholders for the business details and the launch date, which only the user knows.
- [ ] **Step 3:** commit `docs: L20 decision, plan and the map approval drafts (D460)` (manifest first).

### Task 2: the logo files (session owner, after the user names the downloaded package)

**Files:**
- Create: `apps/android/app/src/main/res/drawable/brand_whatsapp.xml`, the official SVG converted to a VectorDrawable (path data and fills as in the file; viewport from the SVG's viewBox).
- Create: `apps/desktop/src/renderer/ui/brand/whatsapp.svg`, the official SVG copied byte for byte.
- Modify: `docs/THIRD_PARTY_NOTICES.md`: one line saying that the WhatsApp name and logo are trademarks of WhatsApp LLC, used under WhatsApp's brand guidelines.

- [ ] **Step 1:** Open the package, read only the files the user named, and list its logo versions. Pick the one-colour dark version if there is one (it matches the ink); otherwise the white one. Never the full-colour glyph, whose green would vanish on the green fill. Record the choice and the file's green in D460's notes.
- [ ] **Step 2:** Create the two files above. Check the vector against the SVG by rendering both at 96 px (a Robolectric `captureToImage` of the drawable beside the SVG in Chrome or Electron) and comparing by eye.
- [ ] **Step 3:** If the package has no SVG, only PNG, put the PNG sizes under `drawable-mdpi` to `drawable-xxxhdpi` (20 dp at 1x to 4x) and use the largest PNG on Windows. Interfaces stay as below.

**Interfaces (produces):** Android `R.drawable.brand_whatsapp`; Windows `import whatsappLogo from './brand/whatsapp.svg'` (a URL string; CSP `img-src 'self' data: blob:` allows it). If TypeScript has no `*.svg` module type, add `/// <reference types="vite/client" />` to the renderer's `env.d.ts` or the existing declaration file.

### Task 3 (Android, worker): `WhatsAppButton` and its seven places

**Files** (under `apps/android/app/src/main/kotlin/dev/omni/pilot/`; tests under `apps/android/app/src/test/kotlin/dev/omni/pilot/`):
- Modify: `ui/Button.kt`: add `object WhatsAppColors { val Green = Color(0xFF25D366) /* Task 2's value */; val Ink = Color(0xFF111111) }` and `WhatsAppButton`.
- Modify, swapping `OmniButton` for `WhatsAppButton` while keeping the words, `onClick`, tag and modifier (`Modifier.weight(1f)` in the tour row):
  - `branch/ContactButtons.kt`: `branch-whatsapp`
  - `branch/StaffCardScreen.kt`: `card-whatsapp`
  - `appointments/detail/AppointmentDetailScreen.kt`: `contact-open` and `reminder-open`
  - `appointments/member/MemberAppointmentsScreen.kt`: `message-branch`
  - `tours/TourDetailScreen.kt`: `tour-whatsapp-he` and `tour-whatsapp-en`
- Test: create `ui/WhatsAppButtonTest.kt`. Add one assertion each to `branch/BranchPageTest.kt`, `branch/StaffCardScreenTest.kt`, `appointments/detail/AppointmentDetailScreenTest.kt`, `appointments/member/MemberAppointmentsScreenTest.kt` and `tours/TourDetailTest.kt`.

**Interfaces (produces):** `@Composable fun WhatsAppButton(text: String, onClick: () -> Unit, modifier: Modifier = Modifier, busy: Boolean = false, enabled: Boolean = true)`. The logo is an `Image(painterResource(R.drawable.brand_whatsapp), contentDescription = null)` at 20 dp, tagged `button-logo`. The container is `WhatsAppColors.Green` and the content `WhatsAppColors.Ink`, with no other colours for disabled: when disabled, the button carries `Modifier.alpha(0.55f)`. Same sizing, elevation and `pressDepth` as the Primary `OmniButton`.

- [ ] **Step 1: failing tests**, in `WhatsAppButtonTest`:
  - `showsWordsAndOneLogo`: one node `button-logo` under the button, and the text shown.
  - `readsOnlyTheWords`: the merged semantics text is the words, with no content description.
  - `busyHidesLogoAndWords`.
  - `disabledDoesNotClick`: `assertIsNotEnabled()`, and a click does not call `onClick`.
  - `tallEnough`: height at least 48 dp.
  - In each screen test: the node with the tag has a `button-logo` descendant (`onNode(hasTestTag("button-logo") and hasAnyAncestor(hasTestTag(tag)), useUnmergedTree = true).assertExists()`).

  Run them and see them fail.
- [ ] **Step 2: the code.** Then, in the worktree: `cd apps/android && ./gradlew :app:testDebugUnitTest --tests "*WhatsAppButtonTest" --tests "*BranchPageTest" --tests "*StaffCardScreenTest" --tests "*AppointmentDetailScreenTest" --tests "*MemberAppointmentsScreenTest" --tests "*TourDetailTest"`: pass. Then `bash scripts/android-gate.sh` from the repo root: pass.

### Task 4 (Windows, worker): `WhatsAppButton`, `WhatsAppLink` and their four places

**Files** (under `apps/desktop/`):
- Create: `src/renderer/ui/WhatsAppButton.tsx`.
- Modify: `src/renderer/ui/ui.css`: `.btn-whatsapp { background: var(--whatsapp-green); color: var(--whatsapp-ink); }`, its hover and focus as in "The look", `.btn-logo { inline-size: 18px; block-size: 18px; }`, and `--whatsapp-green` / `--whatsapp-ink` on `:root`, fixed values unaffected by theme or dark mode.
- Modify:
  - `src/renderer/branch/ContactActions.tsx`: the `whatsapp_url` anchor becomes `WhatsAppLink`.
  - `src/renderer/branch/StaffCard.tsx`: the `card.phone.whatsapp_url` anchor becomes `WhatsAppLink`.
  - `src/renderer/tours/TourDetail.tsx`: the two tour buttons become `WhatsAppButton`.
  - `src/renderer/calendar/DetailPane.tsx`: the `appointments.reminder` button becomes `WhatsAppButton`. The `detail-choose` buttons stay `Button`.
- Test: create `test/renderer/ui/whatsAppButton.test.tsx`; add one assertion each to `test/renderer/branch/branch.test.tsx` (the branch page and the staff card), `test/renderer/tours/tours.test.tsx` and `test/renderer/appointments/actions.test.tsx`.

**Interfaces (produces):**
- `export function WhatsAppButton(props: ButtonHTMLAttributes<HTMLButtonElement> & { busy?: boolean }): JSX.Element`: `className="btn btn-whatsapp"`, `type="button"`, disabled when `disabled || busy`, `aria-busy`.
- `export function WhatsAppLink(props: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }): JSX.Element`: the same classes, `target="_blank" rel="noreferrer"`.
- Both render `<img className="btn-logo" src={whatsappLogo} alt="" aria-hidden="true" />` before the children (the spinner in its place when busy).

- [ ] **Step 1: failing tests:**
  - `whatsAppButton.test.tsx`: the button has `btn-whatsapp`, one `img.btn-logo` with `alt=""`, and the accessible name equal to the words. When busy it is disabled and shows the spinner and no logo. The link has `href`, `target="_blank"` and the logo.
  - Each screen test: its WhatsApp control (found by its words) has the class `btn-whatsapp`. The reminder's two which-member buttons do not.

  See them fail.
- [ ] **Step 2: the code.** If `test:desktop` fails to load Electron in the new worktree, run `node node_modules/.pnpm/electron@45.1.0_supports-color@8.1.1/node_modules/electron/install.js` first. Then `npx -y pnpm@12.4.1 --filter @omni/desktop test` and `npx -y pnpm@12.4.1 --filter @omni/desktop typecheck` (or the repo's `test:desktop` and `typecheck`): pass.

### Task 5: checks, a look by hand, documents, PR (session owner)

- [ ] **Step 1:** Check both workers' reports, then run the checks myself: `bash scripts/android-gate.sh`, the desktop tests and typecheck, and `$TEMP/omni-meta/l18/ci_local.sh <repo>`.
- [ ] **Step 2:** Install on the emulator `omni_pixel` (`bash scripts/android-device.sh`) and look at the branch page, the staff card, a tour and a reminder in Hebrew and English and in light and dark mode. Do the same in the Windows dev app. Take one screenshot of each app to judge the look.
- [ ] **Step 3:** Docs: `docs/FRONTEND_PLAN.md` (change-list section), `docs/STATUS.md`, `docs/WORKLOG.md`, and the L20 row (built, waiting for the user's check). Commit `feat: WhatsApp buttons in WhatsApp's green with its logo, on Android and Windows (D460)`.
- [ ] **Step 4:** PR, the pre-merge review, the local CI results as a PR comment, then ask the user: admin bypass or stack.
