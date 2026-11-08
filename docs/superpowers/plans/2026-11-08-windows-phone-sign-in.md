# Windows Phone Sign-In (P3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a new PC, the Windows staff app signs a person in with a phone number plus a WhatsApp code, or with reception approval. It remembers the PC and asks for a 4-digit PIN. Later sign-ins are a tile tap and the PIN. A locked or forgotten PIN is opened with a quick code. The Account page changes the PIN with the current PIN and no code (D391).

**Architecture:** All credentials stay in the main process. `AuthService` (`apps/desktop/src/main/auth.ts`) calls the P1 public routes through the anonymous API client. It keeps the device token in `remembered.bin` (DPAPI) and the desk pickup token in memory only. The renderer gets only `{accountId}`, challenge ids, references and problem codes. New `desktop:auth:*` IPC channels check every argument in `ipc.ts`. The renderer drops the email form for three views (tiles + PIN, phone + code, reception wait), and the gate gets a `set-pin` route. The server gets one authenticated route, `POST /auth/desktop/pin/change`. Three SQL functions in a new migration back it and share the existing 5-try PIN counter.

**Tech Stack:** Electron + electron-vite, React DOM, TanStack Query, Vitest (`main`, `renderer`, `renderer-tz`), Playwright `_electron`; Hono API, Postgres functions (Supabase CLI), zod contract, `@omni/api-client`, `@omni/strings`.

**Spec:** `docs/superpowers/specs/2026-11-07-phone-sign-in-design.md` §2.6-2.9 and §4 (Windows); D252, D255, D336, D376-D379, D383, D388, D390-D392; `docs/superpowers/plans/2026-11-07-phone-sign-in-server.md` "Follow-up P3" (forget-one-PC dropped by D392); DECISIONS notes "Phone sign-in server rulings", "Android phone sign-in rulings", "Sign-in minors rulings".

## Global Constraints

- pnpm only as `npx -y pnpm@12.4.1`. Never kill processes by image name.
- Desktop tests: `npx -y pnpm@12.4.1 --filter ./apps/desktop test`. One file: `npx -y pnpm@12.4.1 --filter ./apps/desktop exec vitest run <path>`.
- E2E (runs locally): `npx -y pnpm@12.4.1 --filter ./apps/desktop run build:test && npx -y pnpm@12.4.1 --filter ./apps/desktop run test:e2e`.
- Server gate: `npx supabase db reset >/dev/null 2>&1` as its own call, then `bash /c/Users/HighL/AppData/Local/Temp/omni-p2/with-local-keys.sh bash scripts/gate.sh` (exports the local Supabase keys as CI does). One file: `npx vitest run --project db|api|domain <path>`. Never read `.env`. Only one job resets the shared DB at a time; run gates one at a time.
- Known failure, only in nested worktrees: `packages/member-import/test/paths.test.ts > a_sibling_folder_with_the_same_prefix_is_outside`.
- New migration: `supabase/migrations/20261108000600_pin_change.sql`. No migration already on main is edited.
- Values: PIN `/^\d{4}$/`; code `/^\d{6}$/`; the 5th wrong try locks; set-PIN window 10 minutes; `DESK_POLL_MS = 5000`; `MAX_REMEMBERED = 4`; `TEARDOWN_CAP_MS = 3000`; `client: 'windows'`.
- The PIN crosses the bridge once per action and is checked against `/^\d{4}$/` in `ipc.ts`. It is never stored (not in main, not in React state after submit), never logged, and never put in an error or test failure message.
- Codes, device tokens, pickup tokens and session tokens never reach a log line or the renderer.
- Secret assertions print labels, not values: `expect(SECRETS.filter((s) => text.includes(s.value)).map((s) => s.label)).toEqual([])`. Never `expect(text).not.toContain(secret)`.
- Test secrets cannot appear in harness output by chance: fixed clock, PINs `'8642'` and `'9731'`, code `'483920'`.
- The `Problem` schema does not change. `attempts_left` is read from the loose problem payload, so no OpenAPI or Kotlin regeneration.
- P3 removes no catalog key (Android tests use `K.SIGN_IN_ENTER_EMAIL` and `K.RESET_PASSWORD_LINK_INVALID`). Plan R removes them.
- Hebrew goes into files through Write/Edit only, never a Bash heredoc. Use `g(masculine, feminine, slash)` where a signed-in person is addressed; Hebrew before sign-in is impersonal. Fixed terms: קוד אימות, קבלה, וואטסאפ, "ניתן"; the PIN is "קוד אישי".
- Styling: invoke `frontend-design` before any CSS. Use only existing tokens in `auth.css`/`backdrop.css`. Yellow is never text on white (D143/D144). Keep today's look (themes D370/D371 wait for D374).
- Photos are the person's own profile upload via `profileOf` (D390); no photo work. No manager "forget one PC" control (D392).
- No live WhatsApp sends. Synthetic phones (`+97250970xxxx`) only. Secrets only through `op run`.
- Docs edits are byte-preserving Python scripts; run `node scripts/update-manifest.mjs` after `git add`.
- Every task leaves `npx -y pnpm@12.4.1 typecheck` green: new paths go in first, old ones come out in Task 9.
- P1-P3 serve no real user, staging included, until plan R ships and `PIN_PEPPER` is set (server ruling 12).

## Plan-time rulings

1. Change PIN is `POST /api/v1/auth/desktop/pin/change`. It is authenticated and open to any staff session, a PIN session included (D391: no code). Wrong current PINs share the one PIN counter with tile sign-ins.
2. `PIN_TOO_SIMPLE` is judged before any try is counted. A new PIN equal to the current one is allowed.
3. A locked PIN on the Account page answers `DESKTOP_CODE_REQUIRED`. The page says the next sign-in on a computer needs a code; there is no code flow on that page. The person stays signed in.
4. A lockout during a change writes the existing `desktop.pin_locked` action. A successful change writes the new action `desktop.pin_changed` per granted branch, with no digest and no salt.
5. After a code verify or a desk claim, main stores the device token first: the tile gets a placeholder name (ruling 6). Then it sets the session, then renames the tile from `profileOf`. A tile is never named after the session's `@accounts.invalid` email.
6. `profileOf` fallback name order: `staff_display_name`, the card's `display_name`, then the masked phone: `••• ` and the last four digits of the sign-in phone (or `Me.verified_phone_e164`), so a shared PC never shows a colleague's whole number. `Session.email` becomes `Session.phone: string | null`.
7. Windows does no admission check after sign-in. Staff access comes from the server's bind; `Pending` keeps its own check.
8. The sign-in code request reuses its Idempotency-Key only to retry a lost answer for the same phone. A deliberate resend uses a new key.
9. A lost verify answer shows `phone.checkFailed` (Android ruling 5). `ACCOUNT_DISABLED` and `RECOVERY_IN_PROGRESS` spend the challenge and go back to the phone form. `DESK_SIGN_IN_REQUIRED` opens reception at once.
10. Reception is offered on the code screen once the resend wait has passed (D388).
11. The desk ticket lives in main memory only, and concurrent polls share one request. `STAFF_GRANT_REQUIRED` or `DESK_REQUEST_CLOSED` on a poll clears the ticket and passes the problem through. Sign-out and quit withdraw an open ticket, capped at `TEARDOWN_CAP_MS`. A ticket does not survive closing the app; reopening starts over (closing signs out anyway, D252).
12. Three PIN paths:
    - Forgot PIN: quick code, then set-PIN (`pinReset`).
    - Locked PIN (`DESKTOP_CODE_REQUIRED`, or `PIN_INVALID` with no tries left): quick code, then the app (the unlock keeps the PIN).
    - `PIN_NOT_SET`: quick code, then set-PIN via `Me.pin_set`.
