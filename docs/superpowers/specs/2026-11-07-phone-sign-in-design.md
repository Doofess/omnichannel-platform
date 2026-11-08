# Phone sign-in design (D376-D379, D383-D386)

> **Status:** design input for the phone sign-in plans, written by Claude on 2026-11-07 from four code-mapping passes and checked by an independent critique (section 8). It is not a user decision; the decisions are D376-D379 and D383-D386 in [DECISIONS.md](../../DECISIONS.md).
>
> - Section 8's corrections override sections 1-7 wherever they disagree. The server plan, [2026-11-07-phone-sign-in-server.md](../plans/2026-11-07-phone-sign-in-server.md), applies them and lists its plan-time defaults in its Task 8 note.
> - Section 6: Q3 and Q4 were asked and answered as D383 and D384, and the critique's four questions as D383-D386. Q2 (where the form-of-address question goes) was answered as D387 while the P2 plan was written. Q1 (where photos come from) is still open: on Android the P2 plan keeps initials, because the app shows no account photo yet (ruling 6 of the DECISIONS note "Android phone sign-in rulings"), and the P3 plan decides it for Windows.
> - The P2 (Android), P3 (Windows) and R (removal) plans start from sections 4, 5 and 8 and from the server plan's follow-up list.

## 1. Core: a real Supabase session after the API checks the code

**Facts the design rests on, checked in code**
- The API accepts only ES256/RS256 Supabase tokens that carry `session_id` (`apps/api/src/auth/jwt.ts:29`, `:98`).
- `resolveSession` (`apps/api/src/auth/session.ts:27`) needs a live `auth.sessions` row (`app.auth_session_is_live`, `20261019001300_api_actor_context.sql:133`). It then calls `app.register_session` (`20261019002300_review_fix_pass.sql:208`), which fixes `now() + interval '30 days'` at `:221`.
- `app_accounts.id` references `auth.users` (`20261019000200_identity.sql:9`).
- The only way to make a session is `supabaseSessionMinter` (`session-minter.ts:25`): `getUserById`, then `generateLink({type:'magiclink'})`, then `verifyOtp({token_hash,type:'email'})`. It throws `TEMPORARILY_UNAVAILABLE` when the user has no email (`:31-32`).
- Clients use Supabase only for auth. Storage goes through API-signed paths (`apps/desktop/src/main/media-fetch.ts:10`, `upload/StorageClient.kt:7`).
- Installed versions: `@supabase/supabase-js` 2.118.0, Supabase CLI 2.121.0, supabase-kt `auth-kt` 3.8.0.
- Supabase docs (context7): sessions last until sign-out by default. Timebox and inactivity timeout are Pro-only.

