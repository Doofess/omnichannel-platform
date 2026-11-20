# Staging made-up branch details (issue #132, D448) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The staging database holds made-up public details for the pilot organization and branch, a later staging setup never writes the real ones, and the command that replaces them cannot run anywhere but staging.

**Architecture:** `packages/branch-setup` gets a second spec (`STAGING`: the same ids and opening hours as `LANDMARK`, made-up names, address and WhatsApp number) and recognises the staging database by its Supabase project ref in the connection URL. `branch-setup plan|apply` picks the spec from the target, so on staging it compares against and creates the made-up values. A new command, `pnpm staging:details plan|apply`, rewrites the existing rows in one owner transaction, retires the branch photos the way the API does, checks every value it wrote before committing, and lists other public branches.

**Tech Stack:** TypeScript, postgres.js, tsx, Vitest (`domain` project for `packages/branch-setup/test`, `db` project for `tests/integration/db` against the local Supabase stack).

**Spec:** GitHub issue #132 (its checklist and its draft SQL) and `docs/DECISIONS.md` row D448. The user's answer of 2026-11-20: staging keeps the real opening hours.

## Global Constraints

- Staging is recognised only by its project ref, `gjfthqplmcusedzpkcka` (`docs/INFRASTRUCTURE.md`). The organization and branch ids are the same in every environment, so no id may serve as the guard.
- `pnpm staging:details` refuses, with exit code 2 and before it connects, any target that is not staging: the local stack too.
- No output line of either command may hold a value read from the database's branch record (old name, address, phone, coordinates, place id). Lines name fields, never old values.
- Local development and production keep `LANDMARK` (D448: "Local development still seeds the real details").
- Opening hours and special dates are never touched (the user, 2026-11-20).
- The made-up values, exactly: organization `Example Gym`; branch `סניף לדוגמה` / `Example Branch`; WhatsApp `+12025550123` (the range kept for fiction, so the button opens a chat with nobody); address `רחוב הדוגמה 1, עיר לדוגמה` / `1 Example Street, Example City`. No reception or service phone, no map pin, no place id, no photos.
- Must run as the database owner (`session_user = 'postgres'`), like `runSetup`; no audit row is written (Claude's ruling: the change is operator maintenance of made-up data on staging, and `app.audit_log` has no operator-only branch action today).
- Hebrew strings are written as the characters themselves. Do not write backslash-u escapes through a tool: check new files with `python -I $TEMP/omni-meta/find_invisible.py <files>`.
- pnpm is `npx -y pnpm@12.4.1`. DB tests need the local stack (`npx supabase status`); run one file with `npx -y pnpm@12.4.1 vitest run --project db <file>`.

## Review Focus

1. **The command pointed at production**, where the ids are the same: it must refuse before connecting. Pinned in Task 1 (`isStagingTarget` look-alike hosts) and Task 2 (the command's refusal test).
2. **A branch with photos that have small versions:** both the photo and its small version must end `retired`, or the worker's cleanup never deletes the files. Pinned in Task 2 (`apply replaces every public value`).
3. **A public field this command does not know about**, added by a later migration: the public page would keep serving a real value. Pinned in Task 2 (`the public page returns only fields this command covers`).
4. **Another active branch of a non-demo organization on staging:** it is public too and this command does not change it; the report must name it by id. Pinned in Task 2.
5. **Run a second time, or after someone edited the made-up details in the app:** the second run reports only `keep`; an edited value is set back and reported as `change`. Pinned in Task 2.

---

### Task 1: The staging spec and target detection

**Files:**
- Modify: `packages/branch-setup/src/spec.ts`, `packages/branch-setup/src/args.ts`, `packages/branch-setup/src/cli.ts`, `packages/branch-setup/.env.op` (comment only)
- Test: `packages/branch-setup/test/spec.test.ts`, `packages/branch-setup/test/args.test.ts`, `tests/integration/db/branch-setup-cli.test.ts`

**Interfaces:**
- Produces: `export const STAGING: SetupSpec` (spec.ts); `export const STAGING_PROJECT_REF = 'gjfthqplmcusedzpkcka'`, `export function isStagingTarget(url: string): boolean`, `export function specFor(url: string): SetupSpec` (args.ts).

- [ ] **Step 1: Failing tests.**
  - `spec.test.ts`: `STAGING` has `LANDMARK`'s `orgId`, `branchId`, `timezone` and `hours` (deep equal); each of `orgName`, `nameHe`, `nameEn`, `whatsapp`, `addressHe`, `addressEn` equals the value in Global Constraints and differs from `LANDMARK`'s.
  - `args.test.ts`, `isStagingTarget` is true for `postgresql://postgres@db.gjfthqplmcusedzpkcka.supabase.co:5432/postgres`, and for the pooler with user `postgres.gjfthqplmcusedzpkcka` on `aws-1-eu-central-1.pooler.supabase.com` at ports 5432 and 6543. It is false for: the local URL; `db.abcdefghijklmnopqrst.supabase.co`; the pooler with user `postgres.abcdefghijklmnopqrst`; the pooler with user `postgres` and the ref only in the database name or the query string; `db.gjfthqplmcusedzpkcka.supabase.co.example.com`; `gjfthqplmcusedzpkcka.example.com`; a pooler-looking host that does not end in `.pooler.supabase.com` with the right user; an empty string and `not a url`.
  - `args.test.ts`, `specFor` returns `STAGING` for a staging URL and `LANDMARK` for the local one and for another project's.
  - `branch-setup-cli.test.ts`: `main` with no `spec` argument against the local database prints `Profile: pilot branch` after the `Target:` line and plans with `LANDMARK`'s names.
- [ ] **Step 2:** Run the three files; expected FAIL (missing exports, missing line).
- [ ] **Step 3: Implement.** `isStagingTarget` parses with `new URL`, lowercases the hostname, and accepts exactly two forms: hostname `db.<ref>.supabase.co`, or hostname ending in `.pooler.supabase.com` with username `postgres.<ref>` (decoded). `main`'s `spec` parameter becomes optional and defaults to `specFor(raw)`; after the `Target:` line it prints `Profile: staging (made-up details, D448)` or `Profile: pilot branch`. `checkTarget` is unchanged. The `.env.op` comment says that on staging the command uses the made-up spec by itself.
- [ ] **Step 4:** Run the three files; expected PASS. Also `npx -y pnpm@12.4.1 typecheck`.
- [ ] **Step 5:** Commit (`feat: branch-setup knows staging and uses made-up details there (D448, #132)`).

### Task 2: `pnpm staging:details`

**Files:**
- Create: `packages/branch-setup/src/staging.ts`, `packages/branch-setup/src/staging-cli.ts`
- Modify: `package.json` (script `"staging:details": "tsx packages/branch-setup/src/staging-cli.ts"`), `packages/branch-setup/src/index.ts` (export the new function, as the others are)
- Test: `packages/branch-setup/test/staging.test.ts`, `tests/integration/db/staging-details.test.ts`

**Interfaces:**
- Consumes: `STAGING`, `isStagingTarget` (Task 1); `SetupSpec`.
- Produces:
  - `export type StagingStep = { kind: 'keep' | 'change' | 'attention'; what: string }`
  - `export const PUBLIC_FIELDS: readonly string[]`: the columns of the branch's public page that this command sets or clears.
  - `export function leftovers(found: Record<string, unknown>, spec: SetupSpec): string[]`: the names of the public fields that do not hold the made-up value (or are not empty where they must be).
  - `export async function replaceWithMadeUp(sql: postgres.Sql, spec: SetupSpec, opts: { apply: boolean }): Promise<StagingStep[]>`
  - `export async function stagingMain(argv: string[], env: Record<string, string | undefined>, out: (line: string) => void, deps?: { isStaging: (url: string) => boolean; spec: SetupSpec }): Promise<number>`

**What `replaceWithMadeUp` does**, in one transaction that rolls back when `apply` is false (the `DryRun` pattern of `setup.ts`):
1. `session_user` must be `postgres`, else `throw new Error('NOT_OWNER')`.
2. The branch `spec.branchId` of organization `spec.orgId` must exist, else `throw new Error('NO_BRANCH')`.
3. Sets `app.organizations.name`; `app.branches.name_he`, `name_en`, `whatsapp_phone_e164`; and on `app.branch_profiles` (when the row exists): `address_he`, `address_en` to the spec's, and `latitude`, `longitude`, `google_place_id`, `location_verified_by_staff_id`, `location_verified_at`, `reception_phone_e164`, `customer_service_phone_e164`, `background_media_id` to null, `gallery_media_ids` to an empty array. An update runs only when a value differs, so a second run does not raise the profile's `version`.
4. Retires the photos that were linked (background and gallery) and their small versions, with the same statement as `retireMedia` in `apps/api/src/media/uploads.ts` (state `retired`, `retired_at = now()`, only rows in state `attached`, plus `small_media_id` rows). Read the linked ids before step 3 clears them.
5. Reads the three rows back and passes them to `leftovers`; a non-empty answer throws `new Error('VERIFY_FAILED ' + names)`, which rolls everything back. It also throws when a photo from step 4 is not `retired`.
6. Reports, never changes, every other branch with `status = 'active'` whose organization has `is_demo = false`: one `attention` step per branch with the branch id and the organization id (no names).
- Steps: one `keep` or `change` per group (`organization name`, `branch names and WhatsApp number`, `branch profile (address, phones, map pin, place id, photo links)`, `branch photos (N retired)`), each `what` naming fields only.

**What `stagingMain` does:** usage `Usage: pnpm staging:details plan|apply`; reads `SETUP_DATABASE_URL` and the optional `SETUP_DATABASE_PASSWORD` exactly as `cli.ts` does (same password encoding, same `Target:` line). Before connecting: not a URL gives `Refused: SETUP_DATABASE_URL is not a database URL.` (2); `!deps.isStaging(url)` gives `Refused: this command runs only against the staging project (gjfthqplmcusedzpkcka).` (2). Then prints each step as `<kind> <what>`, and `Done.` or `Dry run: nothing written. Run again with apply to write.` (0). `NOT_OWNER` gives `Refused: run as the database owner (postgres).` (2); `NO_BRANCH` gives `Refused: the pilot branch is not in this database.` (2); any other error gives `Failed: <code> <message>. Nothing was written.` (1). The file ends with the same entry guard as `cli.ts`.

- [ ] **Step 1: Failing unit tests** (`packages/branch-setup/test/staging.test.ts`):
  - `leftovers` returns `[]` for a record that holds exactly the made-up values and empties.
  - For every name in `PUBLIC_FIELDS`, a record with that one field set to a non-made-up value (a string, a number, or a one-element array for the gallery) makes `leftovers` return exactly that name.
- [ ] **Step 2: Failing DB tests** (`tests/integration/db/staging-details.test.ts`). Each test builds its own branch: `runSetup(owner, { ...LANDMARK, orgId: randomUUID(), branchId: randomUUID() }, …, { apply: true, … })` as `branch-setup.test.ts` does, then fills the profile as the owner with a map pin, a place id, a verifying staff member and time, both phones, one background photo and two gallery photos in state `attached`, one of them with a small version (see `tests/integration/db/support/` and the media tests there for fixtures). The made-up spec under test is `{ ...STAGING, orgId, branchId }` with the same fresh ids.
  - `plan writes nothing and prints no old value`: every row is unchanged afterwards; the joined step texts contain none of `LANDMARK.orgName`, `nameHe`, `nameEn`, `whatsapp`, `addressHe`, `addressEn`, the test's coordinates, place id or phones.
  - `apply replaces every public value`: the three rows hold the values of Global Constraints and nulls or an empty gallery; all three photos and the small version are `retired` with `retired_at` set; the branch's `app.branch_opening_hours` rows equal `LANDMARK.hours`; what the public routes read for the branch (`app.public_branches()` and the function behind `GET /public/branches/:id`, see `apps/api/src/branch-info/load.ts`) contains none of the old values and no photo.
  - `a second apply changes nothing`: all steps are `keep`, and `branch_profiles.version` is the same before and after.
  - `sets back a value edited after the first run`: after an owner update of `address_en`, a run reports `change` for the profile group and restores the value.
  - `names other public branches and leaves them alone`: with a second fresh non-demo organization and active branch, the steps hold an `attention` line containing that branch's id and organization id, and its rows are unchanged; a branch of an organization with `is_demo = true` gets no line.
  - `refuses when the branch is not there`: rejects with `NO_BRANCH`.
  - `refuses a login that is not the owner`: as in `branch-setup.test.ts:260`, rejects with `NOT_OWNER`.
  - `the public page returns only fields this command covers`: the output columns of the public branch function, read from the catalog, minus the fixed set `branch_id`, `version`, opening-hours fields, equal the set this command covers. The failure message says to extend `PUBLIC_FIELDS` and `replaceWithMadeUp`.
  - `stagingMain`: with the local URL and the default `deps` it returns 2 with the staging refusal and never connects (use a URL whose port is closed, as `branch-setup-cli.test.ts:40` does); with a production-looking URL (`db.abcdefghijklmnopqrst.supabase.co`) the same; with `deps = { isStaging: () => true, spec }` against the local database, `plan` returns 0 and ends with the dry-run line, and `apply` returns 0 and ends with `Done.`; an unknown command prints the usage and returns 2.
- [ ] **Step 3:** Run both files; expected FAIL (missing module).
- [ ] **Step 4: Implement** `staging.ts` and `staging-cli.ts` to the interfaces above, and the `package.json` script.
- [ ] **Step 5:** Run both files, then `npx -y pnpm@12.4.1 vitest run --project db tests/integration/db/branch-setup.test.ts tests/integration/db/branch-setup-cli.test.ts tests/integration/db/review-demo.test.ts` and `npx -y pnpm@12.4.1 typecheck`; expected PASS.
- [ ] **Step 6:** Commit (`feat: pnpm staging:details replaces the staging branch's public details with made-up ones (D448, #132)`).

### Task 3 (coordinator): documents, review, and applying it

- [ ] **Step 1: Documents**, edited with a byte-preserving script: `docs/DECISIONS.md` (a new row after D481: how D448 is built, the hours answer of 2026-11-20, staging recognised by its project ref, and the rule for when it runs now that staging is running: on the user's go-ahead after the merge; if the project is ever restored from a pause before the first apply, in the same step); `docs/INFRASTRUCTURE.md` (the branch-setup paragraph and the new command); `docs/pilot/DESKTOP_RELEASE.md` (the staging details rule); `docs/STATUS.md` (one line); `docs/WORKLOG.md` (append); manifest.
- [ ] **Step 2:** PR, the pre-merge review, a local run of the CI `check` steps posted on the PR; the merge on the user's word.
- [ ] **Step 3: Apply to staging, only on the user's go-ahead.** Through `op run` (the pattern in `.claude/skills/staging-deploy/SKILL.md`, with `SETUP_DATABASE_URL` from the linked project's pooler address): `pnpm staging:details plan`, show the user the report, then `apply`. Afterwards read `GET /api/v1/public/branches` and `GET /api/v1/public/branches/<pilot branch>` on the staging host and record what they show, and run `pnpm branch-setup plan` to record that it reports `keep` for the organization, branch and profile.
- [ ] **Step 4:** Close issue #132 with what was applied; move its still-open side items (`DESKTOP_MIN_VERSION`, the 0.2.0 update path, the wording points) to a new issue.
