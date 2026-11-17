# Names in Hebrew and English (L16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Spec:** item L16 of `docs/superpowers/plans/2026-11-11-android-change-list.md` ("Optional full name in English and in Hebrew; shown in the viewer's language when there is one", server and Windows too) and the user's three answers of 2026-11-17 (AskUserQuestion):

- Whose names get the two languages: "Members and staff (Recommended)".
- Which must be filled in: "At least one of the two (Recommended)".
- Who may change a name later: "option 1. new rule -> for members, the only ones who set the names are the staff members with premissions to do so". Option 1 read: "The staff who register (Recommended): Whoever can register a member or add a staff member today can also edit that person's two names, in both apps."

Everything else in this plan is Claude's ruling (2026-11-17), for the user to overrule.

**Goal:** Every member and staff member has an optional full name in Hebrew and an optional full name in English, and at least one of the two is required. Each viewer sees the name in their own language when it exists, and the other name otherwise. This applies on the server, on Android and on Windows. Only staff with the right permission set or change a name; members never edit their own.

**Architecture:**
- `app.customers` and `app.staff_members` get `name_he` and `name_en` columns.
- `display_name` stays as a Hebrew-first copy, kept up to date by a trigger, so older code and fixtures keep working.
- The API puts the viewer's `preferred_language` into `app.viewer_lang` next to the actor context. Every read that shows a name goes through `app.shown_name(name_he, name_en)`, so the existing wire `display_name` fields carry the name in the viewer's language.
- The worker stores both orderings of each person name in notice args and picks one when it renders.
- A single field rule (one TS module, one Kotlin port, one shared vectors file) drives the Zod contract, both apps' forms and the API's hand checks.

**Tech Stack:**
- Postgres 17 (Supabase migrations, RLS, SECURITY DEFINER functions)
- Hono + Drizzle `sql` + postgres-js
- Zod and OpenAPI 3.1, with generated Kotlin models
- Kotlin/Compose (Android) and React/Electron (Windows)
- vitest, JUnit/Robolectric
- pnpm 12.4.1 via `npx -y pnpm@12.4.1`

## Global Constraints

- AGENTS.md and `.claude/rules/*` bind every task.
  - D431: Android and Windows land together.
  - Business rules live in the domain, and Postgres constraints are the final guard (D157).
  - Every write uses expected-version handling, idempotency and an audit record.
  - Hebrew is the default and the layout is RTL.
- Never read `.env` files. Do not open `packages/api-contract/src/openapi/manifest.ts`. Find its entries with a Grep for `updateClientNumber` and `changeStaffRoles`, and edit next to them.
- Migrations:
  - Never edit a migration that is on main; this feature adds one new file, `supabase/migrations/20261117000100_names_two_languages.sql`.
  - SECURITY DEFINER functions use `SET search_path = ''` and schema-qualify everything.
  - Error codes are bare strings, and each needs entries in `packages/booking-domain/src/errors.ts` and in both halves of `packages/strings/src/errors.ts`.
  - DB tests come first.
- Generated files are never edited by hand: `apps/android/.../api/model/**`, `strings/Generated.kt` and `openapi.json`. Regenerate them with:
  - `npx -y pnpm@12.4.1 openapi:generate`
  - `openapi:kotlin`
  - `strings:kotlin`
  - and verify with `openapi:check`
- Copy follows `.claude/rules/strings.md`:
  - Use `ניתן` and `צריך` with an infinitive, never plural imperatives.
  - Buttons are gerunds; labels and titles have no period; sentences end with one.
  - Both catalogs have the same keys and the same placeholders.
  - Never write Hebrew from a Bash heredoc; use the Write or Edit tools.
- Gradle runs only through `apps/android/gradlew`. The Android gate is `bash scripts/android-gate.sh`.
- Load `frontend-design` before any styling change (Tasks 8 and 9).
- Docs (Task 11):
  - Edit with a byte-preserving Python script.
  - Keep line endings: DECISIONS rows end LF, except the last table row, which ends CRLF.
  - Run `node scripts/update-manifest.mjs` after `git add`.
- **Shared local DB:**
  - Tasks 1 to 3 do not touch the database.
  - **The shared local database changes from Task 4 onward.**
  - Tasks 4 to 11 apply the migration with `npx supabase migration up` and never with `db reset`. The running emulator session and the API on port 8790 keep their data, and the migration is backward compatible, so the old API binary keeps working.
  - The one `db reset` is in Task 12, after asking the user, because it wipes the emulator's sign-in data.
  - Only one job resets at a time. Check `npx supabase status` first, and never stop the stack.
- Data is synthetic only. Name test fixtures for both scripts, for example `דנה לוי` and `Dana Levi`.

## Decisions to record

Rows for `docs/DECISIONS.md` (Task 11), each with its source:

