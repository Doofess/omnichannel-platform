# SMS Check Cap and Timeout Ending Implementation Plan (plan 11, D198)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Cap wrong-code checks per phone number across all accounts, and end a challenge whose code check timed out so the user asks for a new code.

**Architecture:** A new SECURITY DEFINER function `app.sms_check_wait` counts the code checks made in the last 24 h against a phone number on phone-attach challenges that did not succeed, across every account, under the same per-phone advisory lock the send gate uses. `beginAttempt` calls it before counting the attempt and answers `RATE_LIMITED` with the wait. Both verify routes list `SMS_UNAVAILABLE` in `recordCodes`, so a check whose outcome is unknown is pinned to its key and `failVerify` marks the challenge failed.

**Tech Stack:** PostgreSQL (Supabase CLI local), Drizzle `sql`, Hono, Vitest.

**Spec:** the owner's answers of 2026-10-23 (recorded as D198 in Task 3): "Cap failed checks per number (Recommended)" and "Ask for a new code (Recommended)". The rules they build on: D181 (registered and unregistered numbers answer alike), D197 (API-owned Twilio Verify), `apps/api/src/sms/limits.ts` (Q02/Q17 placeholders).

## Global Constraints

- Worktree `C:\dev\omni-wt-plan11`, branch `feat/sms-check-cap`, from main `1e2ae85`. Never push to main; the PR needs CI `check`.
- `MAX_FAILED_CHECKS_PER_DAY = 10` is a pilot placeholder under Q02/Q17. It is defined in `limits.ts` only, and the window is a rolling 24 hours.
- The cap applies to `phone_attach` challenges only. Staff step-up goes to a recorded staff phone and needs the staff account's own session; counting it would let anyone lock a staff member out of sign-in by guessing against that number.
- D181 neutrality: the count and the answer are the same for a number that got a send and one that did not.
- Never log codes or phone numbers. No live SMS; tests use `FakeVerifyClient`.
- New DB functions are `SECURITY DEFINER`, `SET search_path = ''`, check `app.actor_session_ok()`, schema-qualify everything (`pg_catalog.` and `app.`), and are executable by `app_api` only.
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Commands (the pnpm shim is broken), run from the worktree root:
  - `./node_modules/.bin/vitest run --project db`
  - `./node_modules/.bin/vitest run --project api`
  - `npx -y pnpm@12.4.1 typecheck`
  - Install first if `node_modules` is missing: `npx -y pnpm@12.4.1 install --frozen-lockfile`.
  - Local DB: `npx supabase db reset` after adding the migration (Docker must be running).

## Review Focus

1. **Concurrency:** several accounts send checks for one number at the same moment. Exactly 10 get past the gate in 24 h; a race must not let in more. The gate and the attempt increment run in one transaction under the `sms:phone:` lock. Task 1 tests the count; Task 2 adds a concurrent API test.
2. **Success:** a user who mistypes twice and then enters the right code is not charged. Attempts on a `verified` challenge do not count (Task 1 test).
3. **Oracle:** the function must not tell anyone how often an arbitrary number has been guessed at. It takes a challenge id and only reads a challenge of the caller's own account and session; for any other id it returns 0 (Task 1 test).
4. **Retry after a timeout:** after an `SMS_UNAVAILABLE` check, a retry with the same key replays 503 without calling the provider. A new key gets `CHALLENGE_EXPIRED` without calling the provider. Nothing is bound even if the provider had approved. A resend then works (Task 2 test).
5. **A paused number is a rate limit, not a verdict:** `RATE_LIMITED` from the gate is not pinned (the same key can run after the wait), does not end the challenge, and carries `Retry-After` (Task 2 test).

---

### Task 1: `app.sms_check_wait` migration

**Files:**
- Create: `supabase/migrations/20261023000200_sms_check_wait.sql`
- Test: `tests/integration/db/sms-challenges.test.ts` (new `describe('app.sms_check_wait')`; add `'sms_check_wait'` to the `function exposure` list, so it expects 5 rows)

**Interfaces:**
- Produces: `app.sms_check_wait(p_challenge uuid, p_max integer) RETURNS integer`, the seconds until the next check is allowed (0 = allowed).

**Behaviour:**
1. Raise `'UNAUTHENTICATED'` unless `app.actor_session_ok()`.
2. Read the challenge's phone and purpose `WHERE id = p_challenge AND account_id = app.ctx_account() AND session_id = app.ctx_session()`. If there is no such row, or the purpose is not `'phone_attach'`, return 0.
3. Take `pg_advisory_xact_lock(hashtextextended('sms:phone:' || phone, 0))`, the same key `sms_issue_wait` uses.
4. Counted rows are `app.sms_challenges` with that `phone_e164`, `purpose = 'phone_attach'`, `state <> 'verified'` and `created_at > now() - interval '24 hours'`, across all accounts. Each row weighs its `attempts`, and S is the total.
5. If S < `p_max`, return 0. Otherwise order the rows by `(created_at, id)`, take the running sum of `attempts`, and find the first row whose running sum is at least `S - p_max + 1`. Return `GREATEST(1, ceil(epoch(that.created_at + interval '24 hours' - now())))`. This follows the pattern of the hourly caps in `20261019001900_sms_challenges.sql:86`.
6. Header comment, in the style of the `sms_issue_wait` comment: what is counted, why verified challenges are excluded, why only phone_attach, and the lock.
7. End with `REVOKE ALL ON FUNCTION app.sms_check_wait(uuid, integer) FROM PUBLIC; GRANT EXECUTE ON FUNCTION app.sms_check_wait(uuid, integer) TO app_api;`.

