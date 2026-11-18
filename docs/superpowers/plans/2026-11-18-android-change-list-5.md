# Android change list, part 5 (L18) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A nicer sign-in screen with the name GymBro on top, a line under "Send code" that links to the terms of use and the privacy policy, the same two links in Settings, and the GymBro default colours on every signed-out screen (L18), in the Android app and the Windows app.

**Architecture:** No server, contract or database change. A brand (`gymbro` or `golds`) joins the light/dark choice in each app's theme: `gymbro` is today's greys with a black (dark mode: near-white) accent in place of yellow, `golds` is today's look. Android picks the brand from the gate (a role at the branch means `golds`); Windows picks it from "signed in, or somebody has signed in on this PC before" (D371). The legal links are two fixed website addresses opened in the device's browser.

**Tech Stack:** Kotlin, Jetpack Compose Material 3, Robolectric; TypeScript, React DOM, Electron, Vitest; `packages/strings`, `packages/client-core`.

**Spec:** row L18 of [2026-11-11-android-change-list.md](2026-11-11-android-change-list.md) and the user's answers of 2026-11-18 (AskUserQuestion), recorded as D451 to D453 in `docs/DECISIONS.md`. D370, D371 and D373 are the earlier rules this builds on.

## Global Constraints

- The user's answers, 2026-11-18: links open "The website"; terms text "I draft, you publish"; "One line under the button"; top of the screen "The name GymBro in type"; colours "GymBro colours now"; Hebrew line "המשך הכניסה מהווה הסכמה"; "Yes, in Settings too".
- Addresses, exactly: `https://bookandry.com/terms` and `https://bookandry.com/privacy`. Both languages open the same pages (the site is English only today).
- Copy, approved by the user 2026-11-18. `legal.agree`: "המשך הכניסה מהווה הסכמה ל{terms} ול{privacy}." / "By continuing you agree to the {terms} and the {privacy}."; `legal.terms`: "תנאי השימוש" / "Terms of use"; `legal.privacy`: "מדיניות הפרטיות" / "Privacy policy". The heading under the name reuses `signIn.phoneInstead` ("כניסה עם מספר טלפון" / "Sign in with a phone number"). No other new copy: reuse an existing key or leave the element without text.
- The name on show is the literal `GymBro` (a constant in each app, not a catalog string; it changes with D372). It is always laid out left to right. It shows only under the `gymbro` brand (D373).
- GymBro default colours: every token equals today's token of the same mode except the accent pair. Light: accent `#111111`, on-accent `#FFFFFF`. Dark: accent `#F5F5F5`, on-accent `#111111`. No yellow appears on a signed-out screen. Under `golds` nothing changes.
- The signed-in look is fixed to `golds` until the operator's per-organization setting exists (D370 is only partly built by this plan; say so in the handoff).
- No change to sign-in behaviour: the same requests, errors, waits, back handling and test tags. The desk, pending and public branch screens keep their layout and only change colours.
- `frontend-design` skill before styling; Hebrew RTL and English LTR; dark mode charcoal (D424); a font scale of 1.3 must not clip the button texts.
- Library APIs that may be newer than mid-2026 (Compose `LinkAnnotation`, `TextLinkStyles`) are checked with context7 against the version in `apps/android/gradle/libs.versions.toml`.
- Generated files are never edited by hand: `npx -y pnpm@12.4.1 strings:kotlin` after a catalog change.
- Workers do not commit, push or touch `docs/`; the session owner commits after running the checks.
- Docs keep their line endings (byte-preserving script); after `git add`, `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.

## Behaviour

**Phone, number step**, top to bottom, no title bar: the name `GymBro` (large, heavy, centred); the heading `signIn.phoneInstead` (centred, a heading for screen readers); the session-ended and desk notices when present; the phone field; the error and the wait countdown when present; the primary button `phone.send`; the legal line (small, muted, centred, the two names underlined in the text colour). Then a help group: `phone.neutral`, the branch WhatsApp button when the branch has an https link, and `branch.open`. On a screen taller than the content the help group sits at the bottom of the screen; on a short screen or with the keyboard open the screen scrolls in that order and nothing is pinned over the content.

**Phone, code step:** the name stays on top; the heading and the legal line are not shown; the rest is as today (sent-to line, code boxes, verify, send again, reception instead, the help group).

**Legal line:** a tap on a name opens its address in the browser. It is one sentence built from `legal.agree`, with `legal.terms` and `legal.privacy` in the places of `{terms}` and `{privacy}`.

**Settings (both apps):** two quiet entries directly above "Sign out": `legal.privacy`, then `legal.terms`, opening the same addresses.

**Brand, phone:** `golds` when the account has at least one role at the pilot branch (the gate's own test for Home, also used on the form-of-address screen); otherwise `gymbro`: no session, the pending screen, the public branch page before sign-in, the retry screen. The start-up splash is the page colour only, so nothing flashes.

**Brand, Windows:** `golds` when signed in, or when `localStorage` holds `omni.desktop.brand` = `golds`; otherwise `gymbro`. The key is written when any sign-in completes (code, PIN or reception approval) and is never removed, also when every remembered person is forgotten (D371). Any other stored value, or storage that throws, means `gymbro`. Every pre-app screen that uses `AuthCard` follows the rule, the update screens included.

**Windows sign-in pages:** under `gymbro` the backdrop is grey (no amber or yellow layer) and the card shows the name `GymBro` above its title; under `golds` they are as today. The legal line sits under the "Send code" button of the number form, under both brands. The remembered-people page and the PIN page get no legal line.

## Review Focus

- A phone whose session is revoked while a signed-in screen is open: the app returns to the sign-in screen in GymBro colours with the chosen light/dark mode kept, and a new sign-in brings yellow back without restarting the app.
- The legal line in Hebrew: the two links cover exactly "תנאי השימוש" and "מדיניות הפרטיות" (not the prefixed "ל" and "ול"), the full stop ends the sentence on the left, and at a 1.3 font scale it wraps without cutting a link.
- A small phone (360 x 640 dp) with the keyboard open on the number step: the "Send code" button and the legal line can be scrolled into view, and the help group never covers them.
- A PC where `omni.desktop.brand` holds an unexpected value, or where storage throws: the grey look, no crash; a PC with the key and no remembered people: still yellow, no GymBro name.
- An address that only looks like a legal link (`https://bookandry.com.evil.example/terms`, `http://bookandry.com/terms`, `https://bookandry.com/terms/x`, `https://bookandry.com/privacy?x=1`) is not opened by the Windows app's link filter.
- Dark mode under `gymbro`: the primary button is a near-white fill with dark text, its disabled and busy states stay readable, and the code boxes' focus outline is visible.