13. Set-PIN past 10 minutes (`DESKTOP_CODE_REQUIRED`) offers a quick code for the signed-in tile. After it the person types the PIN again; the renderer does not keep it across the code.
14. Windows reception approves a sign-in request only with the reference typed from the person's screen. Sign-in rows do not show their reference.
15. Windows gets no "sign out of all devices" and no number change in P3. Both stay on Android (P2), and D392's lost-PC path is Android's sign-out of all devices or a manager's revoke.
16. If the answer to a PIN sign-in is lost in transit, the server has already rotated the token. The next tap reads as an unknown device and drops the tile, and the person signs in with a code. The quick code behaves the same today; accepted.

## Review Focus

Five failure modes the happy-path tests would miss. Each has a test in its owning task.

1. **A secret leaks on a failure path.** A PIN, code, device, pickup or session token reaches a bridge result, a session event or a log line when a call fails half-way. (Task 5: `no_flow_puts_a_secret_in_a_result_an_event_or_a_log`; Task 6: `a_malformed_pin_is_refused_without_echoing_it`)
2. **The device token is lost after the server issued or rotated it.** `setSession` fails after a verify, a desk claim or a PIN session, and the tile is gone or holds the dead token. (Task 4: `the_device_token_is_kept_when_the_session_cannot_be_set`; Task 5: `a_rotated_pin_token_is_kept_when_the_session_cannot_be_set`)
3. **The change-PIN counter is wrong.** A too-simple new PIN costs a try, a replay counts twice, or the fifth wrong current PIN does not lock or audits twice. (Task 2: `a_too_simple_new_pin_costs_no_try`, `a_replayed_wrong_pin_counts_one_try`, `the_fifth_wrong_current_pin_locks_and_audits_once`)
4. **Locked, forgotten and not-set PINs take the wrong path.** The fifth wrong try answers `PIN_INVALID` with no tries left, not `DESKTOP_CODE_REQUIRED`, and must still lead to the code. (Task 7: `locked_pin_unlocks_with_a_code_and_opens_the_app`, `no_tries_left_shows_the_lock_and_offers_a_code`, `forgot_pin_routes_to_set_pin_after_the_code`; Task 8: `pin_reset_is_set_pin_even_when_set`)
5. **Set-PIN after ten minutes is a dead end.** (Task 8: `set_pin_past_ten_minutes_asks_for_a_new_code_and_saves`)

Order: 1 → 2 (server); 3 (strings) any time before 7; 4 → 5 → 6 → 7 → 8 → 9; 10 after 3; 11 last.

---

### Task 1: Contract and client: change PIN and tries left (contract, worker, Sonnet, effort medium)

**Files:**
- Modify: `packages/api-contract/src/desktop.ts`, `packages/api-client/src/client.ts`
- Test: `packages/api-client/test/desktop.test.ts`

**Interfaces:**
- Produces: `export const PinChangeBody = z.strictObject({ current_pin: PIN, pin: PIN }); export type PinChangeBody`.
- Produces: `desktopChangePin(currentPin: string, pin: string, m?: Mutation): Promise<void>`. It calls `POST /auth/desktop/pin/change`, is mutating (sends an Idempotency-Key) and authorized (not `public`), with response schema `z.unknown()` as `desktopSetPin` has.
- Produces: `ApiProblem.attemptsLeft?: number`, set only when the payload's `attempts_left` is a number.

- [ ] Write the failing tests:
```ts
it('desktop_change_pin_posts_both_pins_with_a_key_and_a_token', async () => {
  await client.desktopChangePin('8642', '9731');
  expect(sent.method).toBe('POST');
  expect(sent.path).toBe('/api/v1/auth/desktop/pin/change');
  expect(sent.body).toEqual({ current_pin: '8642', pin: '9731' });
  expect(sent.headers['idempotency-key']).toMatch(/.+/);
  expect(sent.headers.authorization).toMatch(/^Bearer /);
});
it('a_pin_problem_carries_the_tries_left')   // 401 {code:'PIN_INVALID', attempts_left: 3} → (err as ApiProblem).attemptsLeft === 3
it('a_problem_without_tries_left_has_none')  // absent, or the string '3' → undefined
it('pin_change_body_is_strict_and_four_digits') // {current_pin:'864', pin:'9731'} and an extra key both fail safeParse
```
- [ ] Run `npx vitest run --project domain packages/api-client/test/desktop.test.ts`. Expect 4 failures (no method, no field, no schema).
- [ ] Implement: put the body next to `PinBody` and the method next to `desktopSetPin`. In the `ApiProblem` construction (client.ts ~268-286), read `raw.attempts_left` guarded by `typeof === 'number'`.
- [ ] Run again; all pass. Commit `feat(api-client): change PIN call and tries left on problems`.

### Task 2: Server change PIN (server, worker, Sonnet, effort high)

**Files:**
- Create: `supabase/migrations/20261108000600_pin_change.sql`
- Modify: `apps/api/src/routes/desktop-auth.ts`, `docs/API.md` (one row after the `PUT /auth/desktop/pin` row, line 278)
- Test: `tests/integration/db/desktop-pins.test.ts`, `apps/api/test/desktop-pin.test.ts`, `apps/api/test/sign-in-real.test.ts`

