# GymBro logo and app icons Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the default here) to implement this plan task-by-task, dispatching Tasks 1 and 2 to `worker` agents (they may run in parallel: Android and Windows share no files) and checking their reports and tests yourself. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The approved GymBro barbell-plate mark becomes the app's OS icon on Android and Windows, and the in-app logo in place of the "GymBro" word on the sign-in screens under the GymBro default look (D373, D475).

**Architecture:** Resources only, plus the two sign-in components. The user's final files are copied unchanged from `C:\Users\HighL\OneDrive\Projects\omnichannel-platform\design\icon\final\` (named by the user on 2026-11-19). Android gets the adaptive icon set from that folder, a one-colour themed layer drawn from the small plate, and density PNGs of the logo; Windows gets `icon.ico` for the exe, installer and window, and `logo.svg` in the sign-in card. The iOS icon is stored for the SwiftUI app (D296, no Mac yet).

**Tech Stack:** Android resources and Compose (Robolectric tests), Electron + electron-builder 26 + React DOM (vitest, Playwright e2e), Pillow 12 for the PNG sizes.

**Spec:** D373 and D475 in `docs/DECISIONS.md`; the user's brief `design/icon/brief.md` in the OneDrive folder above ("Final (approved 2026-11-19)").

**Work runs in:** worktree `.claude/worktrees/gymbro-logo`, branch `feat/gymbro-logo`, off `main` at `8f1ecf04`.

## Global Constraints

- Source folder (`SRC` below): `C:/Users/HighL/OneDrive/Projects/omnichannel-platform/design/icon/final/`. Copy files byte for byte; never edit the user's SVGs or PNGs. Read only from `SRC`; never write to the OneDrive folder.
- In-app logo only under the GymBro default look (D373): the Windows card keeps its `useBrand() === 'gymbro'` condition; Gold's look shows no logo. The Android sign-in screen always runs under the default look today, as the word does.
- The OS icon is always GymBro, whatever the company theme (D373).
- The logo's accessible name is the existing constant: Android `WORDMARK` (`ui/Wordmark.kt:17`), Windows `alt="GymBro"`. It is not a catalog string (it changes with D372).
- The logo is never mirrored in Hebrew/RTL.
- Load `frontend-design` before choosing the logo's size and spacing (D143/D144 tokens; dark mode is charcoal, D424). Keep the sign-in form usable at 200% font scale on a 360 x 640 dp phone and in a 1024 x 640 Windows window.
- Pair Android and Windows (D431): both sign-in screens and both OS icons change in this plan.
- Workers do not commit and do not touch `docs/`.

## Review Focus

- Dark mode: the plate's black ink outline on the charcoal background still reads as a plate (rim and lettering carry it); check by hand on both apps.
- Gold's look on Windows (`brand === 'golds'`): no logo and no empty gap where it was.
- Android 13+ themed icons on: the launcher shows the one-colour plate, not a filled square or a blank.
- The packaged Windows app (not only `dev`): the exe, the installer, the Start menu shortcut and the taskbar show the plate.
- Large font scale: the logo does not push the phone field or the send button off a small screen without scrolling.

---

### Task 1 (worker, Android): launcher icon, themed layer and the sign-in logo

All paths under `apps/android/app/src/`.

**Files:**
- Create: `main/res/mipmap-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/ic_launcher_foreground.png` (copied from `SRC/android/res/`), `main/res/mipmap-anydpi-v26/ic_launcher_round.xml`, `main/res/values/ic_launcher_background.xml` (copied; check that no other `ic_launcher_background` name exists), `main/res/drawable/ic_launcher_monochrome.xml`, `main/res/drawable-{mdpi,hdpi,xhdpi,xxhdpi,xxxhdpi}/brand_gymbro_logo.png`, `test/kotlin/dev/omni/pilot/LauncherIconTest.kt`
- Modify: `main/res/mipmap-anydpi-v26/ic_launcher.xml`, `main/AndroidManifest.xml:11` (add `android:roundIcon="@mipmap/ic_launcher_round"`), `main/kotlin/dev/omni/pilot/ui/Wordmark.kt`, `test/kotlin/dev/omni/pilot/onboarding/PhoneScreenTest.kt:136-152`
- Delete: `main/res/drawable-nodpi/android_icon_{background,foreground,monochrome}.png` once nothing references them (`grep -rn android_icon_ apps/android --include=*.xml --include=*.kt`)