| # | Decision | Source |
|---|---|---|
| D441 | Every member and staff member has an optional full name in Hebrew and an optional full name in English; at least one of the two is required. A viewer sees the name in their own language (the account's saved language) when it exists, otherwise the other one; lists sort by the shown name and the member search matches either name. Existing names move by their letters: a name with any Hebrew letter becomes the Hebrew name, any other the English name. Tour guests keep one name. | The user's answers of 2026-11-17 ("Members and staff", "At least one of the two"); the move by letters, sorting, search and tour guests are Claude's rulings |
| D442 | Member names are set and changed only by staff: whoever may register a member may edit that member's two names (permission `members.edit_names`, every staff role, a trainer only for their own trainees); whoever administers staff (`staff.admin`) may edit a staff member's names within their reach. Members never set or edit their own names. | The user's answer of 2026-11-17, in their words: "for members, the only ones who set the names are the staff members with premissions to do so"; the permission name and the staff side are Claude's rulings |
| D443 | The field rule: each name is trimmed and 1 to 120 characters; a Hebrew name has at least one Hebrew letter and no Latin letter; an English name has at least one Latin letter and no Hebrew letter. A name in another script only (Arabic, Cyrillic) is refused. A stored name that breaks the letter rule (moved from before) does not block editing the other field. | Claude's ruling, 2026-11-17, for the user to overrule |
| D444 | The member import template becomes version 2 with a Hebrew-name column and an English-name column (at least one); a version 1 file is still read, its one name placed by its letters. | Claude's ruling, 2026-11-17 |

Implementation notes (not new rules), for the section of that name in `docs/DECISIONS.md`:

- `display_name` stays a plain NOT NULL column on `app.customers` and `app.staff_members`, kept equal to `coalesce(name_he, name_en)` by a BEFORE trigger; an insert that gives only `display_name` has it placed by its letters. It is not a generated column (see Design notes 1).
- The server chooses the shown name: `app.name_in(he, en, lang)` and `app.shown_name(he, en)`, which reads the transaction setting `app.viewer_lang` that `withActor` sets from the account's `preferred_language`. Wire fields named `display_name` now carry the shown name.
- `PATCH /branches/:branch_id/members/:id/names` writes through the SECURITY DEFINER function `app.set_member_names(...)`; `PATCH /branches/:branch_id/staff/:id/names` updates the row directly. Both take an expected version and write an audit row.
- Notices store the Hebrew-first names plus an `en_names` sidecar; `render()` overlays it for English readers, so a later language switch also switches the names and old inbox rows render as before.
- The register and add-staff bodies keep `display_name` as an optional legacy field, used only when neither new name is sent.
- The register route checks `STAFF.has(role)`; `members.register` is granted to every staff role, so the check equals `requirePermission` and stays as it is.

## Review Focus

1. **Legacy names in the edit dialog** (Task 9; tests `EditNamesModelTest.keeps_an_unchanged_legacy_name` and `EditNamesDialog.test.tsx > saves the English name beside a mixed-script Hebrew name`). Take a backfilled `Moshe כהן` in `name_he`. Saving a new English name must not be refused for the untouched Hebrew field, and the server must accept it too (`member-names.test.ts > unchanged_field_skips_the_letter_rule`).
2. **A trainer editing names** (Task 4 `names.test.ts > trainer_edits_only_own_trainee` and Task 7 `member-names.test.ts > trainer_gets_not_found_for_other_members`). `set_member_names` must refuse with NOT_FOUND for a member the trainer cannot see, without widening `customers_update`.
3. **Search and cursor by shown name** (Task 5, `members-list-names.test.ts > english_viewer_pages_by_english_name` and `> search_matches_either_name`). Pages must neither skip nor repeat rows when some members have only one name.
4. **The couples joined name and the English overlay** (Task 6, `notice-names.test.ts > couple_names_follow_reader_language`, and Task 3 `messages.test.ts > en_names_overlay_only_for_en`). ' & ' joins two pairs, and an old row with no `en_names` renders as before.
5. **Viewer language reaches every read** (Task 5, `me.test.ts > member_display_name_in_viewer_language` and the guard `name-reads.test.ts`). The guard must flag any new direct read of the `display_name` column.

### Task 1: The name rule, the vectors, and the Kotlin port

**Files:**
- New:
  - `packages/api-contract/src/names.ts`
  - `packages/api-contract/test/names.test.ts`
  - `packages/client-core/src/names.ts`
  - `packages/client-core/test/names.test.ts`
  - `packages/client-core/test/name-vectors.json`
  - `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/PersonNames.kt`
  - `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/PersonNamesTest.kt`
- Modified:
  - `packages/api-contract/src/index.ts`
  - `packages/client-core/src/index.ts`
  - the client-core package `exports` map, if it lists subpaths

**Interfaces:**
- api-contract:
  - `export const NAME_MAX = 120`
  - `export function isHebrewName(s: string): boolean`
  - `export function isEnglishName(s: string): boolean`
  - `export function placeName(s: string): { name_he: string | null; name_en: string | null }`, which places a trimmed name by its letters
  - `export function nameIn(he: string | null | undefined, en: string | null | undefined, lang: 'he' | 'en'): string`
- client-core:
  - `export type NameField = 'names.heLetters' | 'names.enLetters' | null`
  - `export type NameCheck = { name_he: string | null; name_en: string | null; heError: NameField; enError: NameField; missing: boolean; ok: boolean }`
  - `export function checkNames(input: { he: string; en: string }, stored?: { he: string | null; en: string | null }): NameCheck`
  - `export const shownName = nameIn` (re-export)
- Kotlin, in `ui/PersonNames.kt`:
  - `data class NameCheck(val nameHe: String?, val nameEn: String?, val heError: String?, val enError: String?, val missing: Boolean) { val ok: Boolean }`
  - `fun checkNames(he: String, en: String, storedHe: String? = null, storedEn: String? = null): NameCheck`
  - `fun shownName(he: String?, en: String?, lang: Lang): String`
  - The error strings are the `K.NAMES_*` key values (see Task 2). Until Task 2 lands, use the literal key strings `"names.heLetters"` and `"names.enLetters"`.

**Steps:**
- [ ] Write `name-vectors.json`. Each entry is `{he, en, storedHe?, storedEn?, expected: {name_he, name_en, heError, enError, missing}, why}`, with at least 16 cases:
  - Hebrew only; English only; both
  - whitespace-only becomes empty
  - Latin inside the Hebrew field fails; Hebrew inside the English field fails
  - digits only fails in both fields
  - geresh and apostrophe pass; hyphen and space pass
  - 121 characters is cut by the field (form side), and 120 passes
  - both fields empty gives `missing`
  - an unchanged stored mixed `Moshe כהן` in the Hebrew field passes
  - a changed mixed name fails
  - leading and trailing spaces are trimmed
- [ ] Write the failing tests:
  - `client-core/test/names.test.ts`, which uses `it.each(VECTORS)` like `phone.test.ts` and checks `has_the_shared_cases`, with at least 16
  - `api-contract/test/names.test.ts`: `isHebrewName`, `isEnglishName`, `placeName('דנה Levi')` goes to Hebrew, `placeName('1234')` goes to English, `nameIn` falls back
  - `PersonNamesTest.kt`, which walks parent directories to the json as `PhoneFormatTest.kt` does
- [ ] Run to fail:
  - `npx -y pnpm@12.4.1 --filter @omni/client-core test -- names`
  - `--filter @omni/api-contract test -- names`
  - `bash scripts/android-gate.sh`, which fails on the unresolved `checkNames`
- [ ] Implement the signatures above. The client-core `checkNames` trims, applies the letter predicate only when the trimmed value differs from the stored one, and sets `missing` when both are empty.
- [ ] Run to pass with the same three commands, then `npx -y pnpm@12.4.1 typecheck`.
- [ ] Commit: `feat(names): one Hebrew/English name rule with shared vectors (L16)`

### Task 2: Copy and the NAME_INVALID error code

**Files:**
- `packages/strings/src/catalog.he.ts`
- `packages/strings/src/catalog.en.ts`
- `packages/strings/src/errors.ts`
- `packages/booking-domain/src/errors.ts`
- generated `apps/android/.../strings/Generated.kt`
- the existing parity and error-code tests; Grep `CLIENT_NUMBER_INVALID` under `packages/*/test`

**Interfaces:** New keys, with identical placeholders in both catalogs:

| Key | Hebrew | English |
|---|---|---|
| `names.he` | שם מלא בעברית | Full name in Hebrew |
| `names.en` | שם מלא באנגלית | Full name in English |
| `names.hint` | צריך למלא לפחות אחד מהשניים. | Fill in at least one of the two. |
| `names.oneRequired` | צריך למלא שם בעברית או באנגלית. | Enter a name in Hebrew or in English. |
| `names.heLetters` | השם בעברית צריך להיות באותיות עבריות. | The Hebrew name must be in Hebrew letters. |
| `names.enLetters` | השם באנגלית צריך להיות באותיות לועזיות. | The English name must be in English letters. |
| `names.edit` (button) | עריכת השם | Edit name |
| `names.editTitle` | עריכת השם של {name} | Edit the name of {name} |
| `names.confirm` | השם יישמר כך: {he} / {en}. | The name will be saved as: {he} / {en}. |
| `names.none` | (ללא) | (none) |
| `feedback.names` | השם עודכן | Name updated |

- Error `NAME_INVALID`: Hebrew `השם לא תקין.`, English `The name is not valid.` Use plain strings with no `g(...)`, because the text has no instruction verb. Its HTTP status is 400.
- If the catalog has permission labels (Grep `members.edit_client_number` in `packages/strings`), add `members.edit_names` with Hebrew `עריכת שם מנוי` and English `Edit member names`.

**Steps:**
- [ ] Failing test: add `NAME_INVALID` to the booking-domain error-code test (expect status 400), and add `names.oneRequired` to whichever strings test lists required keys, if there is one. Otherwise the parity test is enough after the keys land in one catalog first.
- [ ] Run to fail with `npx -y pnpm@12.4.1 --filter @omni/strings test` and `--filter @omni/booking-domain test`.
- [ ] Add the keys to both catalogs, the error to both halves of `errors.ts`, and the status to booking-domain. Run `npx -y pnpm@12.4.1 strings:kotlin`.
- [ ] Switch `PersonNames.kt` to the `K.NAMES_HE_LETTERS` and `K.NAMES_EN_LETTERS` values.
- [ ] Run to pass: both package tests, `typecheck`, and `bash scripts/android-gate.sh`.
- [ ] Commit: `feat(strings): copy for names in Hebrew and English, NAME_INVALID (L16)`

### Task 3: Render names in the reader's language

**Files:**
- `packages/booking-domain/src/messages.ts`
- `packages/booking-domain/test/messages.test.ts`

**Interfaces:**
- `export type NameArgKey`: a union of the twelve `*_name` keys in `TemplateArgs`
- `TemplateArgs` gains `en_names?: Partial<Record<NameArgKey, string>>`
- `export type SpokenName = { he: string; en: string }`
- `export function joinNames(a: SpokenName, b: SpokenName): SpokenName`, which joins with ' & '
- `export function nameArgs(names: Partial<Record<NameArgKey, SpokenName>>): Pick<TemplateArgs, NameArgKey | 'en_names'>`, which stores `he` and puts `en` in `en_names` only where it differs
- `render(key, args, locale, subjectForm)` keeps its signature. When `locale.language === 'en'`, it overlays `args.en_names` before `checkArg`.

**Steps:**
- [ ] Failing tests:
  - `en_names_overlay_only_for_en`
  - `old_args_without_en_names_render_as_before`
  - `nameArgs_omits_equal_values`
  - `joinNames_joins_each_language`
  - `unknown_en_names_key_is_ignored`
- [ ] Run to fail with `npx -y pnpm@12.4.1 --filter @omni/booking-domain test -- messages`.
- [ ] Implement. `checkArg` must accept `en_names` as an object whose values are strings.
- [ ] Run to pass, then `typecheck` and `--filter @omni/api test -- inbox push` (render callers).
- [ ] Commit: `feat(messages): person names follow the reader's language (L16)`

### Task 4: Migration, the permission, and DB tests (the shared DB changes from here)

**Files:**
- `supabase/migrations/20261117000100_names_two_languages.sql`
- `packages/booking-domain/src/roles.ts` and `packages/booking-domain/test/roles.test.ts`
- New: `tests/integration/db/names.test.ts`
- `tests/integration/db/roles-permissions.test.ts`, which must still be green
- `tests/integration/db/rls.test.ts`, if it lists permissions

**Interfaces (DDL, in this order):**

1. Columns:
   - `ALTER TABLE app.customers ADD COLUMN name_he text, ADD COLUMN name_en text;`
   - The same for `app.staff_members` and for `app.import_rows`. All are nullable; import rows get the per-field check only.
2. Backfill, for each of customers and staff_members:
   - Disable the table's touch-version trigger, `customers_touch_version` and its staff twin (Grep `touch_version` in `20261019000300`), so that no versions bump.
   - Run: `UPDATE app.customers SET name_he = CASE WHEN display_name ~ '[\u05D0-\u05EA]' THEN btrim(left(btrim(display_name),120)) END, name_en = CASE WHEN display_name !~ '[\u05D0-\u05EA]' THEN btrim(left(btrim(display_name),120)) END;`
   - Re-enable the trigger.
   - Names with no letters (digits, punctuation) go to `name_en`, as the rule says, and stay readable there. The letter rule is not a DB constraint, so they stay valid.
3. Constraints, for each table:
   - `<t>_name_he_shape CHECK (name_he IS NULL OR (name_he = btrim(name_he) AND name_he <> '' AND char_length(name_he) <= 120))`
   - `<t>_name_en_shape`, the same for `name_en`
   - `<t>_name_present CHECK (name_he IS NOT NULL OR name_en IS NOT NULL)`
   - The existing `*_display_name_nonblank` checks stay.
4. `app.person_names_sync()` RETURNS trigger, plpgsql, `SET search_path = ''`:
   - On INSERT with both names null, it places `btrim(NEW.display_name)` by letters.
   - It then always sets `NEW.display_name := coalesce(NEW.name_he, NEW.name_en)`.
   - Triggers: `customers_names_sync` and `staff_members_names_sync`, `BEFORE INSERT OR UPDATE ... FOR EACH ROW`.
   - A direct `display_name`-only UPDATE is therefore overwritten. No current code does one.
5. `app.name_in(p_he text, p_en text, p_lang text) RETURNS text`: LANGUAGE sql, IMMUTABLE, PARALLEL SAFE.
6. `app.shown_name(p_he text, p_en text) RETURNS text`: LANGUAGE sql, STABLE, `= app.name_in(p_he, p_en, current_setting('app.viewer_lang', true))`.
   - An unset or empty setting means Hebrew first, which equals today's `display_name`.
   - REVOKE ALL FROM PUBLIC. GRANT EXECUTE on both to `app_api`, and on `name_in` to `app_worker`.
7. `app.set_member_names(p_member_id uuid, p_expected_version bigint, p_name_he text, p_name_en text) RETURNS bigint`: SECURITY DEFINER, `search_path = ''`.
   - It raises `STAFF_GRANT_REQUIRED` unless the session is OK and `app.actor_can('members.edit_names')`.
   - It raises `NOT_FOUND` unless the member is in `app.ctx_org()` and `app.ctx_branch()` and the actor sees it, using the same predicate as `customers_select`. That predicate includes `app.actor_trains_member` for trainers.
   - It locks `member_records` and then `customers`, and raises `VERSION_CONFLICT` on a version mismatch.
   - Unchanged values make it a no-op that returns the current version. Otherwise it updates both names and touches `member_records.updated_at`.
   - It returns the new member version. GRANT EXECUTE TO `app_api` only.
8. Worker grants:
   - `GRANT SELECT (name_he, name_en) ON app.customers TO app_worker;`
   - the same on `app.staff_members`
9. `INSERT INTO app.role_permissions (role, permission) SELECT r, 'members.edit_names' FROM unnest(ARRAY[<every STAFF_ROLES value>]) r ON CONFLICT (role, permission) DO NOTHING;`. Take the role list from `STAFF_ROLES` in roles.ts.
10. Recreate each viewer-facing name read with `app.shown_name(x.name_he, x.name_en)`, in the select list and in ORDER BY. Every one keeps its signature, so use CREATE OR REPLACE and re-issue the same REVOKE/GRANT:

    | Function | Current definition |
    |---|---|
    | `app.me_branches()` (lines 50 and 89) | `20261116000300_me_member_name.sql` |
    | `app.branch_team()` (select and ORDER BY) | `20261025000300_media_cards_branch_info.sql:669` |
    | `app.member_provider_directory()` (select and ORDER BY) | `20261019002600_booking_helpers.sql:67` |
    | `app.member_partner()` | `20261025000100_couples.sql:224` |
    | `app.member_partner_names(uuid[])` | `20261025000100_couples.sql:731` |
    | `app.desk_requests_open()` (`c.`, `s.` and the lateral `sm.display_name`) | `20261108000800_desk_reference.sql:272` |

    Before copying, Grep `FUNCTION app.<name>` across the migrations to confirm that each listed file is still the latest definition. Not recreated: `app.import_staff_directory()` (an operator tool, not shown to viewers).

`roles.ts`: add `'members.edit_names'` to `GRANTS` for the same roles as `members.register`, in the same commit as the migration.

**Steps:**
- [ ] Failing DB tests in `names.test.ts`:
  - `backfill_places_by_letters` (seed through the trigger-less path: insert old-style, then call the backfill expression)
  - `insert_with_display_name_only_places_it`
  - `display_name_follows_names_on_update`
  - `rejects_neither_name`
  - `rejects_untrimmed_and_121_chars`
  - `shown_name_hebrew_first_when_unset`
  - `shown_name_english_when_viewer_lang_en`
  - `set_member_names_bumps_member_version`
  - `set_member_names_version_conflict`
  - `trainer_edits_only_own_trainee`
  - `member_cannot_call_set_member_names`
  - `worker_reads_names_and_name_in`
  - `me_branches_member_name_in_viewer_lang`
  - `branch_team_sorted_by_shown_name`

  Also add the `roles.test.ts` expectation for `members.edit_names`.
- [ ] Run to fail: check `npx supabase status`, run `npx supabase migration up` (it applies nothing yet), then `npx -y pnpm@12.4.1 test:db -- names roles-permissions`.
- [ ] Write the migration and the roles.ts change. Apply with `npx supabase migration up`, not `db reset`.
- [ ] Run to pass:
  - `test:db` in full; the 24 fixture files that insert `display_name` must stay green
  - `--filter @omni/booking-domain test`
  - `test:api`, against the old API code on the new schema
- [ ] Commit: `feat(db): names in Hebrew and English with a viewer-language reader (L16)`

### Task 5: The API reads names in the viewer's language

**Files:**
- `apps/api/src/auth/session.ts`, `auth/actor.ts`, `db/client.ts`
- Every SQL read of the column:
  - `booking/project.ts`, `booking/load.ts`
  - `cards/load.ts` (the branch_team results already arrive shown, so only the ORDER BY changes)
  - `credit-requests/list.ts`, `couples/link.ts`, `standing/series.ts`
  - `members/assignments.ts`, `members/consultants.ts`, `members/project.ts`
  - `staff/admin.ts` (`loadRows`)
  - `routes/booking-read.ts`, `routes/desk-verification.ts`, `routes/members.ts` (list, search, cursor), `routes/tours.ts`
  - `sales/history.ts`, `tours/load.ts` (staff names only)
- New: `apps/api/test/name-reads.test.ts`, `apps/api/test/members-list-names.test.ts`
- `apps/api/test/me.test.ts`

**Interfaces:**
- `SessionInfo` gains `language: 'he' | 'en'`, read as `a.preferred_language` in the existing `resolveSession` fence join, with no extra query.
- `ActorContext` gains `viewerLang?: 'he' | 'en'`. `actingRoleMiddleware` copies it from the session.
- `withActor` adds `set_config('app.viewer_lang', ${actor.viewerLang ?? 'he'}, true)` to its one `select set_config(...)`. `withAccount` does the same when its caller passes a language.
- A read is written `app.shown_name(c.name_he, c.name_en) as display_name`. The member list:
  - matches either name: `position(lower(term) in lower(coalesce(c.name_he,''))) > 0 or ... c.name_en ...`
  - orders and pages on `(app.shown_name(c.name_he, c.name_en), m.id)`
- `members/project.ts` `MEMBER_COLUMNS` also selects `c.name_he` and `c.name_en`, which are needed by Task 7. Read rows carry them but do not send them yet.

**Guard test** (`name-reads.test.ts`, the `role-literals.test.ts` pattern):
- It scans every `.ts` file under `apps/api/src` and skips comment lines.
- For each `sql` template, it collects the aliases bound to `app.customers` or `app.staff_members` (`/app\.(customers|staff_members)\s+(?:as\s+)?(\w+)/`).
- It flags `alias.display_name` for those aliases. It also flags a bare `display_name` in a template that names one of those tables with no alias.
- It skips templates whose first keyword is `insert`.
- Results of functions such as `branch_team` and `member_provider_directory` are not bound to those tables, so they are not flagged.
- The exact allowlist is `EXEMPT_FILES = ['local-seed/notices.ts', 'local-seed/write.ts']` (synthetic seed).
- `PENDING_TASK_6 = ['worker/handlers.ts', 'worker/recipients.ts']` is emptied, and the constant removed, in Task 6.
- `expect(hits).toEqual([])`.

**Steps:**
- [ ] Failing tests:
  - `name-reads.test.ts`, which lists the current hits
  - `members-list-names.test.ts`:
    - `english_viewer_sees_english_name`
    - `falls_back_to_hebrew_when_no_english`
    - `search_matches_either_name`
    - `english_viewer_pages_by_english_name`, with a page size of 2 over 5 mixed members, no skips and no repeats
  - `me.test.ts > member_display_name_in_viewer_language`
  - one booking read test: `provider_name_in_viewer_language`
- [ ] Run to fail with `npx -y pnpm@12.4.1 test:api -- name-reads members-list-names me`.
- [ ] Implement the reads, file by file, until the guard shows only the worker files.
- [ ] Run to pass: `test:api` in full, then `typecheck`.
- [ ] Commit: `feat(api): names in the viewer's language on every read (L16)`

### Task 6: Notices and push carry both names

**Files:**
- `apps/api/src/worker/recipients.ts`, `apps/api/src/worker/handlers.ts`
- `apps/api/src/local-seed/notices.ts`, optional; keep it rendering
- New: `apps/api/test/notice-names.test.ts`
- `apps/api/test/name-reads.test.ts`, to remove `PENDING_TASK_6`

**Interfaces:**
- `Recipient.displayName: string` becomes `name: SpokenName`. It is read as `app.name_in(x.name_he, x.name_en, 'he')` and `app.name_in(..., 'en')`, which is the worker's use of `name_in`.
- `staffName(tx, staffId): Promise<SpokenName>`
- `subjectNames(...)`: `Promise<SpokenName>` via `joinNames`
- `put()` and the reminder `give(to, counterpart: SpokenName)` build args with `nameArgs({...})`.
- The `notification_inbox.template_args` JSON gains `en_names`. The inbox (`routes/inbox.ts`) and push (`worker/push.ts`) are unchanged, because `render` overlays the names.

**Steps:**
- [ ] Failing tests:
  - `english_recipient_reads_english_provider_name`
  - `hebrew_recipient_reads_hebrew_name`
  - `falls_back_when_one_language_missing`
  - `couple_names_follow_reader_language`
  - `reader_language_switch_changes_inbox_names`
  - `push_title_uses_recipient_language`
- [ ] Run to fail with `npx -y pnpm@12.4.1 test:api -- notice-names worker`.
- [ ] Implement, then empty the pending list.
- [ ] Run to pass: `test:api` and `typecheck`.
- [ ] Commit: `feat(worker): notices name people in the reader's language (L16)`

### Task 7: Contract, writes, and the two names routes, plus generation

**Files:**
- `packages/api-contract/src/members.ts`, `packages/api-contract/src/staff.ts`
- `manifest.ts`: add two route entries beside `updateClientNumber` and `changeStaffRoles`, found by Grep only
- `packages/api-contract/test/openapi.test.ts`
- `packages/api-client/src/client.ts`
- `apps/api/src/routes/members.ts`, `apps/api/src/members/register.ts`
- New: `apps/api/src/members/names.ts`
- `apps/api/src/routes/staff-admin.ts`, `apps/api/src/staff/admin.ts`
- `apps/api/src/members/project.ts`
- New tests: `apps/api/test/member-names.test.ts`, `apps/api/test/staff-names.test.ts`
- `apps/api/test/register*.test.ts`
- Generated: `openapi.json`, `apps/android/.../api/model/*`
- `apps/android/.../api/Endpoints.kt`
- `apps/desktop/src/renderer/members/api.ts`, `apps/desktop/src/renderer/staff/api.ts`

**Interfaces:**
- Field schema: `const PersonName = z.string().trim().min(1).max(NAME_MAX)`.
- `RegisterMemberBody` and `CreateStaffBody`:
  - `display_name` becomes `.optional()`.
  - Add `name_he: PersonName.optional()` and `name_en: PersonName.optional()`, **appended after the existing fields** so that the positional Kotlin calls still compile.
- `Member` and `StaffRow` gain `name_he` and `name_en`, declared like `client_number` (`z.string().optional()`). The generated Kotlin then gets `String? = null`, so existing fixtures compile.
- `UpdateMemberNamesBody = { name_he: z.string().nullable(), name_en: z.string().nullable(), expected_member_version }`, with the same shape as `UpdateClientNumberBody`. Null clears a field.
- `UpdateStaffNamesBody = { name_he, name_en, expected_version }`.
- Routes:
  - `updateMemberNames`: `PATCH ${B}/members/{id}/names` returns 200 `Member`. It runs `requirePermission(role, 'members.edit_names')` and `runIdempotent(c, 'member.names', {member_id: id, ...body}, ...)`.
  - `updateStaffNames`: `PATCH ${B}/staff/{id}/names` returns 200 `StaffRow`. It runs `requirePermission(role, 'staff.admin')` and `runIdempotent(c, 'staff.names', {staff_id: id, ...body}, ...)`.
- Hand check: `export function namesOrProblem(body: {display_name?: string; name_he?: string|null; name_en?: string|null}, stored?: {name_he: string|null; name_en: string|null}): {name_he: string|null; name_en: string|null} | 'NAME_INVALID'`, in `members/names.ts`, shared with staff. The register and add-staff routes run it after PHONE_INVALID and before CLIENT_NUMBER_INVALID.
- `updateMemberNames(tx, actor, memberId, body, operationId, today): Promise<Member>`: `whoIs(..., 'members.edit_names')`, then `loadMemberView` (for stored names), then `namesOrProblem`, then `app.set_member_names`. Unless it was a no-op, it calls `audit({action: 'member.names', before, after, reason: null})` and returns `loadMemberView`. Widen the `audit` reason type to `string | null`.
- `updateStaffNames(tx, actor, staffId, body, operationId): Promise<StaffRow>`: `lockStaff`, `assertReach(tx, staffId, true)`, the version check, the update, then the staff audit `staff.names`.
- `registerMember` and `createStaff` insert `name_he` and `name_en`; the trigger fills `display_name`. `projectMember` builds `display_name` with `nameIn(..., actor.viewerLang)`. The existing-phone path of `createStaff` keeps the stored names.
- Kotlin:
  - `suspend fun ApiClient.updateMemberNames(branchId: String, role: String, memberId: String, body: UpdateMemberNamesBody, m: Mutation): Member`
  - `suspend fun ApiClient.updateStaffNames(branchId: String, role: String, staffId: String, body: UpdateStaffNamesBody, m: Mutation): StaffRow`
- Desktop: `export const updateMemberNames = (...a: Args<'updateMemberNames'>) => ...` and `updateStaffNames`.

**Steps:**
- [ ] Failing tests:
  - `openapi.test.ts` rows `['updateMemberNames','patch',`${B}/members/{id}/names`,'200']` and the staff row
  - `member-names.test.ts`:
    - `manager_sets_english_name`
    - `clears_one_name_keeps_other`
    - `rejects_clearing_both` (NAME_INVALID)
    - `latin_in_hebrew_field_is_name_invalid`
    - `unchanged_field_skips_the_letter_rule`
    - `version_conflict`
    - `same_values_no_audit`
    - `writes_audit`
    - `idempotent_replay`
    - `trainer_gets_not_found_for_other_members`
    - `member_role_forbidden`
  - `staff-names.test.ts`:
    - `manager_renames_trainer`
    - `cannot_rename_higher_rank` (ROLE_GRANT_FORBIDDEN)
    - `version_conflict`
    - `own_row_allowed`
  - register and add-staff:
    - `accepts_two_names`
    - `legacy_display_name_placed`
    - `missing_both_is_name_invalid`
  - `MemberEndpointsTest.kt > updateMemberNames_patches_names_path`
- [ ] Run to fail with `npx -y pnpm@12.4.1 --filter @omni/api-contract test` and `test:api -- member-names staff-names register`.
- [ ] Implement. Then regenerate with `openapi:generate`, `openapi:kotlin` and `openapi:check`, and add the endpoints and api-client methods.
- [ ] Run to pass: `test:api`, `typecheck`, `--filter @omni/desktop test`, and `bash scripts/android-gate.sh`. The apps still send `display_name`, which proves the legacy field works.
- [ ] Commit: `feat(api): set and edit names in Hebrew and English (L16)`

### Task 8: Two name fields in registration and add-staff (Android and Windows)

Load `frontend-design` first.

**Files:**
- Android:
  - `members/RegisterMemberModel.kt` and its screen, `staff/StaffWindowModel.kt`, `staff/StaffViews.kt`
  - `account/AccountViewModel.kt`: after a language change, signal the list reloads (`MemberChanges.changed` and the staff list reload)
  - tests: `RegisterMemberModelTest`, `StaffWindowModelTest`, `MemberPageScreenTest`
- Windows:
  - `members/RegisterMemberDialog.tsx`, `staff/StaffWindow.tsx`
  - `account/AccountPage.tsx`, which calls `queryClient.invalidateQueries()` after a successful language patch
  - tests under `apps/desktop/test/renderer/members/` and `/staff/`

**Interfaces:**
- Android:
  - `RegisterMemberState` and the staff state replace `name` and `nameError` with `nameHe`, `nameEn`, `heError: String?`, `enError: String?` and `namesMissing: Boolean`.
  - Setters `setNameHe` and `setNameEn` cut to `NAME_MAX`. `next()` runs `checkNames`.
  - The bodies use named arguments: `RegisterMemberBody(name_he = ..., name_en = ..., phone_e164 = ..., client_number = ..., form_of_address = ...)` and the same for `CreateStaffBody`. `display_name` is not sent.
  - Tags: `register-name-he`, `register-name-en`, `staff-name-he`, `staff-name-en`, `names-missing`.
- Windows:
  - two `TextField`s labelled `t('names.he')` and `t('names.en')`, with `dir="rtl"` and `dir="ltr"`
  - `names.hint` under them
  - field errors from `checkNames` shown as text, plus `names.oneRequired`
  - the body sends `name_he` and `name_en`
- Both confirmations show `shownName(nameHe, nameEn, lang)` in `memberAdmin.confirmRegister` and `staff.confirmAdd`. `names.confirm` shows both names, with `names.none` for an empty one.

**Steps:**
- [ ] Failing tests:
  - Android:
    - `RegisterMemberModelTest.english_only_name_registers`
    - `.both_empty_shows_one_required`
    - `.latin_in_hebrew_field_errors`
    - `.confirm_uses_viewer_language`
    - `StaffWindowModelTest.add_sends_two_names`
  - Windows:
    - `RegisterMemberDialog.test.tsx > sends name_he and name_en`
    - `> shows the Hebrew-letters error`
    - `StaffWindow.test.tsx > add sends both names`
    - `AccountPage.test.tsx > a language change refetches lists`
- [ ] Run to fail with `bash scripts/android-gate.sh` and `npx -y pnpm@12.4.1 --filter @omni/desktop test`.
- [ ] Implement both apps.
- [ ] Run to pass: both commands plus `typecheck`.
- [ ] Commit: `feat(apps): register members and staff with names in two languages (L16)`

### Task 9: Edit names on the member page and the staff row (Android and Windows)

**Files:**
- Android:
  - new `members/EditNamesModel.kt` and `members/EditNamesDialog.kt`
  - `members/MemberGates.kt`, `staff/StaffRules.kt`, `staff/StaffViews.kt`, `staff/StaffListModel.kt`
  - the member page screen
  - tests: `EditNamesModelTest`, `MemberGatesTest`, `StaffRulesTest`, test-side `RolePowers.kt`, `MemberPageScreenTest`
- Windows:
  - new `members/EditNamesDialog.tsx`
  - `members/MemberDialogs.tsx`, `members/MemberPane.tsx`, `staff/StaffPage.tsx`, `staff/StaffWindow.tsx` (new mode `'names'`)
  - `packages/client-core/src/staff.ts`, with `editsNames: has('members.edit_names')` and its test
  - `apps/desktop/test/renderer/members/staffGates.test.tsx`

**Interfaces:**
- Android:
  - `class EditNamesModel(api, acting, subject: NamesSubject, onDone)`
  - `sealed interface NamesSubject { data class Member(val member: dev.omni.pilot.api.model.Member) ; data class Staff(val row: StaffRow) }`
  - It follows `ClientNumberModel`: ConfirmedWrite, `reloadAndAnnounce`, `MemberChanges.changed`, `Feedback.show(K.FEEDBACK_NAMES)`, `expected_member_version = current.version` or `expected_version = row.version`, and `checkNames(he, en, storedHe, storedEn)`.
  - `MemberGates.canEditNames = staff.editsNames`. It is false on the member's own record (via `ownMemberId`) and for member actors.
  - `StaffPowers.editsNames`. Staff rows show `names.edit` where `canChange`, that is `staff.admin` and not outranked.
- Windows:
  - `EditNamesDialog({ subject: { kind: 'member'; member: Member } | { kind: 'staff'; row: StaffRow }, onDone })`
  - It is gated like the client-number dialog. On the staff row, `names.edit` sits beside `staff.changeRoles`.
- The title in both apps is `names.editTitle`, with `{name}` as the shown name.

**Steps:**
- [ ] Failing tests:
  - `EditNamesModelTest`:
    - `prefills_both_fields`
    - `keeps_an_unchanged_legacy_name`
    - `sends_null_for_a_cleared_field`
    - `version_conflict_reloads`
    - `name_invalid_shows_error`
  - `MemberGatesTest.member_never_edits_names` and `.trainer_edits_trainee_names`
  - `StaffRulesTest.edits_names_follows_staff_admin`
  - `EditNamesDialog.test.tsx`:
    - `saves the English name beside a mixed-script Hebrew name`
    - `hides for a member`
    - `staff row edit sends expected_version`
  - `client-core staff.test.ts > editsNames`
- [ ] Run to fail with `bash scripts/android-gate.sh` and `npx -y pnpm@12.4.1 --filter @omni/desktop test`.
- [ ] Implement.
- [ ] Run to pass: both commands, `--filter @omni/client-core test` and `typecheck`.
- [ ] Commit: `feat(apps): edit a person's names from the member page and the staff list (L16)`

### Task 10: Member import template v2

**Files:**
- `packages/member-import/src/template-v1.ts` (keeps the v1 columns) and new `template-v2.ts`
- `reader.ts`, `normalise.ts`, `validate.ts`, `staging.ts`, `apply.ts`, `digest.ts`, `report-text.ts`
- the template writer, which now writes v2
- tests under `packages/member-import/test/`

**Interfaces:**
- `template-v2.ts`:
  - `export const TEMPLATE_VERSION = 2`
  - `export const MEMBER_COLUMNS_V2`, which replaces `full_name` with `{ key: 'name_he', label: 'שם מלא בעברית', kind: 'text' }` and `{ key: 'name_en', label: 'שם מלא באנגלית', kind: 'text' }`
- `reader.ts`:
  - `export const READABLE_VERSIONS = [1, 2] as const`
  - `checkVersion` accepts either, and `mapColumns(version)` stays strict for that version's set
  - any other version still gives `template_version`
- `normalise.ts`: `personNames(cells, version): { name_he; name_en } | issue`. v1 runs `placeName(full_name)`. v2 applies the field rule (D443) with no stored names.
- `staging.ts` writes `import_rows.name_he` and `name_en`, plus `display_name = nameIn(he, en, 'he')`, so the NOT VALID state check is untouched.
- `apply.ts` inserts the two names.
- `digest.ts` hashes both names. No batch has ever run (STATUS), so a digest change breaks nothing.

**Steps:**
- [ ] Failing tests:
  - `reader.test.ts > accepts_v1_and_v2`, `> rejects_v3`
  - `validate.test.ts > v2_english_only_row`, `> v2_latin_in_hebrew_column_issue`, `> v1_full_name_placed_by_letters`
  - the apply DB test `> inserts_both_names`
- [ ] Run to fail with `npx -y pnpm@12.4.1 --filter @omni/member-import test`. The `paths.test.ts` nested-worktree failure is known and not caused by this change.
- [ ] Implement.
- [ ] Run to pass with the same command plus `test:db -- import`.
- [ ] Commit: `feat(import): template v2 with Hebrew and English names, v1 still read (L16)`

### Task 11: Docs

**Files:**
- `docs/DECISIONS.md` (rows D441 to D444 from "Decisions to record", in numeric order, each with its source; D444 becomes the CRLF last row; the implementation notes go under "Implementation notes (not new rules)")
- `docs/superpowers/plans/2026-11-11-android-change-list.md` (the L16 row: done, with a pointer to this plan; note the overlap with L27)
- `docs/STATUS.md` (one line)
- `docs/PERMISSIONS.md` (`members.edit_names` and its roles; names edit under `staff.admin`)
- `docs/API.md` (the two PATCH routes, the new body fields, `NAME_INVALID`, and wire `display_name` being in the viewer's language)
- `docs/DATABASE.md` (the columns, the trigger, `name_in`, `shown_name`, `set_member_names`, `app.viewer_lang`)
- `docs/WORKLOG.md` (append in the handoff format)
- `FILE_MANIFEST.json`

**Steps:**
- [ ] Write a byte-preserving Python patch script with the Write tool and run it.
- [ ] `git add` the docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.
- [ ] Check: `npx -y pnpm@12.4.1 test -- docs`, or whatever test guards the manifest and DECISIONS order.
- [ ] Commit: `docs: names in Hebrew and English (L16)`

### Task 12: Full check

- [ ] The reset below wipes the emulator's sign-in data and `bash scripts/android-device.sh` must be re-run afterwards: do it only with the user's go-ahead. Without it, run the same suites on the migrated database and say so in the handoff.
- [ ] `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Known setup-only failures: `sign-in-real.test.ts` without the secret key, and the member-import `paths.test.ts` in a nested worktree.
- [ ] `bash scripts/android-gate.sh`; `npx -y pnpm@12.4.1 --filter @omni/desktop test`; `npx -y pnpm@12.4.1 openapi:check`.
- [ ] Hand check on the emulator and in the signed-in Windows app:
  1. Register an English-only member as the manager.
  2. Switch the account language and see the lists switch.
  3. Edit a legacy mixed name.
  4. As a trainer, edit a trainee's name.
  5. Read a booking notice in each language.
- [ ] Commit any fixes. Commit message: `chore: L16 full check`.

## Design notes

Why the design differs from the first sketch given to the planner.

1. **`display_name` is not a generated column.**
   - About 48 fixture inserts across 24 test files write `display_name`. So do `branch-setup` (`demo.ts`, `setup.ts`), `member-import/apply.ts`, the local seed, and the installed apps through the running API.
   - The shared local DB serves every worktree and the emulator, and a deploy can run old API code against the new schema.
   - A generated column would reject every one of those writes.
   - A trigger-maintained column gives the same `coalesce(name_he, name_en)` value, keeps Task 4 backward compatible, and lets the fixtures be migrated over time (a later clean-up).
2. **The DB does not enforce the letter rule.** Backfilled mixed-script or digit-only names must survive, so the DB checks only trim, length and at-least-one. The letter rule lives in Zod, the API hand check and both apps. An unchanged stored value is exempt, so a legacy name never blocks editing the other field.
3. **Member name edits go through `app.set_member_names`.**
   - `customers_update` excludes trainers.
   - The version lock needs UPDATE rights on `member_records`, and `SELECT ... FOR UPDATE` must pass the UPDATE policy, which trainers do not have.
   - Widening both policies would let a trainer change any customer column at the DB level, against D157.
   - A definer function grants exactly this write and nothing more.
4. **The bodies keep an optional legacy `display_name` (implementation note).** Without it, Task 7 would break every installed app's registration until both apps update, and the repo would not stay green between Tasks 7 and 8.
5. **The worker stores both orderings instead of one language.** `put()` resolves the recipient, but rendering already happens at read and send time in the reader's current language. A write-time pick would freeze the old language in the inbox after a language switch. The `en_names` sidecar costs one optional JSON field, and old rows render unchanged.
6. **The guard test lands in Task 5 with a list of worker files that Task 6 empties.** The worker changes are big enough to be their own testable task.
7. **`import_rows` gets its columns in the Task 4 migration, not in Task 10.** This keeps a single schema change point for the shared DB.

## Rulings for the user to overrule

1. **Other scripts.** A name written only in Arabic or Russian letters is refused in both fields (D443); staff type it in Hebrew or in English. Loosening this later is a change to the one field rule.
2. **Trainers.** Following the user's chosen option (whoever can register a member), a trainer may edit the names of their own trainees.
3. **Import file.** Version 1 files stay readable; a version 1 file carries one name per member.
4. **Later clean-up.** Once both installed apps send the two names, a follow-up removes the legacy `display_name` from the request bodies and moves the test fixtures to `name_he` and `name_en`.
5. **Sort order across scripts.** A viewer in English sees members who have only a Hebrew name after the Latin names (the default collation).