**Option A: synthetic email plus an admin-minted session (extends today's minter)**
- Each `auth.users` row gets `<account-uuid>@accounts.invalid`, created with `email_confirm:true` and an API-chosen `id`. GoTrue's `adminUserCreate` accepts `id` (supabase/auth `internal/api/admin.go`, master). `@example.invalid` already passes `admin.createUser` in `apps/api/test/desktop-auth.test.ts:547`.
- **D181/D198:** untouched. The API decides everything before any Auth call, and Auth is called only after a correct code.
- **Config guard:** `auth.users.phone` stays empty and there is no SMS hook, so `supabase-config.test.ts` stays green. `auth-phone-closed.test.ts` must switch from public `/signup` to an admin-created user.
- **JWT and RLS:** a normal `authenticated` token with `sub` and `session_id`. `jwt.ts` and the RLS context (`app.ctx_account()`) do not change.
- **Refresh:** a real GoTrue refresh token with rotation. Android `importAuthToken` (`SupabaseAuthGateway.kt:64`) and desktop `setSession` do not change.
- **Revocation and fence:** an `auth.sessions` row exists, so `auth_session_is_live`, `sign_out_current_session`, `admin.signOut` and the epoch fence all keep working.
- **Cost:** one admin create on the first sign-in, then `generateLink` plus `/verify` on every sign-in. `/verify` is limited per IP (`token_verifications`, `supabase/config.toml:210`), and that IP is the API's egress (see §7).
- **Closing the other doors:** the email provider must be off, so that nothing except the admin path yields a session. GoTrue master source shows that `/admin/generate_link` and `/verify` check neither the email provider nor `DisableSignup` (`mail.go`, `verify.go`, `api.go`). The pinned and hosted GoTrue versions must prove this (task S1).

**Option B: a Supabase phone identity, or phone OTP through a Send SMS hook to WhatsApp**
- No admin route makes a session for a phone-only user; `generateLink` types are email-based. So this still needs an email or the hook.
- The hook means GoTrue makes and checks the code, which breaks D200.
- `/otp` with `create_user=false` errors on unknown numbers, which breaks D181. With `create_user=true` it creates a user for every number tried.
- GoTrue's limits would replace D198, and a review number would need `test_otp`.
- It breaks both guard tests. Rejected.

**Option C: API-owned sessions (API-signed JWT or opaque token, with our own refresh store)**
- It is viable because nothing outside the API reads the token. It gives full control of the sliding window, no GoTrue round trips and no synthetic email.
- The cost is high:
  - rewrite the `createJwtVerifier` key source, `auth_session_is_live`, `register_session`, `sign_out_current_session` (DELETE FROM `auth.sessions`) and the FK to `auth.users`;
  - drop supabase-kt and the desktop main-process Supabase client;
  - own refresh rotation, reuse detection and a signing key;
  - revise D164 deeply.
- This is the fallback if S1 fails.

**Option D: a GoTrue custom OIDC provider (`/admin/custom-providers` exists)**
- The API would issue ID tokens and clients would call `signInWithIdToken`.
- Its id-token and email requirements are unverified, and it adds an issuer and JWKS to run. Not pursued.

**Recommendation: A.** It already runs in production code (`desktop-auth.ts:206`), keeps every fence and test, and only adds find-or-create plus config. Record it as a decision that settles D251's "candidate".

**Order for a sign-in (A)**
1. Transaction 1: lock the challenge, count the attempt, compare the code in constant time (`codeMatches`, `codes.ts:12`).
2. Look up the account by `verified_phone_e164`. If one exists, go to step 5.
3. HTTP: `admin.createUser({id: uuid, email: uuid@accounts.invalid, email_confirm: true})`.
4. Transaction 2, under `hashtextextended('phone:'||phone,0)`: re-check, then `app.sign_in_bind`. It inserts `app_accounts` with the verified phone, runs `app.link_staff_by_phone` and binds the registered member records. If another device won the race, use its account and `admin.deleteUser` our orphan.
5. HTTP: `mint(account)`, then read `session_id` with `deps.verifyJwt`.
6. Transaction 3: `register_session` (after the bind, so `phone_proof_revision` is copied), set `assured_at`, mark the challenge consumed. If this fails, call `minter.revoke(access)`.
- Single shot: a lost answer after step 6 needs a new code. A failure before step 6 leaves the challenge open for a retry with the same code.

## 2. Flows

All routes are under `/api/v1`. "Public" means added to `PUBLIC_ROUTES` (`app.ts:78`), not recorded for idempotency (the responses carry secrets), and run through `withPublicWrite` (`db/client.ts:73`) and SECURITY DEFINER functions.

**2.1 Phone sign-in on a new device**
- `POST /auth/sign-in/codes` (public), body `{phone_e164, install_id, locale, client:'android'|'windows'}`, answers 201 `{challenge_id, expires_at, resend_after}`.
- The steps, in order:
  1. `PHONE_INVALID` is decided before the floor.
  2. Inside the 2500 ms floor (`ISSUE_RESPONSE_FLOOR_MS`, `limits.ts:25`): the per-IP limit, then the global limit, then the per-phone limits (`MAX_PER_HOUR`=5, 60 s resend, and the D198 failed-check cap).
  3. Eligibility through `app.sign_in_code_eligible(phone, client)`. Android: a registered member, or an active or invited staff phone. Windows: staff only, which keeps "paid desktop codes for staff" (`desktop-auth.ts:92`).
  4. An eligible number gets a real code. Any other gets an `unguessable()` digest.
  5. Insert a `sign_in` challenge with no account and no session, then `sendQuietly`.
- Every number gets the same answer and timing. The pair `(install_id, Idempotency-Key)` is unique on the challenge row, so a retry returns the same challenge; that response holds no secret.
- The code screen shows the neutral D181 text and "Not registered? Message the branch", using `whatsapp_url` from `GET /public/branches/:branch_id` (`packages/api-contract/src/profiles.ts:197`). This is D093's pending screen before any account exists.
- `POST /auth/sign-in/codes/:id/verify` (public), body `{code, install_id}`, answers 200 `{session:{access_token,refresh_token,expires_in}, account_id, device?:{device_token,expires_at}}`.
  - `install_id` must match the challenge.
  - A wrong code, or any code for an unlisted number, gets `CHALLENGE_INVALID`. Otherwise the §1 order runs.
  - `device` is returned only for Windows and replaces `POST /auth/desktop/devices`.
- After verify the app adopts the tokens (`AuthRepository.adoptVerified`), then reads `GET /me`. The gate then goes form of address, then Pending (no role at this branch), then Home.

**2.2 Signing in again**
- The same flow. The account is found by its phone.

**2.3 Sliding 90 days**
- `register_session` sets 90 days.
- After the fence, `resolveSession` calls `app.session_touch()`. It is a definer function, because app_api has no UPDATE on `session_access` (`20261019002300:54`). It sets `expires_at = now()+90d` when `last_seen_at` is more than a day old.
- **Enforcement point:** the API fence (`session.ts:53`, `SESSION_REVOKED`).
- GoTrue refresh tokens never expire, so a daily `app.sessions_expire_sweep()` deletes `auth.sessions` rows whose `session_access` row has expired.
- On production (Pro), also set `inactivity_timeout = "2160h"` as a backstop.
- Any authenticated call counts as use.

**2.4 Sign-out and manager revoke**
- `POST /auth/signout` does not change.
- New routes: `POST /branches/:branch_id/staff/:staff_id/sessions/revoke` and `POST /branches/:branch_id/members/:member_id/sessions/revoke`. They need the manager family, the new permissions `staff.sessions_revoke` and `members.sessions_revoke`, and the rank ceiling `app.staff_outranks_actor` for staff. They return `{revoked_sessions, revoked_devices}`.
- They call `app.account_revoke_sessions(p_account, p_reason)`, which:
  - bumps `security_epoch` (the first writer of it ever). The stamp trigger then makes `register_session` refuse older Auth sessions (`20261019001800`).
  - sets `session_access.state='revoked'`;
  - deletes the user's `auth.sessions` rows;
  - revokes `desktop_devices` with the new reason `'revoked'`;
  - writes an `audit_log` row.
- Clients already react to `SESSION_REVOKED` (`SessionEnd.kt:4`, desktop `auth.ts:172`). The PIN is kept.

**2.5 Desk sign-in (D378)**
- `POST /auth/desk-sign-in` (public), body `{branch_id, phone_e164, install_id}`, answers 201 `{reference, pickup_token, expires_at}`.
  - The answer is the same for every number.
  - `pickup_token` is 256 random bits. Only its sha256 is stored.
  - The reference stays `upper(substr(id-hex,1,6))` (`20261101000610`, `desk_requests_open`).
  - Limits: one open request per install, three per phone, plus the per-IP limit.
- The screen shows only the reference. It polls `POST /auth/desk-sign-in/status` (public) `{pickup_token}` every 5 s while visible.
  - Before approval it gets `{state:'open'|'declined'|'expired'|'withdrawn'}`.
  - After approval it gets, exactly once, `{state:'approved', session, account_id}`. That claim runs §1 steps 2-6 with proof `desk` and sets the request to `claimed`. Later polls get `claimed` with no tokens.
- `POST /auth/desk-sign-in/withdraw` (public) `{pickup_token}`.
- Staff keep the existing list, approve and decline routes under `/branches/:branch_id/desk-verifications`.
  - The new `desk_request_approve` needs no requester account. Under the phone lock it checks the registry or staff row, the D297 rank ceiling and the 24 h window.
  - The own-request ban becomes "the approver's phone differs from the request's phone".
  - Approval only changes state. An approved request that nobody claims expires after 30 minutes.
  - An unlisted phone gets `PHONE_NOT_REGISTERED`, shown to staff only.

**2.6 Windows first sign-in and PIN setup**
- Phone and code as in 2.1, with `client:'windows'`.
- The main process stores the device token in `remembered.bin` (safeStorage). The Supabase client stays in memory only (`auth.ts:46`).
- If `Me.pin_set` is false, the gate shows the set-PIN screen: `PUT /auth/desktop/pin {pin}`, answering 204.
  - It needs the session to have been assured within the last 10 minutes (the `mark_session_assured` window).
  - Repeated-digit and straight-sequence PINs get `PIN_TOO_SIMPLE`.
- Storage: the API computes `HMAC-SHA256(PIN_PEPPER, account_id‖salt‖pin)`. `app.desktop_pins` keeps only the digest and the salt. The pepper is its own secret in 1Password and Vercel.

**2.7 Photo and PIN**
- `POST /auth/desktop/pin-sessions` (public), body `{device_token, pin}`. It answers in today's `DesktopQuickSession` shape: `{access_token, refresh_token, expires_at, device_token, device_expires_at}`.
- `app.desktop_pin_attempt(digest)`:
  - requires a live device: not revoked, `last_used_at + 90d > now()`, epoch matching;
  - locks the PIN row FOR UPDATE;
  - answers `DESKTOP_CODE_REQUIRED` if the PIN is locked;
  - otherwise reserves an attempt (`failed_count + 1`).
- The API compares with `timingSafeEqual`.
  - Right: mint, then `app.desktop_pin_complete`. It resets the count, rotates the token, slides the device to 90 days and registers the session with proof `pin`.
  - Wrong: `PIN_INVALID {attempts_left}`.
- After 90 days without signing in on that PC, the API answers `DESKTOP_DEVICE_UNKNOWN`. The app drops the photo (`SignIn.tsx:90-95`) and the person uses phone and code.
- Closing the app and idling still sign out (`index.ts:99`, `idle.ts`, D252/D336). Every PIN sign-in mints a new session, and no refresh token is kept on disk (D251).

**2.8 Wrong-PIN lockout**
- The count is per person, across all PCs, so ten PCs do not give fifty guesses.
- The fifth wrong PIN sets `locked_at`, and every PC then answers `DESKTOP_CODE_REQUIRED`.
- To unlock: photo, then "Send a code", using the existing device-bound `/auth/desktop/quick-challenges` and `/quick-sessions` (`desktop-auth.ts:156`, `:185`). A correct code clears the lock and signs the person in.
- Throttles: one attempt per device every 2 s, plus a per-IP limit.

**2.9 Forgotten PIN**
- The same quick code signs the person in with a fresh `assured_at`, and the set-PIN screen follows.
- Changing the PIN in Account needs the current PIN or a code.

**2.10 Number change (D097)**
- `POST /branches/:branch_id/recoveries`, body `{member_id|staff_id, new_phone_e164, id_checked:true}`. It needs the manager family, the permission `accounts.recover` and the rank ceiling for staff.
- `app.account_recover`:
  - locks both phones in sorted order;
  - checks `PHONE_ALREADY_BOUND` and `PHONE_ALREADY_REGISTERED`;
  - updates the `phone_registry` row and/or `staff_members.phone_e164`, bypassing the self-edit guard (`20261101000500`) only inside this function;
  - sets `verified_phone_e164` to the new number, which the manager vouched for in person;
  - clears the PIN and runs `account_revoke_sessions`;
  - writes a completed `recovery_requests` row and an audit row.
- The person then signs in with the new number by code or at the desk.
- Any other edit of a phone that a live account holds gets `PHONE_CHANGE_NEEDS_RECOVERY`. `STAFF_PHONE_MISMATCH` (`actor.ts:77`) stays as the backstop.

**2.11 Store-review numbers**
- `REVIEW_LOGINS` is an env value, JSON `[{phone_e164, code}]` from 1Password, in staging and production. It is separate from `VERIFY_MODE`, because `dev` is refused on Vercel.
- At code request: if the phone is listed and every registry and staff row for it is in an organization with `is_demo=true`, the digest uses the fixed code and nothing is sent. Otherwise the number is treated like any other. Same floor, same limits, same answer.
- An operator script, `scripts/review/seed-demo.mts`, creates the demo organization; it is never a migration seed. There are two logins, a member and a trainer.

**2.12 Limits before sign-in, and enumeration safety**
- `app.public_limit_take(p_bucket, p_key bytea, p_max, p_window)` returns the seconds to wait. It counts over `app.public_limit_events`, keyed by an HMAC of the IP; raw IPs are never stored.
- The IP comes from `x-real-ip` / `x-forwarded-for`, trusted only on Vercel; local runs use the socket.
- Placeholder limits, like Q02/Q17. Per-IP limits are generous because a whole gym can share one Wi-Fi or carrier-NAT IP.

| Limit | Placeholder |
|---|---|
| Code requests per IP | 30 an hour, 100 a day |
| Code requests, global | 300 an hour |
| Code checks per IP | 60 an hour |
| Desk opens per IP | 10 an hour |
| Desk status polls per token | 1 every 3 s |
| PIN checks per IP | 30 per 10 minutes |

- The global limit counts every request, eligible or not, so the answer never depends on whether this number is registered. Past it, every number gets `RATE_LIMITED` with `Retry-After`, and the log event `sign_in_global_cap` feeds an alert.
- The D198 failed-check cap counts `sign_in` failures. `desktop_quick` counts separately, because it needs the device token, so a stranger cannot lock staff out of a PC.
- A Vercel Firewall rate rule adds an outer layer.

## 3. Data and API changes

**Migrations** (new files after `20261106000100_import_update_guards.sql`, following `.claude/rules/migrations.md`)
- **M1, sign-in challenges.**
  - `phone_challenges.account_id` DROP NOT NULL. The purpose check adds `sign_in`.
  - New columns: `install_id`, `client`, `client_key`, `ip_digest`, `consumed_at`.
  - CHECK: `sign_in` exactly when account and session are null and `install_id` is set. Unique `(install_id, client_key)`. Extend `phone_challenges_guard`.
  - Functions: `sign_in_code_eligible`, `sign_in_code_start` (the `desktop_quick_start` pattern), `sign_in_code_attempt`, `sign_in_bind`, `sign_in_complete`.
- **M2, accounts and sessions.**
  - A unique index on `app_accounts(verified_phone_e164) WHERE access_state <> 'disabled'`, preceded by a check that aborts on duplicates.
  - `register_session` at 90 days.
  - New `session_access` columns: `last_seen_at` and `proof` (`code`, `desk`, `pin`, `desktop_code`).
  - Functions: `session_touch`, `sessions_expire_sweep`, `account_revoke_sessions`, `account_recover`.
  - `organizations.is_demo`, plus the new `role_permissions` rows.
  - Drop `auth_flow_contexts`. Narrow the `account_auth_methods` kind to `passkey` (D073).
- **M3, desk.**
  - `desk_verification_requests.account_id` DROP NOT NULL.
  - Add `install_id`, `pickup_digest` (32 bytes) and `claimed_at`; state `claimed`; one open request per install.
  - Functions `desk_sign_in_open`, `desk_sign_in_status`, `desk_sign_in_withdraw`. Replace `desk_request_approve` and `desk_requests_open` (with a LEFT JOIN on the account).
- **M4, Windows.**
  - `desktop_pins(account_id PK, pin_digest, salt, set_at, failed_count, locked_at)`.
  - Functions `desktop_pin_set`, `desktop_pin_attempt`, `desktop_pin_complete`.
  - Device reason `revoked`, and expiry counted from `last_used_at`.
- **M5, limits.** The `public_limit_events` table, `public_limit_take`, and a sweep.
- **All migrations.** Every function checks its own caller, because `rls.test.ts` needs app_api EXECUTE on every function.
- **Removal (task R).** Drop `complete_phone_attach`, the writers of `phone_attach`, the pending path of `admit_account`, and `desktop_device_issue`.

**Routes**

| Change | Routes |
|---|---|
| Add, public | `POST /auth/sign-in/codes`, `/auth/sign-in/codes/:id/verify`, `/auth/desk-sign-in`, `/auth/desk-sign-in/status`, `/auth/desk-sign-in/withdraw`, `/auth/desktop/pin-sessions` |
| Add, signed in | `PUT /auth/desktop/pin`, the two `sessions/revoke` routes, `POST /branches/:branch_id/recoveries` |
| Keep | `/auth/signout`; `/auth/configuration` (without `signup_methods`, `me.ts:52-54`); `/auth/desktop/quick-challenges`, `/quick-sessions`, `/devices/revoke`; the staff desk routes; `/me/admission-checks` (re-check); `/me/signup-profile`; the passkey stub |
| Remove | `/auth/phone-challenges` (and verify), `/auth/desk-verification` (and withdraw), `/auth/desktop/sign-in-challenges` (and verify), `POST /auth/desktop/devices` |

**Error codes** (`packages/booking-domain/src/errors.ts` plus both halves of `strings/src/errors.ts`)
- Add: `PIN_INVALID` 401, `PIN_TOO_SIMPLE` 422, `PIN_NOT_SET` 409, `PHONE_CHANGE_NEEDS_RECOVERY` 409.
- Reuse: `DESKTOP_CODE_REQUIRED`, `DESKTOP_DEVICE_UNKNOWN`, `CHALLENGE_INVALID`, `CHALLENGE_EXPIRED`, `RATE_LIMITED`, `DESK_REQUEST_CLOSED`.
- Remove: `EMAIL_VERIFICATION_REQUIRED`, `RECENT_AUTH_REQUIRED`.

**Contract**
- `responses.ts`:
  - drop `SIGNUP_METHODS` and `signup_methods` (`:8`, `:15`);
  - add `SignInCodeIssued`, `SignInCompleted`, `DeskSignInOpened`, and a `DeskSignInStatus` union;
  - `Me` drops `phone_verification_required`, `desk_verification` and `staff_step_up_required`, and adds `pin_set`.
- `requests.ts`: `SignInCodeBody`, `SignInVerifyBody`, `DeskSignInBody`, `PickupBody`, `PinBody` (`^\d{4}$`), `RevokeSessionsBody`, `RecoveryBody`.
- `manifest.ts`:
  - The Android routes go in: sign-in, desk sign-in, revoke and recovery, with auth `'none'` on the public ones.
  - PIN and other desktop routes stay in `client.ts` only.
  - Regenerate with `openapi:generate`, `openapi:check` and `openapi:kotlin`.
  - There is no store install base yet, so the removals need no compatibility window.
- `packages/api-client/src/client.ts`: add the new calls. Remove `desktopStartCode`, `desktopVerifyCode` and `desktopIssueDevice`.

**Config**
- `supabase/config.toml`:
  - `[auth] enable_signup=false` (`:177`);
  - `[auth.email] enable_signup=false` (`:222`; the CLI maps it to `GOTRUE_EXTERNAL_EMAIL_ENABLED`);
  - remove the `omnipilot://` redirects (`:164`);
  - raise `token_verifications`;
  - keep SMS and phone MFA off.
- Hosted dashboards (staging and production): the same settings, plus a raised token-verification limit. Production also gets the 2160 h inactivity timeout.
- `env.ts`: drop `APPLE_ENABLED`; add `PIN_PEPPER`, `IP_KEY` and the optional `REVIEW_LOGINS`.
- `supabase-config.test.ts` also asserts: email signup off, no external provider enabled, no `omnipilot://` redirects.

**Existing accounts (local and staging are synthetic)**
- An account with a verified phone carries over with no migration. Sign-in finds it by phone, and the minter uses its existing email.
- Accounts without a verified phone are ignored. A new sign-in creates a fresh account, and a script deletes the old rows.
- An optional script rewrites real staging emails into the synthetic form.

## 4. Client changes

**Android**
- **Remove:**
  - `SignInScreen` and `SignInViewModel`, `NewPasswordScreen`, `GoogleSignIn`, `RecoveryLink`;
  - `MainActivity.handleAuthLink` and the `omnipilot` intent filter;
  - the credentials and googleid dependencies and `GOOGLE_WEB_CLIENT_ID`;
  - the email and Google members of `AuthGateway`, `AuthFailure`, and the PKCE deep-link host.
- **Change:**
  - The gate sends `NoSession` to `PhoneSignIn` (`Gate.kt:20`).
  - `PhoneViewModel` calls the public routes (`bearer=false` already exists) and always adopts the session.
  - The branch-info button moves to the phone screen.
  - `DeskPending` becomes `DeskSignIn`, which polls. The pickup token is kept in sealed prefs so it survives process death.
  - A "you were signed out" notice is added.
- **Add (D145 parity):** a staff desk-approval list, "sign out all devices" on staff and member pages, and the recovery form.
- **Session storage does not change:** `SessionStore` with `KeystoreSecretBox` (`SessionStore.kt:68`) and `alwaysAutoRefresh`.

**Windows**
- **Remove:**
  - `SignUp.tsx`, `ForgotPassword.tsx` and the email form;
  - `auth.ts` `signIn`, `signUp` and `resetPassword` (`:311`, `:333`, `:357`);
  - `startDesktopCode` and `verifyDesktopCode`;
  - the gate's `code` route and `codeDone`;
  - `Session.email`. The fallback name at `auth.ts:253` becomes the staff card name or the phone.
- **Add:**
  - a phone and code screen (reusing `PhoneStep` and `CodeEntry`);
  - `SetPin` and `PinEntry` (`CodeBoxes` with length 4), forgot PIN, and change PIN in `AccountPage`;
  - desk sign-in, if Q3 is yes;
  - IPC channels `authSignInStart`, `authSignInVerify`, `authPinSignIn(accountId, pin)`, `authSetPin`, `authDesk*`.
- The PIN crosses the bridge once, is checked against `/^\d{4}$/` in `ipc.ts`, and is never stored or logged. `BRIDGE_KEYS` must still match the preload (`e2e/launch.spec.ts:38`).

**Strings**
- **Remove:** the email, password, Google, Apple, forgot, check-email and confirmed `signIn.*` keys, and all `resetPassword.*` keys.
- **Rewrite:** `auth.remembered.forgetBody` and the `DESKTOP_DEVICE_UNKNOWN` text.
- **Add:**
  - phone sign-in: title, field, send, the neutral text and the branch link;
  - desk sign-in states;
  - PIN: set, enter, wrong (with attempts left), locked, forgot, too simple, change;
  - session-ended notices (90 days, manager);
  - copy for manager revoke and recovery;
  - texts for the new error codes.
- Draft Hebrew follows the `strings.md` fixed terms (קוד אימות, מזהה בקשה, קבלה, ניתן). The owner approves every new Hebrew string before merge. Then regenerate `Generated.kt`.

## 5. Plan split (D155)

Three plans, each one subsystem, and backend first and additive:
- **P1, server** (API, DB, contract, config). The new public routes run beside the old ones.
- **P2, Android.**
- **P3, Windows.**
- P1 ends with removal task R, which runs after P2 and P3 merge.

| Task | Depends on | Files | Tests that prove it |
|---|---|---|---|
| S1 Auth-closed spike | none | `config.toml`, `auth-phone-closed.test.ts` (becomes auth-closed) | with signup and email off: admin create, then `generateLink`, then `verifyOtp` returns a session; `/signup`, `/token` password grant, `/otp {email}`, `/magiclink` and `/recover` all refuse. Run locally, then on staging |
| T1 Limits and challenges (M1, M5) | S1 | migrations, `verification/*`, `limits.ts` | DB tests: D181 parity, D198 cap, per-IP and global limits, guard trigger, install replay |
| T2 Find-or-create minter and sign-in routes | T1 | `session-minter.ts`, a new `routes/sign-in.ts`, `app.ts`, harness phone-first helper plus a fake minter | API tests: neutral timing, unlisted code invalid, race leaves one account, orphan deleted, `route-guard.test.ts` |
| T3 Sliding sessions, sweep, revoke (M2) | T2 | `session.ts`, migrations, worker, `staff-admin.ts` | `auth.test.ts` sliding expiry; revoke ends Auth sessions and devices; rank ceiling |
| T4 Desk sign-in (M3) | T2 | `desk-verification.ts`, migrations | pickup once, token secret, own-phone ban, D297, rate limits |
| T5 Windows PIN server (M4) | T2, T3 | `desktop-auth.ts`, `devices.ts` | per-person lock at 5, quick code unlock, 90-day slide, pepper HMAC, throttles |
| T6 Recovery | T3 | migrations, a new route | phone moves, old phone finds nothing, epoch bumped, audited |
| T7 Review logins and demo seed | T2 | `env.ts`, `index.ts`, `scripts/review/` | fixed code only in a demo org; non-demo falls back; limits apply |
| T8 Contract, client, docs | T2-T7 | `api-contract`, `api-client`, `docs/API.md`, `AUTHENTICATION.md` | `contract.test.ts`, `openapi:check` |
| P2 Android | T8 | the files in §4 | Robolectric gate, phone, desk and approval tests; `scripts/android-gate.sh` |
| P3 Windows | T8 | the files in §4 | `auth.test.ts`, `ipc.test.ts`, `gate.test.ts`, `remembered.test.ts`, e2e bridge keys |
| R Removal | P2, P3 | old routes, `me.ts`, `env.ts`, strings, the drops in M2 | `supabase-config.test.ts` additions, `bash scripts/gate.sh` |

## 6. Owner questions

**Q1. Where do photos come from, now that D209's provider photos are gone?**
- (a) Staff and members upload their own photo in the app, with initials until they do. *Recommended:* the upload exists (D207) and needs no new process.
- (b) A manager uploads staff photos.
- (c) The Windows app takes a webcam photo at the first sign-in.

**Q2. Where does the form-of-address question go?**
- (a) Once, right after the first sign-in, as today. *Recommended:* it is already built on both clients.
- (b) Taken from the member record when the import has it, asking only when it is missing.
- (c) Never asked: slash forms until the person sets it in Account.

**Q3. Does desk sign-in also work on Windows?**
- (a) Yes, the same flow, then set a PIN. *Recommended:* under D203, staff without WhatsApp could not use a PC otherwise.
- (b) Phones only.

**Q4. Who may sign a member out of all devices (lost phone)?**
- (a) The manager family only. *Recommended:* this matches D097 and D377.
- (b) Receptionists too.

**Defaults I chose at plan time (record them as decisions)**
- Session creation uses option A with `@accounts.invalid` emails.
- 90 days enforced by the API, slid at most once a day. Any authenticated call counts as use.
- Sign-in is single shot: a lost answer needs a new code.
- Desk: pickup token plus polling, approved requests expire after 30 minutes, at most three open requests per phone.
- Windows codes go only to staff phones.
- PIN: HMAC with a pepper; a per-person count of 5; a fresh code clears the lock and keeps the PIN; simple PINs refused; recovery clears the PIN, revoke keeps it.
- Four remembered users per PC, and a photo can be removed without a code (D255 kept).
- Public desktop code failures counted apart from sign-in failures.
- The limit values in 2.12.
- Review logins in a production demo organization.
- Pre-launch removals with no compatibility window.

## 7. Risks

- **GoTrue version drift.** The admin and `/verify` behaviour with providers off was read on master, not on the pinned or hosted version. S1 must pass on staging, or the plan switches to option C.
- **Mint throughput.** Every sign-in and every PIN sign-in after an idle sign-out is one `/verify` call from the API's egress IP (30 per 5 minutes locally). A launch morning can hit that. Raise the hosted limit and alert on `TEMPORARILY_UNAVAILABLE`.
- **Lockout by a stranger.** Anyone can pause sign-in on a new device for a number for 24 h, staff included. This reopens what D198 avoided for staff. Desk approval is the escape. Accepted.
- **Global limit as a denial of service.** Distributed traffic can exhaust it for everyone. Per-IP limits, the firewall rule and alerts reduce this. Shared gym IPs make per-IP limits blunt.
- **The PIN pepper.** If it leaks together with a database dump, PINs can be cracked. If it is lost, every PIN must be reset.
- **Review logins in production.** They are a static secret. Demo-only isolation must be enforced by a test.
- **Orphan Auth users** after races or failures. A sweep script cleans them up.
- **Recovery is the only path after a number change.** If no manager is available, the person waits.
- **Account deletion.** It must also delete the `auth.users` row.
- **Removal has no rollback** once email and OAuth are gone, so R runs last.

## 8. Independent critique (accepted)

Every correction below was accepted before the server plan was written.

**Verdict.** Option A (an .invalid email on each auth.users row plus an admin-minted GoTrue session) is sound and does not block. The code facts it rests on check out: supabaseSessionMinter (session-minter.ts:25-46), the fixed 30 days (20261019002300_review_fix_pass.sql:221), the six PUBLIC_ROUTES (app.ts:78-86), and `id?: string` in AdminUserAttributes in auth-js 2.118. Two things block T4-T6. Desk claim and recovery now act on existing accounts, which may hold other organizations' grants, with weaker checks than today's desk approval. The phone-level counters are shared across every purpose, so a stranger can block the quick code that unlocks a PIN. Push tokens also survive a revoke.

### Corrections

- **C1 (blocking).** 2.5: the claim 'runs §1 steps 2-6 with proof desk'; §1 step 4 runs app.link_staff_by_phone
  - Problem: Today desk approval refuses a phone that another enabled account holds, and links only the approving organization's invited rows. The new claim lands in the existing account found by phone and runs the cross-organization link. One receptionist can then sign a device into an account that holds other organizations' or higher-ranked grants.
  - Evidence: 20261101000610_invited_staff_eligible.sql:190-196 (PHONE_ALREADY_BOUND), :217 link_staff_rows(..., v_org), :8-11 org-scope rule
  - Fix: On desk proof keep link_staff_rows(v_org) only. Apply staff_outranks_actor over every live grant the account holds in every organization, re-checked at claim under the phone lock. Audit the approver on the claim and notify the account's other devices.
- **C2 (blocking).** 2.12: 'desktop_quick counts separately'; 2.8: the quick code unlocks a PIN
  - Problem: Both phone-level gates count every purpose, and desktop_quick_start calls both. A stranger's sign_in requests or wrong guesses on a staff number therefore also block the PIN-unlock code. M1 and M4 do not list a change.
  - Evidence: 20261028000100_desktop_devices.sql:148 (per-phone hourly cap, any purpose), :173,:185 (phone_failed_check_wait, any purpose); challenges.ts:56 comment 'the cap counts every purpose'
  - Fix: In M1, filter both counters by purpose (sign_in vs desktop_quick). Add a DB test that a sign_in flood does not pause desktop_quick.
- **C3 (major).** 2.9: the quick code 'signs the person in with a fresh assured_at', then set-PIN follows
  - Problem: quick-sessions mints a session and rotates the token, but never registers the session or sets assured_at. PUT /auth/desktop/pin would then refuse.
  - Evidence: desktop-auth.ts:185-235; app.mark_session_assured needs actor_session_ok (20261028000100_desktop_devices.sql:257-268)
  - Fix: T5: desktop_quick_complete (or a follow-up transaction) registers the session with proof desktop_code and sets assured_at. Test forgot-PIN end to end.
- **C4 (major).** 2.10: account_recover 'sets verified_phone_e164 to the new number, which the manager vouched for in person'
  - Problem: The repo's own rule is that vouching in person is not proof of holding the phone, so a typo hands the account to whoever owns that number. The design has no ban on recovering yourself. A manager in one organization can move a global identity that also holds another organization's grants.
  - Evidence: 20261101000610_invited_staff_eligible.sql:8-11; recovery_requests has an awaiting_verification state (20261019000200_identity.sql); D167, D203 (never self)
  - Fix: Bump the epoch, revoke, record the new registry or staff phone, set recovery_requests to awaiting_verification, and bind only on the next code or desk sign-in for that number. Refuse the caller's own account. Scope or refuse accounts that hold other organizations' grants.
- **C5 (major).** 2.4: revoke reaches every device
  - Problem: Push delivery checks only device_push_tokens.state and the account, never a session. A lost phone keeps receiving pushes after a revoke, a recovery or the 90-day expiry.
  - Evidence: apps/api/src/worker/push.ts:68-90; only /auth/signout revokes the caller's own row (me.ts:143-150)
  - Fix: account_revoke_sessions, account_recover and the expiry sweep also revoke the account's device_push_tokens (or the session's install).
