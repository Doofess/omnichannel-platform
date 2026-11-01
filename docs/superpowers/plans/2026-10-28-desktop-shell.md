# Windows desktop app, plan 1: shell, sign-in, calendar and inbox — Implementation Plan (plan 23)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can run the Windows desktop app (`apps/desktop`, unpackaged until plan 3), sign up or sign in with email and password plus a WhatsApp code, come back later by tapping their photo plus a code, see their day and week calendar and appointment details, read their inbox with Windows notifications, and are signed out when they close the app or leave it idle.

**Architecture:**
- **Database:** a `app.desktop_devices` table holds one hashed, revocable remember token per account per PC. `phone_challenges` gains two purposes, `desktop_sign_in` (bound to a session) and `desktop_quick` (bound to a device, no session). Every desktop write goes through DEFINER functions; the API role reads nothing directly.
- **API:** routes under `/api/v1/auth/desktop/*`. The full sign-in path checks a code on the password session and issues the device token. The quick path checks the device token plus a code and mints a fresh Supabase session server-side (`auth.admin.generateLink` magic link, then `verifyOtp` with the hashed token). Raw tokens never enter idempotency records.
- **Desktop:** Electron 45 built with electron-vite 6. The main process owns everything secret: the Supabase auth client (in-memory session only), the shared `@omni/api-client`, the `safeStorage`-encrypted remembered-user list, the per-PC idle setting and Windows notifications. The sandboxed React DOM renderer (D248) talks to main only through a typed `window.desktop` bridge whose API calls go through an allowlist.
- **Shared code:** pure client helpers that the Expo app and the desktop both need (roles and gate helpers, Asia/Jerusalem day maths, day layout and lanes, theme tokens) move into a new `packages/client-core`; the Expo files re-export them.

**Tech Stack:** Electron 45, electron-vite 6, Vite 8, React 19.3, `@supabase/supabase-js` 2.118 (desktop main and API), `@tanstack/react-query` (as on the phone), Vitest with jsdom and Testing Library for the renderer, Playwright `_electron` for one launch smoke test. Hono API, Drizzle `sql`, Supabase Postgres, Zod contracts as in plans 14–22. No packaging, signing or auto-update in this plan (plan 3, D254).

**Spec:**
- D248 (desktop UI technology), D249 (look), D250 (sign-in), D251 (quick sign-in security ruling), D252 (session end), D254 (plan split), and the user answers of 2026-10-28 recorded as D255 (committed with this plan): a PC remembers a user for 30 days since their last sign-in there; anyone at the PC can remove a photo (× with confirmation, no code), and a 5th user pushes out the least recently used one; full sign-up is on the desktop too; the idle sign-out shows a 60-second warning with "stay signed in".
- Still in force: D090 (four staff roles), D093 (pending screen with the branch WhatsApp link), D143/D144 (white, black and yellow; yellow never text on white; dark mode follows the device with an Account switch), D149/D152/D204 (Hebrew forms), D177 (Windows notifications while the app runs, nothing to a closed app), D181 (code sends never reveal whether a number is registered), D198 (code caps), D200/D201/D203 (WhatsApp phone step, desk approval), D212/D246 (observances and colours on calendars), D237 (technophobic users: intuitive first).
- Research: `~/.remember/c--dev-omnichannel-platform/desktop-electron-research.md` (checked 2026-10-27; copy its §2, §3, §5 and §6 into `docs/research/DESKTOP_ELECTRON.md` in Task 4 so it lives in the repo).
- Code as built (survey of 2026-10-28):
  - API: Hono, `apps/api/src/app.ts:85-135` mounts `/api/v1`; public allowlist at `app.ts:69-73`; `authMiddleware` and `actingRoleMiddleware` in `apps/api/src/auth/actor.ts`; `resolveSession` in `auth/session.ts:27`; `runIdempotent` in `ops/idempotency.ts:141` (has `secretFields`); errors are `DomainError` rendered by `http/problem.ts`.
  - Codes: `routes/phone.ts` (issue at :69, verify at :127), `verification/challenges.ts` (`startChallenge`, `beginAttempt`, `markVerified`, `failIssue`, `failVerify`), `verification/codes.ts` (`codeDigest`, `codeMatches`, `unguessable`), `verification/limits.ts` (TTL 5 min, resend 60 s, 5 attempts, 10 failed checks per number per day, 5 sends per hour, 2500 ms issue floor), `CodeSender` in `verification/code-sender.ts`; SQL `code_issue_wait`, `code_check_wait`, `code_phone_check_wait` in `20261024000100_phone_challenges.sql`.
  - `session_access.assured_at` exists and is unused since plan 13.
  - No Supabase admin client exists in the API; env has `SUPABASE_URL`, `SUPABASE_JWT_ISSUER` (`env.ts:7-8`).
  - `auth_flow_contexts.client` already allows `windows_electron` (`20261019000200_identity.sql:80`).
  - Client: `createApiClient(o: ApiClientOptions)` (`packages/api-client/src/client.ts:170`), `getAccessToken` option, `ApiProblem`, `ApiNetworkError`.
  - Phone gate: `apps/mobile/src/gate.ts` (`rolesAt`, `defaultRole`, `resolveActingRole`, `nextRoute`); time `apps/mobile/src/appointments/time.ts`; `layout.ts`; `apps/mobile/src/calendar/lanes.ts`, `group.ts`; `apps/mobile/src/theme/tokens.ts`.
  - Inbox `GET/POST /branches/:id/me/notifications` (`since`, `unread_only`, cursor); calendar `GET /branches/:id/calendar?from&to` (staff only); appointment `GET /branches/:id/appointments/:id`.
  - Tests: `apps/api/test/support/harness.ts` (`testApp`, `signToken`, `newUser`, `tokenFor`, `testCodeKey`); DB fixtures `tests/integration/db/support/fixtures.ts` (`seedBranch`, `seedStaffActor`, `seedVerifiedActor`, `registerPhone`).

## Global Constraints