**Interfaces:**
```sql
app.desktop_pin_change_attempt()
  RETURNS TABLE (account_id uuid, pin_digest bytea, salt bytea, attempts_left integer)
app.desktop_pin_change(p_seen_digest bytea, p_digest bytea, p_salt bytea) RETURNS void
app.desktop_pin_change_locked_audit() RETURNS void
-- each: SECURITY DEFINER, SET search_path = '', REVOKE ALL ... FROM PUBLIC; GRANT EXECUTE ... TO app_api
```
- Route: `POST /api/v1/auth/desktop/pin/change`, body `PinChangeBody`. Answers:
  - 204 on success.
  - 401 `PIN_INVALID {attempts_left}`, 401 `UNAUTHENTICATED`.
  - 422 `PIN_TOO_SIMPLE`.
  - 403 `DESKTOP_CODE_REQUIRED` (locked), 403 `STAFF_GRANT_REQUIRED`.
  - 409 `PIN_NOT_SET`, 409 `VERSION_CONFLICT`.
  - 429 `RATE_LIMITED`.
- No new error codes. The route is not added to `PUBLIC_ROUTES` (`apps/api/src/app.ts`).

**SQL approach** (load the `supabase-postgres-best-practices` skill first). Copy the lock-order header of `20261108000100_pin_lock_order.sql` into the new file's header and add the three functions and the route's transactions to both lists. Re-check every precondition after each lock.
- `desktop_pin_change_attempt`: `v_account := app.ctx_account()`. Require `app.actor_session_ok()` (else `UNAUTHENTICATED`) and `app.account_has_staff_grant(v_account)` (else `STAFF_GRANT_REQUIRED`). Then take only the PIN row `FOR UPDATE` (the order of `desktop_pin_attempt`), re-check the session, and raise `PIN_NOT_SET` or `DESKTOP_CODE_REQUIRED` (locked, or `failed_count >= 5`). Then make the same reservation `desktop_pin_attempt` makes: count + 1, lock at 5, return `5 - count`.
- `desktop_pin_change`: check session and grant. Take the account row `FOR UPDATE`, re-check, then the PIN row `FOR UPDATE` (the order of `desktop_pin_set`). Raise `PIN_NOT_SET` if there is no row, and `VERSION_CONFLICT` if `pin_digest <> p_seen_digest`. Then set digest, salt and `set_at`, with `failed_count = 0` and `locked_at = NULL`; this ignores `locked_at`, so a correct fifth try succeeds. Write one `desktop.pin_changed` audit row per granted branch, as `desktop_pin_set` does, with `after_redacted = {"changed": true}` and `actor_session_id = ctx_session()`.
- `desktop_pin_change_locked_audit`: if the caller's PIN row is locked, write `desktop.pin_locked` rows exactly as `desktop_pin_locked_audit` does. Otherwise write nothing.

**Route approach** (in `desktop-auth.ts`, next to `PUT /pin`):
```ts
routes.post('/pin/change', async (c) => {
  const body = parseBody(await jsonObject(c), PinChangeBody);
  if (pinTooSimple(body.pin)) throw new DomainError('PIN_TOO_SIMPLE');      // before any try or limit
  // limits.pinIpTenMinutes by ipDigest(ipKey, clientIp(c)); limits.pinDevice by keyDigest(ipKey, 'pin-change|' + accountId);
  // each in a transaction of its own, as /pin-sessions does
  return runIdempotent(c, 'desktop.pin_change', body, fn, { secretFields: ['current_pin', 'pin'], prepare, onReject });
});
```
- `prepare` (commits on its own; a replay never reaches it): selects `app.desktop_pin_change_attempt()`.
- `fn`: compares `pinDigest(pinPepperFrom(deps.env), account_id, salt, body.current_pin)` with `timingSafeEqual` (length guard first). A mismatch throws `new PinInvalidError(attempts_left)` (runIdempotent records it with its `attempts_left`, so a replay answers the same). A match makes a new salt (`PIN_SALT_BYTES`), calls `desktop_pin_change(stored, newDigest, newSalt)` and returns 204.
- `onReject`: when `prepared?.attempts_left === 0`, calls `desktop_pin_change_locked_audit()` in a transaction of its own under the actor, inside try/catch that logs `{event:'pin_lockout_audit_failed'}` and nothing else.
- API tests raise `publicLimits.pinDevice` the way `desktop-pin.test.ts` already does, so consecutive tries are not rate limited.

- [ ] Write the failing DB tests in `tests/integration/db/desktop-pins.test.ts`, `describe('change PIN')`:
  - `change_attempt_counts_a_try_and_locks_at_five`: five calls return `attempts_left` 4, 3, 2, 1, 0 and set `locked_at`; the sixth raises `DESKTOP_CODE_REQUIRED`.
  - `change_attempt_needs_a_live_session_and_a_staff_grant`: `UNAUTHENTICATED` / `STAFF_GRANT_REQUIRED`, and `failed_count` stays the same.
  - `change_attempt_without_a_pin_is_pin_not_set`.
  - `a_pin_session_may_change_the_pin`: a session registered with proof `'pin'` (not assured) succeeds.
  - `change_replaces_the_digest_clears_the_count_and_audits`: one `desktop.pin_changed` row per granted branch, and `after_redacted` equals `{changed: true}`.
  - `change_refuses_a_pin_replaced_since_the_attempt`: `VERSION_CONFLICT`, and the row is unchanged.
  - `change_waits_for_the_account_before_the_pin`: a NOWAIT probe written like `pin_complete_waits_for_the_account_before_the_device`.
  - `change_locked_audit_writes_only_while_locked`.
  - `the_change_functions_are_for_app_api_only`: `has_function_privilege` is false for `authenticated` and `anon` and true for `app_api`, for all three functions.
- [ ] Run `npx vitest run --project db tests/integration/db/desktop-pins.test.ts`. Expect failures with "function ... does not exist".
- [ ] Write the migration, then `npx supabase db reset >/dev/null 2>&1` and run the DB tests until they pass.
- [ ] Write the failing API tests in `apps/api/test/desktop-pin.test.ts`, `describe('change PIN')`, with a `changePin(session, body, key?)` helper shaped like `putPin`:
  - `a_too_simple_new_pin_costs_no_try`: `{current_pin:'9999', pin:'1111'}` answers 422. A following wrong change then shows `attempts_left === 4`.
  - `a_wrong_current_pin_answers_with_the_tries_left`: 401, `code === 'PIN_INVALID'`, `attempts_left === 4`, and `GET /api/v1/me` with the same session still answers 200.
  - `wrong_tries_here_and_on_the_tile_share_one_count`: 2 wrong changes plus 1 wrong `/pin-sessions` gives `attempts_left === 2`.
  - `a_replayed_wrong_pin_counts_one_try`: the same Idempotency-Key twice gives the same 401 with `attempts_left === 4`. A new key then gives 3.
  - `the_fifth_wrong_current_pin_locks_and_audits_once`: the fifth try gives `attempts_left === 0` and `desktop.pin_locked` rows equal to the number of granted branches. The sixth gives 403 `DESKTOP_CODE_REQUIRED` and adds no row.
  - `a_correct_fifth_try_changes_the_pin_and_writes_no_lockout_audit`.
  - `the_new_pin_signs_in_and_the_old_one_does_not`: after a 204, `/pin-sessions` with the old PIN gives `PIN_INVALID` and with the new one gives 200.
  - `the_change_needs_a_session`: no authorization gives 401 `UNAUTHENTICATED`, and `failed_count` is unchanged.
  - `no_pin_reaches_a_log_line`: console spies across the cases above, checked with the label assertion.
