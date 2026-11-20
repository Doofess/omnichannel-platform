# Trainee list speed (L28) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans (the default here) to implement this plan task-by-task, dispatching each worker task to a `worker` agent with that task's text and checking its report and tests yourself; superpowers:subagent-driven-development only if the plan outgrows one context. Steps use checkbox (`- [ ]`) syntax for tracking. Task order: 1a, 1b, 2, 3, 4, 5 (conditional), 6, 7a, 7b, 8, 9, 10, 11; 7a-8 (Android) and 9 (Windows) may run in parallel after 6.

**Goal:** A trainer's Members list shows rows at once (the kept list, marked as refreshing) and the server's answer within 3-4 s from the tap on a real phone against the Frankfurt stack (D470), with every change measured before and after. Result: "After, Frankfurt" under the results table. It was taken on the emulator (D481), with a one-trainee list.

**Architecture:** Measure first (env-gated `Server-Timing` on the API, a perf script with EXPLAIN, a debug-only phone timing log), then cut: one pre-route transaction instead of three, a lighter list transaction, and (only if EXPLAIN shows it) member visibility computed once per statement in RLS. The phone stops reading `/me/card` for its own staff id (`/me` already carries it), draws the list lazily and pages like Windows, and both apps show the kept list per person, branch and acting role while refreshing. No contract change: the list API stays as it is, so L29 can add fields later.

**Tech Stack:** Hono + Drizzle `sql` + postgres-js (`prepare:false`), Postgres 17 (Supabase migrations, RLS), Kotlin/Compose (Robolectric), React/Electron (vitest), `packages/strings`, `npx -y pnpm@12.4.1`.

**Spec:** D470 in `docs/DECISIONS.md` (change list L28, `docs/superpowers/plans/2026-11-11-android-change-list.md` row L28): "The Members list shows the last list it loaded at once, marked as refreshing, and swaps in the server's answer when it comes; Android and Windows. The server work behind the list is measured and cut. Claude's rulings: the 3-4 s goal runs from the tap to the first rows on a real phone against the Frankfurt stack; the kept list belongs to the signed-in person, the branch and the acting role, and is dropped at sign-out." Constraining rows: D380 and D133 (a trainer sees own trainees plus members with a retained appointment), D162 (per-actor RLS re-checks the live session on every statement), D377 (revocation stays effective), D157 (rules in the API, constraints and RLS as guards), D431 (Android/Windows pairing), D252 (Windows signs out on close and idle).

**Work runs in:** worktree `.claude/worktrees/trainee-list-speed`, branch `feat/trainee-list-speed`, branched off `docs/change-list-9-decisions`.

## Answered 2026-11-19

1. **Frankfurt check (D470).** The user allowed deploying this branch's API to the staging Vercel project (`gymbro-api-staging`) for the measurement and redeploying `main` after, and says `gymbro-staging` is not paused. Task 10 Step 2 therefore runs the staging measurement as a definite step (it first checks that staging answers) and ends by redeploying `main`.
2. **Where the kept list lives on the phone (D470).** In memory only. Nothing about members is written to the phone for the list; there is no disk store and no `KeystoreSecretBox` use in this plan. Windows is memory only as well (closing the app signs out, D252).

## Corrections to the earlier analysis (verified at 71343e4a)

- There are three transactions before the route and the route's own makes four: `resolveSession` (`apps/api/src/auth/session.ts:30-66`), `branchOrg` (`apps/api/src/auth/actor.ts:43-48`) and `assertRole` (`actor.ts:54-81`), then the route's `withActor`. Before the route that is about 18 statements, counting BEGIN and COMMIT.
- Windows does not read `/me/card` for the list: `apps/desktop/src/renderer/app/App.tsx:93` takes `staff_id` from `/me`. `MeBranch.staff_id` exists in the contract (`packages/api-contract/src/responses.ts:30`), and Android already holds it as `ActingContext.staffId` (`apps/android/.../appointments/ActingContext.kt:34`). Only Android's `MembersViewModel.load()` (`members/MembersViewModel.kt:66-78`) calls `acting.ownStaffId()`, which reads `/me/card` (`ActingContext.kt:62-81`). So no `assigned_trainer_id=me` contract change is needed.
- Android ignores `has_more` (`MembersViewModel.kt:114-115`) and draws rows in a plain `Column` (`appointments/staff/MemberSearch.kt:71-92`) inside the scrolling `Screen`. `ui/Screen.kt:109` already provides `LazyScreen`.

## Global Constraints