- Node ≥ 26 for the repo; pnpm via `npx -y pnpm@12.4.1`. Electron 45.x (embeds Node 24), electron-vite 6.x, Vite 8.x, React 19.3.x, `@supabase/supabase-js` 2.118.x. Pin exact versions in `package.json`. If pnpm's minimum release age refuses one, add that exact `name@version` to `minimumReleaseAgeExclude` in `pnpm-workspace.yaml` and say so in the report. `electron` needs `allowBuilds: { electron: true }` (its postinstall downloads the binary).
- Renderer: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`, `webSecurity: true`; no `remote`, no `shell.openExternal` from the renderer except through the bridge's URL allowlist (`https://wa.me/`, `https://api.whatsapp.com/`).
- Production CSP on every response of the `app://` protocol: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`. The renderer makes no network requests of its own: `connect-src 'self'` holds because every API call goes through main.
- Secrets: access tokens, refresh tokens and device tokens never reach the renderer, logs, or disk in plain form. Only device tokens are stored, encrypted with `safeStorage.encryptStringAsync`. The Supabase session lives in memory (`persistSession: false`).
- New server secret `SUPABASE_SECRET_KEY` (Supabase secret API key, server only). Locally it comes from `supabase status`; on staging it is an `op://` reference the user adds to 1Password and Vercel before this plan deploys. Never print it.
- Device token: 32 random bytes, base64url, sent only in request bodies; the server stores `sha256(token)` (bytea). Lifetime 30 days since the last full or quick sign-in on that PC (`DESKTOP_DEVICE_TTL_DAYS = 30`). One live row per (account, device install id); each quick sign-in rotates the token.
- A device token is issued only to an account with at least one staff grant (`app.me_branches()` staff roles not empty) and only on a session whose `assured_at` is within the last 10 minutes (`DESKTOP_ASSURANCE_WINDOW_MS = 600_000`).
- Remembered users per PC: at most 4 (`MAX_REMEMBERED = 4`), most recent first; a 5th pushes out the least recently used.
- Idle sign-out: 5 to 120 minutes in steps of 5, default 15 (`IDLE_DEFAULT_MIN = 15`), stored per PC in `userData/settings.json`; only a signed-in manager (any branch) can change it, checked in main. A 60-second warning (`IDLE_WARNING_S = 60`) precedes sign-out. Activity is keyboard or mouse input inside the app window.
- Closing the window signs out (revoke on server, wait at most 3 s) and quits; there is no tray icon.
- Hebrew is the default, RTL, with the sidebar on the right; English is LTR with it on the left. Copy follows `.claude/rules/strings.md` (extend its `paths` to `apps/desktop/src/**/*.tsx` in Task 6). Keys go in `packages/strings` catalogs in parity.
- D143: yellow never as text on white; tokens come from `@omni/client-core/theme`.
- The quick-session and device-issue responses carry secrets: those two routes do not use `runIdempotent`; their challenge state machine makes them single-use instead.
- No live WhatsApp sends: local and tests use `VERIFY_MODE=dev` (fixed `123456`) or `fake`.

## Review Focus

1. **A rotated or forgotten device token used again** (an old copy from a backup, or a second PC with a copied store): the server must answer `DESKTOP_DEVICE_UNKNOWN` and the app must drop that photo, never send a code to the phone. Test in Task 3 (`old token after rotation is unknown`) and Task 5 (`unknown device removes the remembered user`).
2. **An account revoked, disabled or epoch-bumped after its photo was saved** (manager revokes admission, recovery lock): the photo must stop working without sending a code. Test in Task 2 (`device dies with the account epoch`) and Task 3 (`revoked admission: quick start is unknown`).
3. **The PC wakes from sleep or the screen unlocks after longer than the idle time:** the user must be signed out at once, not shown a 60-second warning for a session that should already be over. Test in Task 5 (`resume after the idle time signs out immediately`).
4. **A DST day in the calendar** (25 October 2026 has 25 hours in Asia/Jerusalem; 27 March 2026 has 23): blocks must sit at their wall-clock times and the day must not lose or repeat an hour row. Test in Task 8 (`week of 25 October 2026 places 09:00 blocks at 09:00`).
5. **Closing the app with no network:** sign-out must not hang the quit; the in-memory session is dropped anyway and the server session expires. Test in Task 5 (`quit with network down finishes within 3 seconds`).

---

## File Structure

```
packages/client-core/            new: pure helpers shared by Expo and desktop
  src/roles.ts                   rolesAt, defaultRole, resolveActingRole, STAFF_ORDER (moved from apps/mobile/src/gate.ts)
  src/time.ts                    moved from apps/mobile/src/appointments/time.ts
  src/layout.ts                  moved from apps/mobile/src/appointments/layout.ts
  src/lanes.ts, src/group.ts     moved from apps/mobile/src/calendar/
  src/theme.ts                   moved from apps/mobile/src/theme/tokens.ts
  src/index.ts
supabase/migrations/20261028000100_desktop_devices.sql
apps/api/src/auth/session-minter.ts       admin generateLink + verifyOtp
apps/api/src/desktop/devices.ts           token generate/hash, DB calls
apps/api/src/routes/desktop-auth.ts       /auth/desktop/* routes
packages/api-contract/src/desktop.ts      Zod bodies and responses
apps/desktop/
  electron.vite.config.ts, package.json, tsconfig.node.json, tsconfig.web.json, vitest.config.ts
  src/main/index.ts              app lifecycle, single instance, AppUserModelID
  src/main/window.ts             BrowserWindow, titleBarOverlay, navigation lockdown
  src/main/protocol.ts           app:// handler with CSP and SPA fallback
  src/main/config.ts             build-time config (API URL, Supabase URL and key, pilot branch)
  src/main/auth.ts               Supabase client in memory, sign-in/up/reset, desktop code, quick sign-in
  src/main/api-bridge.ts         allowlisted api-client calls, problem serialisation
  src/main/remembered.ts         encrypted remembered-user store (LRU 4)
  src/main/settings.ts           per-PC idle minutes
  src/main/idle.ts               idle monitor, warning, resume handling
  src/main/notify.ts             inbox polling and Windows notifications
  src/main/ipc.ts                ipcMain handlers, sender validation
  src/preload/index.ts           contextBridge `window.desktop`
  src/shared/bridge.ts           the `DesktopBridge` type and IPC channel names
  src/renderer/                  React app (index.html, main.tsx, app/, auth/, calendar/, inbox/, account/, ui/)
  test/                          vitest (main modules with mocks, renderer with jsdom)
  e2e/launch.spec.ts             Playwright _electron smoke test
```

---

### Task 1: `packages/client-core` with the shared pure helpers