- **C6 (major).** §1 step 2: look the account up by verified_phone_e164; M2: unique index WHERE access_state <> 'disabled'
  - Problem: For a phone whose only account is disabled, the lookup finds nothing, so a fresh account binds the same member and staff rows and undoes the disable. A recovery_locked account gets a minted Auth session that register_session refuses, which leaves an orphan.
  - Evidence: 20261019002300_review_fix_pass.sql:225-227 (access_state='enabled')
  - Fix: sign_in_bind looks up every account for the phone, disabled included. Refuse disabled and recovery_locked before minting. Test both.
- **C7 (major).** §1: 'It already runs in production code ... keeps every fence and test'
  - Problem: No production exists (D158). Both real-GoTrue suites are skipped in CI: CI runs supabase start and pnpm test:api without exporting keys, and global-setup exports none.
  - Evidence: desktop-auth.test.ts:538-542 (SUPABASE_SECRET_KEY), auth-phone-closed.test.ts:10-24 (SUPABASE_PUBLISHABLE_KEY); .github/workflows run lines 36-38
  - Fix: S1 exports the `supabase status -o env` keys in CI, so the minter and auth-closed suites run on every PR.
- **C8 (major).** S1 touches config.toml; §3 turns email signup off
  - Problem: Committing email-off before P2 and P3 breaks today's Android and Windows sign-in, the dev scripts and staging.
  - Evidence: scripts/android-device.sh hint (~84); config.toml:177,222
  - Fix: Run S1 on a throwaway config. Land email-off, the redirect removal, the supabase-config.test additions and the hosted dashboard changes in R, together with a DESKTOP_MIN_VERSION bump (gate at app.ts:109-110). The owner performs the dashboard changes.