- [ ] Run `npx vitest run --project api apps/api/test/desktop-pin.test.ts`. Expect 404 failures.
- [ ] Implement the route; run until it passes. Add `a_pin_changed_with_the_current_pin_signs_in_with_the_new_one` to `sign-in-real.test.ts` after the existing PIN case and run it. Run `apps/api/test/route-guard.test.ts` unchanged.
- [ ] Add the `docs/API.md` row (Python, byte-preserving). Text: `POST /auth/desktop/pin/change`, "desktop only, not in the OpenAPI document: `{current_pin, pin}` → 204; wrong current PINs count toward the same 5-try lock", plus the error list above.
- [ ] Run the server gate (Global Constraints), green except the known failure. Commit `feat(api): change the Windows PIN with the current PIN (D391)`.

### Task 3: Strings (controller, inline)

**Files:** Modify `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts`, `packages/strings/src/errors.ts`; regenerate `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`.

- [ ] Add the keys and the two rewrites from "Strings" below with the Edit tool; no `// draft copy` markers.
- [ ] `npx tsx packages/strings/scripts/generate-kotlin.ts`, then `npx -y pnpm@12.4.1 exec vitest run packages/strings` (parity and `generated-kotlin.test.ts` pass) and `npx tsx packages/strings/scripts/generate-kotlin.ts --check`.
- [ ] Commit `feat(strings): Windows PIN and phone sign-in texts`.

### Task 4: Main: code and desk sign-in (main, worker, Sonnet, effort high)

**Files:**
- Modify: `apps/desktop/src/main/auth.ts`, `apps/desktop/src/main/api-bridge.ts` (`toBridgeProblem` copies `attemptsLeft`), `apps/desktop/src/shared/bridge.ts` (types only)
- Test: `apps/desktop/test/main/auth.test.ts`, `apps/desktop/test/main/api-bridge.test.ts`

**Interfaces:**
```ts
// shared/bridge.ts
export type BridgeProblem = { /* existing fields */ attemptsLeft?: number };
export type DeskTicket = { reference: string; expiresAt: string };
export type DeskState =
  | { state: 'open' | 'declined' | 'withdrawn' | 'expired' | 'closed' | 'none' }
  | { state: 'signed_in'; accountId: string };
// AuthService additions
signInStart(phoneE164: string, locale: Locale): Promise<BridgeResult<DesktopChallenge>>;
signInVerify(challengeId: string, code: string): Promise<BridgeResult<{ accountId: string }>>;
deskOpen(phoneE164: string): Promise<BridgeResult<DeskTicket>>;
deskStatus(): Promise<BridgeResult<DeskState>>;
deskWithdraw(): Promise<BridgeResult<null>>;
```
- Consumes: `signInStartCode`, `signInVerify`, `deskSignInOpen`, `deskSignInStatus`, `deskSignInWithdraw` on the anonymous client; `remembered.upsert(profile, deviceToken, expiresAt)`, `remembered.installId()`.

**Approach:**
- `signInStart`: keep `pendingKey: { phone; key } | null` (ruling 8). Pass `{ idempotencyKey: key }`. Keep the key after a network or 5xx failure and clear it on any other answer. Remember the phone per challenge in a `Map` (it gives the placeholder name).
- `finishSignIn(accountId, tokens, device, phone)`, a shared internal for verify and desk:
  1. `upsert` with the masked-phone placeholder (ruling 6), in try/catch with `logFailure`.
  2. `createSupabase` plus `setSession`; on failure, `abandon()` and return `authFailure`.
  3. `establish`, then `onSignedIn`.
  4. Rename the tile best effort: `profileOf` (ruling 6), then `upsert` again with the same token.
- `deskOpen` first withdraws any existing ticket (capped). It sends `{ branch_id: config.pilotBranchId, phone_e164, install_id, client: 'windows' }` and keeps `{ pickupToken, phone }`.
- `deskStatus`: `inflight ??= poll().finally(() => { inflight = null; })`. Answers map as:
  - `approved` → clear the ticket, then `finishSignIn`.
  - `claimed` → `closed`.
  - `declined`, `withdrawn`, `expired` → clear the ticket.
  - Any other 4xx (except `RATE_LIMITED`) → clear the ticket and pass the problem through.
  - Network, 5xx or `RATE_LIMITED` → keep the ticket.
- `signOut` calls `deskWithdraw()` (capped) before `endSession`.

- [ ] Write the failing tests: `describe('phone code sign-in')` and `describe('desk sign-in')`:
```ts
it('a_verified_code_remembers_the_pc_and_signs_in', async () => {
  await auth.signInStart(PHONE, 'he');
  const r = await auth.signInVerify(CHALLENGE, '483920');
  expect(r).toEqual({ ok: true, data: { accountId: ACCOUNT } });
  expect(await remembered.token(ACCOUNT)).toBe(DEVICE_1);
  expect(net.body('POST /api/v1/auth/sign-in/codes')).toMatchObject({ client: 'windows', install_id: INSTALL, phone_e164: PHONE });
  expect(supa.setSession).toHaveBeenCalledWith({ access_token: ACCESS, refresh_token: REFRESH });
});
```
  - `a_lost_code_answer_retries_with_the_same_key`: network failure, then a retry, both send the same `idempotency-key`. After a success, the next start sends a different key.
  - `the_device_token_is_kept_when_the_session_cannot_be_set`: with `setSessionError`, the result is not ok, `token(ACCOUNT) === DEVICE_1`, and `list()[0].displayName === '••• 0001'`.
  - `a_tile_is_never_named_after_the_sign_in_email_or_the_whole_number`: the session user's email is `${ACCOUNT}@accounts.invalid` and `Me` has no names but has `verified_phone_e164`. Expect `displayName === '••• 0001'`, and neither `'@accounts.invalid'` nor `'509700001'` appears in `JSON.stringify(list)`.
  - `a_refused_verify_remembers_nothing`: `DESK_SIGN_IN_REQUIRED` passes through, `list()` is empty, and `setSession` is not called.
  - `an_approved_desk_request_signs_in_and_remembers`.
  - `concurrent_desk_polls_claim_once`: `Promise.all([deskStatus(), deskStatus()])` hits the status route once, calls `setSession` once, and both answers are equal.
  - `a_closed_desk_request_clears_the_ticket`: after `declined` the next answer is `'none'`. `STAFF_GRANT_REQUIRED` passes through, `setSession` is not called, and the next answer is `'none'`.
  - `a_network_failure_keeps_the_ticket`.
  - `signing_out_withdraws_an_open_ticket_within_the_cap`: the withdraw hangs, fake timers advance 3000 ms, and `signOut()` resolves.
  - `api-bridge.test.ts: a_problem_keeps_its_tries_left`.