**Files:**
- Create: `packages/client-core/{package.json,tsconfig.json,src/index.ts,src/roles.ts,src/time.ts,src/layout.ts,src/lanes.ts,src/group.ts,src/theme.ts}`
- Move tests: the existing Jest tests for these modules under `apps/mobile/test/` that test only these pure functions move to `packages/client-core/test/*.test.ts` (Vitest, picked up by the root `domain` project's `packages/*/test/**` glob)
- Modify: `apps/mobile/src/gate.ts`, `apps/mobile/src/appointments/{time,layout}.ts`, `apps/mobile/src/calendar/{lanes,group}.ts`, `apps/mobile/src/theme/tokens.ts` become one-line re-exports (`export * from '@omni/client-core/<module>'`; `gate.ts` keeps `nextRoute` and `shouldRedirect`, which are phone routing)
- Modify: root `package.json` `typecheck` (add `tsc -p packages/client-core/tsconfig.json`), `apps/mobile/package.json` (dependency `@omni/client-core: workspace:*`), mobile Metro/Jest module resolution if it needs the new workspace package listed

**Interfaces:**
- Produces: `@omni/client-core` with subpath exports `./roles`, `./time`, `./layout`, `./lanes`, `./group`, `./theme`, each exporting exactly what the moved file exported (`rolesAt(me, branchId): ActingRole[]`, `defaultRole`, `resolveActingRole`, `STAFF_ORDER`; `todayLocal`, `localDate`, `weekOf`, `addDays`, `dayRange`, `rangeOf`, `capRange`, `minutesFromDayStart`, `formatTime`, `formatRange`, `PlainDate`; `layoutDay`, `LayoutItem`, `DayLayout`; `lanesOf`, `Laned`; `groupByDay`, `groupSpan`; `tokens`, `space`, `radius`, `ThemeName`, `ThemeColors`).

- [ ] **Step 1:** Create the package (ESM, `"type": "module"`, deps `@omni/api-client`, `@omni/api-contract`, `@omni/booking-domain`, `temporal-polyfill` as the mobile app pins them). Move the five source files unchanged except import paths.
- [ ] **Step 2:** Move the pure-function tests; convert `jest` globals to `vitest` imports. Run: `npx vitest run --project domain packages/client-core` — Expected: the moved tests pass with the same counts they had in mobile.
- [ ] **Step 3:** Replace the mobile files with re-exports. Run: `npx -y pnpm@12.4.1 --filter @omni/mobile test` and `npx -y pnpm@12.4.1 typecheck` — Expected: mobile passes with its previous total minus the moved tests; typecheck 0 errors.
- [ ] **Step 4:** Commit `refactor: shared client-core package for phone and desktop`.

---

### Task 2: database — desktop devices and desktop code purposes

**Files:**
- Create: `supabase/migrations/20261028000100_desktop_devices.sql`
- Test: `tests/integration/db/desktop-devices.test.ts`

**Interfaces:**
- Produces (all `SECURITY DEFINER`, `SET search_path = ''`, `EXECUTE` granted to `app_api` only):
  - `app.desktop_device_issue(p_install_id uuid, p_digest bytea, p_ttl interval) returns table(device_id uuid, expires_at timestamptz)` — uses `app.ctx_account()` and `app.ctx_session()`; raises `DESKTOP_CODE_REQUIRED` unless that session's `assured_at > now() - interval '10 minutes'`; raises `STAFF_GRANT_REQUIRED` unless the account holds a staff grant; revokes any live row for (account, install id) with reason `replaced`; stores `security_epoch` copied from `app_accounts`.
  - `app.desktop_device_find(p_digest bytea) returns table(device_id uuid, account_id uuid, phone_e164 text)` — no session context; returns a row only when the device is live: `revoked_at is null`, `expires_at > now()`, account `access_state = 'enabled'`, device epoch = account epoch, verified phone not null, and the account still has a staff grant.
  - `app.desktop_quick_start(p_digest bytea, p_code_digest bytea, p_ttl interval, p_resend interval, p_max_hour int, p_max_failed int) returns table(challenge_id uuid, wait_seconds int)` — finds the live device (else raises `DESKTOP_DEVICE_UNKNOWN`), applies the same per-account hourly and per-phone failed-check caps as `code_issue_wait`/`code_phone_check_wait` (non-zero wait → returns it, inserts nothing), else inserts a `desktop_quick` challenge with `session_id null`, `device_id` set.
  - `app.desktop_quick_attempt(p_challenge uuid, p_digest bytea, p_max_failed int) returns table(code_digest bytea, wait_seconds int)` — the challenge must be `open`, unexpired, of that live device; applies the per-phone failed-check cap; increments `attempts` (fails the challenge at `max_attempts`).
  - `app.desktop_quick_complete(p_challenge uuid, p_digest bytea, p_new_digest bytea, p_ttl interval) returns table(account_id uuid, expires_at timestamptz)` — marks the challenge `verified` and rotates the device to `p_new_digest` with a new expiry, in one statement set.
  - `app.desktop_device_revoke(p_digest bytea) returns boolean` — sets `revoked_at`, reason `forgotten`; true when a live row matched.
  - `app.mark_session_assured() returns void` — sets `assured_at = now()` on `app.ctx_session()`; also called from `app.complete_phone_attach` so the phone step counts as this session's code.
- Table `app.desktop_devices(id uuid pk, account_id uuid not null references app.app_accounts, install_id uuid not null, token_digest bytea not null unique, security_epoch bigint not null, created_at, last_used_at, expires_at timestamptz not null, revoked_at timestamptz, revoked_reason text check in ('replaced','forgotten','rotated_out'))`, partial unique index on (account_id, install_id) where `revoked_at is null`, RLS on with no policies for `app_api` (functions only).
- `phone_challenges`: purpose check becomes `IN ('phone_attach','desktop_sign_in','desktop_quick')`; `session_id` becomes nullable with `CHECK ((purpose = 'desktop_quick') = (session_id IS NULL))`; new `device_id uuid references app.desktop_devices` with `CHECK ((purpose = 'desktop_quick') = (device_id IS NOT NULL))`; the guard trigger also freezes `device_id`. `code_phone_check_wait` and `code_check_wait` count failed checks of every purpose, not only `phone_attach` (D198 covers all code sends).

- [ ] **Step 1: Write the failing tests** in `tests/integration/db/desktop-devices.test.ts`, using `seedStaffActor`/`seedVerifiedActor` and acting as `app_api` with the session context the existing DB tests use:
  - `issue needs an assured session`: without `mark_session_assured` → `DESKTOP_CODE_REQUIRED`; after it → one row, `expires_at` ≈ now + 30 days.
  - `issue refuses a member-only account` → `STAFF_GRANT_REQUIRED`.
  - `issuing again for the same install replaces the old row`: old digest no longer found by `desktop_device_find`.
  - `device dies with the account epoch`: bump the account epoch the way the recovery tests do → `find` returns no row.
  - `quick start respects the hourly cap`: 6th start within the hour returns `wait_seconds > 0` and inserts nothing.
  - `quick attempts count toward the per-phone daily cap`: 10 failed `desktop_quick` attempts make `code_phone_check_wait` for that phone non-zero for a `phone_attach` send too.
  - `complete rotates the token`: old digest not found, new digest found, challenge `verified`, second `complete` on the same challenge raises.
  - `app_api cannot read desktop_devices directly`: `select` from the table returns permission denied.
  - `session_id null only for desktop_quick`: inserting a `phone_attach` row with null session fails the check.
- [ ] **Step 2:** Run: `npx vitest run --project db tests/integration/db/desktop-devices.test.ts` — Expected: FAIL (functions missing).
- [ ] **Step 3:** Write the migration (follow `.claude/rules/migrations.md` and the `supabase-postgres-best-practices` skill). Run `npx supabase db reset` in the worktree.
- [ ] **Step 4:** Run the new test file, then `npx vitest run --project db` — Expected: all pass, no other DB test changes count.
- [ ] **Step 5:** Commit `feat(db): desktop devices and desktop code challenges`.

---

### Task 3: API — desktop sign-in, device tokens and quick sign-in

**Files:**
- Create: `apps/api/src/auth/session-minter.ts`, `apps/api/src/desktop/devices.ts`, `apps/api/src/routes/desktop-auth.ts`, `packages/api-contract/src/desktop.ts`
- Modify: `apps/api/src/app.ts` (mount; add the three unauthenticated quick routes to the public allowlist), `apps/api/src/env.ts` (`SUPABASE_SECRET_KEY`, required unless `VERIFY_MODE` is `disabled`), `apps/api/src/index.ts` (build the minter), `apps/api/package.json` (`@supabase/supabase-js` 2.118.x), `packages/api-contract/src/index.ts`, the problem-code list and `http/problem.ts` status map (`DESKTOP_DEVICE_UNKNOWN` 401, `DESKTOP_CODE_REQUIRED` 403), `packages/strings/src/errors.ts` (he/en text for both), `packages/api-client/src/client.ts`, `docs/API.md`, the OpenAPI document wherever plan 22 added routes
- Test: `apps/api/test/desktop-auth.test.ts`, `packages/api-client/test/desktop.test.ts`

**Interfaces:**
- Consumes: Task 2 functions; `startChallenge`/`beginAttempt`/`markVerified`/`failVerify` patterns from `verification/challenges.ts`; `codeDigest`, `codeMatches`, `unguessable`; `CodeSender`; `sendQuietly` and `atLeast` from `routes/phone.ts` (move both into `verification/send.ts` and import them in both route files).
- Produces:
  - `interface SessionMinter { mint(accountId: string): Promise<{ access_token: string; refresh_token: string; expires_at: number }> }` and `supabaseSessionMinter({ url, secretKey }): SessionMinter` — `admin.getUserById` → `admin.generateLink({ type: 'magiclink', email })` → `verifyOtp({ token_hash: properties.hashed_token, type: 'email' })` on a second client with `persistSession: false, autoRefreshToken: false`; throws `DomainError('TEMPORARILY_UNAVAILABLE')` on any Supabase error. Tests inject a fake minter through `testApp({ sessionMinter })`; one test runs the real minter against local Supabase.
  - Routes (all JSON, Zod bodies in `packages/api-contract/src/desktop.ts`):
    - `POST /auth/desktop/sign-in-challenges` (session) body `{ locale: 'he'|'en' }` → `{ challenge_id, resend_after }`. Sends to the account's verified phone; `PHONE_NOT_VERIFIED` when there is none. Idempotent (`runIdempotent`, scope `desktop_sign_in.issue`). Same response floor as the phone route.
    - `POST /auth/desktop/sign-in-challenges/:id/verify` (session) body `{ code }` → `{ verified: true }`; on match calls `app.mark_session_assured()`. Idempotent with `secretFields: ['code']`. Wrong code → `CHALLENGE_INVALID`.
    - `POST /auth/desktop/devices` (session) body `{ install_id: uuid }` → `{ device_token, expires_at }`. Not idempotent-recorded.
    - `POST /auth/desktop/quick-challenges` (public) body `{ device_token, locale }` → `{ challenge_id, resend_after }`; unknown or dead device → `DESKTOP_DEVICE_UNKNOWN`; cap → `RATE_LIMITED` with `Retry-After`.
    - `POST /auth/desktop/quick-sessions` (public) body `{ device_token, challenge_id, code }` → `{ access_token, refresh_token, expires_at, device_token, device_expires_at }`; wrong code → `CHALLENGE_INVALID`. Order: `desktop_quick_attempt` in its own committed transaction (so the attempt counts even if later steps fail) → `codeMatches` → `minter.mint` outside any transaction → `desktop_quick_complete` in a second transaction. If minting throws, the challenge stays open and the token unchanged; if the completion fails after minting, the minted session is simply never returned. Not idempotent-recorded.
    - `POST /auth/desktop/devices/revoke` (public) body `{ device_token }` → `{ revoked: boolean }`.
  - `DesktopTokens` contract types: `DesktopChallengeIssued`, `DesktopDeviceIssued`, `DesktopQuickSession`, bodies `DesktopCodeBody`, `DesktopDeviceBody`, `DesktopQuickStartBody`, `DesktopQuickSessionBody`, `DesktopRevokeBody`.
  - api-client methods: `desktopStartCode(locale)`, `desktopVerifyCode(id, code)`, `desktopIssueDevice(installId)`, `desktopQuickStart(deviceToken, locale)`, `desktopQuickSession(deviceToken, challengeId, code)`, `desktopRevokeDevice(deviceToken)`. The three public ones send no `authorization` header even if `getAccessToken` returns one.

- [ ] **Step 1: Write the failing tests** in `apps/api/test/desktop-auth.test.ts` (`VERIFY_MODE=fake`, the fake sender records sends):
  - `full sign-in: code then device` — start → one send to the verified phone → verify `123456`-equivalent fake code → `POST /devices` returns a 43-character base64url token; calling `/devices` before verify answers `DESKTOP_CODE_REQUIRED`.
  - `phone attach in the same session counts as the code` — fresh account does the phone step, then `/devices` succeeds without a desktop challenge.
  - `member-only account gets no device` → `STAFF_GRANT_REQUIRED`.
  - `quick sign-in mints a working session` — quick start → fake code → quick-session returns tokens; `GET /me` with the new access token is 200; the returned `device_token` differs from the old one.
  - `old token after rotation is unknown` — quick start with the pre-rotation token → 401 `DESKTOP_DEVICE_UNKNOWN`, no send recorded.
  - `revoked admission: quick start is unknown` — manager `revoke-admission` (plan 14) bumps the epoch → `DESKTOP_DEVICE_UNKNOWN`, no send.
  - `minting failure keeps the token` — fake minter throws → 503 `TEMPORARILY_UNAVAILABLE`; the old token still starts a new challenge.
  - `five wrong codes fail the challenge`; `ten wrong codes across challenges rate-limit the next quick start` (`RATE_LIMITED` with `Retry-After`).
  - `no raw token in idempotency records` — after the full flow, `select count(*) from app.idempotency_records where response::text like '%' || token || '%'` (use the real table name) is 0.
  - `revoke then quick start` → unknown; revoke of an unknown token → `{ revoked: false }`, 200.
  - `real minter against local Supabase` (skipped when `SUPABASE_SECRET_KEY` is absent, which CI must not be): mints, and the access token's `session_id` passes `resolveSession`.
- [ ] **Step 2:** Run `npx vitest run --project api apps/api/test/desktop-auth.test.ts` — Expected: FAIL.
- [ ] **Step 3:** Implement the minter, `desktop/devices.ts` (`newDeviceToken(): string`, `deviceDigest(token: string): Buffer` = sha256), the routes and the contract. Add the api-client methods with a unit test in `packages/api-client/test/desktop.test.ts` that the public methods omit `authorization`.
- [ ] **Step 4:** Run the file, then `npx vitest run --project api`, `npx vitest run --project domain`, `npx -y pnpm@12.4.1 typecheck` — Expected: all green; quote totals.
- [ ] **Step 5:** Update `docs/API.md` (routes, errors) and `.env.example`s with `SUPABASE_SECRET_KEY` as an `op://` reference name only. Commit `feat(api): desktop sign-in code, device tokens and quick sign-in`.

---

### Task 4: desktop shell and security baseline

**Files:**
- Create: `apps/desktop/{package.json,electron.vite.config.ts,tsconfig.node.json,tsconfig.web.json,vitest.config.ts,.env.example}`, `src/main/{index,window,protocol,config}.ts`, `src/preload/index.ts`, `src/shared/bridge.ts`, `src/renderer/{index.html,main.tsx}`, `e2e/launch.spec.ts`, `playwright.config.ts`, `docs/research/DESKTOP_ELECTRON.md`
- Modify: `pnpm-workspace.yaml` (`allowBuilds: electron: true`), root `package.json` (`typecheck` adds both desktop tsconfigs; scripts `test:desktop` = `pnpm --filter @omni/desktop test`, `desktop:dev` = `pnpm --filter @omni/desktop dev`), `README.md` (how to run the desktop app locally)

**Interfaces:**
- Produces:
  - `src/shared/bridge.ts`: `export const CHANNELS` (a frozen object of every IPC channel name, `desktop:<area>:<op>`) and `export interface DesktopBridge` (filled in by Tasks 5–9; this task defines `window: { platform: 'win32'; setTitleBarTheme(theme: 'light'|'dark'): Promise<void> }` and `appVersion: string`).
  - `config.ts`: `loadConfig(): { apiUrl: string; supabaseUrl: string; supabasePublishableKey: string; pilotBranchId: string; branchWhatsAppUrl: string }` from `import.meta.env.MAIN_VITE_*` (`MAIN_VITE_API_URL`, `MAIN_VITE_SUPABASE_URL`, `MAIN_VITE_SUPABASE_PUBLISHABLE_KEY`, `MAIN_VITE_PILOT_BRANCH_ID`), throwing a clear message naming the missing variable.
  - `protocol.ts`: `registerAppProtocol(rendererDir: string): void` — `protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true } }])` before ready; `protocol.handle('app', …)` serves files under `rendererDir` only (resolve and reject anything outside it), falls back to `index.html` for unknown paths without an extension, and sets the Global Constraints CSP header on every response. In dev, the Vite dev server URL is loaded instead and the CSP is set through `session.defaultSession.webRequest.onHeadersReceived` with `'unsafe-eval'` allowed only in dev.
  - `window.ts`: `createMainWindow(): BrowserWindow` — 1280×800, min 1024×640, `titleBarStyle: 'hidden'`, `titleBarOverlay: { height: 40, color, symbolColor }` from the theme tokens, `backgroundColor` from the theme, the Global Constraints `webPreferences`, `will-navigate` and `setWindowOpenHandler` deny everything not `app://staff/` (dev: the dev server origin), `session.setPermissionRequestHandler` denies all except `notifications`.
  - `index.ts`: `app.requestSingleInstanceLock()` (second instance focuses the first), `app.setAppUserModelId('il.gymbro.staff')`, Electron fuses are left for plan 3.

- [ ] **Step 1: Write the failing smoke test** `e2e/launch.spec.ts` with Playwright `_electron.launch({ args: ['out/main/index.js'] })` after `electron-vite build`:
  - `window opens on app://staff/` — first window URL starts with `app://staff/`.
  - `renderer has no Node` — `await page.evaluate(() => typeof (globalThis as any).require)` is `'undefined'`, `typeof process` is `'undefined'`.
  - `bridge exposes only the declared keys` — `Object.keys(window.desktop).sort()` equals the sorted top-level keys of `DesktopBridge` (keep the list in `CHANNELS`-adjacent `BRIDGE_KEYS`).
  - `CSP is set` — a `fetch('https://example.com')` from the page rejects.
  - `navigation is blocked` — `page.evaluate(() => { location.href = 'https://example.com' })` leaves the URL on `app://staff/`.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 --filter @omni/desktop exec playwright test` — Expected: FAIL (no app).
- [ ] **Step 3:** Scaffold with electron-vite 6 (React template layout, TypeScript), implement the four main files and an empty renderer that shows the app name. Write `docs/research/DESKTOP_ELECTRON.md` from the research note (sources and dates kept).
- [ ] **Step 4:** Run the smoke test and `npx -y pnpm@12.4.1 typecheck` — Expected: 5 passed; 0 type errors.
- [ ] **Step 5:** Commit `feat(desktop): Electron shell with security baseline`.

---

### Task 5: main process — auth, remembered users, API bridge, idle sign-out

**Files:**
- Create: `src/main/{auth,api-bridge,remembered,settings,idle,ipc}.ts`; extend `src/shared/bridge.ts` and `src/preload/index.ts`
- Test: `test/main/{auth,api-bridge,remembered,settings,idle}.test.ts` (Vitest, `electron` mocked with a small fake for `safeStorage`, `app.getPath`, `powerMonitor`, `BrowserWindow`)

**Interfaces:**
- Consumes: Task 3 api-client methods; Task 1 `rolesAt` (manager check); `loadConfig`.
- Produces (`DesktopBridge` additions; every method returns `Promise<BridgeResult<T>>` where `type BridgeResult<T> = { ok: true; data: T } | { ok: false; problem: { status: number; code: string; retryAfterSeconds?: number; fieldErrors: { field: string; message: string }[]; requestId?: string; conflicts?: unknown[] } } | { ok: false; network: true } | { ok: false; auth: string }` — `auth` carries a Supabase auth error code such as `invalid_credentials` or `email_not_confirmed`):
  - `auth.signIn(email, password)`, `auth.signUp(email, password)` (→ `{ checkEmail: boolean }`), `auth.resetPassword(email)`, `auth.startDesktopCode(locale)`, `auth.verifyDesktopCode(challengeId, code)` (on success main calls `desktopIssueDevice(installId)` and stores the user), `auth.remembered()` (→ `RememberedUser[]`, `{ accountId, displayName, photoDataUrl: string | null, lastUsedAt }`, no tokens), `auth.quickStart(accountId, locale)`, `auth.quickVerify(accountId, challengeId, code)`, `auth.forget(accountId)` (local delete, then best-effort `desktopRevokeDevice`), `auth.signOut()`, `auth.onSessionEnded(cb: (reason: 'signed_out'|'idle'|'revoked') => void): () => void`.
  - `api.call<K extends AllowedMethod>(method: K, ...args: Parameters<ApiClient[K]>)` — `AllowedMethod` is a literal union kept in `src/shared/bridge.ts`: `me`, `myColours`, `observances`, `putSignupProfile`, `patchPreferences`, `startPhoneChallenge`, `verifyPhoneChallenge`, `checkAdmission`, `openDeskRequest`, `withdrawDeskRequest`, `notifications`, `notification`, `markNotificationRead`, `calendar`, `appointment`, `providers`, `myCard`, `publicBranch`. Main rejects any other name (`problem.code = 'INVALID_REQUEST'`) and validates that args is an array.
  - `settings.idleMinutes()` → number; `settings.setIdleMinutes(n)` — main accepts only 5–120 in steps of 5 and only when the current `me` has `manager` at some branch, else `{ ok:false, problem: { status: 403, code: 'FORBIDDEN' } }`.
  - `idle.onWarning(cb: (secondsLeft: number) => void)`, `idle.stay()`, `activity()` (renderer pings on input, throttled to once per 5 s in the preload).
- `remembered.ts`: `createRememberedStore(dir: string, crypto: { encrypt(s): Promise<Buffer>; decrypt(b): Promise<string> })` with `list()`, `upsert(user, deviceToken)`, `token(accountId)`, `replaceToken(accountId, token, expiresAt)`, `remove(accountId)`, `installId()` (a random UUID created once per PC and kept in the same file). One file `remembered.bin`, the whole JSON encrypted; entries past `expiresAt` are dropped on read; `upsert` keeps at most 4, most recent first.
- `auth.ts`: one Supabase client per sign-in, created with `{ auth: { persistSession: false, autoRefreshToken: true, detectSessionInUrl: false } }`; quick sign-in calls `setSession({ access_token, refresh_token })` on a fresh client. Display name and photo: after sign-in main calls `myCard(pilotBranchId, defaultRole)`; photo downscaled to 96 px with `nativeImage` and kept as a data URL in the remembered entry; no card → initials in the renderer.
- `idle.ts`: `createIdleMonitor({ minutes, now, onWarn, onExpire })` with `touch()`, `stay()`, `stop()`, `setMinutes(n)`; listens to `powerMonitor` `resume` and `unlock-screen` and expires at once when `now() - lastActivity >= minutes`.
- Session end: `signOut()` calls `client.auth.signOut()` (revokes the refresh token) and the API's `signOut`, each capped at 3 s, then drops the client; `app.on('before-quit')` awaits it once; a 401 `SESSION_REVOKED` from any API call ends the session with reason `revoked`.

- [ ] **Step 1: Write the failing tests:**
  - remembered: `keeps four, most recent first`; `expired entry is dropped on read`; `file holds no plain token` (read the raw file, it does not contain the token string); `installId is stable across instances`.
  - api-bridge: `unknown method is refused`; `ApiProblem becomes a serialisable problem` (structuredClone of the result equals itself); `network error becomes network: true`.
  - settings: `default is 15`; `rejects 7 and 125`; `non-manager cannot change it`; `manager sets 30 and it persists`.
  - idle: `warns 60 s before expiry`; `stay resets the timer`; `resume after the idle time signs out immediately` (Review Focus 3).
  - auth: `unknown device removes the remembered user` (quick start answers `DESKTOP_DEVICE_UNKNOWN` → entry gone, no further call); `quick verify replaces the stored token`; `quit with network down finishes within 3 seconds` (Review Focus 5; fake fetch never resolves, fake timers); `access token never crosses the bridge` (every bridge result in a full sign-in run, JSON-stringified, contains no token string).
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 --filter @omni/desktop test` — Expected: FAIL.
- [ ] **Step 3:** Implement. `ipc.ts` checks `event.senderFrame.url` starts with the app origin for every handler and strips the event before calling the module.
- [ ] **Step 4:** Run the desktop tests and the Task 4 smoke test — Expected: all pass.
- [ ] **Step 5:** Commit `feat(desktop): main-process auth, remembered users, API bridge and idle sign-out`.

---

### Task 6: renderer shell — theme, language, Slack-style layout, sign-in backdrop

**Files:**
- Create: `src/renderer/app/{App.tsx,Providers.tsx,Shell.tsx,Sidebar.tsx,TitleBar.tsx,routes.ts}`, `src/renderer/ui/{Button,TextField,Banner,Dialog,Avatar,Spinner}.tsx`, `src/renderer/ui/tokens.css.ts`, `src/renderer/auth/Backdrop.tsx`
- Modify: `.claude/rules/strings.md` (`paths` adds `apps/desktop/src/**/*.tsx`), `packages/strings` catalogs (shell keys)
- Test: `test/renderer/{shell,backdrop}.test.tsx`

**Interfaces:**
- Consumes: `@omni/client-core/theme` tokens, `@omni/strings` `t`, `formFor`.
- Produces: `useBridge(): DesktopBridge` (reads `window.desktop`), `useT(): (key, args?) => string` from a `LocaleProvider` (language from `me.language`, form from `me.form_of_address`, before sign-in the OS locale `he*` → he else en), `ThemeProvider` (light/dark/system from Account preference, else `prefers-color-scheme`; calls `window.setTitleBarTheme`), `Shell` with sections `calendar`, `inbox`, `account` (plan 2 adds more), unread badge prop on `inbox`.
- Layout: the sidebar (240 px) runs from the top edge; the top 40 px is a drag region (`-webkit-app-region: drag`, buttons inside it `no-drag`) leaving room for the Windows caption buttons, which Windows always draws on the right, so in Hebrew the sidebar's top reserves 140 px on that side. `dir` and `lang` set on `<html>`.
- Backdrop: full-window layered radial gradients in brand yellow, amber and charcoal from the theme tokens; on `pointermove` (rAF-throttled) the centre shifts up to 6% toward the pointer through CSS variables; `prefers-reduced-motion: reduce` keeps it still. No yellow text on white anywhere on it.

- [ ] **Step 1: Write the failing tests:** `Hebrew puts the sidebar on the right` (computed `dir="rtl"`, sidebar is the last flex child visually via `order` or row direction — assert the bounding order in jsdom by `dir` attribute and the CSS class); `English puts it on the left`; `unread badge shows the count`; `backdrop moves with the pointer` (dispatch `pointermove`, the CSS variable changes); `reduced motion keeps it still`.
- [ ] **Step 2:** Run the renderer tests — Expected: FAIL.
- [ ] **Step 3:** Implement with plain CSS modules or a single CSS file with tokens as custom properties (no UI library). Load `frontend-design` and, if installed, `good-css` before writing styles.
- [ ] **Step 4:** Run the renderer tests, the smoke test, typecheck — Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): shell layout, theme and sign-in backdrop`.

---

### Task 7: renderer sign-in, sign-up, quick sign-in and the gate screens

**Files:**
- Create: `src/renderer/auth/{gate.ts,SignIn.tsx,SignUp.tsx,ForgotPassword.tsx,Remembered.tsx,CodeEntry.tsx,FormOfAddress.tsx,PhoneStep.tsx,DeskPending.tsx,Pending.tsx,StaffOnly.tsx,IdleWarning.tsx}`
- Modify: `packages/strings` catalogs (all auth keys; reuse the phone app's keys where the text is the same)
- Test: `test/renderer/auth/*.test.tsx`, `test/renderer/gate.test.ts`

**Interfaces:**
- Consumes: Task 5 bridge; `rolesAt`, `defaultRole` from `@omni/client-core/roles`.
- Produces: `desktopRoute(s: { session: boolean; me: Me | undefined; desktopCodeDone: boolean; pilotBranchId: string }): 'sign-in' | 'loading' | 'code' | 'phone' | 'desk-pending' | 'form-of-address' | 'pending' | 'staff-only' | 'app'`. Order: no session → `sign-in`; no `me` → `loading`; `phone_verification_required` → `desk-pending` when `desk_verification.state === 'open'` else `phone`; not `desktopCodeDone` → `code`; `profile_completion_required` → `form-of-address`; no roles at the pilot branch → `pending`; roles but none staff → `staff-only`; else `app`. `desktopCodeDone` is true after `verifyDesktopCode`, after a quick sign-in, or after the phone step in this session.
- Screens:
  - Sign-in screen on the backdrop: remembered photos row (round 72 px avatars, name under, × with a confirmation dialog), then email, password, "שכחתי סיסמה", "הרשמה". Wrong credentials and unconfirmed email reuse the phone app's texts.
  - Sign-up: email, password, then the "check your email" notice (as the phone app).
  - Code entry (shared by the desktop code and quick sign-in): six digit boxes, paste fills all, resend after `resend_after`, `RATE_LIMITED` shows the wait, `CHALLENGE_INVALID` clears the boxes.
  - Phone step, desk pending, pending (with the branch WhatsApp link from `branchWhatsAppUrl`), form of address: same flows and API calls as the phone app's S-02, S-03 and form-of-address screens.
  - Staff-only: "האפליקציה הזו מיועדת לצוות" with a sign-out button.
  - Idle warning dialog: countdown from 60, "להישאר מחובר/ת" (form-aware), focus on the button.

- [ ] **Step 1: Write the failing tests:** gate table test covering every branch of `desktopRoute` including `quick sign-in skips the code screen` and `member-only account goes to staff-only`; `photo tap starts a quick code and shows the code screen`; `× asks for confirmation before forgetting`; `paste of 123456 fills six boxes and submits`; `wrong code clears the boxes and shows the error`; `rate limited shows the wait in minutes`; `sign-up shows check your email`.
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement; React Query for `me` (`refetchOnWindowFocus: true`), keyed by account id.
- [ ] **Step 4:** Run desktop tests, `npx vitest run --project domain` (strings parity tests), typecheck — Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): sign-in, sign-up, quick sign-in and gate screens`.

---

### Task 8: staff day and week calendar with appointment details

**Files:**
- Create: `src/renderer/calendar/{CalendarPage.tsx,DayView.tsx,WeekView.tsx,TimeGrid.tsx,AppointmentBlock.tsx,ProviderFilter.tsx,DetailPane.tsx,useCalendar.ts}`
- Modify: `packages/strings` catalogs
- Test: `test/renderer/calendar/*.test.tsx`

**Interfaces:**
- Consumes: `layoutDay`, `lanesOf`, `weekOf`, `todayLocal`, `dayRange`, `rangeOf`, `formatRange` from client-core; bridge `api.call('calendar', branchId, role, { from, to, provider_staff_id? })`, `api.call('appointment', …)`, `api.call('providers', …)`, `api.call('observances', from, to)`; appointment `colour` (plan 22) resolved with the client-core palette.
- Behaviour:
  - Week starts Sunday; header shows dates and observances (names from strings, as the phone app's `observanceLabel`).
  - Hours shown: 06:00–23:00 (the widest regular branch hours, D153), 15-minute grid lines, now-line on today.
  - Acting role: `defaultRole` at the pilot branch; trainers and consultants see their own column by default; receptionists and managers see all providers with a provider filter (all, or one).
  - Clicking a block opens the detail pane on the side opposite the sidebar (member name, type, time range, provider, status, couples partner when present); read-only in this plan; Esc closes it.
  - Keyboard: ← / → move a day or week (mirrored in RTL), `T` jumps to today.
- [ ] **Step 1: Write the failing tests:** `week of 25 October 2026 places 09:00 blocks at 09:00` (Review Focus 4; one block on 24 Oct and one on 26 Oct both at the 09:00 row); `overlapping blocks share the width in lanes`; `provider filter narrows the list`; `trainer sees own column by default`; `clicking a block opens details with member and time`; `RTL: left arrow goes forward a day`.
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run desktop tests and typecheck — Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): staff day and week calendar with details`.

---

### Task 9: inbox, Windows notifications and Account page

**Files:**
- Create: `src/main/notify.ts`, `src/renderer/inbox/{InboxPage.tsx,InboxItem.tsx}`, `src/renderer/account/AccountPage.tsx`
- Modify: `src/shared/bridge.ts`, `src/preload/index.ts`, `src/main/ipc.ts`, `packages/strings` catalogs
- Test: `test/main/notify.test.ts`, `test/renderer/{inbox,account}.test.tsx`

**Interfaces:**
- Consumes: bridge `notifications`, `notification`, `markNotificationRead`, `patchPreferences`, `putSignupProfile` for form-of-address edits as the phone Account does, settings methods (Task 5).
- Produces: `createInboxPoller({ list, show, intervalMs = 60_000 })` with `start(since: string)`, `stop()`; it keeps the newest `created_at` seen and shows one Windows `Notification` per new item (title and body from the item's rendered text), at most 3 per poll and then one summary notification ("{count} הודעות חדשות"); clicking focuses the window and sends `inbox:open` with the id. Unpackaged dev builds may need `app.setAppUserModelId(process.execPath)` for toasts to appear; check in the Task 10 walkthrough and note the result (the installer's Start Menu shortcut is plan 3). Bridge: `inbox.onOpen(cb)`, `inbox.unreadCount()`. Polling runs only while signed in and stops on sign-out.
- Account page: language (he/en), theme (light/dark/system, D144), form of address, idle minutes selector (5–120 step 5) shown enabled only for managers and read-only text for others, sign out.
- [ ] **Step 1: Write the failing tests:** `poller shows new items only once`; `more than 3 new items show one summary`; `poller stops on sign-out`; `opening an item marks it read`; `idle selector is read-only for a trainer`; `manager change calls setIdleMinutes(30)`.
- [ ] **Step 2:** Run — Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run desktop tests, smoke test, typecheck — Expected: pass.
- [ ] **Step 5:** Commit `feat(desktop): inbox, Windows notifications and account page`.

---

### Task 10: walkthrough, docs and final gate

**Files:**
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md`, `docs/DECISIONS.md` (implementation notes under D250–D252, D255), `docs/FRONTEND_PLAN.md` (desktop section points here), `docs/pilot/LAUNCH_READINESS.md` (staging needs `SUPABASE_SECRET_KEY`; signing and installer wait for plan 3), `FILE_MANIFEST.json` (via `node scripts/update-manifest.mjs`)

- [ ] **Step 1:** With local Supabase and the API in `VERIFY_MODE=dev`, run `npx -y pnpm@12.4.1 desktop:dev` and walk through, with screenshots of the look only where judging it: sign-up of a new synthetic staff account (email confirmation via the local Inbucket/Mailpit), form of address, phone step with `123456`, pending until a manager registers the phone, then the app; sign out; photo sign-in with `123456`; forget a photo; idle set to 5 minutes by a manager and the warning appearing; calendar day and week on 25 October 2026 synthetic data; an inbox item from a staff booking on the phone API raising a Windows notification; Hebrew and English; light and dark.
- [ ] **Step 2:** Full gate, each quoted: `npx vitest run --project domain`, `--project db`, `--project api`, `npx -y pnpm@12.4.1 test:app`, `npx -y pnpm@12.4.1 test:desktop`, the Playwright smoke test, `npx -y pnpm@12.4.1 typecheck`, `npx -y pnpm@12.4.1 test:hooks`.
- [ ] **Step 3:** Docs and handoff in the COLLABORATION format; list the Hebrew strings added for user review and the rulings below.
- [ ] **Step 4:** Commit, push `feat/desktop-shell`, open the PR against `feat/colours-holidays` (stacked; merges after the stack in November).

---

## Rulings in this plan (Claude, not user-confirmed; listed in the PR body)

1. The server enforces the WhatsApp code only where it matters for a shared PC: issuing a device token and quick sign-in. A password session without the desktop code can still call the API, as the phone app's sessions can (D202); the desktop app itself never shows data before the code. Cost if wrong: a session flag checked in `actingRoleMiddleware` for `windows_electron` sessions.
2. The phone step done in the same session counts as that session's desktop code (one code, not two, for a brand-new staff member).
3. Idle means no keyboard or mouse input in the app window; time in other apps counts as idle.
4. Windows draws the caption buttons on the right in both languages (`titleBarOverlay`); in Hebrew the sidebar's top leaves room for them.
5. Photos on the sign-in screen come from the staff card photo (plan 16), cached at 96 px inside the encrypted store; without one, initials.
6. Inbox notifications come from 60-second polling while signed in; no push channel to the desktop.
7. Each quick sign-in rotates the device token; the 30 days restart at every full or quick sign-in.
8. The device token is only for accounts holding a staff grant; a member who signs in sees the staff-only screen and gets no photo.
