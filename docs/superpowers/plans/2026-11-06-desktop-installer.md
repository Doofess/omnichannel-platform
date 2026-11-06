# Windows Installer and Updates Implementation Plan (desktop plan 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the Windows staff app as an unsigned per-user NSIS installer published to a public releases-only repository, with a click-to-update icon, an update at the next start, and a server-enforced minimum version.

**Architecture:** electron-builder packages `apps/desktop` (electron-vite output) into an NSIS installer. electron-updater, driven by one main-process `UpdateService`, reads the feed from the public repository and reports its state to the renderer over the existing narrow IPC bridge. The API refuses desktop requests whose `x-desktop-version` header is below `DESKTOP_MIN_VERSION` with `426 CLIENT_UPDATE_REQUIRED`. A release script on the user's PC builds, checks and uploads a release with `gh`.

**Tech Stack:** Electron 45, electron-vite 6, electron-builder 26.18.x, electron-updater 6.8.x (check both on npm and pin exact versions; electron-builder 27 and electron-updater 7 are not released and change the APIs: `autoInstallEvent`, `quitAndInstall({...})`, fail-closed `publisherName`), Hono, Zod, Vitest, `gh`.

**Spec:** decisions D359-D364 in `docs/DECISIONS.md` (the user's answers of 2026-11-06), with D248 (electron-builder NSIS), D252 (closing signs out), D254 (plan 3 scope, Azure Artifact Signing), D119 (phone apps only through the stores) and LAUNCH_READINESS W1-W3.

## Global Constraints

- Unsigned for staging (D359). The signing step exists behind `--sign` and stays off; nothing is bought or created on Azure.
- Feed and downloads only from the public repository `Doofess/gymbro-desktop-releases`, which holds no code (D360). The private code repository is never a feed and no token ships in the app.
- Release builds run on the user's Windows PC (D361); no GitHub Actions workflow for releases.
- Update flow (D362): the round icon appears in the title bar as soon as a newer version exists; nothing downloads before the click; the click asks for confirmation (the restart signs out, D252), then downloads with progress, installs and restarts.
- Not clicked (D363): at the next start, before the sign-in screen, the app checks (5 s limit), downloads with a progress bar, installs and reopens. A failed or timed-out check or download goes on to sign-in. Closing stays instant (`autoInstallOnAppQuit = false`).
- Minimum version (D364): `426 CLIENT_UPDATE_REQUIRED` from any API call turns the app into a full-screen "Update required" with the update button.
- Unpackaged runs (`electron-vite dev`, the e2e `--mode test` build) never check for updates and never show the icon.
- Hebrew is impersonal (no gendered verb forms), as in `importApproval.*`; every new string is in the list below and needs the user's approval before it ships.
- Secrets and environment values only through `op run --env-file` with `op://` references (D199); never read `.env` files.

## Rulings in this plan (Claude, not user-confirmed)

1. One-click per-user NSIS (`oneClick: true`, `perMachine: false`): installs to `%LOCALAPPDATA%\Programs` without administrator rights, so updates never ask for UAC. Cost if wrong: each Windows account on a shared PC installs its own copy.
2. Staging builds use app id `il.gymbro.staff.staging` and product name `GymBro Staff Staging`; production later gets `il.gymbro.staff` and its own feed. The AppUserModelID follows the app id (notifications need them equal). Cost if wrong: a rename before production.
3. Staging releases may come from any pushed branch (the release notes name the commit and branch), so the live walkthrough runs before merge; production releases will require `main`. The release version is not committed (main is protected): the script passes it with `-c.extraMetadata.version=X.Y.Z` and tags the code commit `desktop-vX.Y.Z`. Cost if wrong: versions live in tags and releases only.
4. electron-updater's `github` provider, uploads by `gh release upload` (`--publish never` in electron-builder), so no token is ever handed to electron-builder.
5. While running, the app checks at sign-in and then every 60 minutes.
6. The minimum-version check reads only `x-desktop-version`; requests without it (Android, tools) are never blocked. A malformed header counts as below the minimum when one is set.
7. The Electron fuses deferred by plan 1 (`index.ts` comment) are set in the packaging config: `runAsNode` off, `enableNodeOptionsEnvironmentVariable` off, `enableNodeCliInspectArguments` off, `enableEmbeddedAsarIntegrityValidation` on, `onlyLoadAppFromAsar` on.

## Review Focus

1. **Install through the sign-out on quit.** `before-quit` prevents the first quit to sign out (`index.ts:94-100`). `quitAndInstall` must still sign out and then install and relaunch, not exit without installing or hang. Test: Task 2 `install_signs_out_then_quits_into_the_installer`, and the packaged check in Task 6.
2. **No network or a broken feed at start.** Offline, DNS failure, a GitHub 5xx or rate limit, or a `latest.yml` missing from the release. Expected: sign-in appears within about 5 s, no icon, no error screen. Test: Task 2 `startup_check_failure_or_timeout_goes_on_to_sign_in`.
3. **A download that fails halfway.** Expected: the dialog shows the failure, the icon stays, the app keeps working, and the next click starts again. Test: Task 2 `a_failed_download_returns_to_available`, Task 4 `download_failure_shows_failed_and_keeps_the_icon`.
4. **Version order.** `0.10.0` is newer than `0.9.0`; an equal version never blocks; a header without the minimum set never blocks. Tests: Task 2 `compares_versions_numerically` (`compareVersions('0.10.0','0.9.0') > 0`, `('1.2.3','1.2.3') === 0`, `('1.2.3-beta','1.2.3') === 0`, `('0.1','0.1.0')` throws `RangeError`) and Task 3 `equal_or_newer_passes`.
5. **Packaging a pnpm workspace.** main-process dependencies that electron-vite leaves external (for example `@supabase/supabase-js`) must be inside the asar, and the workspace packages bundled. Expected: the installed app starts and reaches sign-in. Test: Task 1 step "packaged smoke"; Task 6 install check.

## Hebrew and English strings for the user's approval

Catalogue keys in `packages/strings/src/catalog.en.ts` / `catalog.he.ts`:

| Key | English | Hebrew |
|---|---|---|
| `update.available` | Update available | יש עדכון זמין |
| `update.confirmTitle` | Update the app | עדכון האפליקציה |
| `update.confirmBody` | Download version {version}, install it and restart the app? You'll be signed out. | להוריד את גרסה {version}, להתקין אותה ולהפעיל מחדש את האפליקציה? החשבון יתנתק. |
| `update.confirm` | Update and restart | עדכון והפעלה מחדש |
| `update.downloading` | Downloading the update… {percent}% | הורדת העדכון… {percent}% |
| `update.installing` | Installing the update… | התקנת העדכון… |
| `update.failed` | The update could not be downloaded. Try again later. | לא ניתן היה להוריד את העדכון. כדאי לנסות שוב מאוחר יותר. |
| `update.startTitle` | Updating the app | האפליקציה מתעדכנת |
| `update.requiredTitle` | Update required | נדרש עדכון |
| `update.requiredBody` | This version is no longer supported. Update the app to keep working. | הגרסה הזו כבר לא נתמכת. צריך לעדכן את האפליקציה כדי להמשיך לעבוד. |
| `update.requiredNone` | No update was found. Check the internet connection and try again. | לא נמצא עדכון. צריך לבדוק את החיבור לאינטרנט ולנסות שוב. |
| `update.retry` | Try again | ניסיון נוסף |

Error text in `packages/strings/src/errors.ts`:

| Code | English | Hebrew |
|---|---|---|
| `CLIENT_UPDATE_REQUIRED` | This version of the app is no longer supported. Update it to continue. | הגרסה הזו של האפליקציה כבר לא נתמכת. צריך לעדכן אותה כדי להמשיך. |

## File map

- `apps/desktop/electron-builder.yml` (new): packaging, NSIS, publish feed, fuses.
- `apps/desktop/.env.staging.op` (new): `op://` references for the staging `MAIN_VITE_*` values; no values.
- `apps/desktop/src/main/config.ts`, `index.ts`: app id from `MAIN_VITE_APP_ID`; the update service wired in.
- `apps/desktop/src/main/updater.ts` (new): `UpdateService`.
- `apps/desktop/src/main/version-header.ts` (new): the fetch wrapper adding `x-desktop-version` and spotting 426.
- `apps/desktop/src/shared/bridge.ts`, `src/preload/index.ts`, `src/main/ipc.ts`: update channels.
- `apps/desktop/src/renderer/update/` (new): `UpdateButton.tsx`, `UpdateDialog.tsx`, `StartupUpdate.tsx`, `UpdateRequired.tsx`, `useUpdate.ts`, `update.css`.
- `apps/desktop/src/renderer/app/App.tsx`, `TitleBar.tsx` usage: the gate and the icon.
- `apps/api/src/env.ts`, `apps/api/src/http/client-version.ts` (new), `apps/api/src/app.ts`: the minimum-version middleware.
- `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts`, catalogues, Android `Generated.kt` (generated), OpenAPI (if 426 is listed).
- `scripts/desktop-release.mjs` (new) and `scripts/desktop-release/*.mjs` helpers; `docs/pilot/DESKTOP_RELEASE.md` (new runbook).
- Docs: `docs/pilot/LAUNCH_READINESS.md` (W2, W3), `docs/STATUS.md`, `docs/INFRASTRUCTURE.md` (the releases repository), `docs/WORKLOG.md`.

## Commands used throughout

- One desktop test file: `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run <file>`; the suite: `npx -y pnpm@12.4.1 test:desktop`.
- API: `npx vitest run --project api <file>`; domain: `npx vitest run --project domain <path>`.
- Types: `npx -y pnpm@12.4.1 typecheck`. Android strings: `npx tsx packages/strings/scripts/generate-kotlin.ts` (then `--check`).
- Library APIs: query context7 (`/electron-userland/electron-builder`) for electron-builder 26 and electron-updater 6 before relying on a signature; the docs default to the unreleased v27.

---

### Task 1: Packaging config and the per-environment app id

**Files:**
- Create: `apps/desktop/electron-builder.yml`, `apps/desktop/.env.staging.op`, `apps/desktop/test/main/packaging.test.ts`
- Modify: `apps/desktop/package.json` (devDependency `electron-builder` exact 26.18.x, dependency `electron-updater` exact 6.8.x, script `"package": "electron-builder --win nsis --x64 --publish never"`, `"description"` drop "unpackaged until plan 3"), `apps/desktop/src/main/config.ts`, `apps/desktop/src/env.d.ts`, `apps/desktop/electron.vite.config.ts` (test value `MAIN_VITE_APP_ID: 'il.gymbro.staff.test'`), `apps/desktop/src/main/index.ts:21-23`, `apps/desktop/.gitignore` (`release/`), `pnpm-lock.yaml`

**Interfaces:**
- Produces: `DesktopConfig.appId: string` (from `MAIN_VITE_APP_ID`, required); `app.setAppUserModelId(config.appId)` — `loadConfig()` moves above that call.
- `electron-builder.yml`: `appId: il.gymbro.staff.staging`, `productName: GymBro Staff Staging`, `directories.output: release`, `files: [out/**, package.json]`, `asar: true`, `win.target: nsis` x64, `nsis: {oneClick: true, perMachine: false, deleteAppDataOnUninstall: false}`, `artifactName: '${productName}-Setup-${version}.${ext}'` (keeps `${version}` for differential updates), `publish: {provider: github, owner: Doofess, repo: gymbro-desktop-releases, releaseType: release}`, `electronFuses` per ruling 7.
- `.env.staging.op`: `MAIN_VITE_API_URL`, `MAIN_VITE_SUPABASE_URL`, `MAIN_VITE_SUPABASE_PUBLISHABLE_KEY`, `MAIN_VITE_PILOT_BRANCH_ID`, `MAIN_VITE_BRANCH_WHATSAPP_URL` as `op://Projects/GymBro staging - API keys/<field>` references (read the item's field names with `op item get --format json` piping only the field labels, never values), plus the literal `MAIN_VITE_APP_ID=il.gymbro.staff.staging`. If a field is missing from 1Password, stop and report which; the user adds it.

- [ ] **Step 1: Write the failing tests** in `packaging.test.ts`: `packaging_is_per_user_one_click_nsis` (parse the yml with the `yaml` package already in the lockfile, or add it as a devDependency; assert `nsis.oneClick === true`, `nsis.perMachine === false`, `win.target` includes `nsis`); `feed_is_the_public_releases_repo` (`publish.provider === 'github'`, `owner === 'Doofess'`, `repo === 'gymbro-desktop-releases'`, no `private`/`token` key); `fuses_close_node_entry_points` (the five fuse values of ruling 7); `artifact_name_keeps_the_version` (`artifactName` contains `${version}`). Add to the existing config test (or a new `test/main/config.test.ts`): `app_id_is_required` (missing `MAIN_VITE_APP_ID` throws naming it).
- [ ] **Step 2: Run them; expect FAIL** (file missing, `appId` undefined).
- [ ] **Step 3: Implement** the yml, the config field, the env typing and the `index.ts` change; install the two packages.
- [ ] **Step 4: Run the tests; expect PASS.** Then the desktop suite and typecheck.
- [ ] **Step 5: Packaged smoke (Review Focus 5).** `cd apps/desktop && op run --env-file .env.staging.op -- npx electron-vite build && npx electron-builder --win dir --x64 --publish never -c.extraMetadata.version=0.0.1`, then start `release/win-unpacked/GymBro Staff Staging.exe` and confirm the sign-in screen renders (screenshot or window title through PowerShell), then stop that PID only. Expected: no "Cannot find module" in the console. If a dependency is missing from the asar, fix it in the config (not by bundling everything) and note the ruling.
- [ ] **Step 6: Commit** `feat(desktop): electron-builder NSIS packaging, staging app id and fuses`.

### Task 2: The update service in the main process

**Files:**
- Create: `apps/desktop/src/main/updater.ts`, `apps/desktop/test/main/updater.test.ts`, `packages/api-contract/src/version.ts`, `packages/api-contract/test/version.test.ts` (exported from the package index)
- Modify: `apps/desktop/src/shared/bridge.ts` (channels and types), `apps/desktop/src/preload/index.ts`, `apps/desktop/src/main/ipc.ts`, `apps/desktop/src/main/index.ts` (create the service, quit sequencing), `apps/desktop/test/main/ipc.test.ts`

**Interfaces:**
- Consumes: Task 1's packaged build (for the manual check only).
- Produces (`bridge.ts`):
  ```ts
  export type UpdateState =
    | { kind: 'off' }                                    // unpackaged or test build
    | { kind: 'none' }
    | { kind: 'checking' }
    | { kind: 'available'; version: string }
    | { kind: 'downloading'; version: string; percent: number }   // 0-100, integer
    | { kind: 'installing'; version: string }
    | { kind: 'failed'; version: string };                 // download failed; the icon stays
  export interface UpdateStatus { state: UpdateState; required: boolean; startup: 'pending' | 'done' }
  ```
  Channels: `updateStatus: 'desktop:update:status'` (invoke → `UpdateStatus`), `updateStartup: 'desktop:update:startup'` (invoke → `UpdateStatus` once the startup step is over or the app is restarting), `updateInstall: 'desktop:update:install'` (invoke → `BridgeResult<null>`), `updateChanged: 'desktop:update:changed'` (main → renderer, `UpdateStatus`). Preload: `window.desktop.update.{status, startup, install, onChanged}`.
- `updater.ts`:
  ```ts
  export interface UpdaterPort {            // the slice of electron-updater's autoUpdater used here
    checkForUpdates(): Promise<{ updateInfo: { version: string } } | null>;
    downloadUpdate(): Promise<unknown>;
    quitAndInstall(isSilent: boolean, isForceRunAfter: boolean): void;
    on(event: 'download-progress', cb: (p: { percent: number }) => void): void;
  }
  export function createUpdateService(deps: {
    enabled: boolean; currentVersion: string; updater: UpdaterPort;
    signOut: () => Promise<void>; emit: (s: UpdateStatus) => void;
    startupTimeoutMs?: number /* 5000 */; intervalMs?: number /* 3_600_000 */;
    setTimer?: typeof setTimeout; clearTimer?: typeof clearTimeout;
  }): {
    status(): UpdateStatus;
    runStartup(): Promise<UpdateStatus>;   // D363
    check(): Promise<void>;                // D362: sets available, never downloads
    install(): Promise<BridgeResult<null>>; // download with progress, sign out, quitAndInstall(true, true)
    markRequired(): void;                  // D364, from Task 3's fetch wrapper
    startPolling(): void; stopPolling(): void;
  };
  ```
  `index.ts` sets `autoUpdater.autoDownload = false`, `autoUpdater.autoInstallOnAppQuit = false`, `enabled = app.isPackaged`, runs `check()` on sign-in (`onSignedIn`) and `startPolling()`. Before `quitAndInstall`, the service signs out itself and `index.ts` lets the next `before-quit` through (set `quitting = true` through a `prepareQuit()` hook passed in deps or exported flag) so the installer runs.

- [ ] **Step 1: Write the failing tests** in `updater.test.ts` with a fake `UpdaterPort` and fake timers:
  - `off_when_not_packaged`: `enabled:false` → `status().state.kind === 'off'`; `runStartup()` resolves `{startup:'done'}` without calling `checkForUpdates`.
  - `check_sets_available_and_never_downloads`: fake returns version `0.2.0` with current `0.1.0` → state `available`/`0.2.0`; `downloadUpdate` not called.
  - `same_or_older_version_is_none`: `0.1.0` and `0.0.9` → `none`.
  - `startup_installs_a_newer_version`: `runStartup()` → `downloading` with percents emitted from `download-progress` (rounded integers), then `signOut` called, then `quitAndInstall(true, true)` called, in that order.
  - `startup_check_failure_or_timeout_goes_on_to_sign_in` (Review Focus 2): rejecting `checkForUpdates` → `{startup:'done'}`, state `none`; a check that never resolves → `{startup:'done'}` after 5000 ms of fake time; a download rejecting at startup → `{startup:'done'}`, no `quitAndInstall`.
  - `install_signs_out_then_quits_into_the_installer` (Review Focus 1): `install()` from `available` → `downloading` … → `installing`, `signOut` resolved before `quitAndInstall(true, true)`; a second `install()` while downloading returns without a second `downloadUpdate`.
  - `a_failed_download_returns_to_available` (Review Focus 3): rejecting `downloadUpdate` → state `failed` with the version, `install()` resolves `{ok:false, network:true}`; a later `install()` downloads again.
  - `polling_checks_hourly_and_stops`: `startPolling()` → one `checkForUpdates` per 3 600 000 ms; `stopPolling()` stops it.
  - `required_is_sticky_and_emitted`: `markRequired()` → `status().required === true` and `emit` called.
  In `ipc.test.ts`: `update_channels_require_a_trusted_sender` for the three invoke channels.
- [ ] **Step 2: Run; expect FAIL** (module missing).
- [ ] **Step 3: Implement** `packages/api-contract/src/version.ts` (`compareVersions`, see Task 3's Interfaces, with its test `compares_versions_numerically` written first in this task), then `updater.ts`, the channels, preload and IPC, and the `index.ts` wiring.
- [ ] **Step 4: Run the tests; expect PASS**; then the desktop suite and typecheck.
- [ ] **Step 5: Commit** `feat(desktop): update service with click-to-update and update at next start`.

### Task 3: Minimum version on the API and the version header

**Files:**
- Create: `apps/api/src/http/client-version.ts`, `apps/api/test/client-version.test.ts`, `apps/desktop/src/main/version-header.ts`, `apps/desktop/test/main/version-header.test.ts`
- Modify: `apps/api/src/env.ts` (`DESKTOP_MIN_VERSION: z.string().regex(/^\d+\.\d+\.\d+$/).optional()`), `apps/api/src/app.ts` (middleware on `/api/v1/*` before the auth guard), `packages/booking-domain/src/errors.ts` (`CLIENT_UPDATE_REQUIRED: 426`), `packages/booking-domain/test/errors.test.ts` (count +1), `packages/strings/src/errors.ts`, Android `Generated.kt` (regenerated), OpenAPI only if `scripts/openapi/check.mjs` requires the new code, `apps/desktop/src/main/index.ts` (pass `withDesktopVersion(...)` as `fetch` to `createAuthService` and wherever main builds API clients), `docs/pilot/DATA_MODEL_AND_API.md` (the header and the error)

**Interfaces:**
- From Task 2, `packages/api-contract/src/version.ts`: `export function compareVersions(a: string, b: string): number` (negative, 0, positive; numeric `major.minor.patch`, anything after `-` ignored; a malformed input throws `RangeError`).
- `client-version.ts`: `export function clientVersionMiddleware(min: string | undefined): MiddlewareHandler` — when `min` is set and the request has `x-desktop-version`, a version below `min` or a malformed one answers the standard problem body with code `CLIENT_UPDATE_REQUIRED`, status 426; otherwise `next()`.
- `version-header.ts`: `export function withDesktopVersion(fetchImpl: typeof fetch, opts: { apiUrl: string; version: string; onUpdateRequired: () => void }): typeof fetch` — adds `x-desktop-version` only to requests whose URL starts with `apiUrl`; calls `onUpdateRequired` when such a response is 426 (body not consumed; clone if read).

- [ ] **Step 1: Write the failing tests:**
  - `client-version.test.ts`: `no_minimum_never_blocks`, `requests_without_the_header_are_never_blocked` (min `0.2.0`, no header → 200 on `GET /api/v1/auth/configuration`), `an_older_desktop_gets_426_client_update_required` (header `0.1.9` → 426, body `code === 'CLIENT_UPDATE_REQUIRED'`), `equal_or_newer_passes` (`0.2.0`, `0.10.0`), `a_malformed_header_is_blocked_when_a_minimum_is_set` (`abc` → 426), `blocks_before_authentication` (an authenticated route without a token and an old header → 426, not 401).
  - `version-header.test.ts`: `adds_the_header_only_for_the_api` (API URL gets `x-desktop-version: 0.1.0`; a Supabase URL does not), `a_426_marks_update_required` (fake fetch returns 426 → `onUpdateRequired` called once, the response still returned).
  - `errors.test.ts`: the count assertion +1.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement**; strings for `CLIENT_UPDATE_REQUIRED` exactly as in the table; regenerate `Generated.kt`; wire `onUpdateRequired` to `updates.markRequired()` (Task 2).
- [ ] **Step 4: Run** the three new test files, `npx vitest run --project domain`, `npx vitest run --project api`, the desktop suite, typecheck, `npx tsx packages/strings/scripts/generate-kotlin.ts --check`, `node scripts/openapi/check.mjs`; expect all PASS.
- [ ] **Step 5: Commit** `feat(api,desktop): minimum Windows app version (CLIENT_UPDATE_REQUIRED)`.

### Task 4: Update icon, dialog and the two full screens

Load the `frontend-design` skill first (`.claude/rules/tools.md`); D143/D144: yellow is never text on white; the icon is a round button in the title bar with a download arrow, visible in light and dark.

**Files:**
- Create: `apps/desktop/src/renderer/update/useUpdate.ts`, `UpdateButton.tsx`, `UpdateDialog.tsx`, `StartupUpdate.tsx`, `UpdateRequired.tsx`, `update.css`; `apps/desktop/test/renderer/update/update.test.tsx`
- Modify: `apps/desktop/src/renderer/app/App.tsx` (gate order: `startup === 'pending'` → `StartupUpdate`; `required` → `UpdateRequired`; otherwise the existing screens; `UpdateButton` inside `TitleBar` on every screen, signed in or not), `packages/strings/src/catalog.en.ts`, `catalog.he.ts` (the twelve `update.*` keys exactly as in the table), Android `Generated.kt` (regenerated; it carries every catalogue key)

**Interfaces:**
- Consumes: `window.desktop.update.*` and `UpdateStatus` (Task 2).
- `useUpdate(): { status: UpdateStatus | null; install: () => Promise<BridgeResult<null>> }` — reads `status()` once, subscribes to `onChanged`, calls `startup()` on mount.
- `UpdateButton` renders nothing for `off`, `none`, `checking`; renders the round icon (`aria-label` = `update.available`) for `available`, `failed`, `downloading`, `installing`; click opens `UpdateDialog`.
- `UpdateDialog` reuses `ui/ConfirmDialog`: body `update.confirmBody` with `{version}`; confirm `update.confirm`; while `downloading` shows `update.downloading` with `{percent}` and a progress bar; `installing` shows `update.installing`; `failed` shows `update.failed` with the confirm button enabled again; Cancel closes without changes.
- `StartupUpdate`: full-screen title `update.startTitle` with the progress bar; `UpdateRequired`: `update.requiredTitle`, `update.requiredBody`, the confirm button when a version is available, otherwise `update.requiredNone` with `update.retry` (re-runs the check through `install()`'s path or a `status()` re-read).

- [ ] **Step 1: Write the failing tests** in `update.test.tsx` with a fake `window.desktop.update`:
  - `no_icon_when_off_or_none`; `icon_appears_when_available` (role button, name `Update available`).
  - `click_asks_before_anything_downloads`: clicking the icon shows the dialog with `0.2.0` in the body and `install` not called; Cancel closes, `install` still not called.
  - `confirm_installs_and_shows_progress`: confirm → `install` called once; an `onChanged` with `downloading` 42 shows `42%`; `installing` shows the installing text.
  - `download_failure_shows_failed_and_keeps_the_icon` (Review Focus 3).
  - `startup_pending_shows_the_updating_screen_not_sign_in`, then `startup:'done'` shows sign-in.
  - `required_replaces_the_app_with_update_required` (with a version → the update button; without → `update.requiredNone` and retry).
  - `hebrew_strings_render_rtl` (Hebrew locale renders `נדרש עדכון`).
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement** the components, CSS and strings.
- [ ] **Step 4: Run** the file, the desktop suite, typecheck, `npx tsx packages/strings/scripts/generate-kotlin.ts --check` and `bash scripts/android-gate.sh` (strings only change); expect PASS.
- [ ] **Step 5: Commit** `feat(desktop): update icon, update dialog, startup update and update-required screens`.

### Task 5: Release script and runbook

**Files:**
- Create: `scripts/desktop-release.mjs`, `scripts/desktop-release/lib.mjs`, `scripts/desktop-release/lib.test.mjs` (node:test; add the folder to the root `test:hooks` script), `docs/pilot/DESKTOP_RELEASE.md`

**Interfaces:**
- `lib.mjs`: `parseArgs(argv): { version: string; env: 'staging'; dryRun: boolean; sign: boolean }` (requires `--version X.Y.Z`; `--env` only `staging` for now; `--sign` without the `AZURE_*` variables throws `"signing is not set up yet (D359)"`); `checkArtifacts(dir, version): { exe: string; blockmap: string; yml: string }` (all three exist; `latest.yml` `version` equals `version`; its `sha512` equals the exe's base64 SHA-512; throws naming the mismatch); `isNewer(version, latestTag)` (its own numeric comparison; the script is plain Node and does not import the TypeScript packages).
- `desktop-release.mjs --version X.Y.Z [--dry-run] [--sign]`: refuses a dirty tree or a HEAD that is not pushed (`git branch -r --contains HEAD` empty); refuses a version not newer than the latest release of `Doofess/gymbro-desktop-releases` (`gh release view --json tagName`); runs `op run --env-file apps/desktop/.env.staging.op -- npx electron-vite build` and `npx electron-builder --win nsis --x64 --publish never -c.extraMetadata.version=X.Y.Z` in `apps/desktop`; `checkArtifacts`; unless `--dry-run`: `gh release create vX.Y.Z <exe> <blockmap> latest.yml --repo Doofess/gymbro-desktop-releases --title "GymBro Staff Staging X.Y.Z" --notes "<code commit sha>"` and `git tag desktop-vX.Y.Z && git push origin desktop-vX.Y.Z`. Prints file names, sizes and the release URL only.
- Runbook: prerequisites (1Password signed in, `gh` signed in), the command, how staff install (download the exe from the releases page; SmartScreen "More info" → "Run anyway" while unsigned, D359), raising `DESKTOP_MIN_VERSION` on Vercel after a release that must be forced, rollback (publish a higher version built from the older commit; never delete a release that PCs may have half-downloaded), and the signing switch-over when W1 closes.

- [ ] **Step 1: Write the failing tests** in `lib.test.mjs`: `requires_a_version`, `only_staging_for_now`, `sign_without_azure_is_refused`, `checkArtifacts_accepts_a_matching_set` (temp dir with a small fake exe, its blockmap and a `latest.yml` whose `sha512` is computed in the test), `checkArtifacts_rejects_a_wrong_hash`, `checkArtifacts_rejects_a_version_mismatch`, `isNewer_orders_numerically`.
- [ ] **Step 2: Run** `node --test scripts/desktop-release/`; expect FAIL.
- [ ] **Step 3: Implement**; write the runbook.
- [ ] **Step 4: Run** the tests and `node scripts/desktop-release.mjs --version 0.0.2 --dry-run` (expected: the build runs and the artifact check prints three files; nothing uploaded). Then `npx -y pnpm@12.4.1 test:hooks`.
- [ ] **Step 5: Commit** `feat(scripts): desktop release script and runbook`.

### Task 6: Releases repository, live update walkthrough and docs (controller, inline)

Outward-facing steps the user approved (D360: Claude creates the repository). Releases contain only the staging installer and update files.

- [ ] **Step 1:** `gh repo create Doofess/gymbro-desktop-releases --public --description "Installers and update files for the GymBro staff Windows app. No source code." --add-readme`; replace the README with three lines: what it holds, that the app needs a staff sign-in, and a link-free note that the source is private.
- [ ] **Step 2:** From the pushed branch, `node scripts/desktop-release.mjs --version 0.1.0`, install it (record the SmartScreen prompt), confirm sign-in renders and the Start menu shortcut and uninstall entry exist.
- [ ] **Step 3: Click path (D362).** Release `0.1.1`. In the running `0.1.0`, within one check (restart the app or wait for the sign-in check): the icon appears; Cancel changes nothing; confirm → progress → the app closes, installs and reopens at `0.1.1` (About or `app.getVersion()` in the title tooltip, whichever exists; otherwise the installed folder's `resources/app-update.yml` and the uninstall entry's version). The session was signed out (Review Focus 1).
- [ ] **Step 4: Next-start path (D363).** Release `0.1.2`, close `0.1.1` without clicking, start it: the updating screen with progress, then `0.1.2` reaches sign-in. Then release `0.1.3`, and start `0.1.2` with `--proxy-server=http://127.0.0.1:9` on its command line (Chromium's network, used by electron-updater, then fails everywhere): sign-in appears within about 5 s and no icon (Review Focus 2). Start it normally afterwards and let it update.
- [ ] **Step 5: Required path (D364)** against the local API: run it with `DESKTOP_MIN_VERSION=9.0.0`, build with `npx electron-vite build --mode test` and `npx electron-builder --win dir --x64 --publish never -c.extraMetadata.version=0.1.0` (test mode points at the local API and Supabase), sign in with a synthetic local staff user → "Update required" (no newer feed version for the test app id, so `update.requiredNone` with retry). Reset the variable.
- [ ] **Step 6: Uninstall** from Windows Settings; the app folder is gone; `%APPDATA%` user data stays (by design, `deleteAppDataOnUninstall: false`).
- [ ] **Step 7: Docs:** `LAUNCH_READINESS` W2 (installer: per-user NSIS, distribution from the releases page, Windows 10/11 x64) and W3 (feed, flow, minimum version, rollback) with what was verified; W1 stays open (D359). `INFRASTRUCTURE.md`: the releases repository and `DESKTOP_MIN_VERSION`. `STATUS.md`, `WORKLOG.md` handoff, the plan rulings line in `DECISIONS.md` implementation notes.
- [ ] **Step 8: Commit** `docs: desktop installer and updates (W2, W3)` (the docs step lands in the PR before merge; the live walkthrough results go in a follow-up docs PR if they come after merge).