- [ ] Run `... exec vitest run test/main/auth.test.ts test/main/api-bridge.test.ts`. Expect "is not a function" failures.
- [ ] Implement; run until it passes. Commit `feat(desktop): phone code and reception sign-in in the main process`.

### Task 5: Main: PIN sign-in, set and change, secret sweep (main, worker, Sonnet, effort high)

**Files:** Modify `apps/desktop/src/main/auth.ts`. Test `apps/desktop/test/main/auth.test.ts`.

**Interfaces:**
```ts
pinSignIn(accountId: string, pin: string): Promise<BridgeResult<null>>;   // desktopPinSession(token, pin)
setPin(pin: string): Promise<BridgeResult<null>>;                         // current.api.desktopSetPin
changePin(currentPin: string, pin: string): Promise<BridgeResult<null>>;  // current.api.desktopChangePin
```
**Approach:**
- `pinSignIn` takes the token from `remembered.token`; with none, it answers `problemResult(401, 'DESKTOP_DEVICE_UNKNOWN')`. On success it calls `replaceToken` before anything else, as `quickVerify` does, then starts the session the way `finishSignIn` does and renames the tile. It calls `dropIfUnknown` on `DESKTOP_DEVICE_UNKNOWN`, and passes `PIN_INVALID` (with `attemptsLeft`), `DESKTOP_CODE_REQUIRED` and `PIN_NOT_SET` through.
- `setPin` and `changePin` answer `unauthenticated()` without a session. A 401 `PIN_INVALID` must never end the session (only `SESSION_REVOKED` does).

- [ ] Write the failing tests:
  - `a_right_pin_rotates_the_token_and_signs_in`.
  - `a_rotated_pin_token_is_kept_when_the_session_cannot_be_set`.
  - `a_wrong_pin_reports_the_tries_left_and_keeps_the_tile`: `problem.attemptsLeft === 3` and `list().length === 1`.
  - `an_unknown_device_drops_the_tile`.
  - `a_locked_pin_passes_desktop_code_required_through`.
  - `set_and_change_need_a_session`.
  - `change_pin_sends_both_pins`: the body is `{ current_pin: '8642', pin: '9731' }`.
  - `a_wrong_current_pin_keeps_the_session`: `emitSessionEnded` is not called and `client()` is not null.
  - `a_quick_code_while_signed_in_replaces_the_session_without_an_ended_event`: needed by Task 8's expiry path. If `establish`'s retirement of `previous` emits an event, add a quiet flag.
  - Replace the describe 'the renderer never sees a credential' with `no_flow_puts_a_secret_in_a_result_an_event_or_a_log`. It runs these flows and collects every result, every `emitSessionEnded` payload and every argument to `console.log/info/warn/error/debug`:
    - `signInStart`, and `signInVerify` both ok and refused.
    - `deskOpen`, and `deskStatus` for approved, claimed and network failure.
    - `pinSignIn` for ok, wrong, unknown device and a failed `setSession`.
    - `quickStart` and `quickVerify`.
    - `setPin`, and `changePin` wrong and locked.
    - `forget` and `signOut`.

    `SECRETS` holds both PINs, the code, `DEVICE_1`, `DEVICE_2`, `PICKUP`, `ACCESS` and `REFRESH`, checked with the label assertion.
- [ ] Run; expect failures. Implement; run until it passes. Commit `feat(desktop): PIN sign-in, set and change in the main process`.

### Task 6: Bridge, IPC and preload (bridge, worker, Sonnet, effort medium)

**Files:**
- Modify: `apps/desktop/src/shared/bridge.ts`, `apps/desktop/src/main/ipc.ts`, `apps/desktop/src/preload/index.ts`
- Test: `apps/desktop/test/main/ipc.test.ts`, `apps/desktop/e2e/launch.spec.ts`

**Interfaces** (`CHANNELS` additions and `DesktopBridge.auth` methods with the Task 4/5 signatures):

| Key | Channel | Arguments checked in `ipc.ts` |
|---|---|---|
| `authSignInStart` | `desktop:auth:signInStart` | phone (E.164), locale |
| `authSignInVerify` | `desktop:auth:signInVerify` | challengeId (guid), code (6 digits) |
| `authDeskOpen` | `desktop:auth:deskOpen` | phone |
| `authDeskStatus` | `desktop:auth:deskStatus` | none |
| `authDeskWithdraw` | `desktop:auth:deskWithdraw` | none |
| `authPinSignIn` | `desktop:auth:pinSignIn` | accountId (text), pin |
| `authSetPin` | `desktop:auth:setPin` | pin |
| `authChangePin` | `desktop:auth:changePin` | currentPin, pin |

```ts
const PIN_RE = /^\d{4}$/;
const pin = (v: unknown): v is string => typeof v === 'string' && PIN_RE.test(v);
const sixDigits = (v: unknown): v is string => typeof v === 'string' && /^\d{6}$/.test(v);
const phone = (v: unknown): v is string => SignInCodeBody.shape.phone_e164.safeParse(v).success;
const guid = (v: unknown): v is string => typeof v === 'string' && z.guid().safeParse(v).success;
export const AUTH_KEYS = [/* every DesktopBridge['auth'] key */] as const; // with the same completeness type check as BRIDGE_KEYS
```
`invalidRequest()` never carries the refused value.

- [ ] Write the failing tests:
  - `every_new_auth_channel_refuses_a_foreign_sender`.
  - `pin_channels_accept_exactly_four_digits`: `'864'`, `'86421'`, `'86a2'`, `8642` and `null` are refused and the service is never called; `'8642'` reaches it.
  - `a_malformed_pin_is_refused_without_echoing_it`: `JSON.stringify(result).includes('86a2') === false`.
  - `sign_in_verify_needs_a_guid_and_six_digits`.
  - `sign_in_start_needs_an_e164_number_and_a_locale`.
  - e2e: `the auth bridge exposes exactly AUTH_KEYS`, i.e. `Object.keys(window.desktop.auth).sort()` equals `[...AUTH_KEYS].sort()`.