- **C9 (major).** 2.12: a global cap of 300 code requests an hour, counting every request
  - Problem: Ten IPs at the per-IP limit exhaust the cap with random unlisted numbers, and every sign-in stops. Launch day loads the whole branch (D118), and Meta caps a new portfolio at 250 unique recipients per 24 h.
  - Evidence: docs/pilot/WHATSAPP_SETUP.md:53
  - Fix: Keep counting requests: a send-counted cap that answers RATE_LIMITED becomes a registration oracle. Size the cap from launch-day volume. If a send budget is added, keep the neutral 201, suppress sends silently and alert. Key per-IP limits on the IPv6 /64.
- **C10 (major).** 2.5: 'three per phone' open requests; staff keep the list and approve routes
  - Problem: Approval picks a request id from the list, and DeskApproveBody has no reference. With several open requests for one phone, staff can approve an attacker's device.
  - Evidence: packages/api-contract/src/requests.ts:37; desk-verification.ts:131
  - Fix: Allow one open request per phone (staff decline any others), or have the approver type the reference from the person's screen. Show the request time and the client.
- **C11 (minor).** §7: if S1 fails, 'the plan switches to option C'
  - Problem: A cheaper fallback exists: keep the email provider on with enable_signup=false, no passwords and .invalid addresses. /signup, the password grant, /otp and /recover then lead nowhere.
  - Evidence: session-minter.ts:34,41 (magiclink plus verifyOtp type 'email')
  - Fix: S1 tests both configurations, plus PUT /user {email,password}, the id_token grant and anonymous sign-in, before choosing C.