- [ ] **Step 1: Write the failing tests** in `describe('app.sms_check_wait')`, using the file's `inCtx`, `plainActor`, `insertChallenge` and `owner` helpers. Seed rows with `owner` inserts that set `attempts`, `state` and `created_at` (extend `ownerChallenge` with an optional `attempts` argument, default 0):
  - `is 0 below the cap and counts attempts across accounts`: accounts A and B each have a failed `phone_attach` challenge for phone P with 4 attempts. A wait call on A's own open challenge for P (0 attempts) returns 0. After B gets another row with 2 attempts (S = 10), it returns a value > 0.
  - `the wait runs until enough old checks age out`: rows for P with attempts 6 (created 20 h ago) and 4 (created 1 h ago). With S = 10 and `p_max` 10, the first row with running sum ≥ 1 is the 20 h row, so the wait is greater than `4*3600 - 60` and at most `4*3600`.
  - `verified challenges and rows older than 24 h do not count`: a `verified` row with 4 attempts and a 25 h old failed row with 10 attempts → 0.
  - `staff_step_up challenges are not capped`: the caller's own `staff_step_up` challenge (needs a `branchId`; copy how existing tests seed staff rows) with 10 failed staff rows for the same phone → 0.
  - `another account's challenge id reads nothing`: B calls with A's challenge id while A's phone is at the cap → 0.
  - `unauthenticated callers are refused`: copy the existing `UNAUTHENTICATED` test pattern for `sms_issue_wait`, if there is one.
- [ ] **Step 2: Run the tests and watch them fail**
  - Run: `./node_modules/.bin/vitest run --project db tests/integration/db/sms-challenges.test.ts`
  - Expected: FAIL (`function app.sms_check_wait(...) does not exist`, and the exposure test fails on length 4).
- [ ] **Step 3: Write the migration** as described in Behaviour, then run `npx supabase db reset`.
- [ ] **Step 4: Run the tests and watch them pass**
  - Run: the same command, then the whole `db` project.
  - Expected: PASS, and the `db` project stays green (654 tests before this task, plus the new ones).
- [ ] **Step 5: Commit**
  - `git add supabase/migrations/20261023000200_sms_check_wait.sql tests/integration/db/sms-challenges.test.ts`
  - Message: `feat(db): per-number failed-check wait (D198)`

### Task 2: API gate and ending a timed-out check

**Files:**
- Modify: `apps/api/src/sms/limits.ts`: add `MAX_FAILED_CHECKS_PER_DAY = 10` with a placeholder comment. Edit the header comment so it names the rolling 24 h failed-check cap per number.
- Modify: `apps/api/src/sms/challenges.ts:91-121` (`beginAttempt`)
- Modify: `apps/api/src/routes/phone.ts:147` and `apps/api/src/routes/staff.ts:90`: add `recordCodes: ['SMS_UNAVAILABLE']` to the verify options.
- Modify: `apps/api/src/sms/challenges.ts:141-151`: update the `failVerify` comment so it says an unknown check outcome (SMS_UNAVAILABLE) ends the challenge. No logic change is needed, because SMS_UNAVAILABLE is not in `KEEP_OPEN`.
- Test: `apps/api/test/phone-challenge.test.ts`, `apps/api/test/staff-step-up.test.ts`

**Interfaces:**
- Consumes: `app.sms_check_wait(p_challenge uuid, p_max integer)` from Task 1.
- `beginAttempt(tx, id, purpose)` keeps its signature. After the existing purpose check (NOT_FOUND) and before the `attempts + 1` update, it runs `select app.sms_check_wait(${id}::uuid, ${MAX_FAILED_CHECKS_PER_DAY}) as wait` and throws `new RetryableError('RATE_LIMITED', wait, 'Too many code checks')` when wait > 0. The gate and the increment are in the same prepare transaction.