- [ ] Run `... exec vitest run test/main/ipc.test.ts`; expect failures. Implement; pass. Run the e2e command. Commit `feat(desktop): phone sign-in and PIN bridge channels`.

### Task 7: Sign-in screen (renderer, worker, Sonnet, effort high)

**Files:**
- Create: `apps/desktop/src/renderer/auth/PinEntry.tsx`, `PhoneSignIn.tsx`, `DeskSignIn.tsx`
- Modify: `apps/desktop/src/renderer/auth/SignIn.tsx` (email form gone), `CodeBoxes.tsx`, `CodeEntry.tsx`, `auth.css`
- Test: create `apps/desktop/test/renderer/auth/pin.test.tsx`, `phone.test.tsx`, `deskSignIn.test.tsx`; modify `signin.test.tsx` (email tests deleted), `code.test.tsx`, `fakeAuth.ts` (`problem(code, status, { retryAfterSeconds, attemptsLeft })`, new auth fakes)

**Interfaces:**
```ts
// CodeBoxes: new optional props. masked → type="password" and autoComplete="off" on every box
masked?: boolean; label?: MessageKey;                                   // `auth.pin.box` for PINs
// CodeEntry: new optional props
onRefused?(code: 'DESK_SIGN_IN_REQUIRED' | 'ACCOUNT_DISABLED' | 'RECOVERY_IN_PROGRESS'): void;
onDesk?(): void;                                                         // `phone.deskInstead`, shown once resendAfter has passed
type SignInProps = { onSignedIn(accountId: string, opts: { pinReset: boolean }): void; notice?: SessionEndReason };
type PinEntryProps = { user: RememberedUser; onSignedIn(): void; onCodeInstead(why: 'locked' | 'forgot' | 'not_set'): void; onUnknownDevice(): void; onBack(): void };
type PhoneSignInProps = { onSignedIn(accountId: string): void; onDesk(phoneE164: string, why: 'asked' | 'required'): void };
export const DESK_POLL_MS = 5000;
type DeskSignInProps = { phoneE164: string; why: 'asked' | 'required'; onSignedIn(accountId: string): void; onUseCode(): void };
```
**Approach:**
- `SignIn` views: `tiles` (initial when a remembered user exists, with `signIn.phoneInstead`) → `pin` → `quick` (CodeEntry on `quickStart`/`quickVerify`, ruling 12) | `phone` → `desk`.
- `PinEntry` empties the boxes the moment it submits and uses `useSingleFlight`. `PIN_INVALID` with `attemptsLeft === 0` is the lock (ruling 12), shown as `auth.pin.locked`.
- `DeskSignIn` polls only while `document.visibilityState === 'visible'` and polls once on becoming visible. `onUseCode` withdraws first.
- Invoke `frontend-design` before the CSS. Reuse `AuthCard` and `Backdrop`.

- [ ] Write the failing tests:
  - signin:
    - `with_no_remembered_user_the_phone_form_shows`: a tel input is present and `querySelector('input[type=email]')` is null.
    - `a_tile_opens_the_pin_boxes`.
    - `phone_instead_opens_the_phone_form`.
  - code: `masked_boxes_are_password_inputs_without_autofill`.
  - pin:
    - `four_digits_sign_in_once`: `pinSignIn` is called once with `(ACCOUNT, '8642')`, then `onSignedIn(ACCOUNT, { pinReset: false })`.
    - `the_pin_is_cleared_as_soon_as_it_is_sent`: every box's value is `''` while the call is pending.
    - `a_wrong_pin_shows_the_tries_left`: `attemptsLeft: 3` gives 'Wrong PIN. 3 tries left.' and `1` gives 'Wrong PIN. One try left.'.
    - `no_tries_left_shows_the_lock_and_offers_a_code`: `PIN_INVALID` with `attemptsLeft: 0` shows the `auth.pin.locked` text and `phone.send`, and no tries-left text.
    - `locked_pin_unlocks_with_a_code_and_opens_the_app`: `DESKTOP_CODE_REQUIRED` shows the `auth.pin.locked` text. `phone.send` then `quickStart` then the code then `quickVerify` ends in `onSignedIn(ACCOUNT, { pinReset: false })`.
    - `forgot_pin_routes_to_set_pin_after_the_code`: ends in `{ pinReset: true }`.
    - `pin_not_set_goes_to_the_code_without_a_reset_flag`.
    - `an_unknown_device_drops_to_the_phone_form`: shows the `DESKTOP_DEVICE_UNKNOWN` text.
  - phone:
    - `a_code_signs_in`: `signInStart('+972509700001', 'he')`.
    - `reception_is_offered_after_the_resend_wait`: fake timers; absent before `resendAfter`, present after.
    - `desk_required_opens_reception_at_once`.
    - `a_lost_verify_answer_asks_for_a_new_code`: shows `phone.checkFailed`.
    - `a_disabled_account_spends_the_code`: back to the phone form, with the error text.
  - deskSignIn:
    - `polls_every_five_seconds_while_visible`: no poll while hidden.
    - `an_approved_request_signs_in`.
    - `declined_expired_and_closed_show_their_notice`: one table test.
    - `a_missing_staff_grant_shows_its_error`.
    - `using_a_code_instead_withdraws`.
- [ ] Run `... exec vitest run test/renderer/auth`; expect failures. Implement; pass. Commit `feat(desktop): phone, reception and PIN sign-in screens`.

### Task 8: Gate, set-PIN and change PIN on the Account page (renderer, worker, Sonnet, effort high)

**Files:**
- Create: `apps/desktop/src/renderer/auth/SetPin.tsx`, `apps/desktop/test/renderer/auth/setpin.test.tsx`
- Modify: `apps/desktop/src/renderer/auth/gate.ts`, `apps/desktop/src/renderer/app/App.tsx`, `apps/desktop/src/renderer/account/AccountPage.tsx`
- Delete: `apps/desktop/src/renderer/auth/PhoneStep.tsx`, `DeskPending.tsx` (the gate no longer routes to them; `App.tsx` is their only importer)
- Test: `apps/desktop/test/renderer/gate.test.ts`, `app.test.tsx`, `account.test.tsx`