- **C12 (minor).** 2.3: resolveSession calls app.session_touch(); transaction 3 registers the session and sets assured_at
  - Problem: withAccount sets only app.account_id, so ctx_session() is empty there. mark_session_assured needs a full actor context. The fence line is :54, not :53.
  - Evidence: db/client.ts:48-51; session.ts:54
  - Fix: Use session_touch(p_session uuid), pinned by auth_session_is_live. Run transaction 3 with the minted account and session ids set, or add definer variants that take explicit ids.
- **C13 (minor).** §3 manifest: 'sign-in, desk sign-in, revoke and recovery' go in
  - Problem: The staff desk list, approve and decline routes exist only in client.ts, so the Android approval list in §4 has no generated client.
  - Evidence: packages/api-client/src/client.ts:373-383
  - Fix: T8 adds the staff desk routes to manifest.ts.
- **C14 (minor).** Q1(a): 'the upload exists (D207)'
  - Problem: A staff card exists only for someone with a live trainer or consultant grant. Receptionists and managers, the main Windows users, have no photo. D209's account photo is decided but not built.
  - Evidence: apps/api/src/routes/cards.ts:74-75
  - Fix: Drop Q1. Plan default: initials until D209's account-photo upload is built.
- **C15 (minor).** 2.11: the fixed code applies when 'every registry and staff row' for the phone is in an is_demo organization
  - Problem: The condition is true when there are no rows at all.
  - Evidence: design 2.11 text
  - Fix: Require at least one row, all in demo organizations. Add a DB test that the fixed code falls back in a non-demo organization. Only the operator may set is_demo.

