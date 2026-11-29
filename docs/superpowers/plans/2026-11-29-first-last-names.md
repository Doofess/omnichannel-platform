# First and Last Names in Both Languages (Q1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** item Q1 of `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (D508; user, 2026-11-24: "i want to seperate the first and last name fields in both langs") and the user's answers of 2026-11-29 (AskUserQuestion). Each answer is quoted with the text its option gave:

1. Required parts, "First and last required (Recommended)": in every language a person has a name in, the first and the last name are both required. Members still need at least one language and staff both. A one-word name can't be saved.
2. Old names, "First word, rest last (Recommended)": "דנה בן דוד" becomes first name דנה and last name בן דוד. A one-word name keeps only its first name until staff add the last name (the edit form then asks for it). Only synthetic/demo data is stored today (local and staging); no real person and no import batch has ever run.
3. First name alone, "Greeting uses first name (Recommended)": the Home greeting becomes "בוקר טוב, דנה" (revises D435, which showed the full name), and the staff month view uses the saved first name instead of guessing by cutting at the first space. Everywhere else shows first and last.
4. Sort, "By first name (Recommended)": first name then last name, in the reader's language, the same as today.
5. Tour guests (asked after the planner found that answer 3's option text also named tour blocks, though guests have one name), "Guests keep one name (Recommended)": the receptionist still types one name for a walk-in guest, and tour blocks keep showing the guest's first word, as today.

Everything else in this plan is Claude's ruling (2026-11-29), for the user to overrule.

**Goal:** Every member and staff member's name in each language is a first name and a last name. Both parts are required in every language the person has a name in. The Home greeting and the phone's staff month show the saved first name, and everything else shows first and last. This applies on the server, on Android and on Windows.

**Architecture:**
- New nullable columns `first_name_he`, `last_name_he`, `first_name_en` and `last_name_en` go on `app.customers`, `app.staff_members` and `app.import_rows`.
- `name_he` and `name_en` stay as the composed full name ("first last", or the first alone for a legacy one-word name), kept by the existing `app.person_names_sync()` trigger. Every reader through `app.shown_name`, the search, the sort, the worker and the notices is unchanged.
- One pure rule lives in `packages/api-contract/src/name-parts.ts`, with shared vectors in `packages/api-contract/test/`. Its port is `PersonNames.kt`, and client-core maps its problems to string keys.
- Every name request body gets the four parts, appended after its existing fields. The full-name fields stay as optional legacy input.
- Old SQL signatures stay, and the parts get new overloads, so the old API binary keeps working on the shared database.

**Tech Stack:**
- Postgres 17 (Supabase migrations)
- Hono + Drizzle `sql`
- Zod / OpenAPI 3.1, with generated Kotlin
- Kotlin/Compose
- React/Electron
- vitest and JUnit/Robolectric
- pnpm via `npx -y pnpm@12.4.1`

## Global Constraints

- AGENTS.md and `.claude/rules/*` bind every task. D431 pairs Android with Windows, D157 makes constraints the final guard, every write has an expected version, idempotency and audit, and Hebrew is the default (RTL).
- Agents: every task names exactly one agent and touches only its folders.
  - `backend`: `apps/api/`, `supabase/`, `tests/integration/`, `packages/{booking-domain,api-contract,api-client,member-import,branch-setup,strings}`.
  - `android`: `apps/android/`, `packages/strings/`.
  - `desktop`: `apps/desktop/`, `packages/client-core/`, `packages/strings/`.
  - `worker`: `docs/`, root files, `scripts/`.
- Agents do not commit. Claude reads each report's diff, runs the task's checks again and makes the task's commit with the message given.
- A task that runs a generator runs alone: Task 2 runs `strings:kotlin`, and Task 4 runs `openapi:generate` and `openapi:kotlin`. Generated files are never edited by hand: `apps/android/.../api/model/**`, `strings/Generated.kt` and `packages/api-contract/openapi.json`. Verify with `npx -y pnpm@12.4.1 openapi:check`.
- Never read `.env`. Do not open `packages/api-contract/src/openapi/manifest.ts`; no route is added, so it is not edited.
- Migrations:
  - One new file, `supabase/migrations/20261129000100_name_parts.sql`. Never edit a migration on main.
  - SECURITY DEFINER functions set `search_path = ''` and schema-qualify everything.
  - Every new `app.*` function gets `REVOKE ALL ... FROM PUBLIC` and `GRANT EXECUTE ... TO app_api`, as `rls.test.ts > app_api_executes_app_functions_and_public_does_not` requires.
  - No new error code: `NAME_INVALID` and `NAME_REQUIRED` already exist.
- **Shared local DB.** Tasks 1 and 2 do not touch it; from Task 3 on it changes.
  - Apply the migration with `npx supabase migration up`, never `db reset`, after checking `npx supabase status`. Never stop the stack.
  - The migration stays backward compatible, so the old API binary, other worktrees and the emulator keep working.
  - A reset happens only with the user's go-ahead (Task 11).
- Copy follows `.claude/rules/strings.md`: `צריך` + infinitive, labels without a period, sentences with one, catalog parity and identical placeholders. Never write Hebrew through a Bash heredoc.
- Load `frontend-design` before any layout change (Tasks 7–9). Phone layout: the four fields stacked full width, Hebrew group first and then English, like Google Contacts' create-contact form. Windows: first and last side by side, one row per language.
- Gradle runs only through `apps/android/gradlew`. The Android gate is `bash scripts/android-gate.sh`.
- Docs are edited with a byte-preserving Python script saved with the Write tool. Keep every line ending as found (`od -c`); the D541 row currently ends LF. Run `node scripts/update-manifest.mjs` after `git add`.
- Fixtures are synthetic and in both scripts, for example `דנה לוי` / `Dana Levi`, plus a two-word first name `אנה מריה` / `כהן`.
- `NAME_PART_MAX = 50`, so first + space + last is at most 101 characters, within the existing 120 full-name check.
- Slice 2 has one hand check at the end of the whole slice file (user, 2026-11-22). This plan adds its items to that list and runs none on its own.

## Decisions to record

Task 10 adds these to `docs/DECISIONS.md`, in numeric order:

| # | Decision | Source |
|---|---|---|
| D542 | A person's name in Hebrew and in English is a first name and a last name. In every language a person has a name in, both are required, and a one-word name cannot be saved. Members need at least one language; staff need both wherever they did before (the first-sign-in form, D464/D505). Registering a member and adding a staff member keep names optional (D466, D505), but a language that has any part needs both. Existing names were split at the first space ("דנה בן דוד" became דנה / בן דוד); a one-word name kept only its first name until staff add the last name, and the edit form asks for it. The Home greeting uses the first name ("בוקר טוב, דנה"), revising D435. The phone's staff month shows the saved first name instead of the first word, revising D533. Everywhere else shows first and last. Lists sort by first name then last name in the reader's language, as before. Tour guests keep one name (D441), and tour blocks keep showing the guest's first word. Revises D441–D444. | User's answers of 2026-11-29 (AskUserQuestion), quoted in the plan's Spec |
| D543 | The part rule (revises D443): each part is trimmed and 1 to 50 characters. The letter rule applies to each part. A part equal to its stored value is not checked again. A stored one-word name passes while its language is untouched, and the edit forms star its empty last name. The first-sign-in form needs both parts of every language that is not locked; a reopened form locks a held language as a whole. Read-only views show the full name per language. | Claude's ruling, for the user to overrule |
| D544 | Member import template version 4 (revises D444, D468): four name columns (first and last in Hebrew, first and last in English) replace the two. Versions 1 to 3 are refused as a file (`template_outdated`). | Claude's ruling |

Implementation notes (under "Implementation notes (not new rules)"):
- `name_X` is kept equal to `app.join_name(first_name_X, last_name_X)` by `app.person_names_sync()`, and the CHECK `*_name_X_composed` guards it.
- A legacy write of only `name_X` is split at the first space.
- Old SQL signatures stay beside new part overloads: `app.set_member_names` gets a 6-argument overload and `app.set_my_details` a 10-argument one.
- Request bodies keep `name_he`, `name_en` and `display_name` as optional legacy input, used for a language only when none of its parts is sent.
- `MyDetails.missing` and `locked` stay per language.
- The wire gains `MeBranch.member_first_name`, `MeBranch.staff_first_name` and `Appointment.member.first_name`, from `app.shown_first_name`.

## Review Focus

1. **A stored one-word name never blocks another change.** Staff change only the gender or the English name of a member whose Hebrew name is "דנה" and the save goes through; editing the Hebrew name asks for the last name. Tests: `member-names.test.ts > one_word_name_kept_while_untouched` and `> one_word_name_edited_needs_last` (Task 4), `EditNamesModelTest > keeps a one-word name while untouched` (Task 7), `EditNamesDialog.test.tsx > saves the English name beside a one-word Hebrew name` (Task 9).
2. **An installed app that still sends full names keeps working.** A two-word `name_he` lands as parts, and a new one-word name is `NAME_INVALID`. Tests: `member-names.test.ts > legacy_full_name_lands_as_parts`, `me-details.test.ts > legacy_body_still_saves` and `contract.test.ts > old_bodies_still_parse` (Task 4).
3. **The old API binary on the migrated shared DB.** Its 4-argument `set_member_names`, 8-argument `set_my_details` and full-name inserts and updates are split by the trigger and never violate a CHECK. Tests: `name-parts.test.ts > old_set_member_names_still_splits`, `> old_set_my_details_still_works` and `> legacy_full_name_update_resplits` (Task 3).
4. **A first name with a space survives end to end.** "אנה מריה" + "כהן" composes "אנה מריה כהן", greets "בוקר טוב, אנה מריה" and its month chip reads "אנה מריה". Tests: `name-parts.test.ts > insert_with_parts_composes_the_full_name` (Task 3), `me.test.ts > first_names_in_viewer_language` (Task 5), `MonthGridTest > reads the saved first name, not a cut` (Task 8).
5. **A reopened first-sign-in form with a held one-word language.** The held language is read-only as a whole, the missing language saves, and a changed locked part is `FORBIDDEN`. Tests: `name-parts.test.ts > set_my_details_parts_reopened_keeps_held_language_whole` (Task 3), `me-details.test.ts > reopened_form_keeps_a_held_language_whole` (Task 4), `DetailsFormModelTest > a locked language keeps both parts read-only` (Task 7).

## Order

Tasks 1 → 6 (backend, one after another) → Tasks 7 → 8 (android) in parallel with Task 9 (desktop) → Task 10 (worker) → Task 11 (Claude, with fixes sent to the owning agent).

---

### Task 1: The part rule and its shared vectors (backend)

**Files:**
- Create:
  - `packages/api-contract/src/name-parts.ts`
  - `packages/api-contract/test/name-part-vectors.json`
  - `packages/api-contract/test/name-parts.test.ts`
- Modify: `packages/api-contract/src/index.ts` (add `export * from './name-parts.js'`)

**Interfaces (Produces):**
```ts
export const NAME_PART_MAX = 50;
export type NameLang = 'he' | 'en';
export type NameParts = { first: string | null; last: string | null };
export type PartInput = { first: string; last: string };
export type PartProblem = 'missing' | 'letters' | 'too_long';
export type LanguageCheck = NameParts & { firstProblem: PartProblem | null; lastProblem: PartProblem | null };
export type NamesNeed = 'none' | 'one' | 'both';
export type PersonCheck = { he: LanguageCheck; en: LanguageCheck; noLanguage: boolean; ok: boolean };
export function splitFullName(s: string | null | undefined): NameParts;
export function joinName(first: string | null | undefined, last: string | null | undefined): string | null;
export function checkLanguage(lang: NameLang, input: PartInput, stored?: NameParts | null): LanguageCheck;
export function checkPersonParts(input: { he: PartInput; en: PartInput }, stored: { he: NameParts; en: NameParts } | null | undefined, need: NamesNeed): PersonCheck;
```

The rule:
- **`splitFullName`:**
  - trims; empty gives both null;
  - `first` is the text before the first U+0020;
  - `last` is the trimmed rest, or null when there is none;
  - it never cuts.
- **`joinName`:**
  - trims;
  - no first gives null;
  - no last gives the first;
  - otherwise `first + ' ' + last`.
- **`checkLanguage`:**
  - Both parts are trimmed. Both empty is "absent", with no problem.
  - **One-word legacy kept:** when `stored.first !== null`, `stored.last === null`, the input first equals `stored.first` and the input last is empty, the result is `{first, null}` with no problem.
  - Otherwise each part, in this order:
    - empty is `missing`;
    - more than 50 code points is `too_long`;
    - a value that differs from its stored part and fails `isHebrewName` (he) or `isEnglishName` (en) from `names.ts` is `letters`.
- **`checkPersonParts`:**
  - Checks each language with `checkLanguage`. A language is present when its `first` is not null.
  - `need: 'one'`: `noLanguage` when neither language is present.
  - `need: 'both'`: an absent language gets `firstProblem` and `lastProblem` both set to `missing`.
  - `ok` means no problem and not `noLanguage`.

- [ ] **Step 1: Write the vectors.** The file is `{ split: [{in, first, last}], join: [{first, last, out}], language: [{lang, first, last, stored?, expected: {first, last, firstProblem, lastProblem}, why}], person: [{need, he, en, stored?, expected: {noLanguage, ok}, why}] }`, with at least 8 split, 5 join, 24 language and 8 person cases. They must include:
  - `'דנה בן דוד'` → `דנה` / `בן דוד`
  - `'  Ben  '` → `Ben` / null
  - `'דנה  לוי'` → `דנה` / `לוי`
  - `'Moshe כהן'` → `Moshe` / `כהן`
  - `''` → both null
  - first `אנה מריה` + last `כהן` is ok
  - first only → `lastProblem: 'missing'`; last only → `firstProblem: 'missing'`
  - Latin in a Hebrew part → `letters`; Hebrew in an English part → `letters`
  - an unchanged stored `Moshe` in the Hebrew first part passes
  - a stored one-word `דנה` with an empty last passes; the same with a changed first `דנית` → `lastProblem: 'missing'`
  - 51 characters → `too_long`, and 50 passes
  - geresh, apostrophe and hyphen pass (`ז'ק`, `O'Neil`, `בן-דוד`)
  - person cases: `need: 'both'` with English absent → both English problems `missing`; `need: 'one'` with both absent → `noLanguage`; `need: 'none'` with both absent → ok
  - Spaces only in the cases: the database's `btrim` trims spaces only.
- [ ] **Step 2: Write the failing test** `name-parts.test.ts`:
  - `it.each` over each section;
  - `has_the_shared_cases`, which checks the counts above;
  - `split_then_join_round_trips` for `'דנה בן דוד'` and `'Dana Levi'`.
- [ ] **Step 3: Run** `npx vitest run --project domain packages/api-contract/test/name-parts.test.ts`. Expected: FAIL, the module is not found.
- [ ] **Step 4: Implement** `name-parts.ts` with the signatures above.
- [ ] **Step 5: Run** the same command, then `npx -y pnpm@12.4.1 typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(names): one first/last name part rule with shared vectors (Q1, D542)`.

### Task 2: Copy (backend; runs `strings:kotlin`, alone)

**Files:**
- `packages/strings/src/catalog.he.ts` and `catalog.en.ts`, next to the `names.*` block (he:482, en:392)
- generated `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`

**Interfaces (Produces):** new keys, with no placeholders:

| Key | Hebrew | English |
|---|---|---|
| `names.firstHe` | שם פרטי בעברית | First name in Hebrew |
| `names.lastHe` | שם משפחה בעברית | Last name in Hebrew |
| `names.firstEn` | שם פרטי באנגלית | First name in English |
| `names.lastEn` | שם משפחה באנגלית | Last name in English |
| `names.firstMissing` | צריך למלא שם פרטי. | Enter a first name. |
| `names.lastMissing` | צריך למלא שם משפחה. | Enter a last name. |
| `names.partsHint` | צריך למלא שם פרטי ושם משפחה בשפה אחת לפחות. | Fill in a first and last name in at least one language. |

The Kotlin constants are `K.NAMES_FIRST_HE`, `K.NAMES_LAST_HE`, `K.NAMES_FIRST_EN`, `K.NAMES_LAST_EN`, `K.NAMES_FIRST_MISSING`, `K.NAMES_LAST_MISSING` and `K.NAMES_PARTS_HINT`.

Key usage after this work:
- Become unused after Tasks 7 and 9: `names.hint` (replaced by `names.partsHint`) and `details.bothNamesRequired` (replaced by the per-part errors).
- Already unused today: `names.edit` and `names.editTitle`.
- Stay used: `names.he` and `names.en` (the read-only full names), `names.oneRequired`, `names.heLetters`, `names.enLetters`, `names.confirm`, `names.none` and `person.noName`.
- Unused keys stay in the catalogs until the follow-up clean-up (ruling 6).

- [ ] **Step 1:** Add the keys to `catalog.he.ts` only, then run `npx vitest run --project domain packages/strings/test`. Expected: FAIL on parity.
- [ ] **Step 2:** Add them to `catalog.en.ts`, run `npx -y pnpm@12.4.1 strings:kotlin`, then run the same test. Expected: PASS, including `generated-kotlin.test.ts`.
- [ ] **Step 3:** Run `npx -y pnpm@12.4.1 typecheck` and `bash scripts/android-gate.sh`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(strings): first and last name labels and errors (Q1)`.

### Task 3: Migration and DB tests (backend; the shared DB changes from here)

**Files:**
- Create: `supabase/migrations/20261129000100_name_parts.sql` and `tests/integration/db/name-parts.test.ts`
- Modify:
  - `tests/integration/db/names.test.ts`: rewrite `rejects_untrimmed_and_121_chars`, because a full-name write is now split and composed by the trigger, so the shape checks move to the part columns; the 120-character line becomes a 50 + 50 two-part name; the `import_rows` half stays.
  - `apps/api/test/me.test.ts:121, :212, :222` and `tests/integration/db/person-details.test.ts:753`, plus any other exact `toEqual` on a `me_branches()` or `me_details()` entry that the full run reports: add the new keys.

**Latest definitions copied** (grep `FUNCTION app.<name>` again before copying):

| Function | Latest definition |
|---|---|
| `app.person_names_sync()` | `20261120000200_first_sign_in_details.sql:158` |
| `app.set_member_names(uuid,bigint,text,text)` | `20261117000100_names_two_languages.sql:122-178` (kept, plus a new overload) |
| `app.set_my_details(text,text,text,date,text,integer,text,text)` | `20261124000100_staff_photo_required.sql:60-163` (kept, plus a new overload) |
| `app.me_details()` | `20261124000100_staff_photo_required.sql:168-226` |
| `app.me_branches()` | `20261124000300_branch_chooser.sql:165-` |

**Interfaces (DDL, in this order):**
1. **Helpers.** `LANGUAGE sql`, `SET search_path = ''`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO app_api`:
   - `app.name_first_part(p_full text) RETURNS text` (IMMUTABLE): the text before the first space of the trimmed value; null for null or blank.
   - `app.name_last_part(p_full text) RETURNS text` (IMMUTABLE): the trimmed rest after the first space, null when there is none.
   - `app.join_name(p_first text, p_last text) RETURNS text` (IMMUTABLE): as `joinName`, without trimming.
   - `app.shown_first_name(p_he text, p_en text) RETURNS text` (STABLE): `COALESCE(p_en, p_he)` when `current_setting('app.viewer_lang', true) = 'en'`, else `COALESCE(p_he, p_en)`. No fallback text, unlike `name_in`.
2. **Columns:** `ADD COLUMN first_name_he text, ADD COLUMN last_name_he text, ADD COLUMN first_name_en text, ADD COLUMN last_name_en text` on `app.customers`, `app.staff_members` and `app.import_rows`.
3. **Backfill** of customers and staff_members, with `customers_touch_version` and `staff_members_touch_version` disabled around each UPDATE, as in `20261117000100:21-33`:
   - `first_name_X = btrim(left(app.name_first_part(name_X), 50))`
   - `last_name_X = nullif(btrim(left(app.name_last_part(name_X), 50)), '')`
   - `name_X = app.join_name(<both>)`
   - The sync trigger still has its 20261120000200 body and only sets `display_name`.
   - `import_rows` is not backfilled: a batch staged before is re-validated under v4.
4. **Checks.**
   - On customers and staff_members:
     - `<t>_{first,last}_name_{he,en}_shape CHECK (x IS NULL OR (x = btrim(x) AND x <> '' AND char_length(x) <= 50))`
     - `<t>_last_name_{he,en}_needs_first CHECK (last_name_X IS NULL OR first_name_X IS NOT NULL)`
     - `<t>_name_{he,en}_composed CHECK (name_X IS NOT DISTINCT FROM first_name_X || COALESCE(' ' || last_name_X, ''))`
   - On `import_rows`: the shape and `needs_first` checks only.
5. **Column grant:** `GRANT SELECT (first_name_he, last_name_he, first_name_en, last_name_en) ON app.staff_members TO app_api;`. app_api reads `staff_members` through column grants since `20261124000200`. `staff-contact-barrier.test.ts`, the test that only seven columns are unreadable, must stay green. app_worker gets no new column.
6. **`CREATE OR REPLACE app.person_names_sync()`.** Its current body, plus:
   - (a) On INSERT with all six name columns null and a `display_name`, place it by its letters, as today.
   - (b) For each language X:
     - INSERT with both parts null and `name_X` set: split `name_X` with the helpers, without cutting.
     - UPDATE where the parts differ from OLD's: keep the parts.
     - Else, UPDATE where `name_X` differs from `OLD.name_X`: split it again; null clears both parts.
     - Then `name_X := app.join_name(first_name_X, last_name_X)`.
   - (c) `NAME_REQUIRED` as today.
   - (d) `display_name := COALESCE(name_he, name_en)`.
   - Parts are never trimmed by the trigger, so an untrimmed part fails its CHECK.
7. **`app.set_member_names(p_member_id uuid, p_expected_version bigint, p_first_name_he text, p_last_name_he text, p_first_name_en text, p_last_name_en text) RETURNS bigint`:** a new overload with the 4-argument body. It is a no-op when all four parts equal the stored ones, and otherwise updates the four parts. `GRANT EXECUTE TO app_api` only.
8. **`app.set_my_details(p_first_name_he text, p_last_name_he text, p_first_name_en text, p_last_name_en text, p_gender text, p_birth_date date, p_email text, p_home_city_code integer, p_home_street text, p_home_house_number text) RETURNS bigint`:** a new overload with the latest body. A first form sets the four parts. A reopened form sets each language's two parts to `CASE WHEN <row>.name_X IS NULL THEN p_X ELSE <row>.X END`, so a held language stays whole. `GRANT EXECUTE TO app_api` only.
9. **`app.me_details()`:** add `'first_name_he', 'last_name_he', 'first_name_en', 'last_name_en'` to both the staff object and the member object.
10. **`app.me_branches()`:**
    - `staff_side` gains `(array_agg(app.shown_first_name(sm.first_name_he, sm.first_name_en) ORDER BY sm.id))[1] AS staff_first_name`.
    - The entry object gains `'staff_first_name'` and `'member_first_name'`, the second being the `member_display_name` subselect with `app.shown_first_name(c.first_name_he, c.first_name_en)`.
    - `jsonb_strip_nulls` leaves a null one out.

- [ ] **Step 1: Write the failing tests** in `name-parts.test.ts`, with the helpers from `tests/integration/db/support` used as in `names.test.ts`:
  - `backfill_splits_at_the_first_space`: the step-3 expressions over the Task 1 split samples plus `'x'.repeat(60) + ' y'` → first cut to 50.
  - `insert_with_parts_composes_the_full_name`: `אנה מריה` / `כהן` → `name_he` `'אנה מריה כהן'`, and `display_name` the same.
  - `insert_with_full_name_only_splits_it` (`'דנה בן דוד'`).
  - `insert_with_display_name_only_places_and_splits` (`'Dana Levi'` → English `Dana` / `Levi`).
  - `update_of_a_part_recomposes`.
  - `legacy_full_name_update_resplits`.
  - `parts_win_over_a_full_name_in_one_update`.
  - `clearing_both_parts_clears_the_language` and `clearing_every_part_is_name_required`.
  - `rejects_bad_parts`: `' דנה'`, 51 characters and a last part without a first → 23514 with constraint names `customers_first_name_he_shape` and `customers_last_name_he_needs_first`, and the `staff_members` and `import_rows` twins.
  - `set_member_names_parts_bumps_version_and_noop`.
  - `set_member_names_parts_trainer_reach`: another trainer's member → `NOT_FOUND`.
  - `old_set_member_names_still_splits`.
  - `set_my_details_parts_first_form_writes_all_parts`.
  - `set_my_details_parts_reopened_keeps_held_language_whole`: held Hebrew `דנה` with a null last plus sent `דנה`/`כהן` → last stays null; the empty English language gets its parts.
  - `old_set_my_details_still_works`.
  - `me_details_carries_parts`.
  - `me_branches_first_names_follow_viewer_lang`:
    - he viewer → the Hebrew first name; en viewer → the English one;
    - a Hebrew-only person with an en viewer → the Hebrew first name;
    - no name → the key is absent.
- [ ] **Step 2: Run** `npx supabase status`, then `npx supabase migration up` (nothing to apply), then `npx vitest run --project db tests/integration/db/name-parts.test.ts`. Expected: FAIL, no such column.
- [ ] **Step 3: Write the migration.** Apply it with `npx supabase migration up`.
- [ ] **Step 4: Run** `npx vitest run --project db` and `npx vitest run --project api`. The second runs the old API code against the new schema. Expected: PASS after the test edits listed under Files.
- [ ] **Step 5: Commit** `feat(db): first and last name parts beside the composed full names (Q1, D542)`.

### Task 4: Contract, hand check, every name write and response; generation (backend; alone)

**Files:**
- Contract:
  - `packages/api-contract/src/members.ts`, `staff.ts`, `requests.ts`, `responses.ts`, `appointments.ts`
  - `packages/api-contract/test/contract.test.ts`
- API:
  - `apps/api/src/members/names.ts`, `members/register.ts`, `members/project.ts`
  - `apps/api/src/staff/admin.ts` (`createStaff`, `updateStaffNames`, `loadRows`)
  - `apps/api/src/routes/members.ts`, `routes/staff-admin.ts`, `routes/me.ts`
- Tests: `apps/api/test/member-names.test.ts`, `staff-names.test.ts`, `me-details.test.ts`
- Fixture fixes:
  - one-word names become two words, so each test still reaches the refusal it pins: `member-names.test.ts:259` and `staff-names.test.ts:142, :155, :186, :196, :215`;
  - exact `toEqual` on `MyDetails` gains the parts.
- Generated: `packages/api-contract/openapi.json` and `apps/android/.../api/model/*`.

**Interfaces:**
- **Contract fields** (all optional; appended after each schema's last existing field):
  - `PersonNamePart = z.string().trim().min(1).max(NAME_PART_MAX)` in `members.ts`, repeated as `PERSON_NAME_PART` in `requests.ts` (the same cycle note as `PERSON_NAME`).
  - `RegisterMemberBody` (after `email`) and `CreateStaffBody` (after `started_on`): `first_name_he`, `last_name_he`, `first_name_en` and `last_name_en`, each `PersonNamePart.optional()`.
  - `UpdateMemberNamesBody` and `UpdateStaffNamesBody`: `name_he` and `name_en` become `z.string().nullable().optional()`; the four parts are `z.string().nullable().optional()`, after the expected-version field.
  - `MyDetailsBody`: `name_he` and `name_en` become `PERSON_NAME.nullable().optional()`; the four parts are `PERSON_NAME_PART.nullable().optional()`, after `expected_version`.
  - `Member` (after `photo`) and `StaffRow` (after `details_hidden`): the four parts as `z.string().optional()`, staff readers only, left out when empty.
  - `MyDetails` (after `locked`): the four parts as `z.string().nullable().optional()`.
  - `MeBranch` (after `signed_out`): `member_first_name` and `staff_first_name` as `z.string().optional()`.
  - `Appointment.member`: `first_name: z.string().optional()`.
  - `DETAIL_FIELDS` and `LOCKABLE_FIELDS` do not change (Design note 1).
- **Hand check** (`members/names.ts`); `namesOrProblem` and `checkedNames` are removed with all their callers:
  ```ts
  export type PartFields = { first_name_he: string | null; last_name_he: string | null; first_name_en: string | null; last_name_en: string | null };
  export type NameBody = { display_name?: string; name_he?: string | null; name_en?: string | null } & Partial<Record<keyof PartFields, string | null>>;
  export type NameOptions = { allowNone?: boolean; need?: NamesNeed };   // need defaults to 'one'; allowNone on a create means 'none'
  export function nameInput(raw: Record<string, unknown>): NameBody;      // also reads the four part keys
  export function checkRawNames(raw: Record<string, unknown>, opts?: NameOptions): void;
  export function partsOrProblem(body: NameBody, stored?: PartFields, opts?: NameOptions): PartFields | 'NAME_INVALID';
  export function checkedParts(body: NameBody, stored?: PartFields, opts?: NameOptions): PartFields;
  export function fullNamesOf(p: PartFields): NameFields;                // joinName per language
  ```
  How each language X is resolved:
  1. Any `first_name_X` or `last_name_X` key is present (null included): use those two.
  2. Else a `name_X` key is present: `splitFullName(name_X)`.
  3. Else a create with none of the six name keys and a `display_name`: split `placeName(display_name)[X]`.
  4. Else an edit keeps the stored parts, and a create has none.

  Then `checkPersonParts(...)`; any problem or `noLanguage` is `NAME_INVALID`.
- **Writes:**
  - `registerMember` and `createStaff` insert the four parts plus `fullNamesOf` into `name_he`, `name_en` and `display_name`.
  - `updateMemberNames` calls `checkedParts(body, stored)`, then the 6-argument `app.set_member_names`; audit `member.names` with `before` and `after` as `PartFields`.
  - `updateStaffNames` updates the four parts; audit `staff.names` likewise.
- **`PUT /me/details`:**
  - `StoredDetails` gains `PartFields`.
  - A locked language takes the stored parts, and a sent value that differs is `FORBIDDEN`; a locked language with no keys passes.
  - Then `missingDetails(kind, {...fullNamesOf(merged), …})` (`DETAILS_INCOMPLETE`).
  - Then `checkedParts(merged, current.confirmed ? stored : undefined, { need: 'none' })`.
  - Then the 10-argument `app.set_my_details`.
- **Reads:**
  - `members/project.ts`: `MEMBER_COLUMNS` adds `c.first_name_he, c.last_name_he, c.first_name_en, c.last_name_en`; `projectMember` adds each non-null part for staff viewers.
  - `loadRows` adds `sm.<parts>`.
  - `myDetailsOf` adds the four parts, null kept.

- [ ] **Step 1: Write the failing tests.**
  - `contract.test.ts`:
    - `old_bodies_still_parse` (`MyDetailsBody` and `UpdateMemberNamesBody` with full names only);
    - `parts_bodies_parse_without_legacy_keys`;
    - `create_bodies_refuse_a_51_character_part`;
    - `responses_parse_with_and_without_parts`.
  - `member-names.test.ts`:
    - `register_with_parts_composes_names` (`אנה מריה`/`כהן` → `name_he` `'אנה מריה כהן'`, and the parts in the answer);
    - `register_one_part_is_name_invalid`;
    - `legacy_full_name_lands_as_parts` (`{name_he:'דנה בן דוד'}` → `דנה` / `בן דוד`);
    - `legacy_one_word_name_is_name_invalid` (`{name_he:'דנה'}` and `{display_name:'Dana'}`);
    - `patch_parts_recomposes_full_name`;
    - `one_word_name_kept_while_untouched` (stored Hebrew `דנה`/null; PATCH with the Hebrew parts as stored and English `Dana`/`Levi` → 200);
    - `one_word_name_edited_needs_last` (first `דנית`, last null → `NAME_INVALID`);
    - `part_letters_checked_unless_unchanged` (stored `Moshe`/`כהן` kept → 200; Hebrew last changed to `Levi` → `NAME_INVALID`);
    - `part_over_50_is_name_invalid`;
    - `audit_carries_parts`.
  - `staff-names.test.ts`: `add_staff_with_parts`, `add_staff_one_part_is_name_invalid`, `patch_staff_parts`, `legacy_patch_still_works`.
  - `me-details.test.ts`:
    - `parts_body_saves_and_answers_parts`;
    - `legacy_body_still_saves`;
    - `staff_half_language_is_name_invalid`;
    - `first_form_prefilled_one_word_needs_last`;
    - `reopened_form_keeps_a_held_language_whole`;
    - `locked_language_sent_changed_is_forbidden`.
- [ ] **Step 2: Run** `npx vitest run --project domain packages/api-contract/test/contract.test.ts` and `npx vitest run --project api apps/api/test/member-names.test.ts apps/api/test/staff-names.test.ts apps/api/test/me-details.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement**, then run `npx -y pnpm@12.4.1 openapi:generate`, `npx -y pnpm@12.4.1 openapi:kotlin` and `npx -y pnpm@12.4.1 openapi:check`.
- [ ] **Step 4: Run** `npx vitest run --project api`, `npx -y pnpm@12.4.1 typecheck`, `npx -y pnpm@12.4.1 test:desktop` and `bash scripts/android-gate.sh`. Expected: PASS. The apps still send full names, which proves the legacy path works.
- [ ] **Step 5: Commit** `feat(api): first and last names in every name write and person answer (Q1)`.

### Task 5: First names for the greeting and the month; the sort pin (backend)

**Files:**
- `apps/api/src/booking/load.ts` (`appointmentSelect`, `AppointmentRow`)
- `apps/api/src/booking/project.ts` (`toAppointment`)
- `apps/api/test/me.test.ts`, `booking-read.test.ts`, `members-list-names.test.ts`

**Interfaces:**
- `AppointmentRow.member_first_name: string | null`, read as `(select app.shown_first_name(c.first_name_he, c.first_name_en) from app.member_records m join app.customers c on c.id = m.customer_id where m.id = a.member_id)`.
- `toAppointment` sets `member.first_name` when it is not null.
- `/me` needs no TypeScript change: `me_branches()` already carries the two keys.

- [ ] **Step 1: Write the failing tests.**
  - `me.test.ts > first_names_in_viewer_language`: a staff member with `אנה מריה`/`כהן` and `Anna`/`Cohen`, read by a he account → `staff_first_name: 'אנה מריה'`, by an en account → `'Anna'`; the member side likewise.
  - `me.test.ts > no_name_leaves_the_first_name_out`.
  - `booking-read.test.ts > appointment_member_first_name_follows_viewer_language`.
  - `members-list-names.test.ts > orders_by_first_then_last_name`: an English viewer sees `Dan Levi`, `Dana Adler`, `Dana Cohen` in that order.
- [ ] **Step 2: Run** `npx vitest run --project api apps/api/test/me.test.ts apps/api/test/booking-read.test.ts apps/api/test/members-list-names.test.ts`. Expected:
  - `first_names_in_viewer_language` and `no_name_leaves_the_first_name_out` pass already, because `me_branches()` gained the keys in Task 3;
  - `appointment_member_first_name_follows_viewer_language` fails;
  - `orders_by_first_then_last_name` should pass.

  If the sort pin fails, the collation ignores the space. Stop and report: answer 4 then needs an explicit (first, last) order and a new list cursor.
- [ ] **Step 3: Implement.** Then run `npx vitest run --project api` and `npx -y pnpm@12.4.1 typecheck`. Expected: PASS.
- [ ] **Step 4: Commit** `feat(api): saved first names for the greeting and the month (Q1)`.

### Task 6: Member import template v4 (backend)

**Files:**
- Create: `packages/member-import/src/template-v4.ts`
- Modify:
  - `packages/member-import/src/reader.ts`, `normalise.ts`, `validate.ts`, `staging.ts`, `apply.ts` and `template.ts` (it writes v4)
  - `packages/member-import/test/support/v3.ts` → `v4.ts`
  - `packages/member-import/test/reader.test.ts`, `normalise.test.ts`, `validate.test.ts`, `template.test.ts`, `fixture-digest.test.ts`
  - `tests/integration/db/import-staging.test.ts` and `import-apply.test.ts`

**Interfaces:**
- `template-v4.ts`:
  - `export const TEMPLATE_VERSION = 4`
  - `export const MEMBER_COLUMNS_V4`: `MEMBER_COLUMNS_V3` with `name_he` replaced by `{key:'first_name_he', label:'שם פרטי בעברית'}`, `{key:'last_name_he', label:'שם משפחה בעברית'}` and `name_en` by `{key:'first_name_en', label:'שם פרטי באנגלית'}`, `{key:'last_name_en', label:'שם משפחה באנגלית'}`, all `kind: 'text'`.
- `reader.ts`:
  - `CURRENT_VERSION = 4`
  - versions 1, 2 and 3 → `template_outdated`
  - `OUTDATED_HINT` = `A version 4 file is needed (first and last names in four columns, gender in every row): write a new template with "member-import template --out <file>" and copy the rows into it.`
- `normalise.ts`:
  - `export function personNameParts(cells): { ok: true; value: PartFields } | { ok: false; codes: NameCode[] }`
  - `checkLanguage` per language with no stored value, then at least one present language. A problem of `missing` → `missing`, `letters` or `too_long` → `invalid`, and a non-text cell → `malformed`. The issue field stays `display_name`.
- `MemberRow` and `IncludedMember` gain the four parts. `nameHe` and `nameEn` become `joinName` of the parts for the report.
- `staging.ts` writes the parts plus the composed `name_he`, `name_en` and `display_name`. `apply.ts` inserts the four parts.
- The digest follows `IncludedMember`, so its pinned value changes; no batch has ever run.

- [ ] **Step 1: Write the failing tests.**
  - `reader.test.ts > reads_v4` and `> refuses_v1_v2_v3_as_outdated`
  - `normalise.test.ts > v4_two_complete_languages`, `> v4_one_part_is_missing`, `> v4_latin_in_hebrew_last_name_is_invalid`, `> v4_part_over_50_is_invalid`
  - `validate.test.ts > v4_english_only_row`
  - `template.test.ts > writes_v4_with_four_name_columns` (labels as above)
  - DB: `import-staging.test.ts > stages_name_parts` and `import-apply.test.ts > inserts_name_parts`
  - `fixture-digest.test.ts`: renamed to the v4 fixture, with the value recorded once in Step 4.
- [ ] **Step 2: Run** `npx vitest run --project domain packages/member-import/test`. Expected: FAIL. The `paths.test.ts` nested-worktree failure is known and not caused by this change.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same command plus `npx vitest run --project db tests/integration/db/import-staging.test.ts tests/integration/db/import-apply.test.ts`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(import): template v4 with first and last names, v3 refused (Q1, D544)`.

### Task 7: Android name rule, the four fields and every form (android)

Load `frontend-design` first.

**Files:**
- `ui/PersonNames.kt` and `ui/NameFields.kt`
- `members/RegisterMemberModel.kt` and `RegisterMemberDialog.kt`
- `staff/StaffWindowModel.kt` and `StaffViews.kt`
- `onboarding/DetailsFormModel.kt` and `DetailsFormScreen.kt`
- `members/EditNamesModel.kt` and `EditNamesDialog.kt`
- `staff/StaffPanel.kt`, the edit-mode slots at :240-244
- `api/Endpoints.kt`: `updateMemberNames` :713, `updateStaffNames` :877, `putMyDetails` `withNulls` :229
- Tests: `ui/PersonNamesTest.kt`, new `ui/NameFieldsTest.kt`, `RegisterMemberModelTest`, `RegisterMemberDialogTest`, `StaffWindowModelTest`, `DetailsFormModelTest`, `DetailsFormScreenTest`, `EditNamesModelTest`, `api/MemberEndpointsTest`, `api/WireNullsTest`

All paths are under `apps/android/app/src/{main,test}/kotlin/dev/omni/pilot/`.

**Interfaces:**
```kotlin
const val NAME_PART_MAX = 50
data class NameParts(val first: String?, val last: String?)
enum class PartProblem { Missing, Letters, TooLong }
data class LanguageCheck(val first: String?, val last: String?, val firstProblem: PartProblem?, val lastProblem: PartProblem?)
enum class NamesNeed { None, One, Both }
enum class NamePart { FirstHe, LastHe, FirstEn, LastEn }
data class NamePartsDraft(val firstHe: String = "", val lastHe: String = "", val firstEn: String = "", val lastEn: String = "") {
    operator fun get(p: NamePart): String; fun with(p: NamePart, v: String): NamePartsDraft }
data class NamePartsCheck(val he: LanguageCheck, val en: LanguageCheck, val missing: Boolean) {
    val ok: Boolean; fun errorKey(p: NamePart): String? }   // K.NAMES_FIRST_MISSING / K.NAMES_LAST_MISSING / K.NAMES_HE_LETTERS / K.NAMES_EN_LETTERS
fun splitFullName(s: String?): NameParts
fun joinName(first: String?, last: String?): String?
fun checkLanguage(lang: Lang, first: String, last: String, stored: NameParts? = null): LanguageCheck
fun checkNameParts(draft: NamePartsDraft, storedHe: NameParts? = null, storedEn: NameParts? = null, need: NamesNeed = NamesNeed.One): NamePartsCheck
fun partRequired(rule: NameRule, draft: NamePartsDraft, part: NamePart): Boolean   // Both; or the part's language has any text; or OneOf with the other language blank

@Composable fun NameFields(prefix: String, draft: NamePartsDraft, errors: (NamePart) -> String?, missing: Boolean,
    onChange: (NamePart, String) -> Unit, heEnabled: Boolean = true, enEnabled: Boolean = true,
    hint: Boolean = true, rule: NameRule = NameRule.None)
@Composable fun NamePartField(prefix: String, part: NamePart, value: String, onChange: (String) -> Unit,
    error: String?, enabled: Boolean = true, required: Boolean = false)
```

- **Layout and tags.** Tags: `<prefix>-first-he`, `<prefix>-last-he`, `<prefix>-first-en`, `<prefix>-last-en` and `names-missing`. The four fields stack full width: Hebrew first, English after it and always LTR. 12 dp separate the fields of one group and 24 dp the two groups. There is no group heading. `maxLength` is `NAME_PART_MAX`, the IME action is Next, and the hint is `K.NAMES_PARTS_HINT`.
- **Removed:** the old `checkNames`, `NAME_MAX` use in the fields, `NameHeField` and `NameEnField`.
- **Rule per form:**

  | Form | Rule | Notes |
  |---|---|---|
  | register | `None`, hint off | |
  | add staff | `None`, hint off | |
  | details form | member `OneOf`, staff `Both` | a locked `name_X` disables both parts of that language |
  | member names window | `OneOf` | |
  | staff card edit mode | `OneOf` | `NamePartField` × 2 in each language slot |

- **Models:** `nameHe` and `nameEn` become `names: NamePartsDraft`, `heError` and `enError` become `nameErrors: Map<NamePart, String>`, and `setNameHe` and `setNameEn` become `setName(part, text)`, which cuts to 50. `NamesSubject` gains `stored: Pair<NameParts, NameParts>`, read from the response parts.
- **Server `missing`:** `name_X` maps to `names.firstMissing` / `names.lastMissing` on that language's parts; `names` maps to `names.oneRequired`.
- **Saved drafts:** `DetailsDraft` saves `firstHe`, `lastHe`, `firstEn` and `lastEn`. A draft from the previous build (`nameHe`, `nameEn`) is split with `splitFullName`.
- **Bodies:**
  - Create bodies use named arguments (`first_name_he = ...`); nulls are dropped, and no `name_he`, `name_en` or `display_name` is sent.
  - `updateMemberNames` and `updateStaffNames` write the four part keys with explicit `JsonNull` and no full-name keys.
  - `putMyDetails` lists the four parts in `withNulls` instead of `name_he` and `name_en`.
  - The confirm lines use `joinName` per language.

- [ ] **Step 1: Write the failing tests.**
  - `PersonNamesTest`: walks parent directories to `packages/api-contract/test/name-part-vectors.json`; `split vectors`, `join vectors`, `language vectors`, `person vectors`, `has the shared cases`.
  - `NameFieldsTest`: `four fields, Hebrew first then English`, `a started language stars both of its parts`, `one-of stars the blank language only while the other is blank`.
  - `RegisterMemberModelTest`: `sends the four parts and no full names`, `a first name alone shows the last-name error`, `no name at all still registers`.
  - `StaffWindowModelTest`: `add sends the four parts`.
  - `DetailsFormModelTest`: `staff need all four parts`, `a locked language keeps both parts read-only`, `a prefilled one-word name asks for its last name on a first form`, `a draft saved by the previous build is read`.
  - `EditNamesModelTest`: `prefills the four parts`, `keeps a one-word name while untouched`, `editing a one-word name needs its last name`, `a cleared language sends four nulls`.
  - `MemberEndpointsTest`: `updateMemberNames sends the four parts as explicit nulls and no full names`.
  - `WireNullsTest`: `putMyDetails sends the parts and no name_he or name_en`.
- [ ] **Step 2: Run** `bash scripts/android-gate.sh`. Expected: FAIL on unresolved `NamePartsDraft`.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bash scripts/android-gate.sh`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): first and last name fields in every person form (Q1)`.

### Task 8: Android greeting and month chips use the saved first name (android)

**Files:**
- `home/Greeting.kt`
- `shell/Tabs.kt:739` (the `HomeScreen` `name`); the side menu, Settings and the remembered account keep `displayNameFor`
- `calendar/MonthGrid.kt:271-298`
- Tests: `home/GreetingTest.kt`, `calendar/MonthGridTest.kt`

**Interfaces:**
- `fun greetingNameFor(me: Me, branchId: String, role: ActingRole?): String?`: a staff role takes `staff_first_name`, then `member_first_name`; the member role takes them the other way round. Blank counts as absent, and null means the greeting alone. There is no fallback to the full name.
- `MonthGrid`'s `firstName(item)` uses `a.member.first_name` (with `+` for a couples session), and no first name gives the start time. Tours keep `guestFirstName()` (answer 5). `firstWord` is removed if nothing else uses it.

- [ ] **Step 1: Write the failing tests.**
  - `GreetingTest`: `the greeting name is the saved first name for the acting role` and `without a first name the greeting stands alone`.
  - `MonthGridTest`:
    - replace `with first names an appointment reads the member's first word` with `reads the saved first name, not a cut` (`first_name` `אנה מריה`, display `אנה מריה כהן` → `אנה מריה`);
    - `a couples session reads the saved first name and a plus`;
    - `without a saved first name an appointment reads its start time`;
    - the existing tour test that reads the guest's first word stays green.
- [ ] **Step 2: Run** `bash scripts/android-gate.sh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `bash scripts/android-gate.sh`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(android): greet by first name, month chips read the saved first name (Q1, D542)`.

### Task 9: Windows name rule, the four fields, every form and the greeting (desktop)

Load `frontend-design` first.

**Files:**
- client-core: `packages/client-core/src/names.ts`, `packages/client-core/test/names.test.ts`
- `apps/desktop/src/renderer/`:
  - `ui/NameFields.tsx`, `ui/ui.css` (`.name-row`)
  - `members/usePersonForm.ts`, `members/RegisterMemberDialog.tsx`, `members/EditNamesDialog.tsx`
  - `staff/StaffWindow.tsx`, `staff/StaffPanel.tsx` (:166-200)
  - `auth/DetailsForm.tsx` (:115-135, :307-330)
  - `desk/greeting.ts`, `app/App.tsx:171`
- Tests under `apps/desktop/test/renderer/`: `members/register.test.tsx`, `members/EditNamesDialog.test.tsx`, `staff/staff.test.tsx`, `staff/editMode.test.tsx`, `auth/DetailsForm.test.tsx`, `desk/greeting.test.ts`

**Interfaces (client-core):**
```ts
export type PartKey = 'firstHe' | 'lastHe' | 'firstEn' | 'lastEn';
export type NamePartsInput = Record<PartKey, string>;
export type StoredNameParts = { first_name_he?: string | null; last_name_he?: string | null; first_name_en?: string | null; last_name_en?: string | null };
export type PartError = 'names.firstMissing' | 'names.lastMissing' | 'names.heLetters' | 'names.enLetters' | null;
export type NamePartsCheck = { first_name_he: string | null; last_name_he: string | null; first_name_en: string | null; last_name_en: string | null;
  errors: Record<PartKey, PartError>; missing: boolean; ok: boolean };
export function inputOf(p: StoredNameParts | null | undefined): NamePartsInput;
export function checkNameParts(input: NamePartsInput, stored: StoredNameParts | null | undefined, need: NamesNeed): NamePartsCheck; // too_long maps like letters
export function partRequired(rule: 'none' | 'oneOf' | 'both', input: NamePartsInput, key: PartKey): boolean;
export function namePartsChanged(input: NamePartsInput, stored: StoredNameParts | null | undefined): boolean;
export { NAME_PART_MAX, joinName, splitFullName } from '@omni/api-contract';
```
- **Removed:** `checkNames` and its test. Delete `packages/client-core/test/name-vectors.json` only when no file under `apps/android` refers to it any more (`git grep name-vectors.json -- apps/android`); otherwise leave it, and Claude removes it after Task 7.
- **`NameFields`:** `NameFields({ testIdPrefix, value: NamePartsInput, onChange: (k: PartKey, v: string) => void, shown: Pick<NamePartsCheck, 'errors' | 'missing'> | null, hint?, rule?, locked?: { he?: boolean; en?: boolean } })`.
  - Two `.name-row` rows (two equal columns, 12 px gap), Hebrew first. In each row the first name sits at the row's start and the last name beside it.
  - Inputs are `dir="rtl"` for Hebrew and `dir="ltr"` for English. `maxLength` is `NAME_PART_MAX`.
  - The test ids are the same `<prefix>-first-he`… set as on Android.
  - `DetailsForm` and `StaffPanel` switch to this component.
- **`usePersonForm`:** `nameHe`/`nameEn`/`onHe`/`onEn` become `names: NamePartsInput` and `onName(k, v)`; `shown: NamePartsCheck | null`; `Body.names` is `PartFields | null`. The names are sent as four keys with nulls.
- **Greeting:** `desk/greeting.ts` exports `greetingName(branch: Pick<MeBranch, 'staff_first_name'> | undefined): string | null`. `App.tsx` passes it as `DeskPage`'s `displayName`. Settings (`AccountPage`) keeps `staff_display_name`.

- [ ] **Step 1: Write the failing tests.**
  - `client-core names.test.ts`: `it.each` over `../../api-contract/test/name-part-vectors.json` through `checkNameParts`, `partRequired` cases and `inputOf`.
  - `register.test.tsx`: `sends the four parts`, `a first name alone shows the last-name error`.
  - `staff.test.tsx`: `add sends the four parts`.
  - `DetailsForm.test.tsx`: `staff fill four parts in two rows`, `a locked language shows both parts read-only`.
  - `EditNamesDialog.test.tsx`: `saves the English name beside a one-word Hebrew name`, `editing the one-word Hebrew name asks for its last name`.
  - `editMode.test.tsx`: `edit mode sends the four parts`.
  - `greeting.test.ts`: `greetingName is the staff first name or null`.
- [ ] **Step 2: Run** `npx vitest run --project domain packages/client-core/test/names.test.ts` and `npx -y pnpm@12.4.1 test:desktop`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same two commands and `npx -y pnpm@12.4.1 typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(desktop): first and last name fields, greeting by first name (Q1)`.

### Task 10: Docs (worker)

**Files:**
- `docs/DECISIONS.md`:
  - rows D542 to D544;
  - "Revised by D542 (2026-11-29)" appended to the D435, D441, D443, D444 and D533 rows;
  - the implementation notes.
- `AGENTS.md:58`: the "Names (D441-D444)" line becomes first and last per language, citing D542.
- `docs/superpowers/plans/2026-11-22-changes-slice-2.md:67`: Q1 marked built, with a pointer to this plan and the hand check left for the end of the file.
- `docs/STATUS.md`: one line.
- `docs/WORKLOG.md`: the handoff, including the D431 notes: Windows has no month chips (D533) and no member Home.
- `docs/API.md`: body and response fields, the legacy rule, `first_name`/`*_first_name`.
- `docs/DATABASE.md`: columns, checks, trigger, helpers, overloads, column grant.
- `docs/pilot/DATA_MODEL_AND_API.md:53`: the names sentence.
- `FILE_MANIFEST.json`.

- [ ] **Step 1:** Write a byte-preserving Python patch script with the Write tool and run it. Check line endings with `od -c` before and after.
- [ ] **Step 2:** `git add` the docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.
- [ ] **Step 3:** Run `npx -y pnpm@12.4.1 test:hooks`. Expected: PASS.
- [ ] **Step 4: Commit** `docs: first and last names in both languages (Q1, D542-D544)`.

### Task 11: Full check (Claude; fixes go to the owning agent)

- [ ] **Step 1: Run the full gate on the migrated database**, without a reset: `bash scripts/gate.sh`, `bash scripts/android-gate.sh` and `npx -y pnpm@12.4.1 openapi:check`.
  - Known setup-only failures: `sign-in-real.test.ts` without keys, and the member-import `paths.test.ts` in a nested worktree.
- [ ] **Step 2: Reset, only with the user's go-ahead.** It wipes the emulator's sign-in data; run `bash scripts/android-device.sh` afterwards. Run `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`.
- [ ] **Step 3: Add to the end-of-slice hand check list** (the slice table's hand check), on the emulator and in the signed-in Windows app:
  1. Register `אנה מריה` / `כהן` and see "בוקר טוב, אנה מריה" on the phone's Home.
  2. Edit the English name of a member whose Hebrew name is the one word `דנה`; then edit the Hebrew name and see the last name asked for.
  3. Open the staff month and see the saved first names.
  4. Write an import template and see its four name columns.
- [ ] **Step 4: Review and ship:** `omni-reviewer` on the whole branch, one fix pass, then the pull request and the `pre-merge-review` skill.

## Design notes

1. **`missing` and `locked` stay per language.**
   - The composed CHECK makes `name_X IS NULL` exactly when `first_name_X IS NULL`, so "a language is missing" and "a language is held" are the same facts with parts.
   - Moving the lists to parts would change `DETAIL_FIELDS` and `LOCKABLE_FIELDS`, `details-vectors.json` in client-core (desktop-owned), `PersonDetails.kt` and the installed apps. It would also make a legacy one-word name "missing", which would push every such person through the first-sign-in form again, against answer 2's "until staff add the last name".
   - A locked language is locked as a whole.
2. **The trigger splits a legacy full name without cutting it; only the backfill cuts to 50.** A silent cut would hide bad input. The old API binary never writes a single word longer than 50 in practice, and the part CHECK reports it if it does.
3. **One composed CHECK** replaces the brief's `(name IS NULL) = (first IS NULL)`. It implies that check and also pins the joined text.
4. **New overloads, not replacements,** for `set_member_names` and `set_my_details`, so the old binary and the other worktrees keep their calls. The removal is a follow-up.
5. **No fallback to the full name for the greeting or the chips.** The server deploys first and always sends the first name when a name exists. A fallback would print "ללא שם" (the `name_in` fallback) in the greeting of a nameless person.
6. **First names are picked in SQL** (`app.shown_first_name`), so they follow `app.viewer_lang` exactly as `shown_name` does.
7. **The vectors live in api-contract,** the backend's folder. Kotlin and client-core read them by path, so no agent edits another agent's folder.

## Rulings for the user to overrule

1. **A stored one-word name** shows a star on its empty last name but does not block saving other changes until that language is edited.
2. **The first-sign-in form** asks a prefilled one-word name for its last name, because the person types their own names there (D464). A reopened form keeps a held language as it is, so that name waits for staff.
3. **There is no middle-name field.** A second given name goes in the first-name field ("אנה מריה") and a compound surname in the last ("בן דוד"). Old names were split at the first space, so "מרים בת שבע כהן" became מרים / בת שבע כהן; staff correct such names by hand (synthetic data only).
4. **Read-only views** (Settings "My details" and the staff card before the pencil) show the full name per language under the existing labels; the four fields appear only where a name is typed.
5. **New hint copy** `names.partsHint` and the other six keys need the user's Hebrew check (D319).
6. **Follow-up clean-up**, once both installed apps send parts: remove the legacy `name_he`, `name_en` and `display_name` request fields, the old SQL overloads, and the now unused keys `names.hint`, `details.bothNamesRequired`, `names.edit` and `names.editTitle`.
7. **Sort and search are unchanged** (the full name in the reader's language). Task 5 pins Dan before Dana; staging's collation is worth one `show lc_collate` check.