**Interfaces:**
```ts
export type DesktopRoute = 'sign-in' | 'loading' | 'pending' | 'staff-only' | 'set-pin' | 'form-of-address' | 'app';
export function desktopRoute(i: { session: boolean; me: Me | undefined; pinReset: boolean; pilotBranchId: string }): DesktopRoute;
// order: sign-in, loading, pending (no roles), staff-only, set-pin (me.pin_set !== true || pinReset), form-of-address, app
type GateState = { signedIn(accountId: string, opts: { pinReset: boolean }): void; pinDone(): void }; // codeDone/markCodeDone removed
type SetPinProps = { accountId: string; onDone(): void; onSignOut(): void };
```
**Approach:**
- SetPin comes before the form of address so the 10-minute window is not spent on it. Enter 4 masked digits, then repeat them. A mismatch shows the mismatch text and starts over. Otherwise call `setPin` once, invalidate `['me', accountId]`, then `onDone`.
- SetPin errors:
  - `PIN_TOO_SIMPLE`: show the text and start over.
  - `DESKTOP_CODE_REQUIRED`: show `auth.setPin.expired` and `phone.send`. Run CodeEntry with `quickStart`/`quickVerify` for `accountId`, then show empty boxes again.
  - `DESKTOP_DEVICE_UNKNOWN`: offer sign-out only.
- SetPin has no skip control, only a quiet sign-out.
- AccountPage group `account.pin.label`, shown when `me.pin_set === true`: `account.pin.change` opens current, then new, then repeat (all masked), and `auth.setPin.save` sends once. Answers:
  - Wrong PIN with tries left: the tries-left text, and back to the current PIN.
  - Wrong PIN with no tries left, or `DESKTOP_CODE_REQUIRED`: `account.pin.locked`, and the form closes.
  - `PIN_TOO_SIMPLE`: back to the new PIN.
  - Success: `account.pin.changed` (`role="status"`).
- Invoke `frontend-design` before the CSS.

- [ ] Write the failing tests:
  - gate, one test each:
    - `no_session_is_sign_in`
    - `no_me_is_loading`
    - `no_roles_is_pending`
    - `no_staff_role_is_staff_only`
    - `pin_not_set_is_set_pin`
    - `pin_set_absent_is_set_pin`
    - `pin_reset_is_set_pin_even_when_set`
    - `set_pin_comes_before_the_form_of_address`
    - `ready_is_app`
    - `phone_verification_required_no_longer_routes`
  - setpin:
    - `two_matching_pins_save_once_and_finish`.
    - `different_pins_ask_again`: `setPin` is not called and the boxes are empty.
    - `a_too_simple_pin_asks_for_another`.
    - `set_pin_past_ten_minutes_asks_for_a_new_code_and_saves`: `setPin` is called twice, both times with `'8642'`. `quickVerify` runs between the calls, the boxes are empty in between, then `onDone`.
    - `an_unknown_device_offers_only_sign_out`.
    - `the_screen_cannot_be_skipped`.
  - account:
    - `change_pin_sends_the_current_and_the_new_pin_once`.
    - `a_wrong_current_pin_shows_the_tries_left_and_keeps_the_session`.
    - `a_locked_pin_explains_the_next_sign_in`: both `attemptsLeft: 0` and `DESKTOP_CODE_REQUIRED` show `account.pin.locked` and close the form.
    - `a_too_simple_new_pin_asks_for_another`.
    - `no_change_pin_without_a_pin`.
  - app:
    - `a_forgot_pin_sign_in_shows_set_pin_then_the_app`.
    - `a_session_end_clears_the_reset_flag`.
- [ ] Run; expect failures. Implement; pass. Run typecheck. Commit `feat(desktop): set-PIN step and change PIN on the Account page`.

### Task 9: Remove the email, password and old desktop-code paths (main + renderer, worker, Sonnet, effort medium)

**Files:**
- Delete: `apps/desktop/src/renderer/auth/SignUp.tsx`, `ForgotPassword.tsx`
- Modify:
  - `auth.ts`: remove `signIn`, `signUp`, `resetPassword`, `startDesktopCode`, `verifyDesktopCode` and `adoptSession`; remove the `desktopIssueDevice` path of `rememberSignedInUser`; remove the `SupabaseLike` members `signInWithPassword`, `signUp`, `resetPasswordForEmail`.
  - `api-bridge.ts`: remove `afterPhoneVerify`, `ApiBridgeHooks`, `SessionTokenPair`.
  - `index.ts`: `createApiBridge(() => service.client())`.
  - `ipc.ts` and `preload/index.ts`.
  - `shared/bridge.ts`:
    - Remove the channels `authSignIn`, `authSignUp`, `authResetPassword`, `authStartDesktopCode`, `authVerifyDesktopCode`.
    - Remove `SignUpResult`.
    - Drop `startPhoneChallenge`, `verifyPhoneChallenge`, `openDeskRequest` and `withdrawDeskRequest` from `ALLOWED_METHODS`; keep `checkAdmission`.
- Test: `auth.test.ts` (delete the describes 'password sign-in', 'full sign-in and remembering', 'phone step session'), `ipc.test.ts`, `api-bridge.test.ts`, `fakeAuth.ts`, `e2e/launch.spec.ts`

- [ ] Write the failing tests:
  - `the_removed_auth_channels_are_not_handled`: none of `desktop:auth:signIn|signUp|resetPassword|startDesktopCode|verifyDesktopCode` is registered.
  - `the_old_phone_methods_are_refused`, with `checkAdmission` still allowed.
  - e2e `first sign-in asks for a phone number, not an email`: `input[type=tel]` is visible, and `input[type=email]` and `input[type=password]` both count 0.
- [ ] Run; expect failures. Remove the code; `rg -n "signInWithPassword|resetPasswordForEmail|desktopIssueDevice|startDesktopCode|verifyDesktopCode|afterPhoneVerify" apps/desktop/src` finds nothing.
- [ ] Run typecheck, the desktop tests and e2e, all green. Commit `refactor(desktop): drop email, password and old desktop-code sign-in`.

### Task 10: Windows reception types the sign-in reference (renderer, worker, Sonnet, effort medium)

**Files:** Modify `apps/desktop/src/renderer/desk/DeskApprovals.tsx`. Test `apps/desktop/test/renderer/desk.test.tsx`.

**Interfaces:**
- Consumes: `DeskRequestItem.kind` and `.client`; `approveDeskRequest(branchId, id, { member_id?, staff_id?, reference? }, role)`. The server requires `reference` (`^[0-9A-Fa-f]{6}$`) for `sign_in`.
- Keys, reused as they are: `desk.referenceField`, `desk.confirmSignIn`, `desk.client.android`, `desk.client.windows`.

- [ ] Write the failing tests:
  - `a_sign_in_row_hides_its_reference_and_shows_the_client`.
  - `approving_a_sign_in_sends_the_typed_reference`: `body.reference === 'A1B2C3'`.
  - `the_approve_button_waits_for_six_characters`.
  - `an_attach_row_approves_as_before`: the body has no `reference`.
- [ ] Run; expect failures. Implement: the confirm dialog gets a 6-character field that accepts only hex (invoke `frontend-design` before any CSS). Pass. Commit `fix(desktop): reception approves a sign-in with the typed reference`.