### Threats

| Threat | Covered by | Gap |
|---|---|---|
| Phone-number enumeration | Same answer, 2500 ms floor, unguessable() digests, limits checked before eligibility | Keep the global cap request-counted. Test timing parity per client and for desk per-phone caps. |
| WhatsApp cost pumping | Registered numbers only, 5/h per phone, per-IP and global caps | Global cap is cheap to exhaust; Meta's 250/24 h tier at launch; no daily spend alert. |
| Code brute force | 5 tries per challenge, 10 failed per phone per day | A stranger can now pause sign-in, staff included, which needs the owner's acceptance. The counters are shared with desktop_quick. |
| PIN brute force | Per-person count of 5, fresh code, 2 s per device, per-IP limit | A correct PIN whose mint fails still counts. Each code allows 5 more guesses, with no notice to the person. |
| PIN shoulder-surfing on shared PCs | Nothing | Masked boxes, no echo, an audit of PIN sign-ins visible to the person and managers, and a manager revoke per PC. |
| Desk sign-in hijack | 256-bit pickup token, sha256 stored, single claim, 30 min | Three open requests per phone plus approval picked from a list. One insider can sign a device into an existing or cross-org account. |
| Session theft or fixation | Real GoTrue sessions, sealed storage, email links removed | S1 must cover the GoTrue user endpoints a signed-in client can call with the publishable key. |
| Recycled phone numbers | Nothing | The new owner of a reassigned number signs into the old account. |
| Review-number abuse | Demo-org check, same limits, nothing sent | The all-rows check passes with no rows; the code is static and shared with the stores. |
| Revocation reaching every device | Epoch bump, auth.sessions deleted, desktop devices revoked | Push tokens stay active. One organization's revoke signs the person out in every organization. |
| Disabled-account bypass | Unique index excludes disabled accounts | A fresh account rebinds the same records. |
| Recovery abuse | Manager family, accounts.recover, rank ceiling | No proof of the new number, no ban on self-recovery, cross-org effect. |