- [ ] **Step 1: Tests.**
  - `LauncherIconTest` (Robolectric, `@Config(sdk = [33])`): `the launcher icon is adaptive with a monochrome layer` (`context.getDrawable(R.mipmap.ic_launcher)` is `AdaptiveIconDrawable`, `.monochrome != null`); `the round icon is the same adaptive icon` (`R.mipmap.ic_launcher_round`, `AdaptiveIconDrawable`, monochrome not null).
  - `PhoneScreenTest`: rename the first test to `the screen shows the logo, the heading and the legal line, and there is no sign-out button`; replace `assertTextEquals("GymBro")` with: the `wordmark` node has `contentDescription` `WORDMARK` (`assertContentDescriptionEquals`) and no text (`SemanticsProperties.Text` absent). Keep the second test (`on the code step the name stays …`) as it is.
- [ ] **Step 2:** Run (below): expected FAIL (`ic_launcher_round` unresolved; the wordmark has text and no description).
- [ ] **Step 3: Implement.**
  - `ic_launcher.xml` and `ic_launcher_round.xml`: `background @color/ic_launcher_background`, `foreground @mipmap/ic_launcher_foreground`, `monochrome @drawable/ic_launcher_monochrome`.
  - `ic_launcher_monochrome.xml`: a VectorDrawable, `108dp` square, one fill colour (`#FF000000`; Android tints it), drawn from the front plate of `SRC/icon-small.svg` (viewBox 1024): the rim ring (`r 348` outside, `r 284` inside, even-odd), the four spokes (`stroke-width 64` lines, as filled paths), the hub ring (`r 128` outside, the `r 64` hole cut out). Leave out the back plate, the mat and the glints. Place it the way `SRC/android-foreground.svg` places the plate (foreground scaled 0.75 into the safe zone; read that file's outer `transform`), so the themed icon lines up with the colour one.
  - `brand_gymbro_logo.png`: from `SRC/logo-1024.png` with Pillow (`Image.LANCZOS`, keep alpha), at the logo's display size in dp times 1, 1.5, 2, 3 and 4. Choose the display size with `frontend-design` (about 112-136 dp wide is a starting point; the word was 44 sp). Save the generating Python script outside the repo (`$TEMP`); commit only the PNGs.
  - `Wordmark.kt`: `Image(painterResource(R.drawable.brand_gymbro_logo), contentDescription = WORDMARK, modifier = modifier.fillMaxWidth().wrapContentWidth().size(<dp>).testTag("wordmark"))`; update the KDoc ("the app's mark on the sign-in screen"). No change at the call site (`onboarding/PhoneScreen.kt:100`).
- [ ] **Step 4:** Run:
  ```bash
  export ANDROID_HOME="$(cygpath -u 'C:/Users/HighL/AppData/Local/Android/Sdk')"
  (cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests 'dev.omni.pilot.LauncherIconTest' --tests 'dev.omni.pilot.onboarding.*')
  bash scripts/android-gate.sh
  ```
  Expected: exit 0; the gate ends with `android: tests ok`, lint clean.

### Task 2 (worker, Windows): app icon and the sign-in logo

All paths under `apps/desktop/`.

**Files:**
- Create: `build/icon.ico` (copied from `SRC/icon.ico`), `src/renderer/ui/brand/gymbro-logo.svg` (copied from `SRC/logo.svg`), `resources/icon.ico` only if the window icon needs a runtime copy (see Step 3)
- Modify: `electron-builder.yml` (`win.icon: build/icon.ico`; `nsis.installerIcon`, `nsis.uninstallerIcon` and `nsis.installerHeaderIcon` to the same file), `src/main/window.ts:40` (`icon` on the `BrowserWindow`), `src/renderer/auth/AuthCard.tsx:28-32`, `src/renderer/auth/auth.css:224` (`.auth-wordmark`), `test/renderer/auth/signin.test.tsx:185-193`, `e2e/launch.spec.ts:56`
- Test: also `test/main/` if a window-options test exists for `createMainWindow` (add the icon assertion there)

- [ ] **Step 1: Tests.**
  - `signin.test.tsx`: under the GymBro brand, `.auth-wordmark` is an `img` with `alt` `GymBro` whose `src` ends in `gymbro-logo.svg` (or the hashed asset name vitest gives it; assert on the `alt` and the tag if the name is hashed); under Gold's brand it is absent (keep the existing line 193 assertion).
  - `launch.spec.ts:56`: `await expect(page.getByRole('img', { name: 'GymBro' })).toBeVisible()`.
  - The window: if `test/main` has a test that captures `BrowserWindow` options, assert `icon` is set; otherwise none (Step 4's packaged check covers it).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/auth/signin.test.tsx`: expected FAIL (the wordmark is a `p` with text).
- [ ] **Step 3: Implement.**
  - `AuthCard.tsx`: `<img className="auth-wordmark" src={logoUrl} alt="GymBro" />` where `logoUrl` is the Vite asset import of `../ui/brand/gymbro-logo.svg`; keep the `wordmark` condition. CSS: size and spacing chosen with `frontend-design` so the card does not grow taller than today at 1024 x 640; `display: block; margin-inline: auto`.
  - The window icon: the packaged exe already carries `win.icon`, which the taskbar uses. Set `BrowserWindow.icon` only if `npx -y pnpm@12.4.1 --filter @omni/desktop dev` shows Electron's own icon in the taskbar; then ship the `.ico` through electron-vite's `?asset` import in `src/main/window.ts` (it lands inside `out/`, which `files:` already packs).
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`: both pass. Then a packaged check: `npx -y pnpm@12.4.1 --filter @omni/desktop exec electron-vite build` and `npx -y pnpm@12.4.1 --filter @omni/desktop exec electron-builder --win --dir --publish never`; report whether `release/win-unpacked/GymBro Staff Staging.exe` shows the plate in Explorer (read its icon with PowerShell `[System.Drawing.Icon]::ExtractAssociatedIcon(...)` saved to a PNG under `$TEMP`, and look at it). Do not run the e2e suite (the coordinator does).

### Task 3 (coordinator): assets for later, documents, checks

- [ ] **Step 1:** `docs/assets/gymbro/`: `logo.svg`, `icon.svg`, `icon-small.svg`, `icon-1024.png`, `icon-ios-1024.png` (for the SwiftUI app; O19, no Mac yet) copied unchanged from `SRC`.
- [ ] **Step 2:** Documents (byte-preserving Python script): `docs/DECISIONS.md` D475; `docs/FRONTEND_PLAN.md` line 13 (the plate is the GymBro logo and OS icon; it replaces the word on sign-in); `docs/pilot/LAUNCH_READINESS.md` O19 (the icon exists; the store listing and iOS icon set wait for D372's final name and a Mac); `docs/STATUS.md`; `docs/WORKLOG.md`; `FILE_MANIFEST.json` through `node scripts/update-manifest.mjs`.
- [ ] **Step 3:** `bash scripts/android-gate.sh`, `npx -y pnpm@12.4.1 test:desktop`, `npx -y pnpm@12.4.1 typecheck`, the desktop e2e `launch.spec.ts`. By hand: the emulator's launcher (themed icons off and on), the sign-in screen in Hebrew and English, light and dark; the Windows dev app's sign-in card in both looks.
- [ ] **Step 4:** Commit, push, open the PR, then the pre-merge review.