- [ ] **Step 1: Write the failing tests** in `phone-challenge.test.ts`:
  - Rewrite the test `a check that times out answers SMS_UNAVAILABLE; once the provider has approved…` (around line 482):
    - `fake.failNext('SMS_UNAVAILABLE')` → verify answers 503 `SMS_UNAVAILABLE`.
    - The challenge is `{ state: 'failed', attempts: 1 }`.
    - `await fake.check(phone, '123456')` (the provider had approved).
    - The same idempotency key answers 503 again, and `count('check')` is unchanged. If the `verify` helper has no key option, add one the way `issue` takes `{ key }`.
    - A new key answers 401 `CHALLENGE_EXPIRED` with no provider call, and `verified_phone_e164` stays null.
    - `clearResend`, then a fresh issue and verify `123456` → 200 and the phone is bound.
  - Rewrite `a provider outage is SMS_UNAVAILABLE, is not pinned, and leaves the challenge open` (around line 514) as `a provider outage on check is pinned to its key and ends the challenge`: 503, state `failed`, and a new key gets `CHALLENGE_EXPIRED`.
  - New `wrong codes for one number are capped across accounts (D198)`:
    - Accounts A and B issue for the same registered phone P; use `clearResend` between issues as needed.
    - A makes 5 wrong checks (its challenge fails at the attempt cap), B issues and makes 5 wrong checks, then account C issues for P.
    - C's verify answers 429 `RATE_LIMITED` with a `retry-after` header > 0, with no provider call (`count('check')` unchanged).
    - C's challenge stays `{ state: 'open', attempts: 0 }`.
    - The same key, once the window has passed (age the rows with an `owner` update of `created_at` by 25 h), answers 200 with `123456`.
  - New `the cap counts unregistered numbers the same way (D181)`: the same sequence on an unregistered number. The 11th check answers 429 `RATE_LIMITED`, as for a registered one.
  - New `concurrent checks across accounts never pass the cap`:
    - Seed P to 9 counted attempts with `owner` inserts (failed rows).
    - Three accounts each issue for P, then fire their verify calls with `Promise.all` and wrong codes.
    - Exactly one reaches the provider (`count('check')` = 1), and the other two answer 429.
  - In `staff-step-up.test.ts`, new `a check that times out ends the step-up challenge (D198)`: 503 `SMS_UNAVAILABLE`, challenge `failed`, and a new key gets 401 `CHALLENGE_EXPIRED` with no provider call.
- [ ] **Step 2: Run the tests and watch them fail**
  - Run: `./node_modules/.bin/vitest run --project api apps/api/test/phone-challenge.test.ts apps/api/test/staff-step-up.test.ts`
  - Expected: FAIL. The new and rewritten tests fail on state `open`, the missing 429 and the provider call count.
- [ ] **Step 3: Implement the edits** listed under Files.
- [ ] **Step 4: Run the tests and watch them pass**
  - Run: the same command, then `./node_modules/.bin/vitest run --project api` and `npx -y pnpm@12.4.1 typecheck`.
  - Expected: all PASS (api 878 before, plus the new tests) and typecheck exit 0. `auth-phone-closed` skips without `SUPABASE_PUBLISHABLE_KEY`; that is expected.
- [ ] **Step 5: Commit**
  - `git add apps/api/src/sms apps/api/src/routes/phone.ts apps/api/src/routes/staff.ts apps/api/test`
  - Message: `feat(api): cap wrong codes per number; a timed-out check ends the challenge (D198)`

The mobile app needs no change. `apps/mobile/src/auth/useActions.ts:10-14` already mints a new key after `SMS_UNAVAILABLE`, and `CHALLENGE_EXPIRED` already reads "The code expired. Request a new one." Run the mobile suite once anyway (`cd apps/mobile && ./node_modules/.bin/jest --forceExit`; 18 suites / 117 tests expected).

### Task 3: Decision and docs

**Files:**
- Modify: `docs/DECISIONS.md`: add the row `| D198 | SMS check cap and timeout | Explicit user answers, 2026-10-23; builds on D181, D197 | … |`. Its text covers:
  - the per-number cap of 10 failed checks per rolling 24 h on phone attach, across accounts (Q02/Q17 placeholder)
  - that it applies to registered and unregistered numbers alike
  - verified challenges are not counted
  - the answer is `RATE_LIMITED` with Retry-After
  - staff step-up is not capped, and why
  - the accepted cost: anyone can pause phone attach for a number for up to 24 h by guessing against it
  - a check whose outcome is unknown (`SMS_UNAVAILABLE`) ends the challenge, so the user requests a new code (one extra send)
- Modify: `docs/pilot/AUTHENTICATION.md`: one or two sentences in the D197 SMS-design paragraph (line 48).
- Modify: `docs/pilot/LAUNCH_READINESS.md`: where the Twilio Verify limits are listed (O5/O7), add the per-number cap and say the number is a placeholder.
- Modify: `docs/STATUS.md` and `docs/WORKLOG.md` (append-only handoff entry "October 23, 2026 — Claude — plan 11 SMS check cap handoff", in the format of `docs/COLLABORATION.md`).
- Modify: `FILE_MANIFEST.json` via `python C:\Users\HighL\AppData\Local\Temp\claude\C--dev-omnichannel-platform\ce5541fa-8118-47b5-9871-b7a7e408fb6f\scratchpad\manifest_refresh.py <changed paths>`, then `git add FILE_MANIFEST.json`.

- [ ] **Step 1: Write the doc edits.** Match the surrounding wording style, and do not rewrite older decision rows.
- [ ] **Step 2: Run the repository doc checks**
  - Run: `./node_modules/.bin/vitest run --project api apps/api/test/supabase-config.test.ts`, plus any manifest or doc test the repo has (`grep -rl FILE_MANIFEST tests apps/api/test`).
  - Expected: PASS.
- [ ] **Step 3: Commit**
  - Message: `docs: per-number SMS check cap and timeout ending (D198)`
