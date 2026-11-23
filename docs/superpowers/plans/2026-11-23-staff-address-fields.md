# Staff home address as four fields (D507, with the address part of D505) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A staff member's home address becomes four fields (country fixed to Israel, city picked from a list, street, house number), optional and clearable, in the database, the API and both apps.

**Architecture:** One new migration adds a read-only `app.localities` table seeded from the government's list, four columns on `app.staff_members` in place of `home_address`, and new signatures for the two definer functions that write the address; the tree rule (a field needs every field above it) lives in those functions and in the contact guard trigger, because rows saved before this change hold a street without a city. The contract carries the address as an object; the rules that both apps need (street, house number, the tree, the city search) live in `packages/api-contract` and `packages/client-core` with shared test cases that the Kotlin port runs too. Both apps fetch the list once from `GET /api/v1/localities` and filter it locally.

**Tech Stack:** PostgreSQL (Supabase migrations), Hono, Drizzle raw SQL, Zod, OpenAPI 3.1, Vitest, node:test, React DOM (Electron renderer), Kotlin with Jetpack Compose and Robolectric.

**Spec:** `docs/DECISIONS.md` rows D505 and D507; `docs/superpowers/specs/2026-11-23-required-marks-date-picker-design.md` section 3 (the D507 line) and section 1 (the star rules, D503). The rulings below complete them.

## Global Constraints

- Branch `feat/staff-address-fields`. Migrations already on `main` are never edited; the new one is `supabase/migrations/20261123000300_staff_address_fields.sql`.
- The tree, in order: country, city, street, house number. A city alone is allowed; a street needs a city; a house number needs a street and a city. The whole address may be empty, and a staff member may clear a saved one (D505).
- Members never have an address. Only the person edits their own address. Only the `staff.admin` list returns another staff member's address.
- Street: trimmed, 2 to 200 code points. House number: 1 to 10 characters, each a digit, a Latin letter, a Hebrew letter or `/` (`^[0-9A-Za-zא-ת/]{1,10}$`), the same pattern in TypeScript, Kotlin and PostgreSQL.
- `home_country` is `'IL'` exactly when a city is set, never chosen by a client.
- Error codes: `DETAILS_INCOMPLETE` for a broken tree, `DETAILS_INVALID` for a bad value or an unknown city. No new error code.
- User-facing texts, approved by the user on November 23, 2026, and no others: `details.country` מדינה / Country; `details.countryIsrael` ישראל / Israel; `details.city` יישוב / City; `details.street` רחוב / Street; `details.houseNumber` מספר בית / House number; `details.citySearch` חיפוש יישוב / Search for a city; `details.cityNone` לא נמצא יישוב מתאים / No matching city. The error under a field is the existing `details.required`.
- Stars (D503): the city is starred while the street or the house number holds text; the street while the house number holds text; the country never.
- Every Android change has its Windows counterpart in the same task pair (D431).
- Generated files are never edited by hand: `apps/android/.../api/model/**`, `apps/android/.../strings/**`, `packages/api-contract/openapi.json`.
- Hebrew text is written with the Edit or Write tool, never through a shell heredoc. Docs are edited with a byte-preserving script; after `git add`, run `node scripts/update-manifest.mjs`.
- `npx supabase db reset` wipes the user's hand-check data on the emulator: the coordinator tells the user before the first reset and reseeds after the last one. Workers do not reset the database unless their task says so.
- One Gradle run at a time.

## Decisions on the plan's open points

These override the task text below wherever they differ.

1. **An unchanged address from before this change.** The tree rule applies only when the address differs from the stored one, in the functions, the API and both apps. A reopened form with an old street and no city saves as it is; changing the address means picking a city or clearing the street.
2. **The wire change.** `home_address` changes from a string to an object, which is not additive (D119). It is safe: the only released client, Windows v0.2.1 of November 17, 2026, predates the details form and never reads the field, and the phone app has no store release. Recorded in the work log.
3. **The snapshot.** `scripts/localities/snapshot.json` is the government's list as downloaded on November 23, 2026 from data.gov.il, resource `5c78e9fa-c2e2-4771-93ff-7f400a12f7ba`, reduced to the code, the Hebrew name and the English name of each of its 1,316 rows, untouched otherwise. The generator cleans it:
   - trims and collapses spaces in both names;
   - puts a space before an opening bracket that has none (`קרית יערים(מוסד)` becomes `קרית יערים (מוסד)`), in both names;
   - the English names arrive in capitals and cut at 20 characters: a name of 20 characters or more, or an empty one, becomes null (the apps then show the Hebrew name); the others get normal capitals, each word's first letter, also after a bracket or a hyphen (`TEL AVIV - YAFO` becomes `Tel Aviv - Yafo`, `KINNERET(QEVUZA)` becomes `Kinneret (Qevuza)`, `ABU JUWEI'ID` becomes `Abu Juwei'id`);
   - drops a row whose code is not a positive integer or whose Hebrew name is empty; a duplicate code is an error.
   - Expected: 1,316 rows, 19 of them without an English name; code 3000 is `ירושלים` / `Jerusalem`, code 5000 is `תל אביב - יפו` / `Tel Aviv - Yafo`.