- D380/D133: a trainer sees exactly their current trainees and members with an appointment where they are the provider in this branch, cancelled ones included (`supabase/migrations/20261019001500_actor_rls_fix.sql:33-49`). Every rewrite keeps exactly this set, for every role.
- D162/D377: no session, grant, role or branch result is cached across requests. The session fence, revocation and grant checks still run on every request and in every policy statement. Only their repetition inside one statement or one request goes.
- Error precedence and side effects of the pre-route stay as today: `UNAUTHENTICATED` > `SESSION_REVOKED` > `RECOVERY_IN_PROGRESS` > `ACTING_ROLE_REQUIRED` > `NOT_FOUND` (non-UUID branch, then unknown branch) > `ADMISSION_REQUIRED` / `PHONE_NOT_VERIFIED` / `STAFF_PHONE_MISMATCH` / `STAFF_GRANT_REQUIRED`. A refused request still commits `register_session` and `session_touch`. `SESSION_REVOKED` still rolls them back.
- The list API (`GET /branches/:branch_id/members`, `MemberListQuery` in `packages/api-contract/src/members.ts:93-101`) keeps its query, body and order (`app.shown_name`, then id). No contract change in this plan. L29 later adds card fields to the same list.
- Timing output is off unless `API_TIMING=1` (API) or the build is debug (Android). It never contains tokens, codes, phone numbers, names or the query string (search terms).
- The kept list: key = account id + branch id + acting role; only the opening query (no search text, the trainer's own trainees or everyone for other roles, inactive filter off), first page only; held in memory only (D470: nothing about clients is written to the phone, no file, no preferences, no `KeystoreSecretBox`), dropped on sign-out and on a server-ended session; a search, "all members", the inactive filter or "load more" never write it. As D430 rules for pictures, an answer that lands after the list was dropped is not kept (the cache carries a generation that `clear()` bumps; a `put` from an older generation is ignored).
- Statement counts: the counter is postgres-js's `debug` callback. Whether it sees `BEGIN`/`COMMIT` is checked once in Task 1a and written into the plan beside the table; every "at most n statements" below counts BEGIN and COMMIT, so subtract 2 per transaction if the counter does not see them.
- Copy: reuse `appointments.loadMore` ("טעינת עוד", approved) on Android. The one new string, `members.refreshing`, is proposed below and needs the user's approval before merge (D337 precedent). `npx -y pnpm@12.4.1 strings:kotlin` regenerates Kotlin. Never edit generated files.
- Migrations: new file only, numbered after the newest file in `supabase/migrations/` at execution time (L29's details-form plan also adds files dated 20261119). `SECURITY DEFINER` with `SET search_path = ''`, everything schema-qualified. Load `supabase-postgres-best-practices` first. Only the coordinator runs `npx supabase db reset`. Workers need the local stack up for `db`/`api` tests and never start, stop or reset it.
- Load `frontend-design` before any styling (Android list item, Windows indicator); D143/D144 tokens, yellow never text on white, dark mode charcoal (D424).
- Workers do not commit or touch `docs/`; the coordinator commits after checking. Docs keep their line endings (byte-preserving script); after `git add`, `node scripts/update-manifest.mjs`.

## Copy for the user's approval (before merge)

| Key | Hebrew (proposed) | English |
|---|---|---|
| `members.refreshing` | הרשימה מתעדכנת… | Updating the list… |

Fallback if the user prefers no new Hebrew: reuse `common.loading` ("טוען…").

## Measurements (filled in by Tasks 2 and 10)

Method: Task 2's commands, with an explicit `ANALYZE` after every seed (Ruling, Task 2: right after a seed, before autovacuum had analyzed the new rows, the same trainee list took a median 870 ms at 120 members; the planner statistics, not the code, made the difference). Medians of 20 runs after 2 warm-up runs; p95 in brackets. Trainer 050-970-0002. Local medians drift by about a third between runs on an idle PC (354, 468 and 499 ms for the same 120-member list), so compare before and after from runs taken in the same session. Android: the emulator (`omni_pixel`, local API), timed from raw `screenrecord --output-format=frames` frames stamped as they reach the PC, from the frame where the show-touches dot appears to the first frame whose first row matches the settled list; median of three cold-start first opens / second opens at 120 members (433, 521, 613 / 405, 530, 514) and of two at 2000 (5702, 5763 / 5616, 5666). No phone was connected; the phone column waits for Task 10.

| Measure | Before, 120 | Before, 2000 | After, 120 | After, 2000 | After, Frankfurt |
|---|---|---|---|---|---|
| Members in branch / trainees of the trainer | 120 / 15 | 2000 / 250 | 120 / 15 | 2000 / 250 | 1 / 1 (the demo branch) |
| GET members (trainer filter): total ms | 499 [697] | 4912 [4987] | 44.3 [47.5] | 44.8 [48.5] | 137.2 on the server (highest 145.0); 231.5 for the whole request as the app times it (6 requests, an earlier pass) |
| verify JWT / pre-route (3 tx before, 1 after) ms | 0.5 / 33.9 | 0.3 / 30.7 | 0.3 / 6.8 | 0.3 / 7.5 | 0.6 / 49.4 |
| route tx: viewer / main query / credit / partners ms | 1.4 / 353.5 / 46.3 / 24.3 | 1.4 / 4759.4 / 118.7 / 0.0 | - / 18.9 / 4.3 / 10.3 | - / 27.8 / 5.4 / 0.0 | - / 65.0 / 8.4 / 0.0 |
| statements per request (pre-route + route) | 27 | 26 | 17 | 16 | 16 |
| GET /me/card: total / readCard / signing ms | 41.9 [43.9] / 12.4 / 0.0 | 32.9 [47.5] / 9.9 / 0.0 | 13.9 [16.1] / 5.3 / 0.0 | 16.1 [19.0] / 5.8 / 0.0 | not measured |
| EXPLAIN main query exec ms: as app_api / as owner (no RLS) | 359.1 / 1.1 | 6183.9 / 8.7 | 20.3 / 0.7 | 29.8 / 5.0 | not run |
| Android tap to first rows, server answer (cold / warm) ms | 521 / 514 (emulator; first rows are the server's) | 5733 / 5641 (emulator) | cold 70 / 70; later opens 0 (kept) / 65.5 (emulator, app log) | cold 81.5 / 81.5; later opens 0 (kept) / 67 (emulator, app log) | cold 292 / 292; later opens 0 (kept) / 273.5 (emulator on the user's PC, D481; app log, 12 of 12 runs) |

**After (Task 10, 2026-11-19, 20 runs, after ANALYZE; Android: 10 cold and 10 later opens, medians).**
- **Main query:** Task 5's once-per-statement visibility check cut it from 353.5 to 18.9 ms at 120 members, and from 4759.4 to 27.8 ms at 2000.
- **Pre-route:** Task 3's single transaction cut it from about 31-34 ms to 7 ms.
- **Statements and credit:** with Task 4, a request runs 16-17 statements instead of 26-27, and credit takes 4-5 ms instead of 46-119.
- **Android timing differs from Before.** The After numbers come from the app's own log (Task 7b): from the start of the list's load to rows in its state, which leaves out the tap and the paint that Task 2's screen recordings included.
- **Kept list (Task 8):** later opens show their rows at 0 ms. On a cold open, the first rows are the server's.
- **Not observable locally:** the refreshing line lasts as long as the server answer, about 67 ms here, too short to see by hand. The screen tests cover it.

**After, Frankfurt (Task 10 Step 2, 2026-11-20; staging in Frankfurt, D470).** The plan's test passes for a short list: on a cold open the server's rows arrive in about 0.3 s, against the limit of 4000 ms, and every later open shows the kept rows at 0 ms. A long list was not measured on Frankfurt (see "What this does not show"), so for a trainer with many trainees the 3-4 s that L28 asks for there still rests on the local 120- and 2000-member numbers.
- **What ran:** the debug app on the emulator (`omni_pixel`) on the user's PC in Israel, not a real phone (D481), signed in as the store-review demo trainer, against `https://gymbro-api-staging.vercel.app` running `main` at `0a2f2b5d`.
- **Android, app log (the table's numbers):** 12 runs, each a cold open (the app stopped and started first) and then a later open. All 24 opens showed the list and logged their timing, and every list request answered 200. Cold: `members.firstRows` and `members.serverRows` median 292 ms (265 to 359). Later opens: `members.firstRows` 0 ms on all 12, `members.serverRows` median 273.5 ms (257 to 339). Taken after `API_TIMING` was off again.
- **Two earlier passes the same morning, with `API_TIMING=1`, not used for the table's Android numbers:** the first, 10 runs, logged timing on 8 (cold 248 ms, 240 to 346; later opens 0 ms and 261 ms, 245 to 359). The second, 6 runs, logged timing on 3; those 3 runs' 6 requests are the server-phase sample below. The other 5 runs logged no list request, and after Back that script found no Home card. That fits a tap that never opened the list, but it was not established: that script tapped once, 2 s after it first saw the card, and did not record the screen. The 12-run pass reads the card again once Home has settled and records the screen after every tap; it lost no run.
- **Server phases:** from the `Server-Timing` header of those 6 requests, medians. The server's total is 137.2 ms of the 231.5 ms the app times for the request; the rest is the network and the hosting platform. Verify 0.6, pre-route 49.4, main query 65.0, credit 8.4, partners 0.0 ms. Each is the median of one phase, so they do not add up to the total, and the header does not break out the remaining 14 ms or so. The pre-route and the main query take 49.4 and 65.0 ms, against 7 and 19-28 ms locally, while the whole request (pre-route and route together) runs the same 16 statements as locally. A likely reason, not checked: each statement is a round trip from the function to the database through the pooler.
- **Right after a deployment:** on the first app start after the redeploy of `main`, the first request (`GET /api/v1/me`) took 2355 ms, and the list on that open took 485 ms, also slower than the median. This is one observation. A start after an idle period was not measured.
- **What this does not show:** the demo trainer has one trainee in a branch of one member, so these numbers are the network and the server's fixed cost, not a long list. The 120- and 2000-member lists were measured locally only: the measurement script seeds members and refuses a host that is not this PC (issue #148), and staging holds no large made-up branch.
- **Not measured on staging:** `GET /me/card` with phases, and the EXPLAIN.

**What the Task 2 EXPLAIN shows.** As `app_api` the member_records policy calls `app.staff_sees_member(m.id)` for every member of the branch (`loops=120` at 120 members, `loops=2000` at 2000) and its filter removes the rest (101 of 120; 1746 of 2000). The check runs again on the visible rows in four more places (the customers policy repeats the member_records scan; `loops=19` at 120, `loops=254` at 2000). Each call runs the SECURITY DEFINER helper chain (`actor_is_staff`, `actor_has_role`, `actor_session_ok`, `actor_staff_phone_ok`, `actor_staff_id`, `actor_trains_member`), about 1.1-1.9 ms per call. As owner the same query takes 1.1 ms (120) and 8.7 ms (2000).

**Gates (Task 2, from the Before columns).**
- Task 5 runs: at 2000 members the main query takes 6183.9 ms as `app_api` against 8.7 ms as owner (over 50 ms, and about 700 times the owner time; the gate is 3 times).
- Task 5's index step does not run: the appointments lookup inside `staff_sees_member` uses `appointments_member_start_idx` and its filter removes 2 rows; no plan scans `app.appointments` by `provider_staff_id` filtering more than 1000 rows.

**Interim (Tasks 5 and 4, 120 members, after ANALYZE).** The main query's EXPLAIN: 18.3 ms as `app_api` and 2.0 ms as owner after Task 5 (Before: 359.1 / 1.1). After Task 4's prefilter it is 19.3 / 0.8 ms, the same within run-to-run drift. The After columns wait for Task 10, measured through an API restarted on the new code.

## Review Focus

- A trainee reassigned away after the list was kept: the kept row shows until the refresh lands, then goes; opening it before then gets the server's normal refusal, no crash.
- A manager revokes the trainer's sessions while a list is kept: the next call ends the session, the kept list is gone on both apps, and the next account on the device never sees it.
- One person switching trainer → manager → trainer on one device: each role sees only its own kept list (D380), never the other's.
- The refresh fails (offline, 5xx) with kept rows: rows stay, the error banner shows, the refreshing mark stops. There is no endless spinner and no empty screen.
- A search typed before the opening answer lands: the late opening answer neither replaces the search results nor is shown. The kept list is not overwritten by search results.

---

### Task 1a (worker, stack up for the api tests): timing in the API

**Files:**
- Create: `apps/api/src/obs/timing.ts`, `apps/api/test/timing.test.ts`
- Modify: `apps/api/src/env.ts` (add `API_TIMING: z.enum(['0', '1']).optional()`), `apps/api/src/db/client.ts:25-27` (`createDb` options), `apps/api/src/index.ts:57` (`createDb(env.API_DATABASE_URL, env.API_TIMING === '1' ? { onQuery: countStatement } : {})`; `src/dev.ts` imports `index.ts`, so the local runner gets it too), `apps/api/src/app.ts:116-124` (mount the timing middleware first, enabled by `deps.env.API_TIMING === '1'`), `apps/api/src/auth/actor.ts` (wrap `verifyJwt`, `resolveSession`, `branchOrg`, `assertRole`), `apps/api/src/members/project.ts:134-171` (wrap `loadViewer` (imported from `booking/load.ts`), the main query, `creditOf`, `partnersOf`), `apps/api/src/routes/cards.ts:76-84` (wrap `readCard` and `renderCard`)

**Interfaces (produces):**
```ts
// apps/api/src/obs/timing.ts
export type Phase = { name: string; ms: number };
export function timingMiddleware(enabled: boolean): MiddlewareHandler<AppEnv>; // AsyncLocalStorage per request; sets Server-Timing and logs one JSON line
export function timed<T>(name: string, fn: () => Promise<T>): Promise<T>;       // records a phase; a no-op wrapper when no store is active
export function countStatement(): void;                                        // +1 on the active store
export function serverTimingHeader(phases: readonly Phase[], statements: number, totalMs: number): string;
// apps/api/src/db/client.ts
export function createDb(url: string, opts?: { max?: number; onQuery?: () => void }): Db; // onQuery -> postgres-js `debug`
```
Phase names, kept as-is in later tasks: `verify`, `session`, `branch`, `role` (Task 3 replaces the last three by `pre`), `viewer`, `main`, `credit`, `partners`, `card`, `sign`. Header: `verify;dur=0.4, session;dur=6.1, …, stmts;desc="27", total;dur=45.1`. Log line: `{"t":"timing","rid":<x-request-id>,"route":<c.req.routePath>,"status":n,"ms":n,"stmts":n,"phases":{…}}`.

- [ ] **Step 1: Tests** in `apps/api/test/timing.test.ts` (stack up; `testApp` and `testEnv` from `apps/api/test/support/harness.ts`): `serverTimingHeader formats phases, statements and total` (exact string for two phases); `no Server-Timing header without API_TIMING`; `GET members as a trainer with timing on returns verify, session, branch, role, viewer, main, credit phases and a statement count above 0` (`testApp({ env: { ...testEnv, API_TIMING: '1' }, db: createDb(API_DATABASE_URL, { max: 4, onQuery: countStatement }) })`); `the log line holds no query string` (search=`דנה` is absent from the captured console output); `two concurrent timed requests each report only their own phases` (`Promise.all` of `GET /me` and `GET members`; skip with a comment if Step 3 falls back to the serial counter).
- [ ] **Step 2:** `npx vitest run --project api apps/api/test/timing.test.ts`: expected FAIL (module missing).
- [ ] **Step 3:** Implement. If the postgres-js `debug` callback does not run in the request's AsyncLocalStorage context, count into a module-level counter read at request start and end. Mark that header entry `stmts;desc="n serial"`, since it is valid only for serial requests like the perf script's. Record in the report whether the counter sees `BEGIN` and `COMMIT` (Global Constraints, statement counts).
- [ ] **Step 4:** `npx vitest run --project api` passes in full; `npx -y pnpm@12.4.1 typecheck` passes.

### Task 1b (worker): perf script and a larger local seed

**Files:**
- Create: `scripts/perf/member-list.mts`
- Modify: `apps/api/src/local-seed/cli.ts:89-94` (accept `--members <n>`, passed to the existing `buildRoster({ memberCount })` in `local-seed/roster.ts:153`; update `USAGE` at line 28), `apps/api/test/local-seed/cli.test.ts` (tests for the option), and `apps/api/src/local-seed/roster.ts` only if its member phones or client numbers repeat above 120 members

- [ ] **Step 1: Tests** in `apps/api/test/local-seed/cli.test.ts`: `--members 2000 builds 2000 members with unique phones and client numbers` (on `buildRoster` and the parsed argument, no database write), `--members 0 and --members 5001 print usage and return 2`, and `an unknown argument prints usage and returns 2`.
- [ ] **Step 2:** `npx vitest run --project api apps/api/test/local-seed`: expected FAIL.
- [ ] **Step 3:** Implement the option (1-5000). `npx -y pnpm@12.4.1 seed:local -- --members 2000` must reach `process.argv.slice(2)` as `['--members', '2000']`; check the `--` handling of `pnpm --filter @omni/api exec tsx` and strip a leading `--` if pnpm passes it through.
- [ ] **Step 4:** `scripts/perf/member-list.mts` (tsx). Arguments: `--api <url>` (default `http://127.0.0.1:8790`), `--phone <e164>` (default `+972509700002`), `--runs <n>` (default 10), `--explain` (local only), `--owner-url` (default the local `postgresql://postgres:postgres@127.0.0.1:54322/postgres`).
  - Sign in: `POST /api/v1/auth/sign-in/codes`, then `/codes/:id/verify` with code `123456` (VERIFY_MODE=dev); build both bodies from the contract schemas in `packages/api-contract` (the verify body needs an `install_id`), as `apps/api/src/routes/sign-in.ts:38` and `:134` read them. Read `staff_id` at the pilot branch from `/me`.
  - Run 2 warm-ups, then `--runs` runs each of (every branch request sends `X-Acting-Role: trainer`): `GET /api/v1/branches/<pilot>/me/card`; `GET /api/v1/branches/<pilot>/members?assigned_trainer_id=<id>`; the same with `search=` the first two letters of the first trainee's name; `GET /api/v1/branches/<pilot>/members` (all).
  - Print min, median and p95 of the total, the median of each Server-Timing phase, and the statement count.
  - With `--explain`, as owner: print the member count in the branch and per trainer. Then, in a transaction with `set local role app_api` and the same `set_config` values the API sets (account id and session id from the token's claims, role `trainer`, org, branch, `viewer_lang`), run `explain (analyze, buffers, verbose)` of the list SQL built from `MEMBER_COLUMNS`/`MEMBER_FROM` with the trainer filter. Run the same as owner without the role switch (RLS off), and print both plans.
  - It never prints tokens, codes or phone numbers other than the `--phone` argument.
  - It is not run by the worker (the coordinator runs it in Task 2); the worker checks it with `npx tsx scripts/perf/member-list.mts --help` and the typecheck.
- [ ] **Step 5:** `npx vitest run --project api apps/api/test/local-seed` passes; `npx -y pnpm@12.4.1 typecheck` passes (if `scripts/perf/` is outside every tsconfig, run `npx tsc --noEmit --module nodenext --moduleResolution nodenext --target es2024 --skipLibCheck scripts/perf/member-list.mts` as well).

### Task 2 (coordinator, stack up): baseline measurement

- [ ] **Step 1:** `npx supabase status` (stack up; ask before a reset if another worktree uses it). `npx supabase db reset >/dev/null 2>&1 && npx -y pnpm@12.4.1 seed:local`. Start the API with timing: `API_TIMING=1 bash scripts/android-device.sh` (port 8790, emulator or phone).
- [ ] **Step 2:** `npx tsx scripts/perf/member-list.mts --explain > "$TEMP/l28-before-120.txt"`. Fill the "Before, 120" column. Note in the plan whether the EXPLAIN shows the member_records policy subplan evaluated for every branch member and how many rows the policy filter removed.
- [ ] **Step 3:** Android baseline. Task 7b's timing log does not exist yet at this point, and the app has no HTTP logging interceptor, so time it from a screen recording: `adb shell screenrecord --bit-rate 8000000 /sdcard/l28.mp4`, open Members as the trainer from a cold start, then again; count frames from the tap to the first rows (and to the server's rows). Record both, on the emulator and on a phone. (Task 10 repeats this with `adb logcat -s omni-timing` and `members.firstRows` / `members.serverRows`.)
- [ ] **Step 4:** `npx supabase db reset >/dev/null 2>&1 && npx -y pnpm@12.4.1 seed:local -- --members 2000`, rerun Step 2 into `l28-before-2000.txt`, fill "Before, 2000"; reset and reseed the default afterwards.
- [ ] **Step 5: Gates for the conditional work**, written into the plan under the table:
  - Task 5 runs if, at 2000 members, the main query's execution time as `app_api` exceeds 50 ms and is more than 3× the owner time.
  - Its index step runs only if a plan shows a scan of `app.appointments` by `provider_staff_id` filtering more than 1000 rows.
  - Commit the plan update.

### Task 3 (worker, effort high, stack up for the api tests): one pre-route transaction

**Files:**
- Modify: `apps/api/src/auth/actor.ts`, `apps/api/src/auth/session.ts`, `apps/api/src/app.ts:129-140`
- Test: `apps/api/test/pre-route.test.ts` (new); existing `apps/api/test/auth.test.ts`, `acting-role.test.ts`, `operations.test.ts`, `desktop-auth.test.ts` must pass unchanged

**Interfaces (produces):**
```ts
// apps/api/src/auth/actor.ts
export function authAndActorMiddleware(deps: Pick<AppDeps, 'db' | 'verifyJwt'>): MiddlewareHandler<AppEnv>; // app.ts uses this in place of authenticate + resolveActor
// apps/api/src/auth/session.ts
export type BranchClaim = { kind: 'account' } | { kind: 'branch'; branchId: string; role: string | undefined };
export async function resolveRequest(db: Db, token: VerifiedToken, claim: BranchClaim, method: string, path: string):
  Promise<{ session: SessionInfo; actor: ActorContext; refused: DomainErrorCode | null }>;
```
`authMiddleware`, `actingRoleMiddleware`, `branchOrg` and `resolveSession` stay exported and behave as today (used by `operations.test.ts`, `routes/admission.ts`, `colours/colours.ts`, `desktop-auth.test.ts`).

- [ ] **Step 1: Tests** (`pre-route.test.ts`, real database):
  - `a branch request opens exactly two transactions` (pre-route + route; count by wrapping `db.transaction` in a test-built app).
  - `the pre-route sends at most 11 statements` (`createDb(..., { onQuery })`, counted for `GET /branches/:b/members` minus the route's).
  - `a revoked session is SESSION_REVOKED and registers nothing`.
  - `a missing X-Acting-Role on a revoked session is SESSION_REVOKED, not ACTING_ROLE_REQUIRED`.
  - `recovery-locked: GET /me passes, a branch route is RECOVERY_IN_PROGRESS before ACTING_ROLE_REQUIRED`.
  - `an unknown branch is NOT_FOUND and still slides the session` (`session_access.last_seen_at` moved after a day-old value).
  - `a trainer acting as manager is STAFF_GRANT_REQUIRED and a first-seen session is still registered`.
  - `a staff phone mismatch is STAFF_PHONE_MISMATCH`.
  - `the member role without admission is ADMISSION_REQUIRED`.
  - `a non-UUID branch with a valid role is NOT_FOUND and the session is still registered and slid` (guards the cast in Step 3.2).
  - `an unknown X-Acting-Role value is ACTING_ROLE_REQUIRED`.
  - `two concurrent first requests on a new session both pass and leave one session_access row` (concurrency; `Promise.all`).
  The behaviour tests guard today's behaviour and pass before the change; the two count tests are the failing-first ones.
- [ ] **Step 2:** `npx vitest run --project api apps/api/test/pre-route.test.ts`: the count tests FAIL (three transactions).
- [ ] **Step 3:** Implement `resolveRequest` in one `withAccount` transaction:
  1. Liveness, `register_session` and the fence read, throwing `SESSION_REVOKED` inside so it rolls back as today.
  2. `session_touch`, together with `app.branch_org(branch::uuid)` in one select, but only when the claim is a branch with a valid role and a UUID branch id (`BRANCH_ROLES`, `UUID` in `actor.ts`). Otherwise `session_touch` alone: a non-UUID cast would abort the transaction and roll back the registration, and today's code never calls `branchOrg` in those cases.
  3. Then return a refusal, in the order of Global Constraints: recovery, claim errors, null org.
  4. Then one `set_config` select for `app.session_id`, `app.acting_role`, `app.org_id`, `app.branch_id`, `app.viewer_lang`, and the role check and denial-reason read exactly as `assertRole` (`actor.ts:57-80`).

  The middleware throws `refused` after the commit. Account routes (no branch in the path) keep `actor = { accountId, sessionId, role: 'account', viewerLang }` exactly as `actingRoleMiddleware` sets it today (`actor.ts:91-93`). Timing phases: `verify`, `pre` (update the Task 1a timing test's expected phase list in the same change).
- [ ] **Step 4:** `npx vitest run --project api` passes in full (expected: the same pass count as before plus the new file).

### Task 4 (worker, stack up for the api tests): a lighter list transaction

**Files:**
- Modify: `apps/api/src/members/project.ts:134-254`, `apps/api/src/routes/members.ts:63-86`, `scripts/perf/member-list.mts` (its EXPLAIN query, only if the main query's text changed)
- Test: `apps/api/test/members-list-speed.test.ts` (new); `members.test.ts`, `members-list-names.test.ts` and every test calling `loadMemberView` must pass unchanged

**Interfaces:** `loadMemberViews(tx, actor, where, tail, today)` keeps its signature and output.

- [ ] **Step 1: Tests:**
  - `the trainer list route transaction sends at most 7 statements` (BEGIN, set role, set_config, main, credit, partners when linked, COMMIT; today it is 9 with `loadViewer` and the two credit queries; counted by `onQuery` between the pre-route and the response).
  - `a member with an ended assignment to the trainer and a current one to another trainer is not in the trainer's list`.
  - `a member with two assignments over time shows under the current trainer only`.
  - `another branch's trainee of the same staff member is not in the list` (tenant isolation of the prefilter).
  - `credit figures equal the previous two-query result` (personal, couples and counselling with overrides, from `seedPackage` fixtures).
  - `package expiry follows the Asia/Jerusalem date` (D115/D128; the list's `today` is `localDateOf(now, PILOT_TIME_ZONE)`, `routes/members.ts:61`): with `deps.now` at 20:30 UTC on the expiry date in summer time (23:30 local) the package is available; at 22:30 UTC (01:30 the next local day) it counts as expired. Same answer before and after the change.
  The behaviour tests guard today's results and pass before the change; the statement test is the failing-first one.
- [ ] **Step 2:** `npx vitest run --project api apps/api/test/members-list-speed.test.ts`: the statement test FAILS.
- [ ] **Step 3:** Implement:
  - Read `app.actor_staff_id()` / `app.actor_member_id()` as columns of the main query instead of `loadViewer`'s own statement. With no rows, return `[]` without them.
  - Make `creditOf`'s packages and overrides one statement (two CTEs, rows tagged by source).
  - When `assigned_trainer_id` is given, also add `m.id in (select a.member_id from app.trainer_assignments a where a.organization_id = (select app.ctx_org()) and a.branch_id = (select app.ctx_branch()) and a.trainer_staff_id = $1 and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now()))` next to the existing `ta.trainer_staff_id = $1` filter (`routes/members.ts:75`; a prefilter, the result set is unchanged). The org and branch terms let it use the existing index `(organization_id, branch_id, trainer_staff_id, valid_until, member_id)` from `20261019000500_appointments_credits.sql:50`.
- [ ] **Step 4:** `npx vitest run --project api` passes. Coordinator (not the worker): rerun `scripts/perf/member-list.mts --explain` and add the main-query line to the table as an interim note. The perf script's EXPLAIN builds the list SQL itself, so update it in this task if the main query's text changed.

### Task 5 (worker, effort high, advisor check, stack up; only if Task 2's gate says so): visibility once per statement

**Files:**
- Create: `supabase/migrations/<next number>_member_visibility_once.sql`, `tests/integration/db/member-visibility-once.test.ts`
- Existing to pass unchanged: `tests/integration/db/actor-rls.test.ts`, `actor-rls-fix.test.ts`, `rls.test.ts`, `manager-family-rls.test.ts`, `customer-numbers.test.ts`, `consultant-assignments.test.ts`, `counselling.test.ts`, `couples.test.ts`, `package-sales.test.ts`, `names.test.ts`

**Interfaces (produces):** `app.actor_trainer_member_ids() RETURNS uuid[]` (STABLE, SECURITY DEFINER, `search_path = ''`): the distinct ids of the actor's current trainees in `ctx_org()/ctx_branch()` (the `actor_trains_member` condition) union the members of appointments in that branch with `provider_staff_id = app.actor_staff_id()`. An empty array when the actor is not staff. `REVOKE ALL … FROM PUBLIC; GRANT EXECUTE … TO app_api`.

- [ ] **Step 1:** Load `supabase-postgres-best-practices`. List the policies to change, from the live local database (stack up): `select tablename, policyname, cmd, qual, with_check from pg_policies where schemaname = 'app' and (qual like '%staff_sees_member%' or with_check like '%staff_sees_member%')`. Change only the SELECT policies the list request reads: `member_records`, `customers`, `customer_numbers`, `trainer_assignments`, `workout_packages`, `credit_ledger`, and `consultant_assignments` only if the query shows it (at 71343e4a its live policy, `20261101000210_permission_policies.sql:103`, does not call `staff_sees_member`). Policies on other tables (`phone_registry`, `credit_overrides`, and any write policy) keep `staff_sees_member`, as do the definer functions that call it (`20261102000300_package_sales.sql:246`, `20261117000100_names_two_languages.sql:144`, `20261025000180_couples_reads.sql:40`). Take each policy's current text from `pg_policies` (several were redefined after `20261019001400_actor_rls.sql`, e.g. `workout_packages` and `credit_ledger` in `20261027000100_counselling.sql`), not from the first migration.
- [ ] **Step 2: Tests** (`member-visibility-once.test.ts`):
  - `as a trainer every changed table shows exactly the rows staff_sees_member allows`: compare against `app.staff_sees_member(id)` evaluated as owner with the same settings, over trainees, an ex-trainee with a cancelled retained session (D133), an ex-trainee without one, and a stranger.
  - `consultant, receptionist, manager and the member role see the same rows as before`.
  - `another branch's trainee of the same staff member stays invisible` (tenant isolation).
  - `a revoked session sees no rows on any changed table` (D162/D377).
  - `a trainer acting as receptionist sees the receptionist set, not the union` (D380).
  
  - `actor_trainer_member_ids is not executable by PUBLIC or anon` (`has_function_privilege`).
  
  Run before the migration: `npx vitest run --project db tests/integration/db/member-visibility-once.test.ts`. The equivalence tests pass on the old policies (they are the oracle) and the helper/privilege test fails (function missing); keep the equivalence tests as the guard.
- [ ] **Step 3:** Write the migration. In each listed policy, replace the call `(SELECT app.staff_sees_member(E))` or `app.staff_sees_member(E)` with `COALESCE((SELECT app.actor_is_staff()) AND ((SELECT app.ctx_role()) <> 'trainer' OR E = ANY ((SELECT app.actor_trainer_member_ids()))), false)` (the `COALESCE` keeps `staff_sees_member`'s never-null result, so an `OR` with the member's own branch behaves as before), keeping every other condition byte for byte as `pg_policies` shows it (Step 1). Inside `customers_select`'s `EXISTS` over `member_records m`, `E` is `m.id`. Use `DROP POLICY IF EXISTS` and `CREATE POLICY` with the same name, command, `TO app_api` and `AS PERMISSIVE`. RLS stays enabled on every table (the migration only replaces policies). If Task 2's index gate fired, add `create index if not exists appointments_org_branch_provider_member_idx on app.appointments (organization_id, branch_id, provider_staff_id, member_id)`. Workers do not apply migrations to the shared stack: stop here and report.
- [ ] **Step 4:** Coordinator: `npx supabase db reset >/dev/null 2>&1`, then the worker (or the coordinator) runs `npx vitest run --project db tests/integration/db/member-visibility-once.test.ts` and the listed existing DB tests: all pass. Then `bash scripts/gate.sh`. Expected: "typecheck ok", and no FAILED line for db, api, domain, desktop or hooks. Rerun the EXPLAIN: the plan shows InitPlans for the three helpers and no per-row `staff_sees_member` subplan on the changed tables.

### Task 6 (coordinator): copy

**Files:** `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts` (next to `members.allMembers`, line 373 in Hebrew), and the generated `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (written by the generator only; `android-gate.sh` checks it with `generate-kotlin.ts --check`)

- [ ] **Step 1:** Add `members.refreshing` next to the other `members.*` keys, with the text from "Copy for the user's approval". Use the Edit tool, never a heredoc.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 strings:kotlin` writes `MEMBERS_REFRESHING`. `npx -y pnpm@12.4.1 --filter @omni/strings test` passes. Commit.

### Task 7a (worker, Android): staff id from /me, a lazy list that pages

All Android paths below are under `apps/android/app/src/main/kotlin/dev/omni/pilot/` (tests under `apps/android/app/src/test/kotlin/dev/omni/pilot/`).

**Files:**
- Modify: `appointments/ActingContext.kt:62-81`, `members/MembersViewModel.kt`, `members/MembersScreen.kt`, `appointments/staff/MemberSearch.kt` (extract `MemberSearchField` and `MemberRow` from lines 60-92; `MemberSearch` keeps its signature, tags and behaviour)
- Test: `members/MembersViewModelTest.kt`, `members/MembersScreenTest.kt`, `appointments/ActingContextTest.kt`

**Interfaces (produces):**
```kotlin
// ActingContext: ownStaffId() returns staffId (MeBranch.staff_id) without a card read when role is trainer or consultant and staffId != null; otherwise today's card read (older server). ownName() unchanged.
data class MembersState(/* existing fields */ val nextCursor: String? = null, val loadingMore: Boolean = false)
class MembersViewModel(api: ApiClient, acting: ActingContext, scope: CoroutineScope, debounceMs: Long = 300) { suspend fun loadMore() }
@Composable fun MemberSearchField(text: String, onSearch: (String) -> Unit, modifier: Modifier = Modifier) // tag member-search
@Composable fun MemberRow(m: Member, reason: String?, selected: Boolean, onPick: (Member) -> Unit, modifier: Modifier = Modifier) // tag member-<id>; L29 replaces its body
```
`ownStaffId()` has five other callers that keep working unchanged and now skip the card read when `/me` carries `staff_id`: `appointments/staff/BookingViewModel.kt:225`, `appointments/staff/StaffCalendarViewModel.kt:251`, `home/HomeViewModel.kt:65`, `members/MemberPageViewModel.kt:140`, `members/SeriesFormViewModel.kt:141`. Their tests that stub `/me/card` with a `me` holding `staff_id` keep passing; a test that asserts the card was read must build `me` without `staff_id` (the older-server path), not change its expectation silently.

- [ ] **Step 1: Tests:**
  - `ActingContextTest`: `ownStaffId uses me's staff_id and reads no card`; `without staff_id in me the card is read once`; `a member or receptionist role gets null and no call`.
  - `MembersViewModelTest` (build `me` with `staff_id = "s1"` on branch b1; update the three tests that stub `/me/card` at lines 37, 46 and 55: the NOT_FOUND one at line 55 keeps its meaning with a `me` without `staff_id`):
    - `a trainer starts on their own trainees without reading the card`.
    - `has_more keeps the cursor and loadMore appends the next page with it`.
    - `loadMore after a newer search is dropped`.
    - `no cursor means no more pages`.
  - `MembersScreenTest`:
    - `the list is lazy and shows load more when there are more` ("טעינת עוד", tag `members-more`, with 60 rows only the first ones composed).
    - `load more adds rows`.
    - `the register button, switches and search field stay above the rows`.
- [ ] **Step 2:** Run (below): expected FAIL.
- [ ] **Step 3:** Implement. `MembersScreen` moves from `Screen` to `LazyScreen` (`ui/Screen.kt:109`) with items in this order: register, switches, search field, error, none, (Task 8's refreshing line goes here later), rows keyed by id (`MemberRow`), load more (`OmniButton(str(K.APPOINTMENTS_LOAD_MORE))`, as in `appointments/member/MemberAppointmentsScreen.kt:289-298`). `MembersScreen` stops calling `MemberSearch` and composes `MemberSearchField` and `MemberRow` itself; the other `MemberSearch` callers (`BookingScreen.kt`, `AddPackageDialog.kt`, `LinkPartnerScreen.kt`) are untouched. Load `frontend-design` before the item spacing and the load-more button. `api.members(...)` already takes a cursor (its fifth argument, passed `null` today at `MembersViewModel.kt:114`).
- [ ] **Step 4:** Run:
  ```bash
  export ANDROID_HOME="$(cygpath -u 'C:/Users/HighL/AppData/Local/Android/Sdk')"
  (cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests 'dev.omni.pilot.members.*' --tests 'dev.omni.pilot.appointments.*' --tests 'dev.omni.pilot.home.*')
  ```
  Expected: exit 0 (`BookingScreen`, `AddPackageDialog`, `LinkPartnerScreen` tests still pass through `MemberSearch`; the `ownStaffId` callers' tests pass).

### Task 7b (worker, Android): debug-only timing log

Paths as in Task 7a.

**Files:**
- Create: `api/TimingInterceptor.kt`, test `api/TimingInterceptorTest.kt`
- Modify: `members/MembersViewModel.kt` (timing parameters), `members/MembersViewModelTest.kt`, `shell/AppRoot.kt` (`AppServices` gets `timingLog: (String, Long) -> Unit = { _, _ -> }`, passed by `members(acting)` at line 162), `AppGraph.kt` (the interceptor on `http`, line 74, and `timingLog`, both only when `BuildInfo.debug`)

**Interfaces (produces):**
```kotlin
class MembersViewModel(api: ApiClient, acting: ActingContext, scope: CoroutineScope, debounceMs: Long = 300,
    timing: (String, Long) -> Unit = { _, _ -> }, nanoTime: () -> Long = System::nanoTime)
class TimingInterceptor(log: (String) -> Unit) : okhttp3.Interceptor // "<METHOD> <path without query> <status> <ms>ms st=<Server-Timing or ->"
```
Timing keys: `members.firstRows` (from `load()` start to the first rows shown, kept or server; after Task 8 the kept rows count) and `members.serverRows` (to the server's answer). Logcat tag `omni-timing`, debug builds only.

- [ ] **Step 1: Tests:**
  - `MembersViewModelTest`: `timing reports firstRows and serverRows` (fake clock); `a search does not report timing`.
  - `TimingInterceptorTest` (`mockwebserver3`, already a test dependency in `app/build.gradle.kts:98`): `the log line has method, path, status, ms and Server-Timing, and no query string or header values`.
- [ ] **Step 2:** Run (below): expected FAIL.
- [ ] **Step 3:** Implement. `AppGraph` adds the interceptor and `timingLog = { k, ms -> Log.i("omni-timing", "$k ${ms}ms") }` only when `BuildInfo.debug`; a release build gets neither.
- [ ] **Step 4:** Run:
  ```bash
  export ANDROID_HOME="$(cygpath -u 'C:/Users/HighL/AppData/Local/Android/Sdk')"
  (cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests 'dev.omni.pilot.members.*' --tests 'dev.omni.pilot.api.TimingInterceptorTest' --tests 'dev.omni.pilot.shell.*')
  ```
  Expected: exit 0.

### Task 8 (worker, Android): the kept list

Memory only (D470): `MemberListCache` holds the rows in a map in the process. It writes nothing to disk, preferences, the database or `KeystoreSecretBox`, and no second store class is added. After Android ends the app process the list is simply gone and the first open waits for the server.

**Files:**
Paths as in Task 7a.

- Create: `members/MemberListCache.kt`
- Modify: `members/MembersViewModel.kt`, `members/MembersScreen.kt`, `appointments/ActingContext.kt` (`val accountId: String = me.account_id`), `shell/AppRoot.kt` (`AppServices.memberLists`, passed by `members(acting)`), `AppGraph.kt:123-135` (clear on sign-out and session end)
- Test: `members/MemberListCacheTest.kt`, `MembersViewModelTest.kt`, `MembersScreenTest.kt`

**Interfaces (produces):**
```kotlin
data class MemberListKey(val accountId: String, val branchId: String, val role: ActingRole)
class MemberListCache { fun get(key: MemberListKey): List<Member>?; fun generation(): Long; fun put(key: MemberListKey, rows: List<Member>, generation: Long); fun clear() } // thread-safe, memory only; clear() bumps the generation and a put with an older one is ignored
data class MembersState(/* existing fields, Task 7a's */ val refreshing: Boolean = false)
fun clearMemberListsOnSessionEnd(sessionEnded: Flow<Boolean>, lists: MemberListCache, scope: CoroutineScope) // as clearPicturesOnSessionEnd
```
`MembersViewModel` gets `lists: MemberListCache = MemberListCache()`; `AppServices` gets `memberLists: MemberListCache = MemberListCache()`, and `AppGraph` passes its own instance, the one its sign-out and session-end hooks clear.

- [ ] **Step 1: Tests:**
  - `MemberListCacheTest`: `keys keep account, branch and role apart`; `clear empties every list`; `a put from before clear is ignored`; `session end clears` (a `MutableStateFlow(true)`); `a new MemberListCache starts empty` (nothing survives the instance, so nothing is on disk).
  - `MembersViewModelTest`:
    - `the kept list shows at once, marked refreshing, then the answer replaces it` (a suspended fake answer: state has the kept rows and `refreshing` before it completes, the new rows and `refreshing = false` after).
    - `a failed refresh keeps the kept rows, shows the error and stops refreshing`.
    - `a search, all members, inactive only and load more do not write the kept list`.
    - `a late opening answer does not replace a search typed meanwhile`.
    - `another role does not see the kept list`; `another account on the same branch and role does not see it`.
    - `an opening answer that lands after sign-out is not kept` (clear while the fake answer is suspended).
    - `a member change re-reads and updates the kept list` (only while the opening query is shown).
  - `MembersScreenTest`: `the refreshing line shows while refreshing` ("הרשימה מתעדכנת…", tag `members-refreshing`, a polite live region); `no refreshing line without a kept list`.
- [ ] **Step 2:** Run (Task 7a's command, with `--tests 'dev.omni.pilot.shell.*'` added): expected FAIL.
- [ ] **Step 3:** Implement. Load `frontend-design` for the refreshing line (a small progress indicator with the muted text above the rows). Register `repo.addOnSignedOut { memberLists.clear() }` and `clearMemberListsOnSessionEnd(...)` next to `images` in `AppGraph` (lines 129-132).
- [ ] **Step 4:** Run the Step 2 command: exit 0.

### Task 9 (worker, Windows): the kept list

Needs Task 6 (the string). Paired with Task 8 (D431).

**Files:**
- Create: `apps/desktop/src/renderer/members/listCache.ts`, `apps/desktop/src/renderer/app/sessionEnd.ts`, `apps/desktop/test/renderer/members/listCache.test.tsx`
- Modify: `apps/desktop/src/renderer/members/MemberList.tsx:19-108`, `members/MembersPage.tsx` (pass `accountId` to the `MemberList` at line 76), `app/App.tsx` (`accountId={me.account_id}` on the `<MembersPage>` element at about line 176, and in the `onSessionEnded` handler at lines 356-364 call `endSessionInMemory(queryClient)` in place of `queryClient.clear()`), `members/members.css`

Every way a desktop session ends (sign-out, idle, revoked: `SessionEndReason` in `src/shared/bridge.ts:194`) reaches that one handler. Today `MemberList` sets the rows to `[]` on a failed read (line 80); with a kept list it keeps them.

**Interfaces (produces):**
```ts
export const memberListKey = (accountId: string, branchId: string, role: string): string;
export function readMemberList(key: string): Member[] | undefined;
export function keepMemberList(key: string, rows: Member[]): void;
export function clearMemberLists(): void; // bumps a generation: a keepMemberList started before it is dropped (Global Constraints)
// app/sessionEnd.ts
export function endSessionInMemory(queryClient: QueryClient): void; // queryClient.clear() + clearMemberLists()
```

- [ ] **Step 1: Tests** (`listCache.test.tsx`, the fake API of `test/renderer/calendar/fakeApi`):
  - `a second visit shows the kept rows at once with "Updating the list…" and swaps in the answer`.
  - `a failed refresh keeps the rows, shows the error banner, hides the mark`.
  - `a search, All, inactive only and load more are not kept`.
  - `account, branch and role keep separate lists`.
  - `endSessionInMemory empties the kept lists and the query cache`.
  - `an answer that lands after endSessionInMemory is not kept`.
  - `selecting a member (fresh row) does not write the kept list`.
  - `the Hebrew mark reads הרשימה מתעדכנת…`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/members/listCache.test.tsx`: expected FAIL.
- [ ] **Step 3:** Implement. The mark is `<p role="status" className="ml-refreshing">` with the small `Spinner` before the list. Load `frontend-design` before the CSS (muted text, no layout shift when it goes).
- [ ] **Step 4:** `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck` pass.

### Task 10 (coordinator): re-measure and checks

- [ ] **Step 1:** Repeat Task 2 Steps 1-4 on this branch into `l28-after-*.txt`; on Android read `adb logcat -s omni-timing` (`members.firstRows`, `members.serverRows`, Task 7b) instead of the screen recording. Fill the "After" columns. One line under the table says which fixes moved which numbers.
- [ ] **Step 2:** Staging run (user-approved, D470; answer 1 above). The user said `gymbro-staging` is not paused, so first check that it answers (`curl -s -o /dev/null -w '%{http_code}' https://gjfthqplmcusedzpkcka.supabase.co/auth/v1/health` or `GET /api/v1/auth/configuration` on the staging API returns 200, not a paused-project error). If it does not answer, stop and tell the user (a paused project is restored only from the dashboard, by the user); local numbers stay and the Frankfurt column waits. Prerequisites, from `docs/INFRASTRUCTURE.md` "Staging env recipe": staging runs `VERIFY_MODE=disabled`, so only a `REVIEW_LOGINS` number signs in there. That number must be a trainer with trainees in the staging data (`npx -y pnpm@12.4.1 review:seed-demo` through `op run`); if it has none, ask the user before adding staging data. Secrets only through `op run`; never print values.
  1. Note the current production deployment of `gymbro-api-staging` (`vercel ls` or the dashboard) so the redeploy in item 5 is checked against it. Record the `main` commit to redeploy.
  2. If Task 5 ran, push its migration to the staging database first: `supabase db push` through `op run`, after a `--dry-run` that lists only that migration. If Task 5 did not run, there is no database push.
  3. Add `API_TIMING=1` to the `gymbro-api-staging` Production environment and deploy this branch's API to its production target (`vercel deploy --prod` through `op run`, per `docs/INFRASTRUCTURE.md`). A variable applies from the next deployment on.
  4. Build the debug app with `OMNI_API_URL`, `OMNI_SUPABASE_URL`, `OMNI_SUPABASE_PUBLISHABLE_KEY` and `OMNI_PILOT_BRANCH_ID` for staging (as `scripts/android-device.sh` step 5 does for local) and sign in with the `REVIEW_LOGINS` trainer number. Read `adb logcat -s omni-timing` on a real phone on Israeli Wi-Fi or cellular, cold first open then later opens. Fill "After, Frankfurt".
  5. Last, whatever the numbers say: remove `API_TIMING` from the Production environment and redeploy `main` (check out the `main` commit from item 1 in a clean checkout, never this branch) to `gymbro-api-staging`'s production target. Check that `GET /api/v1/auth/configuration` returns 200 and `GET /api/v1/me` without a token returns 401 `application/problem+json` with `UNAUTHENTICATED`. If Task 5's migration was pushed to staging, `main` does not contain it. It only rewrites policies to return the same rows (Task 5's equivalence tests), so `main` runs against it unchanged; say in the WORKLOG that staging kept it. The redeploy never reverses a database migration.

  The goal is met when `members.serverRows` is at most 4000 ms on the cold first open and `members.firstRows` shows kept rows on every later open. Result: "After, Frankfurt" under the results table. It was taken on the emulator (D481), with a one-trainee list.
- [ ] **Step 3:** `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` and `bash scripts/android-gate.sh`. Expected: no FAILED lines, "android: tests ok", lint clean. On the emulator, check by hand in Hebrew and English, light and dark: open Members as the trainer twice (the kept list and the mark), load more with 60+ trainees (2000 seed), sign out and sign in as another account (nothing kept).

### Task 11 (coordinator): documents

**Files:** `docs/superpowers/plans/2026-11-11-android-change-list.md` (row L28 status), `docs/FRONTEND_PLAN.md` (the Members bullets at lines 136 and 182: kept list with the refreshing mark, Android load more), `docs/API.md` (the `API_TIMING` Server-Timing switch), `docs/DATABASE.md` (only if Task 5 ran: the once-per-statement visibility form and the helper), `docs/DECISIONS.md` (an implementation-notes bullet under D470: no cross-request session cache, memory-only kept list, measured numbers by reference to this plan), `docs/STATUS.md` (one line), `docs/WORKLOG.md` (append, `docs/COLLABORATION.md` format)

- [ ] **Step 1:** Edit with a byte-preserving Python script saved with the Write tool.
- [ ] **Step 2:** WORKLOG entry: changed files, D470 and the plan's rulings with their source, the measured before/after, the user's copy approval (or that it is pending), the staging run (what was deployed, that `main` was redeployed, and whether Task 5's migration stays on staging) and the 2026-11-19 answers (D470). D431 pairing goes in the entry too:
  - Paired: the kept list and the refreshing mark (Tasks 8-9).
  - Not paired: the staff id from `/me`, because Windows already does it (`App.tsx:93`); the lazy list and load more, because Windows already pages and draws plain DOM rows; the debug HTTP timing log, because Windows calls the API through the main process and is measured with the perf script.
- [ ] **Step 3:** `git add`, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit. Open the PR, then the pre-merge review. Merge only after the user approves the copy.