### Task 11: E2E, docs, review and PR (controller)

- [ ] Run the e2e command (7 tests) and the server gate.
- [ ] Live check on the local stack with synthetic numbers and no live sends:
  - code sign-in, then set PIN;
  - PIN sign-in;
  - reception sign-in approved from the Windows desk list;
  - change PIN;
  - 5 wrong tries, then a quick code;
  - forgot PIN.
- [ ] Docs (Python, byte-preserving):
  - DECISIONS: a note "Windows phone sign-in rulings" (the plan-time rulings 1-16) under "Implementation notes (not new rules)".
  - STATUS: one line.
  - WORKLOG: an entry in the handoff format, with the owner's string approval.
  - Then `git add` and `node scripts/update-manifest.mjs`.
- [ ] An Opus whole-branch review (`superpowers:requesting-code-review`) against Review Focus.
- [ ] `gh pr create`, then `gh pr merge --auto --merge`.

---

## Strings (approved by the owner as drafted, 2026-11-08: "Approve as drafted (Recommended)")

New keys:

| Key | English | Hebrew |
|---|---|---|
| `signIn.phoneInstead` | Sign in with a phone number | כניסה עם מספר טלפון |
| `auth.pin.title` | Enter your PIN | הזנת הקוד האישי |
| `auth.pin.box` | PIN digit {n} | ספרה {n} בקוד האישי |
| `auth.pin.wrongOne` | Wrong PIN. One try left. | הקוד האישי שגוי. נותר ניסיון אחד. |
| `auth.pin.wrongMany` | Wrong PIN. {count} tries left. | הקוד האישי שגוי. נותרו {count} ניסיונות. |
| `auth.pin.locked` | Your PIN is locked. Sign in with a WhatsApp code. | הקוד האישי ננעל. ניתן להיכנס עם קוד אימות בוואטסאפ. |
| `auth.pin.forgot` | Forgot your PIN? | שכחת את הקוד האישי? |
| `auth.setPin.title` | Choose a PIN | בחירת קוד אישי |
| `auth.setPin.body` | Choose four digits. Next time on this computer, tap your photo and type them. | `g('בחר ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן.', 'בחרי ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן.', 'בחר/י ארבע ספרות. בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן.')` |
| `auth.setPin.repeat` | Type the PIN again | `g('הקלד שוב את הקוד האישי', 'הקלידי שוב את הקוד האישי', 'הקלד/י שוב את הקוד האישי')` |
| `auth.setPin.mismatch` | The two PINs are different. Try again. | שני הקודים שונים. ניתן לנסות שוב. |
| `auth.setPin.save` | Save PIN | שמירת הקוד האישי |
| `auth.setPin.expired` | Too much time has passed. A new WhatsApp code is needed to set your PIN. | עבר זמן רב מדי. כדי לקבוע קוד אישי נדרש קוד אימות חדש בוואטסאפ. |
| `account.pin.label` | Computer PIN | קוד אישי למחשב |
| `account.pin.change` | Change PIN | שינוי הקוד האישי |
| `account.pin.current` | Current PIN | הקוד האישי הנוכחי |
| `account.pin.new` | New PIN | קוד אישי חדש |
| `account.pin.changed` | Your PIN was changed. | הקוד האישי הוחלף. |
| `account.pin.locked` | Your PIN is locked. Your next sign-in on a computer needs a WhatsApp code. | הקוד האישי ננעל. בכניסה הבאה למחשב יידרש קוד אימות בוואטסאפ. |

Rewritten:

| Key | English | Hebrew |
|---|---|---|
| `auth.remembered.forgetBody` | The photo is removed from this computer. Signing in again will need a WhatsApp code or reception. | התמונה תוסר מהמחשב הזה. כדי להיכנס שוב יהיה צורך בקוד אימות בוואטסאפ או באישור בקבלה. |
| `DESKTOP_DEVICE_UNKNOWN` (errors.ts) | This computer no longer remembers you. Sign in with your phone number. | המחשב הזה כבר לא זוכר את החשבון. ניתן להיכנס עם מספר הטלפון. |

Reused unchanged:
- `signIn.title`
- `phone.*` (`phone.send`, `phone.resend`, `phone.deskInstead`, `phone.checkFailed`)
- `pending.whatsapp`
- `deskPending.title`, `deskPending.reference`, `deskPending.body`, `deskPending.useCode`, `deskPending.declined`
- `deskSignIn.expired`
- `auth.code.*`, `auth.remembered.*`, `auth.sessionEnded.*`
- `account.signOut`
- `desk.referenceField`, `desk.confirmSignIn`, `desk.client.*`
- Error texts `PIN_INVALID` (fallback when `attemptsLeft` is missing), `PIN_TOO_SIMPLE`, `PIN_NOT_SET`, `STAFF_GRANT_REQUIRED`, `DESK_REQUEST_CLOSED`, `DESK_SIGN_IN_REQUIRED`, `ACCOUNT_DISABLED`, `RECOVERY_IN_PROGRESS`, `RATE_LIMITED`

## Left for plan R

- **Catalog keys:** `signIn.google`, `apple`, `emailPassword`, `signUp`, `email`, `password`, `submit`, `forgotPassword`, `resetSent`, `checkEmail`, `wrongCredentials`, `enterEmail`, `emailNotConfirmed`, `confirmed`; `resetPassword.*`; `deskPending.checkAgain` and `deskPending.expired` if unused. Plus the Android test references to them.
- **Error texts:** `EMAIL_VERIFICATION_REQUIRED`, `RECENT_AUTH_REQUIRED`, and the "remember this computer" wording of `DESKTOP_CODE_REQUIRED`.
- **Routes:** `/auth/desktop/sign-in-challenges` (and its verify), `POST /auth/desktop/devices`, `/auth/phone-challenges`, `/auth/desk-verification`.
- **Client methods:** `desktopStartCode`, `desktopVerifyCode`, `desktopIssueDevice`, `startPhoneChallenge`, `verifyPhoneChallenge`, `openDeskRequest`, `withdrawDeskRequest`.
- **Server functions and contract fields:** `desktop_device_issue`; `Me.phone_verification_required`, `Me.desk_verification`, `MeDesk*`, `PhoneVerified`.
- **Config and release:** the Supabase config and hosted dashboard flips; `DESKTOP_MIN_VERSION` bump; making contract fields required.
- **Docs:** AGENTS.md and CLAUDE.md rewrites.
- **Desk reference:** a sign-in request's reference is the first six hex characters of its id, and the staff list returns the id, so a staff app could approve without seeing the person's screen. Give each request an independent random reference kept only as a hash, leave it out of the staff list, and close a request after repeated mismatches (P3, 2026-11-08; a new migration and an API change).