4. **City text that was typed and not picked.** On Save, text whose search key equals the search key of exactly one locality's Hebrew or English name picks that locality (`exactLocality(list, text): Locality | null` in `packages/client-core/src/localities.ts`, with shared cases and a Kotlin port); any other unpicked text shows `details.required` under the city.
5. **Later updates of the list.** A later migration adds or renames rows. A code that a staff row still uses cannot be deleted (the foreign key); a retired locality stays in the table.
6. **Another staff member's address on a screen.** No screen shows it today, so no one-line formatter is built now.
7. **Loading the list.** Windows caches it for the session; Android loads it once per screen. A failed load leaves the city field usable for clearing and shows the existing network error.

Two small fixes carried from pull request #187 belong to this plan (Tasks 6 and 7): the Android dropdown's star rule (`required && usable && !fixed`) and the Windows time picker's live region.

---

## Findings that change the design

1. **The guard trigger blocks a plain column drop.** `app.guard_person_contact()` (`20261120000200_first_sign_in_details.sql:712-736`) is shared with `customers_contact_guard`. Today it only refuses `app_api`; the definer functions run as the owner and pass through it.
   - The tree check must sit outside the `current_user = 'app_api'` branch, or it never sees the functions' writes.
   - The trigger's column list depends on `home_address`, so `DROP COLUMN` fails. `CASCADE` would also drop the email guard.
   - The function body reads `NEW.home_address`.
   - Required order:
     1. Create and seed `localities`.
     2. Add the columns and their CHECKs.
     3. Turn `staff_members_touch_version` off, copy `home_address` into `home_street`, turn it back on (precedent `20261120000200:68-72`; this keeps every row's version from moving at deploy).
     4. `DROP TRIGGER staff_members_contact_guard`.
     5. `CREATE OR REPLACE` the guard function.
     6. Drop the column (its check goes with it).
     7. Recreate the trigger `BEFORE UPDATE OF email, home_country, home_city_code, home_street, home_house_number`.
     8. Create the helpers, `DROP`/`CREATE` the two writers, replace `me_details`.
   - `INSERT` stays unguarded, as it is today.
2. **Two of the three tree links can be table CHECKs**, because legacy rows satisfy them: `(home_city_code IS NULL) = (home_country IS NULL)` and `home_house_number IS NULL OR (home_street IS NOT NULL AND home_city_code IS NOT NULL)`. Only "a street needs a city" must live in the functions and the trigger. A `NOT VALID` check would not help: it is checked again on every update of the row, so an email change on a legacy row would fail.
3. **Names.** The read function is `app.me_details()` (`20261122000400:1205-1261`). The admin list is raw SQL in `apps/api/src/staff/admin.ts` `loadRows` (:69-78). One SQL helper, `app.home_address_json(...)`, can serve both.
4. **Callers of the old signatures that must change in the same commit as the migration:**
   - `tests/integration/db/person-details.test.ts`: lines 98, 107, 631, 636, plus the column and guard tests at 194-210 and 1055-1094.
   - `tests/integration/db/phone-pools.test.ts`: lines 947 and 979.
   - `apps/api/test/staff-details.test.ts:74` writes `home_address` with an owner update.
5. **Reference-table pattern** (`20261027000800_observances.sql`):
   - `ENABLE` and `FORCE ROW LEVEL SECURITY`, `GRANT SELECT TO app_api`, and a policy `FOR SELECT TO app_api USING (true)`.
   - `tests/integration/db/rls.test.ts:102` `GLOBAL_READ_ONLY` needs `'localities'`, because a test compares the classified tables with every app table.
   - `app_api` has table-level `UPDATE` on `staff_members` (`20261019000900:60`), so the trigger must name all four columns.
   - The rule that new tables use UUID keys has a natural-key precedent in `role_permissions`. Say so in the migration header.
6. **Static data.** The repo has no folder for committed data. The observances generator lives in `scripts/observances/`, and its `node:test` file runs through `test:hooks`, which lists folders by name (`package.json:13`). So the snapshot and its generator go in `scripts/localities/`.
7. **A foreign-key error would surface as a 500.** `apps/api/src/http/problem.ts:57` turns only P0001 errors into error codes; a 23503 is not one. The functions must check that the city exists and raise `DETAILS_INVALID` themselves.
8. **OpenAPI manifest.**
   - `/observances` is not in the manifest. Model `/localities` on `/me/colours` (`...read`, `kind: 'one'`).
   - Shared types come from `COMPONENT_SCHEMAS` and `BODY_SCHEMAS`. `scripts/openapi/kotlin.mjs` names an inline object `${Parent}${Prop}`, so without registration you get two Kotlin types (`MyDetailsHomeAddress`, `StaffRowHomeAddress`). Register `HomeAddress`, `Locality`, `Localities` and `HomeAddressInput`.
9. **Android drops nulls.** It encodes with `explicitNulls = false`, and `withNulls` (`api/WireNulls.kt`) adds back top-level keys only. So the three keys inside the request object must be optional (a missing key means null), and `patchMyDetails` needs a `clearAddress` flag, like `clearEmail`.
10. **Windows bridge.** Add `localities` to `packages/api-client` and to `ALLOWED_METHODS` (`apps/desktop/src/shared/bridge.ts:56`). The main process dispatches generically, so nothing else is needed there.
11. **Shared test cases.** `PersonDetailsTest.kt` `everyArrayInTheFileIsRun` needs a Kotlin runner for every array in the cases file. Its `missingDetails` runner reads `d["home_address"]` as a plain value, so that key must leave those cases.
12. **The wire change is not additive.** `packages/api-contract/src/envelope.ts` (D119) says responses must stay additive, and a string becoming an object is not. It is safe today: Windows v0.2.1, the only public release (2026-11-17), predates the details form, and Android has no store release. See Open point 2.
13. **No client shows another staff member's address.** Neither app renders `StaffRow.home_address`, so no one-line formatter is needed now.
14. **The city has to be cleared by emptying its text.** The catalog has no "clear" text. So the city field is an editable combobox: empty text means no city.
    - Windows: modelled on `appointments/MemberSearch.tsx`.
    - Android: results listed inline under the field, capped, like `appointments/staff/MemberSearch.kt`. No `LazyColumn` inside the form's vertical scroll.
    - `details.citySearch` is the placeholder; `details.cityNone` is the no-match line.
    - `OmniTextField` already has `placeholder`, `inputFilter` and `required`. Windows `TextField` already drops the star on a disabled field.
15. **The root `typecheck` stays red from Task 3 until Task 7**, because it covers `apps/api`, `tests/integration` and `apps/desktop`. Each task checks only its own tsconfigs, and the Kotlin models are regenerated in Task 6.
16. **Legacy trap.** `PUT /me/details` always sends the address back. A reopened form with a legacy street-only address would be refused. The plan's default (Open point 1) applies the tree rule only when the address differs from the stored one, as `me.ts:180` already does for names.

## File structure

- **Create:**
  - `scripts/localities/snapshot.json`: the raw government list, with its source and download date.
  - `scripts/localities/generate.mjs`: reads the snapshot and prints the `INSERT`.
  - `scripts/localities/generate.test.mjs`: the generator's tests.
  - `supabase/migrations/20261123000300_staff_address_fields.sql`: the table, the columns, the guard, the functions.
  - `tests/integration/db/staff-address.test.ts`: the database tests.
  - `packages/api-contract/src/localities.ts`: the `Locality` and `Localities` schemas.
  - `packages/client-core/src/localities.ts`: the shown name and the search.
  - `packages/client-core/test/locality-vectors.json` and `packages/client-core/test/localities.test.ts`: the shared search cases.
  - `apps/api/src/staff/address.ts`: normalising and checking the address in the API.
  - `apps/api/src/routes/localities.ts`: `GET /localities`.
  - `apps/api/test/localities.test.ts`: tests for that route.
  - Android, all under `ui/`:
    - `LocalityMatch.kt`: the search, ported.
    - `CityField.kt`: the combobox.
    - `HomeAddressFields.kt`: the four fields and the draft helpers.
    - Tests: `LocalityMatchTest.kt`, `HomeAddressFieldsTest.kt`.
  - Windows:
    - `renderer/account/address.ts`: the pure draft helpers.
    - `renderer/account/useLocalities.ts`: loads the list.
    - `renderer/ui/CityCombobox.tsx`: the city combobox.
    - `renderer/ui/HomeAddressFields.tsx`: the four fields.
    - Tests: `test/renderer/ui/homeAddressFields.test.tsx`, `test/renderer/account/address.test.ts`.
- **Modify:**
  - Contract: `details.ts`, `requests.ts`, `responses.ts`, `staff.ts`, `index.ts`, `openapi/manifest.ts`, `openapi.json` (regenerated).
  - Shared client code: `packages/client-core/src/details.ts`, `packages/client-core/package.json` (add the `./localities` export), `details-vectors.json`, `details.test.ts`.
  - API: `routes/me.ts`, `staff/admin.ts`, `app.ts`; `packages/api-client/src/client.ts`; `apps/desktop/src/shared/bridge.ts`.
  - Strings: `packages/strings/src/catalog.he.ts` and `catalog.en.ts`, then the generated Kotlin.
  - Android: `api/Endpoints.kt`, `ui/PersonDetails.kt`, `ui/OmniDropdown.kt`, `onboarding/DetailsFormModel.kt`, `onboarding/DetailsFormScreen.kt`, `account/AccountViewModel.kt`, `account/MyDetailsSection.kt`, the generated `api/model/**`.
  - Windows: `auth/DetailsForm.tsx`, `account/MyDetails.tsx`, `appointments/TimePicker.tsx`.
  - The tests named in each task, and the docs in Task 8.

## Tasks

### Task 1: localities snapshot and generator

- **Files:** `scripts/localities/{snapshot.json, generate.mjs, generate.test.mjs}`; `package.json:13` (add `scripts/localities/` to `test:hooks`).
- **Step 0:** open the snapshot and write down:
  - the row count N;
  - names padded with spaces;
  - English names written in capitals;
  - rows with no English name;
  - placeholder rows (code 0, "לא רשום");
  - duplicate codes.
- **Interfaces:**
  - `export function load(path?): {code:number; name_he:string; name_en:string|null}[]`: trims and collapses spaces, turns an empty English name into null, drops a code that is not positive or a row with no Hebrew name, throws on a duplicate code, sorts by code.
  - `export function toSql(rows): string`: the `INSERT INTO app.localities (code, name_he, name_en) VALUES` block.
  - Command line: `node scripts/localities/generate.mjs`.
- **Tests first:**
  - `load()` returns exactly N rows; codes 3000, 4000 and 5000 are present with the snapshot's names.
  - Every code is a unique positive integer; no name has a leading, trailing or double space.
  - Inline fixtures: code `0` is dropped; a duplicate code throws; `ג'ת` becomes `'ג''ת'`; a missing English name becomes `NULL`.
  - Drift guard: the migration file contains `toSql(load())` word for word (turned on in Task 2).
- **Verify:** `node --test scripts/localities/`. Then commit.

### Task 2: migration and database tests

- **Files:**
  - Create: the migration, `tests/integration/db/staff-address.test.ts`.
  - Modify:
    - `tests/integration/db/person-details.test.ts`: the old-signature lines and old column tests listed in Finding 4.
    - `tests/integration/db/phone-pools.test.ts`: lines 947 and 979.
    - `tests/integration/db/rls.test.ts:102`.
    - `tests/integration/db/support/fixtures.ts`: new `seedLegacyStreet(staffId, street)`, an owner transaction with `set local session_replication_role = replica` (precedent `desktop-pins.test.ts:271`).
- **Interfaces (SQL):**
  - `app.localities(code integer PRIMARY KEY CHECK (code > 0), name_he text NOT NULL CHECK (name_he = btrim(name_he) AND name_he <> ''), name_en text CHECK (name_en IS NULL OR (name_en = btrim(name_en) AND name_en <> '')))`.
  - The header records the source address, the download date and the regeneration command.
  - New `staff_members` constraints:

    | Constraint | Rule |
    |---|---|
    | `staff_members_home_country_check` | `home_country IS NULL OR home_country = 'IL'` |
    | `staff_members_home_country_city_check` | country is set exactly when the city is set |
    | `staff_members_home_street_check` | `home_street = btrim(home_street)`, `char_length` 2–200 |
    | `staff_members_home_house_number_check` | `~ '^[0-9A-Za-z\u05D0-\u05EA/]{1,10}$'` |
    | `staff_members_home_house_number_tree_check` | a house number needs a street and a city |
    | `staff_members_home_city_code_fkey` | the city exists in `app.localities` |

  - `app.home_address_tree_ok(p_city_code integer, p_street text, p_house_number text) RETURNS boolean`, `IMMUTABLE`.
  - `app.home_address_json(p_country text, p_city_code integer, p_street text, p_house_number text) RETURNS jsonb`, `STABLE`, runs with the caller's rights, `search_path = ''`. It returns null when all four are null; otherwise `{country, city_code, city_he, city_en, street, house_number}`. `GRANT EXECUTE` to `app_api`.
  - `app.guard_person_contact()`:
    - `app_api` changing `email` or any of the four address columns is `FORBIDDEN`.
    - For any role on `staff_members`: if an address column changed and `NOT tree_ok`, raise `DETAILS_INCOMPLETE`.
  - `DROP FUNCTION app.set_my_details(text,text,text,date,text,text)`, then create `app.set_my_details(p_name_he text, p_name_en text, p_gender text, p_birth_date date, p_email text, p_home_city_code integer, p_home_street text, p_home_house_number text) RETURNS bigint`. Re-issue `REVOKE`/`GRANT`.
    - Body as in `20261122000400:1116-1197`.
    - Before the account lock: an unknown city is `DETAILS_INVALID`.
    - After the lock: if the tree is broken and some active staff row holds a different address, raise `DETAILS_INCOMPLETE`.
    - Writes the four columns, with `home_country = CASE WHEN city IS NULL THEN NULL ELSE 'IL' END`.
  - `DROP FUNCTION app.set_my_contact(text,text,boolean,boolean)`, then create `app.set_my_contact(p_email text, p_home_city_code integer, p_home_street text, p_home_house_number text, p_set_email boolean, p_set_address boolean)`, with the same checks when `p_set_address` is true.
  - `app.me_details()`: staff get `'home_address', app.home_address_json(...)`; members get `NULL::jsonb`.
- **Tests first:**
  - **Localities:** count equals N; code 3000 is `ירושלים`; `app_api` can read; an `app_api` insert, update or delete gives 42501.
  - **Columns:** no `home_address` column remains anywhere; the four columns exist only on `staff_members`.
    - Refused with the named constraint (23514): country `'US'`; `'IL'` with no city; a city with no country; street `' ab'`, `'x'`, or 201 × `א`; house number `''`, `' 1'`, `'12 א'`, `'12-3'`, `"12'"`, `'١٢'`, `'12345678901'`, `'é'`; a house number with a street but no city; a house number with no street.
    - Accepted: street `'ab'`, 200 × `א`, `'😀😀'`; house number `'1'`, `'12א'`, `'12/3'`, `'3B'`, `'ך'`, `'1234567890'`.
    - City 999999 gives 23503.
  - **Guard:**
    - A manager with `staff.admin`, as `app_api`, changing any of the four columns gets `FORBIDDEN`; changing `name_en` passes.
    - An owner update that gives a city-less row a street gets `DETAILS_INCOMPLETE`.
    - On a legacy row (`seedLegacyStreet`), an `app_api` `name_en` update passes and `set_my_contact` for email alone passes; the street is unchanged.
  - **`set_my_details`:**
    - A full address is stored with country `'IL'`; a city alone is fine.
    - A street with no city gives `DETAILS_INCOMPLETE` and the account version does not move.
    - City plus house number with no street gives `DETAILS_INCOMPLETE`.
    - City 999999 gives `DETAILS_INVALID`.
    - All nulls clear a stored address, country included.
    - A legacy address sent back unchanged passes; a legacy street changed with no city gives `DETAILS_INCOMPLETE`.
    - A member account: no error, and customers are untouched.
  - **`set_my_contact`:** address set to nulls clears it and moves the version; with `p_set_address` false the address is kept; the same errors as above.
  - **`me_details`:**
    - Full address: `{country:'IL', city_code:3000, city_he:'ירושלים', city_en:<the snapshot's value>, street:'הרצל', house_number:'12א'}`.
    - Legacy: `{country:null, city_code:null, city_he:null, city_en:null, street:'הרצל 1, תל אביב', house_number:null}`.
    - No address: null. A member: null.
- **Manual check of the copy, once:** coordinate this, since the local database is shared. Run `npx supabase db reset --version 20261123000200`, insert a row with `home_address`, run `npx supabase migration up`, read `home_street`, then reset fully.
- **Verify:** `npx supabase db reset >/dev/null 2>&1 && npx -y pnpm@12.4.1 test:db && node --test scripts/localities/ && npx tsc -p tests/integration/tsconfig.json`. Then commit.

### Task 3: contract, shared rules, shared test cases, OpenAPI

- **Files:**
  - `packages/api-contract/src/{details.ts, requests.ts, responses.ts, staff.ts:46, localities.ts, index.ts, openapi/manifest.ts}` and `openapi.json`.
  - `packages/client-core/src/{details.ts, localities.ts}`, `packages/client-core/package.json`.
  - `packages/client-core/test/{details-vectors.json, details.test.ts, locality-vectors.json, localities.test.ts}`.
  - `packages/api-contract/test/contract.test.ts:116`.
- **Interfaces in `details.ts`:**
  - Constants: `STREET_MIN = 2`, `STREET_MAX = 200`, `HOUSE_NUMBER_MAX = 10`. `ADDRESS_MIN`, `ADDRESS_MAX` and `isHomeAddress` are removed.
  - `isStreet(s): boolean`: trimmed, length in code points.
  - `isHouseNumber(s): boolean`: trimmed, `/^[0-9A-Za-z\u05D0-\u05EA/]{1,10}$/`.
  - `houseNumberInput(s): string`: keeps only allowed characters, first 10.
  - `type AddressField = 'city_code'|'street'|'house_number'`; `type AddressValues = {city_code:number|null; street:string|null; house_number:string|null}`.
  - `requiredAddressFields(a): AddressField[]` (drives the stars).
  - `missingAddressFields(a, stored?: AddressValues|null): AddressField[]`: required and empty, and `[]` when `a` equals `stored`.
  - `DetailField` and `Details` lose `home_address`; `missingDetails` no longer asks staff for an address.
- **Zod schemas:**
  - `HomeAddress = z.object({country: z.string().nullable(), city_code: z.number().int().nullable(), city_he, city_en, street, house_number})`, each of the last four `z.string().nullable()`.
  - `MyDetails.home_address = HomeAddress.nullable()`; `DETAIL_FIELDS` loses `home_address`; `StaffRow.home_address = HomeAddress.nullable().optional()`, same position.
  - `HomeAddressInput = z.strictObject({city_code: z.number().int().nullable().optional(), street: z.string().nullable().optional(), house_number: z.string().nullable().optional()})`.
  - `MyDetailsBody.home_address = HomeAddressInput.nullable()`; `MyContactBody.home_address = HomeAddressInput.nullable().optional()`.
  - `Locality = {code: int, name_he: string, name_en: string|null}`; `Localities = {localities: Locality[]}`.
- **Manifest:** components `HomeAddress`, `Locality`, `Localities`; body `HomeAddressInput`; route `{GET '/localities', operationId 'localities', ...read, response {kind:'one', schema: Localities}}`.
- **`client-core/localities.ts`:**
  - `CITY_MATCH_MAX = 50`.
  - `localityName(l, lang)`: the English name in English when there is one, otherwise the Hebrew name.
  - `searchKey(s)`: lower-case; the maqaf and the en dash become `-`; `׳` becomes `'` and `״` becomes `"`; no spaces around `-`; spaces collapsed.
  - `matchLocalities(list, query, lang, limit = CITY_MATCH_MAX)`: an empty key gives `[]`. Either name may match. Names that start with the key come first, then the others; each group is ordered by the shown name in UTF-16 order, then by code.
- **Shared cases, exact values:**
  - `isStreet`: the old `isHomeAddress` cases.
  - `isHouseNumber` true: `1`, `12א`, `12/3`, `3B`, `b12`, `ך`, `ת`, `1234567890`, ` 12 `.
  - `isHouseNumber` false: empty, `   `, `12 א`, `12-3`, `12'`, `١٢`, `12345678901`, `é`, `ּ1`, `😀`.
  - `houseNumberInput`: `12 א` → `12א`; `12-3` → `123`; `😀5` → `5`; `abcdefghijkl` → `abcdefghij`; `ּ` → empty.
  - `requiredAddressFields`:

    | Input | Result |
    |---|---|
    | all empty | `[]` |
    | city only | `[]` |
    | street only | `[city_code]` |
    | house number only | `[city_code, street]` |
    | city and house number | `[city_code, street]` |
    | blank street and house number | `[city_code, street]` |

  - `missingAddressFields`:

    | Input | Result |
    |---|---|
    | street only | `[city_code]` |
    | city and house number | `[street]` |
    | house number only | `[city_code, street]` |
    | all three | `[]` |
    | blank street only | `[]` |
    | city only | `[]` |
    | street only, stored the same | `[]` |
    | street only, stored differently | `[city_code]` |

  - `missingDetails`: the cases lose `home_address`; staff with every other field give `[]`.
  - `locality-vectors.json`: `localityName` in Hebrew, in English, and in English with no English name; `matchLocalities` over a six-row list for the queries `''`, `' '`, `'ת'`, `'יפו'`, `'תל אביב-יפו'`, `'tel'`, `'TEL AVIV'`, and `'גן'` with limit 2.
- **Verify:** `npx -y pnpm@12.4.1 openapi:generate && npx -y pnpm@12.4.1 openapi:check && npx -y pnpm@12.4.1 test && npx tsc -p packages/api-contract/tsconfig.json && npx tsc -p packages/client-core/tsconfig.json`. Then commit.

### Task 4: API

- **Files:**
  - Create: `apps/api/src/staff/address.ts`, `apps/api/src/routes/localities.ts`, `apps/api/test/localities.test.ts`.
  - Modify: `apps/api/src/routes/me.ts` (57-87, 157-228); `apps/api/src/staff/admin.ts` (58, 71, 96); `apps/api/src/app.ts` (mount beside `observanceRoutes`); `packages/api-client/src/client.ts` and its `client.test.ts:136-151`; `bridge.ts` (`ALLOWED_METHODS`).
  - Tests to update: `apps/api/test/me-details.test.ts`, `staff-details.test.ts` (74, 144-152, 294-323), `staff-admin.test.ts:135`.
- **Interfaces:**
  - `addressFromBody(raw: HomeAddressInput|null|undefined): AddressValues|null`: trims, blank becomes null, all null becomes null.
  - `addressOfStored(h: HomeAddress|null): AddressValues|null`.
  - `assertAddressComplete(a, stored): void`: raises `DETAILS_INCOMPLETE`.
  - `assertAddressValid(tx, a): Promise<void>`: raises `DETAILS_INVALID` on `isStreet`, `isHouseNumber` or `select exists(... app.localities where code = $1)`.
  - `localityRoutes(deps: Pick<AppDeps,'db'>)`: `GET /localities`, ordered by `name_he collate "C", code`.
  - `PUT /me/details` checks in this order:
    1. `missingDetails`, then `assertAddressComplete` (both `DETAILS_INCOMPLETE`).
    2. The letters of the names.
    3. Birth date and email.
    4. A member with a non-empty address is `DETAILS_INVALID`.
    5. `assertAddressValid`.
    6. Then `set_my_details(..., city::int, street::text, house::text)`.
  - `PATCH /me/details`:
    - Key absent: the address is left alone.
    - `null`, `{}` or all fields blank: clears it (staff).
    - A member sending the key in any form: `DETAILS_INVALID`.
    - Staff: complete check, then valid check.
    - The refusal at line 218 goes.
  - `StoredDetails.home_address: HomeAddress|null`.
  - The admin query selects `app.home_address_json(sm.home_country, sm.home_city_code, sm.home_street, sm.home_house_number) as home_address`.
  - `client.localities()`.
- **Tests first:**
  - **`/localities`:** a member, a staff account with no acting role, and a pending account each get 200; the list has N rows and holds `{code:3000, name_he:'ירושלים'}`; no token gives 401.
  - **`PUT` for staff:**
    - `home_address: null` gives 200 with all four columns null.
    - A full address gives 200 and `GET /me` shows the object.
    - A city alone gives 200.
    - A street alone, or `{3000, null, '5'}`, gives `DETAILS_INCOMPLETE` and the version does not move.
    - City 999999, street `'x'`, house number `'12 א'`, or an 11-character house number gives `DETAILS_INVALID`.
    - Blank fields count as no address (200).
    - A string address gives `INVALID_REQUEST`; so does an extra `apartment` key.
    - A confirmed staff member with no address has `profile_completion_required` false.
    - A legacy address sent back unchanged gives 200.
  - **`PUT` for members:** a non-empty address gives `DETAILS_INVALID`; an all-null object gives 200.
  - **`PATCH`:**
    - `{home_address:null}` and `{home_address:{}}` both clear, and the version moves by one.
    - Legacy row, email only: 200, street kept.
    - Legacy row, street changed with no city: `DETAILS_INCOMPLETE`; with city 3000: 200 and country `'IL'`.
    - A member sending `{home_address:null}`: `DETAILS_INVALID`.
    - A stale `expected_version`: 409 with `current_version`.
    - Two PATCHes at the same time with the same version: one 200, one 409.
  - **Staff list and cards:** the list row equals the object. The card and the team list contain none of `"home_address"`, the street or `city_he` for a member, a receptionist or a fitness manager.
- **Verify:** `npx supabase db reset >/dev/null 2>&1 && npx -y pnpm@12.4.1 test:api && npx tsc -p apps/api/tsconfig.json && npx tsc -p packages/api-client/tsconfig.json`. Then commit.

### Task 5: strings

- **Files:** `packages/strings/src/catalog.he.ts` and `catalog.en.ts`. Add the seven approved keys right after `details.homeAddress`, written with the Edit tool. Then regenerate Kotlin.
- **Verify:** `npx -y pnpm@12.4.1 strings:kotlin && npx tsx packages/strings/scripts/generate-kotlin.ts --check && npx -y pnpm@12.4.1 test` (this runs the key-parity test). Then commit.

### Task 6: Android

- **Step 1:** `npx -y pnpm@12.4.1 openapi:kotlin`. This adds `HomeAddress`, `HomeAddressInput`, `Locality` and `Localities`, and changes `MyDetails`, `MyDetailsBody`, `MyContactBody`, `StaffRow` and `Missing`.
- **Interfaces:**
  - `suspend fun ApiClient.localities(): Localities`.
  - `patchMyDetails(body, m, clearEmail = false, clearAddress = false)`.
  - `PersonDetails`: `STREET_MIN`/`STREET_MAX`, `HOUSE_NUMBER_MAX`, `isStreet`, `isHouseNumber`, `houseNumberInput`, `data class Address(cityCode: Int?, street: String?, houseNumber: String?)`, `requiredAddressFields(a)`, `missingAddressFields(a, stored: Address? = null)`; `Details` loses `homeAddress`.
  - `object LocalityMatch { name(l, lang); searchKey(s); match(list, query, lang, limit = 50) }`.
  - `data class AddressDraft(cityCode: Int?, cityText: String, street: String, houseNumber: String)`, with `values()`, `body(): HomeAddressInput?` (null when empty), `HomeAddress?.toDraft(lang)`, and `addressErrors(d, stored): Map<String,String>`. Every error is `K.DETAILS_REQUIRED`: under an empty upper field, under a street that fails `isStreet`, and under city text that was never picked.
  - `@Composable HomeAddressFields(draft, localities: List<Locality>?, onChange, errors, enabled, tag)`:
    - Heading `details.homeAddress`.
    - Country: a disabled `OmniTextField` showing `details.countryIsrael`.
    - `CityField(text, cityCode, localities, onText, onPick, required, error, enabled, tag)`: matches listed inline under the field, at most 50, in a `Column`; the no-match line when nothing matches; a pick writes the shown name; typing after a pick clears the code.
    - Street, with `required` while the house number holds text.
    - House number, with `inputFilter` set to `houseNumberInput`.
  - `DetailsState.address` and `DetailsState.localities`; `setAddress(d)` and `loadLocalities()`.
    - `FIELDS` gains `city_code`, `street`, `house_number` and loses `home_address`.
    - The `DetailsDraft` Saver keeps `cityCode`, `street` and `houseNumber`; `detailsBase` includes them.
    - `incompleteFields` adds `missingAddressFields`.
  - `AccountViewModel.saveContact(email: String, address: AddressDraft)` and `loadLocalities()`.
  - `OmniDropdown.kt:78`: `val starred = required && usable && !fixed`.
- **Tests first:**
  - **`PersonDetailsTest`:** runners for every new array; the `missingDetails` runner no longer reads `home_address`.
  - **`LocalityMatchTest`:** runs `locality-vectors.json` and checks every array has a runner.
  - **`OmniDropdownTest`:** a required dropdown with no options has no star (`assertNotStarred`) and its spoken description lacks `שדה חובה`.
  - **`HomeAddressFieldsTest`:**
    - Country shows `ישראל`, is disabled and has no star.
    - The city is starred only while the street or house number holds text; the street only while the house number does.
    - Typing `12 א-ב` into the house number gives `12אב`.
    - `ירו` lists `ירושלים`, and picking it sets the code.
    - `zzz` shows `לא נמצא יישוב מתאים`.
    - In English the English name shows, or the Hebrew one when there is no English name.
  - **`DetailsFormModelTest`:**
    - An empty address sends `"home_address":null`.
    - A street alone gives the city error and sends nothing; a house number alone gives the city and street errors.
    - A full address sends `{"city_code":3000,"street":"הרצל","house_number":"12א"}`.
    - City text that was never picked gives an error.
    - A `DETAILS_INCOMPLETE` answer marks `city_code` and `street`.
    - The Saver round trip keeps the address.
    - A legacy address sent back unchanged saves.
  - **`AccountViewModelTest`:** clearing everything sends `"home_address":null`; on a legacy row, an email change alone sends only the email; a broken tree sends nothing.
  - **Fixtures and tags:** `SettingsScreenTest`, `DetailsFormScreenTest`, and the JSON in `ComposeHelpers.kt:152`.
- **Verify:** `npx -y pnpm@12.4.1 openapi:kotlin && npx -y pnpm@12.4.1 strings:kotlin && bash scripts/android-gate.sh`. Then commit.

### Task 7: Windows

- **Files:**
  - Create: `renderer/account/{address.ts, useLocalities.ts}`, `renderer/ui/{CityCombobox.tsx, HomeAddressFields.tsx}`.
  - Modify: `auth/DetailsForm.tsx` (40, 70, 126, 136, 348-356), `account/MyDetails.tsx` (22, 48, 58, 69, 74, 163-172), `appointments/TimePicker.tsx:141-144`.
- **Interfaces:**
  - `AddressDraft {cityCode; cityText; street; houseNumber}`, with `draftOf(h, lang)`, `valuesOf(d)`, `bodyOf(d): HomeAddressInput|null`, `addressErrors(d, stored)` and `sameAddress(d, stored)`.
  - `useLocalities(): {localities: Locality[]|null; failure: string|null; retry}`: react-query key `['localities']`, `staleTime: Infinity`.
  - `CityCombobox({label, value, cityCode, localities, onText, onPick, required, error, disabled, testId})`: `role="combobox"`, `aria-autocomplete="list"`, arrow keys, Enter and Escape.
  - `HomeAddressFields({value, onChange, errors, disabled?, testIdPrefix})`: a group labelled by the `details.homeAddress` heading. Country is a disabled `TextField`. The house number goes through `houseNumberInput` with `maxLength={HOUSE_NUMBER_MAX}`.
  - TimePicker: `<span className="week-title"><span aria-live="polite">{dates.week(days)}</span>{required ? <RequiredMark/> : null}</span>`.
- **Tests first:**
  - **`homeAddressFields.test.tsx`:** the stars follow the rules; country shows `ישראל` with no `.field-required`; the house number filter; picking by click and by ArrowDown then Enter; Escape closes; the no-match text; English names in English.
  - **`address.test.ts`:** the pure helpers.
  - **`DetailsForm.test.tsx`:**
    - The field ids become `details-city`, `details-street` and `details-house-number`.
    - An empty address sends `home_address: null`.
    - A street alone shows `צריך למלא את השדה הזה.` under the city and makes no call.
    - The full body is sent; a legacy address prefills.
  - **`account.test.tsx`:** clearing sends `{home_address:null, expected_version}`; on a legacy row an email change alone sends no `home_address`; an unchanged form keeps Save disabled.
  - **`appointments/book.test.tsx`:** `.week-title` has no `aria-live`; the polite span holds only the week text and no `.field-required`; the existing `.time-picker .week-title .field-required` queries still pass.
  - **`main/api-bridge.test.ts`:** `ALLOWED_METHODS` contains `localities`.
- **Verify:** `npx -y pnpm@12.4.1 typecheck && npx -y pnpm@12.4.1 test:desktop`. Then commit.

### Task 8: docs and handoff

- **Files:**
  - `docs/API.md` (333-345: bodies, the object, clearing, `/localities`, error codes).
  - `docs/DATABASE.md` (243-255).
  - `docs/PERMISSIONS.md` (187-190).
  - `docs/FRONTEND_PLAN.md` (341-348).
  - `docs/pilot/DATA_MODEL_AND_API.md` (66, 406, 409, 431-432).
  - `docs/DECISIONS.md`, under Implementation notes: the natural key, where the tree rule is enforced, the legacy rule, the combobox.
  - The `docs/WORKLOG.md` entry and one `docs/STATUS.md` line.
- Edit with a script that keeps the bytes; after `git add`, run `node scripts/update-manifest.mjs`.
- **Verify:** `npx supabase db reset >/dev/null 2>&1 && GATE_ANDROID=1 bash scripts/gate.sh`. Then commit.

## Review Focus

1. **Legacy street-only rows.** An email-only write and a name edit by staff pass. Sending the same address back passes. A changed street needs a city. Read shape `{country:null, city_code:null, ..., street}`. Pinned by Task 2 (guard, writers, `me_details`), Task 4 (legacy PATCH and PUT), Tasks 6 and 7 (prefill).
2. **A city code not in the list.** It must give `DETAILS_INVALID` at the API and in both functions, never a 500 from the foreign key. Pinned by Task 2 (999999 through the functions, 23503 as the backstop) and Task 4. The house-number pattern must agree across TypeScript, Kotlin and Postgres (Tasks 2, 3 and 6 use the same cases).
3. **Clearing.** PATCH with `null`, `{}` or all fields blank clears all four columns and the country. PUT with null is fine for staff. Android must send an explicit `null` (`clearAddress`). Pinned by Tasks 2, 4, 6 and 7.
4. **`expected_version` conflicts.** A stale PATCH gives 409; two at once give one 200 and one 409; the writers still lock the account row first; the city lookup takes no lock. Pinned by Task 4 and the existing tests in `staff-lock-order.test.ts`.
5. **Members sending an address, and leaks.** Any address key in a member's PATCH, or a non-empty address in a PUT, gives `DETAILS_INVALID`. `me_details` gives null for a member. The card and team lists carry neither street nor city. Pinned by Tasks 4 and 2.

## Critical files
- C:\dev\omnichannel-platform\supabase\migrations\20261122000400_phone_pools_per_branch.sql (lines 1105-1309: the bodies to carry into the new migration)
- C:\dev\omnichannel-platform\supabase\migrations\20261120000200_first_sign_in_details.sql (lines 29-41, 59-72, 706-736: the columns, the backfill precedent, the guard)
- C:\dev\omnichannel-platform\apps\api\src\routes\me.ts
- C:\dev\omnichannel-platform\packages\api-contract\src\details.ts
- C:\dev\omnichannel-platform\apps\android\app\src\main\kotlin\dev\omni\pilot\onboarding\DetailsFormModel.kt