---

### Task 1: decisions and strings (session owner)

**Files:** `docs/DECISIONS.md`, `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, the generated Kotlin lookup.

- [ ] Add D451 (the sign-in screen and the name in type), D452 (GymBro colours on signed-out screens, the brand rules) and D453 (terms and privacy: website links, the line, Settings, the terms draft) with their sources.
- [ ] Add `legal.agree`, `legal.terms`, `legal.privacy` to both catalogs (values in Global Constraints), next to the `signIn.*` keys.
- [ ] Run `npx -y pnpm@12.4.1 strings:kotlin`, then `npx -y pnpm@12.4.1 --filter @omni/strings test`. Expected: all pass, `K.LEGAL_AGREE`, `K.LEGAL_TERMS`, `K.LEGAL_PRIVACY` exist.

**Produces:** the three keys for Tasks 2 and 3.

### Task 2 (Android): brand colours, the sign-in screen, the legal line, Settings

**Files** (under `apps/android/app/src/main/kotlin/dev/omni/pilot/` unless a full path is given):
- Modify: `ui/theme/Tokens.kt`, `ui/theme/Theme.kt`, `shell/AppRoot.kt`, `onboarding/PhoneScreen.kt`, `account/SettingsScreen.kt`, `ui/Screen.kt` only if the bottom-aligned help group needs it.
- Create: `ui/theme/Brand.kt`, `ui/Wordmark.kt`, `ui/LegalLinks.kt`.
- Test (under `apps/android/app/src/test/kotlin/dev/omni/pilot/`): `ui/theme/TokensTest.kt`, new `ui/theme/BrandTest.kt`, new `ui/LegalLinksTest.kt`, `onboarding/PhoneScreenTest.kt`, `account/SettingsScreenTest.kt`, `testing/ComposeHelpers.kt` only to pass a brand through.

**Interfaces (produces):**
- `enum class Brand { gymbro, golds }` and `fun brandFor(me: Me?, pilotBranchId: String): Brand` in `ui/theme/Brand.kt` (use the real type of `gate.me` and of the branch id; `golds` exactly when `rolesAt(me, pilotBranchId)` is not empty).
- `Tokens.gymbroLight`, `Tokens.gymbroDark`: copies of `Tokens.light` and `Tokens.dark` with the accent pair of Global Constraints. `fun Tokens.colors(brand: Brand, dark: Boolean): OmniColors`.
- `OmniTheme(preference, layoutDirection, brand: Brand = Brand.golds, content)`. `isDarkTheme()` keeps working under both brands.
- `const val WORDMARK = "GymBro"` and `@Composable fun Wordmark(modifier: Modifier = Modifier)` in `ui/Wordmark.kt`: test tag `wordmark`, left to right, `FontWeight.Black`, 44 sp, letter spacing -0.02 em, the text colour.
- `object LegalLinks { const val TERMS = "https://bookandry.com/terms"; const val PRIVACY = "https://bookandry.com/privacy" }`, `fun legalText(sentence: String, terms: String, privacy: String, linkStyle: TextLinkStyles): AnnotatedString` (pure: `sentence` is `legal.agree` already filled with the two names; it finds each name's one occurrence, in whichever order they come, and attaches `LinkAnnotation.Url` to it) and `@Composable fun LegalLine(modifier: Modifier = Modifier)` (test tag `legal-line`) in `ui/LegalLinks.kt`. The sentence is filled with the real names, never with markers: the strings package puts a hyphen after a Hebrew prefix letter when the value is not Hebrew.

- [ ] **Step 1: failing tests.**
  - `TokensTest`: `gymbroLight.accent == Color(0xFF111111)`, `gymbroLight.onAccent == Color(0xFFFFFFFF)`, `gymbroDark.accent == Color(0xFFF5F5F5)`, `gymbroDark.onAccent == Color(0xFF111111)`; every other field of each equals the same field of `light` / `dark`; `Tokens.colors(Brand.golds, false) == Tokens.light`.
  - `BrandTest`: no `me` gives `gymbro`; a `me` with no role at the branch gives `gymbro`; a `me` with a role at another branch only gives `gymbro`; a `me` with a role at the branch gives `golds`.
  - `LegalLinksTest` (Robolectric not needed if `legalText` is pure): for the Hebrew and the English catalog values, the result's text is the sentence with both names in place and ends with "."; it has exactly two link annotations; the one over `LegalLinks.TERMS` covers exactly the terms name and the one over `LegalLinks.PRIVACY` exactly the privacy name; a sentence with the privacy name before the terms name still links each name to its own address.
  - `PhoneScreenTest`: replace "the title is sign-in" with: `wordmark` is shown with text "GymBro", the heading `signIn.phoneInstead` is shown on the number step, no top bar title "כניסה"; `legal-line` exists on the number step and not on the code step; `wordmark` exists on the code step; the heading does not exist on the code step. Every other existing test stays and passes unchanged.
  - `SettingsScreenTest`: tags `settings-privacy` and `settings-terms` exist, in that order, above the sign-out button; a tap on each calls the provided `UriHandler` with `LegalLinks.PRIVACY` / `LegalLinks.TERMS`.
- [ ] **Step 2:** run them (`bash "$TEMP/omni-meta/atest.sh" <repo> TokensTest BrandTest LegalLinksTest PhoneScreenTest SettingsScreenTest`); expected: fail to compile or fail.
- [ ] **Step 3: implement.** `AppRoot` passes `brandFor(gate.me, services.pilotBranchId)` to `OmniTheme`. `PhoneScreen` follows Behaviour (`Screen(title = null)`); Settings adds two `ButtonVariant.Quiet` buttons through `LocalUriHandler`. Nothing under `ui/` may read a yellow literal; all colour comes from `LocalOmniColors`.
- [ ] **Step 4:** the five test classes pass; then the full gate, `bash "$TEMP/omni-meta/l17/gate.sh" <repo>` (unit tests, lint, debug APK, drift checks). Expected: `BUILD SUCCESSFUL` and no failed test.
- [ ] **Step 5:** report changed files and the test counts. No commit.

### Task 3 (Windows): the same in the Electron app

**Files:**
- Modify: `packages/client-core/src/theme.ts`, `apps/desktop/src/renderer/ui/tokens.css.ts`, `apps/desktop/src/renderer/app/Providers.tsx`, `apps/desktop/src/renderer/app/App.tsx`, `apps/desktop/src/renderer/auth/AuthCard.tsx`, `auth/auth.css`, `auth/backdrop.css`, `auth/PhoneSignIn.tsx`, `apps/desktop/src/renderer/account/AccountPage.tsx`, `apps/desktop/src/main/links.ts`.
- Create: `packages/client-core/src/legal.ts`, `apps/desktop/src/renderer/auth/LegalLine.tsx`, `apps/desktop/src/renderer/app/brand.ts`.
- Test: the client-core theme test (create `packages/client-core/test/theme.test.ts` if none exists), `apps/desktop/test/renderer/auth/signin.test.tsx`, `apps/desktop/test/renderer/backdrop.test.tsx`, `apps/desktop/test/renderer/account.test.tsx`, the test file of `main/links.ts`, new `apps/desktop/test/renderer/brand.test.ts`; the e2e specs under `apps/desktop/e2e` that open the sign-in page.

**Interfaces (produces):**
- `packages/client-core/src/theme.ts`: `export type Brand = 'gymbro' | 'golds'` and `export const brandTokens: Record<Brand, Record<ThemeName, ThemeColors>>`, where `brandTokens.golds` is the existing `tokens` object (which stays exported) and `brandTokens.gymbro` differs only in `accent` and `onAccent` (Global Constraints).
- `packages/client-core/src/legal.ts`: `export const legalLinks = { terms: 'https://bookandry.com/terms', privacy: 'https://bookandry.com/privacy' } as const`, exported the way the package's other modules are.
- `apps/desktop/src/renderer/app/brand.ts`: `export const BRAND_KEY = 'omni.desktop.brand'`, `export function rememberedBrand(): Brand` (reads the key; anything but `'golds'`, or a throw, gives `'gymbro'`), `export function rememberBrand(): void` (writes `'golds'`, swallowing a storage error), `export function brandOf(signedIn: boolean): Brand`.
- `themeVars(name, brand = 'golds')` and `applyThemeVars(el, name, brand = 'golds')`; the theme provider also sets `document.documentElement.dataset.brand`.
- `AuthCard` shows `<p class="auth-wordmark" dir="ltr">GymBro</p>` above its title when the brand on the document is `gymbro`; `LegalLine` renders one `<p class="auth-legal">` with two `<a target="_blank" rel="noreferrer">`; it fills `legal.agree` with the two real names (never markers, see Task 2) and cuts the sentence at each name.

- [ ] **Step 1: failing tests.**
  - client-core: `brandTokens.golds.light === tokens.light`; for `light` and `dark`, `brandTokens.gymbro[m]` equals `tokens[m]` in every key except `accent` and `onAccent`, whose values are those of Global Constraints.
  - `brand.test.ts`: no key gives `gymbro`; `'golds'` gives `golds`; `'x'` gives `gymbro`; a `localStorage.getItem` that throws gives `gymbro`; `brandOf(true)` is `golds` whatever is stored; `rememberBrand()` then `rememberedBrand()` is `golds`.
  - `signin.test.tsx`: on a PC with no key the first sign-in page shows "GymBro" in `.auth-wordmark` and `<html data-brand="gymbro">`; with the key set there is no `.auth-wordmark` and `data-brand="golds"`; the number form shows the legal sentence in Hebrew with two links whose `href` are the two addresses and whose texts are "תנאי השימוש" and "מדיניות הפרטיות", and in English likewise; the remembered-people page and the PIN page have no `.auth-legal`; completing a sign-in in the test writes the key.
  - `backdrop.test.tsx`: unchanged assertions still pass (the component is not changed; only the style sheet gains a `:root[data-brand='gymbro'] .backdrop` rule with no `--accent`, `--amber` or palette colour in it; assert that with a `?raw` import of the CSS).
  - `account.test.tsx`: two links, privacy then terms, before the sign-out button, with the two addresses.
  - links test: `isExternalHref` (or the function that guards `shell.openExternal`) admits exactly the two addresses and refuses the four look-alikes of Review Focus.
- [ ] **Step 2:** run them (`npx -y pnpm@12.4.1 --filter @omni/client-core test`, `npx -y pnpm@12.4.1 --filter @omni/desktop test`; use the package names in each `package.json`); expected: the new cases fail.
- [ ] **Step 3: implement.** The brand is `brandOf(signedIn)` wherever the theme provider is mounted; `rememberBrand()` runs in the handler that completes a sign-in in `App.tsx`. The grey backdrop keeps the three-layer structure and the pointer drift, in greys taken from `--text`, `--muted`, `--charcoal` and `--bg`. The name is set in the card's existing font family at weight 900, about 2.5 rem, letter spacing -0.02 em, centred. The legal line is small and muted, its links underlined in the text colour; in Settings the two links use the quiet button style.
- [ ] **Step 4:** both packages' tests pass, then `npx -y pnpm@12.4.1 typecheck` from the root and the desktop e2e (`test:e2e`), updated where a spec read the sign-in page. Expected: no failures.
- [ ] **Step 5:** report changed files and the test counts. No commit.

### Task 4: checks, a look by hand, documents (session owner)

- [ ] Run the Android gate, the strings, client-core and desktop tests, the root typecheck and the desktop e2e again after both workers; quote the result lines.
- [ ] Emulator: `bash scripts/android-device.sh`, sign out, and look at the number step and the code step in Hebrew and English, light and dark, at font scale 1.0 and 1.3, on the 360 dp wide profile; tap both links; sign in and check that yellow is back and that Settings has the two entries. Screenshots only for judging the look.
- [ ] Windows: the sign-in page with and without `omni.desktop.brand`, light and dark (the e2e run's screenshots or a dev run).
- [ ] `docs/STATUS.md` (one line), `docs/WORKLOG.md` (handoff entry, with the two L17 leftovers that so far live only in PR 133's review comment), the L18 row of the list plan, `docs/pilot/LAUNCH_READINESS.md` A4 (the in-app link exists; the policy and the terms are still drafts, the terms page not yet live).
- [ ] Commit, push, open the pull request; merge only through the `pre-merge-review` skill.