### Missing from the design

- **Gap 1.** AGENTS.md identity section and CLAUDE.md still describe Google/email sign-up; also AUTHENTICATION.md, AUTH_AND_PILOT.md, DATA_MODEL_AND_API.md, PERMISSIONS.md, STATUS.md, android README, android-device.sh
- **Gap 2.** Worker jobs and tests for sessions_expire_sweep, the public_limit_events sweep and the orphan auth.users sweep (apps/api/src/worker)
- **Gap 3.** Account deletion that also deletes auth.users (FK RESTRICT); no task owns it
- **Gap 4.** End-to-end test on the local API and GoTrue: phone sign-in to mint to /me, desk pickup, PIN sign-in
- **Gap 5.** Launch-day plan for Meta's 250 unique recipients per 24 h with phone-only sign-in
- **Gap 6.** Owner actions: hosted Auth settings on staging and production, and PIN_PEPPER, IP_KEY and REVIEW_LOGINS in 1Password and Vercel
- **Gap 7.** Notices and audit rows for desk sign-in, PIN lockout and PIN change; a manager control to revoke one PC
- **Gap 8.** Background calls (push-token refresh) count as 'use' and can slide 90 days without the app being opened
- **Gap 9.** runIdempotent on revoke, recovery and PIN set, with the PIN as a secret field
- **Gap 10.** A lost verify answer costs a paid code; consider a re-mint for the same install within a short window
- **Gap 11.** Decision rows: Option A (settles D251's candidate, revises D164), the D198 extension to sign-in, the plan-time defaults

### Owner questions

- **Desk on PC.** Can staff without WhatsApp sign in to the Windows app through desk approval and then set a PIN, or only on phones? Answered as D383.
- **Lost phone.** Who may sign a member out of all their devices, for example after a lost phone? Answered as D384.
- **Code pause.** Anyone who types wrong codes for someone's number can pause new-device sign-in for that number for up to 24 hours, staff numbers included. Accept this, with desk sign-in as the way round? Answered as D385.
- **Old numbers.** Phone carriers reassign disconnected numbers. With phone-only sign-in, the new owner of a member's old number could sign into that member's account. What should guard against this? Answered as D386.

### Plan split

Keep P1 (server), P2 (Android), P3 (Windows), with R last. S1 is a spike that is not committed, plus exporting the Supabase keys in CI. T1 adds purpose-scoped phone counters. T4 depends on T3 and carries the organization-scoped desk link, the ceiling check across every organization, and one open request per phone. T5 fixes quick-session registration and assured_at. T6 uses awaiting_verification and revokes push tokens. T8 adds the staff desk routes to the manifest. The config flip, the dashboard changes, the DESKTOP_MIN_VERSION bump and the AGENTS.md and docs updates go in R. Drop Q1: photos are settled by D209 as an upload not yet built, and cards cover only trainers and consultants, so show initials meanwhile. Drop Q2: D149/D152 settle the form of address, it is already built on both clients, and the import has no such field.
