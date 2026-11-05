# Member importer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the day-one member import: a versioned `.xlsx` template, an operator CLI that stages, validates and applies one all-or-nothing batch, a named validation report, and an approve-only window in the Windows staff app.

**Architecture:** A private workspace package `@omni/member-import` holds the template, reader, normaliser, validator, digest, report writer, operator database layer and CLI. It connects as `app_operator`, runs `SET LOCAL ROLE app_api`, and writes through import-only RLS arms that open only while `app.import_batch_id` names an approved batch in the context branch. Two migrations add the staging and ledger shapes (A) and the operator access (B). The API gains one list endpoint, and the desktop gains one Branch-section panel.

**Tech Stack:** TypeScript (TS 7), exceljs 4.4.0, postgres.js, Supabase Postgres (forced RLS, SECURITY DEFINER functions, deferred constraint triggers), Hono, Zod and the OpenAPI manifest, Electron React DOM, and Vitest (projects `domain`, `db` and `api`, plus the desktop package).

**Spec:** `docs/superpowers/specs/2026-11-05-member-importer-design.md` (decisions D350-D357 in `docs/DECISIONS.md`, plus those the spec cites).

## Global Constraints

- Synthetic data only (D353): names like `מנוי בדיקה א`, phones `050000NNNN` / `+97250000NNNN`, and 4-5 digit client IDs. No real member data in code, tests, fixtures, logs or chat.
- No real workbook in the repo. The root `.gitignore` gets `*.xlsx`. Tests build workbooks in memory or under `os.tmpdir()`, and the CLI refuses input and output paths inside the repo.
- CLI output carries only the batch id, counts, row numbers, issue `field:code` pairs, the digest and its short code. A Postgres error prints `SQLSTATE <code> <constraint>`, and a P0001 prints its bare code. No names, phones or client IDs.
- Never read `.env` files or `apps/api/.env.op`. Secrets come only through `op run --env-file=…`, and their values are never printed.
- Never stop or `db:reset` the shared local Supabase stack.
  - Apply new migrations with `npx supabase migration up --local`, after a rolled-back dry run.
  - Never edit an applied migration. Fix forward with a new numbered file, or ask the user for a reset.
  - Applying changes the schema for every worktree on the stack; say so in the handoff.
- Run pnpm only as `npx -y pnpm@12.4.1`.
- Every new user-facing Hebrew string goes to the user for approval before merge (D319, D337); see "Hebrew strings for the user's approval". Never type Hebrew through a Bash heredoc; use the Edit or Write tool.
- Pin exceljs to exactly `4.4.0`, as a dependency of `packages/member-import` only (spec §2).
- In migrations, a SECURITY DEFINER function sets `search_path = ''` and schema-qualifies everything. New error codes are bare P0001 messages, and the per-phone advisory lock comes before row locks (`.claude/rules/migrations.md`).
- The import writes no outbox events (spec §5).
- Never hand-edit a generated file. Regenerate with `npx -y pnpm@12.4.1 strings:kotlin`, `openapi:generate` and `openapi:kotlin`.
- Before any desktop CSS or layout change, load the `frontend-design` skill (`.claude/rules/tools.md`). Yellow is never text on white (D143).
- The staging `app_operator` password and the 1Password item `omni-import-staging` are the user's to create. Never send live WhatsApp, SMS or Meta messages.

## Where this plan departs from the spec

**Wrong or impossible against the real code**

1. **Root script.** It is `member-import`, not `import`: `pnpm import` is a pnpm built-in.
2. **IMPORT_COLLISION already exists** (`packages/booking-domain/src/errors.ts:77`, `packages/strings/src/errors.ts:86,193`). Only `IMPORT_STALE` is new. It lands with Migration B (Task 2), which first raises it, as the migrations rule requires.
3. **`stage` writes skeleton rows** (row number, `pending`), not parsed rows.
   - Excluded people's details must never enter the database (spec §4.1, D351), and in-file duplicate client IDs cannot be staged under `import_rows_batch_external_key_key`.
   - `validate` writes values only on included rows. Excluded rows on both sheets keep only their row number and issues.
4. **`app.import_collisions(p_batch, p_row_numbers, p_client_ids, p_phones)` takes arrays.** Staging holds no keys before validation decides.
5. **The operator cannot read the data the checks need.** RLS hides `branches`, `staff_members`, `provider_profiles` and `package_prices` from it (`branches_select` needs a session). Migration B adds operator-only definer functions: `app.import_branch`, `app.import_staff_directory`, `app.import_price_list` and `app.import_recheck` (spec §5 steps 1, 3 and 4).
   - They are granted to `app_api`, because `withOperator` runs `SET ROLE app_api`. A function granted only to `app_operator`, like `operator_set_price`, cannot be called after that switch.
6. **Lock order.** The order is: batch, digest, per-phone advisory locks, collisions, then staff and price rows `FOR SHARE`. The spec locked staff and prices before phones, but `.claude/rules/migrations.md` puts the per-phone lock first.
7. **New column `import_batches.price_snapshot jsonb`.** The spec names a snapshot but no place to keep it.
8. **`--confirm` takes the first 8 characters of the branch id.** No branch slug column exists.
9. **The existing `package_sales_insert` import arm** (`source='import' AND actor_is_operator()`) is open without any approved batch. Migration B narrows it to `app.import_row_in_batch(import_row_id)`.
10. **`member_records` also needs an import SELECT arm**, because the `couple_id` UPDATE reads the row.
11. **`import_used` needs no client strings.** No Windows or Android code renders credit entry kinds, and `CreditEntry` is not in the OpenAPI manifest. Only `CREDIT_ENTRY_KINDS` changes.
12. **The import routes are missing from the manifest and the client.** `GET` and `POST …/import-batches/:id[/approval]` are in neither. Task 7 adds all three routes to the manifest, the api-client and the bridge.
13. **The template's determinism is checked by structure.** exceljs zip entries carry timestamps, so the bytes differ between runs.
14. **Existing tests break under the new CHECKs:**
    - `seedImportRow` must set `active = true`.
    - `apps/api/test/import-approval.test.ts:319-322` and `:338-350` must null the data columns of their `error` rows.
15. **Apply refusals use the existing codes where they fit.** Spec §5 step 1 makes every refusal `IMPORT_STALE`. Here a batch that is not `validated` is `IMPORT_NOT_VALIDATED`, and an unapproved one is `IMPORT_APPROVAL_REQUIRED`. `IMPORT_STALE` covers a `--digest` other than the approved one, an approval older than 7 days, a lost approver grant, and changed staff or prices. `guard_import_batch` already makes `approved_digest = validated_digest` whenever a batch is approved.
16. **Error rows hold no data at all.** Spec §4 A1 nulls only the name and phone. Here the CHECK nulls every data column, because `validate` writes values only on included rows.

**Silent in the spec, decided here**

17. **Duplicates.** Every row sharing a duplicated client ID or phone is excluded with `duplicate`.
18. **Orphan package rows.** A package row whose client ID matches no member is excluded on its own (`external_member_key:foreign`). It is counted as an orphan in the CLI output and the report summary.
19. **Couples packages without a current partner** are error rows, even fully used ones. A couples sale cannot be recorded without its couple (`check_sale_packages`).
20. **Validate and apply hash the same staging read-back** (`loadDigestInput`). Neither hashes in-memory values.
21. **Staff eligibility.** A staff member must not be `disabled` (invited counts) and must hold a live grant (`revoked_at IS NULL`) for the role in the branch. Their provider profile of that kind must be `enabled`.
22. **The report folder** is `%LOCALAPPDATA%\omni-import\<batch>\`, falling back to `~/.local/share/omni-import/<batch>/` where `LOCALAPPDATA` is unset (CI runs on Linux).
23. **`withOperator` sets `application_name = 'omni-import'`** so that concurrency tests can see the apply waiting.
24. **`import_rows.remaining_workouts` stays NULL** for imported rows. Package rows carry the counts, and the digest does not hash this column.
25. **The approval window keeps an approved batch on screen** until it is applied. It shows `importApproval.approved` with no button, so the manager sees that the approval went through.
26. **Existing triggers need no extra arms** (checked against the local schema on 2026-11-05).
    - Invoker triggers on the apply's tables either skip `session_user = 'app_operator'` (`guard_event_actor`, `guard_member_admin_update`) or do not fire on its rows (the ledger `WHEN` triggers and `check_ledger_reversal`).
    - The checks that read tables hidden from the operator are SECURITY DEFINER: `check_assignment_trainer`, `check_assignment_consultant`, `check_couple_link`, `check_sale_packages`, `check_couple_purchase`, `check_package_ledger`, `check_customer_number` and `check_sale_price`.
    - The CHECKs allow `actor_role 'operator'`, and `reason`, `operation_kind` and `action` are free text.

## Review Focus

1. **Digest round trip.** postgres.js returns int8 as strings, `date` and `timestamptz` as `Date`, and jsonb with its own key order, so a digest computed in memory would not match the one apply recomputes, and every apply would fail. Expected: validate and apply hash the same staging read-back. Test: Task 5, `the_validated_digest_equals_a_recompute_from_staging`.
2. **Cells from real exports.** These include:
   - fully blank rows that the template pre-formats;
   - rich-text cells, formula results and hyperlinks;
   - RLM/LRM marks and NBSP around `פעיל`, kinds and IDs;
   - a header with trailing spaces.

   Expected: blank rows are skipped, the other cells read as their text, and the header still matches. Tests: Task 3, `skips_preformatted_blank_rows`, `reads_rich_text_formula_results_and_hyperlinks_as_text` and `strips_bidi_marks_and_nbsp`.
3. **A client-number race that the phone locks do not cover.** Staff register a member with a file's client number and a different phone while the apply runs. Expected: the whole apply rolls back with `IMPORT_COLLISION`, not a raw 23505, and nothing is written. Test: Task 6, `a_client_number_registered_mid_apply_rolls_everything_back`.
4. **A package row whose client ID lost or gained a leading zero** (`1234` against `01234`). The member would be imported without that package. Expected: the row is excluded, counted as an orphan in the CLI output and on the report summary, and never attached to a guessed member. Test: Task 4, `a_package_for_an_unknown_client_id_is_excluded_and_counted`.
5. **A lock held by ordinary staff work** on a mapped trainer's profile at apply time. Expected: the apply fails within `lock_timeout` with `error SQLSTATE 55P03`, writes nothing, and a re-run after release succeeds. Test: Task 6, `a_lock_held_by_staff_work_times_out_cleanly_and_a_rerun_succeeds`.

## Hebrew strings for the user's approval

**Template** (version 1, `packages/member-import/src/template-v1.ts`). From the spec:
- Sheet names: `מידע`, `חברים`, `חבילות`.
- Members labels: `מספר לקוח`, `שם מלא`, `טלפון נייד`, `סטטוס מנוי`, `תוקף מנוי`, `מאמן – מספר עובד`, `יועץ – מספר עובד`, `בן/בת זוג – מספר לקוח`.
- Packages labels: `מספר לקוח`, `סוג`, `גודל`, `רמה`, `תאריך מכירה`, `תוקף`, `נותרו`, `נותרו לבן/בת הזוג`, `מחיר לפגישה ₪`.
- Dropdown values: `פעיל`, `לא פעיל`, `אישי`, `זוגי`, `ייעוץ`.

New: `מידע!A1` = `גרסת תבנית`.

**Report** (new, `packages/member-import/src/report-text.ts`):
- Sheets: `סיכום`, `לא ייובאו`, `ייובאו`, `מיפוי עובדים`, `מחירים`.
- Summary labels: `מזהה ייבוא`, `תאריך המעבר`, `מנויים לייבוא`, `מנויים שלא ייובאו`, `חבילות לייבוא`, `שורות חבילה שלא ייובאו`, `שורות חבילה ללא מנוי`, `קוד בדיקה`, `חתימה מלאה`.
- Excluded columns: `גיליון`, `שורה`, `מספר לקוח`, `שם מלא`, `סיבות`.
- Included columns: `שורה`, `מספר לקוח`, `שם מלא`, `טלפון נייד`, `סטטוס מנוי`, `תוקף מנוי`, `מאמן`, `יועץ`, `בן/בת זוג – מספר לקוח`, `חבילות`, `אימונים שנותרו`.
- Staff mapping columns: `מספר עובד`, `שם`, `תפקיד`; role values: `מאמן`, `יועץ`.
- Prices columns: `סוג`, `גודל`, `רמה`, `מחיר ₪`.
- Field labels: the template labels above, plus `חבילות` for the `packages` field.
- Issue texts:

  | Code | Text |
  |---|---|
  | `missing` | `חסר` |
  | `malformed` | `בפורמט שגוי` |
  | `invalid` | `ערך לא תקין` |
  | `duplicate` | `מופיע יותר מפעם אחת בקובץ` |
  | `foreign` | `לא נמצא` |
  | `collision` | `כבר קיים במערכת` |
  | `not_listed` | `לא מופיע במחירון` |
  | `mismatch` | `לא תואם לבן/בת הזוג` |
  | `cascade` | `נפסל בגלל שורה קשורה` |

- A reason reads `<field label>: <issue text>`, joined with `; `.

**Windows window** (new, `packages/strings/src/catalog.he.ts` / `catalog.en.ts`):

| Key | Hebrew | English |
|---|---|---|
| `importApproval.title` | `אישור ייבוא מנויים` | `Approve member import` |
| `importApproval.included` | `מנויים לייבוא` | `Members to import` |
| `importApproval.excluded` | `מנויים שלא ייובאו` | `Members left out` |
| `importApproval.code` | `קוד בדיקה` | `Check code` |
| `importApproval.codeHint` | `צריך לוודא שהקוד זהה לקוד שבדוח.` | `Check that the code matches the code in the report.` |
| `importApproval.approve` | `אישור הייבוא` | `Approve import` |
| `importApproval.confirm` | `לאשר ייבוא של {count} מנויים עם קוד הבדיקה {code}?` | `Approve importing {count} members with check code {code}?` |
| `importApproval.approved` | `הייבוא אושר.` | `Import approved.` |
| `importApproval.changed` | `הייבוא השתנה. צריך לבדוק אותו שוב.` | `The import changed. Check it again.` |

**Error** (new, `packages/strings/src/errors.ts`): `IMPORT_STALE`, Hebrew `הייבוא כבר לא עדכני. צריך לבדוק אותו שוב.`, English `The import is out of date. It needs validating again.`

## File map

- `supabase/migrations/20261105000100_import_staging.sql`: Migration A.
- `supabase/migrations/20261105000200_import_operator_access.sql`: Migration B.
- `packages/member-import/` holds:
  - `package.json`, `tsconfig.json` and `.env.op`;
  - in `src/`: `template-v1.ts` (layout constants), `template.ts`, `cells.ts`, `reader.ts`, `normalise.ts`, `validate.ts`, `digest.ts`, `report-text.ts`, `report.ts`, `db.ts`, `staging.ts`, `apply.ts`, `paths.ts`, `output.ts`, `cli.ts` and `index.ts`;
  - in `test/`: the unit tests, `support/workbook.ts` (the synthetic builder, also used by the integration tests) and `support/raw.ts`.
- `packages/api-contract/src/imports.ts`: issue vocabulary, `importShortCode`, and the batch schemas.
- `tests/integration/db/import-staging.test.ts`, `import-access.test.ts`, `import-validate.test.ts`, `import-apply.test.ts` and `import-apply-concurrency.test.ts`, with `support/imports.ts`.
- `apps/api/test/import-registration-race.test.ts`.
- `apps/desktop/src/renderer/branch/ImportApproval.tsx`, tested by `apps/desktop/test/renderer/branch/importApproval.test.tsx`.

## Commands used throughout

- Dry-run a migration:

  ```bash
  (echo 'BEGIN;'; cat <file>; echo 'ROLLBACK;') | docker exec -i supabase_db_omnichannel-platform psql -U postgres -v ON_ERROR_STOP=1 -q
  ```

  No output means it passed.
- Apply it: `npx supabase migration up --local`. Expected output: `Applying migration <file>...` and no error.
- Run one test file:
  - `npx vitest run --project db <file>`
  - `npx vitest run --project api <file>`
  - `npx vitest run --project domain <path>`
  - `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run <file>` (the `test -- <file>` form ignores the path and runs the whole suite)
- Check types: `npx -y pnpm@12.4.1 typecheck`.

---

### Task 1: Migration A: staging, package rows, imported couples, `import_used`, applied audit

**Files:**
- Create: `supabase/migrations/20261105000100_import_staging.sql`
- Create: `tests/integration/db/import-staging.test.ts`
- Modify: `tests/integration/db/support/fixtures.ts:556-569` (`seedImportRow` inserts `active = true`)
- Modify: `apps/api/test/import-approval.test.ts:319-322` and `:338-350`. Their `update … set state = 'error'` also sets `external_member_key, display_name, phone_e164, remaining_workouts, active` to `null`.
- Re-run unchanged:
  - `tests/integration/db/hardening2.test.ts` (:47, :57, :65, :83)
  - `hardening3.test.ts` (:289, :364)
  - `manager-family-rls.test.ts:325`
  - `ops.test.ts:496-537`
  - `actor-rls.test.ts:181`
  - `import-approval.test.ts`
  - `couples.test.ts`, `package-sales.test.ts`, `counselling.test.ts`

**Interfaces:**
- Consumes: the live schema (`20261019000700_ops_notifications_import.sql:269-398`, the guards in `20261019001000_hardening2.sql:38-80` and `20261019001100_hardening3.sql:56-130`, and `check_package_ledger` in `20261019000500_appointments_credits.sql:346-380`).
- Produces:
  - **`app.import_rows`**
    - Columns: `external_member_key`, `display_name`, `phone_e164` and `remaining_workouts` become nullable. New columns: `membership_expires_on date`, `consultant_external_key text`, `mapped_consultant_staff_id uuid` (FK `(organization_id, mapped_consultant_staff_id)` → `staff_members`) and `partner_external_key text`.
    - Unique `import_rows_batch_id_key (batch_id, id)`.
    - CHECK `import_rows_state_data_check`. Its name sorts after `import_rows_applied_check`, because Postgres checks constraints in name order.
      - `valid` and `applied` require key, name, phone and `active`.
      - `error` requires all of these to be NULL: `external_member_key, display_name, phone_e164, remaining_workouts, expires_on, trainer_external_key, mapped_trainer_staff_id, consultant_external_key, mapped_consultant_staff_id, partner_external_key, membership_expires_on, active`.
      - `pending` is unconstrained.
  - **`app.import_batches`**
    - `import_batches_applied_check` is re-created without `error_count = 0`.
    - New `price_snapshot jsonb NOT NULL DEFAULT '[]'`, an array (`import_batches_price_snapshot_array`), whose entries are `{id, kind, size, level, price_minor}`.
    - New `import_batches_mappings_shape`: `trainer_mappings` is either `'{}'` or exactly `{"trainer":{…},"consultant":{…}}`, mapping serial strings to staff uuids.
  - **`app.import_package_rows`**
    - Columns:
      - `id`, `organization_id`, `branch_id`, `batch_id`;
      - `import_row_id`, `partner_import_row_id`;
      - `row_number integer ≥ 1`;
      - `kind text`, `size smallint`, `level smallint`, `sold_on date`, `expires_on date`;
      - `remaining integer`, `partner_remaining integer`;
      - `list_price_minor bigint`, `price_per_workout_minor integer`;
      - `state` (pending, valid, error or applied; default `pending`), `issues jsonb` (an array, default `[]`);
      - `sale_id`, `package_id`, `partner_package_id`;
      - `created_at`, `updated_at`, `version`.
    - Unique `(batch_id, row_number)`.
    - Foreign keys:
      - `import_package_rows_batch_fk` → `import_batches(organization_id, branch_id, id)`;
      - `import_package_rows_member_row_fk` and `import_package_rows_partner_row_fk`: `(batch_id, import_row_id)` → `import_rows(batch_id, id)`;
      - `sale_id` → `package_sales(organization_id, branch_id, id)`;
      - `package_id` and `partner_package_id` → `workout_packages(id)`.
    - `import_package_rows_shape_check`, required on `valid` and `applied` rows:
      - All kinds: `import_row_id` and `sold_on` set; `remaining` between 0 and `size`; `expires_on` NULL or ≥ `sold_on`.
      - `personal`: size in 1/6/12/24/48, level 1-9, `list_price_minor > 0`, and no partner fields or session price.
      - `couples`: the same, plus `partner_import_row_id` set and different from `import_row_id`, and `partner_remaining` between 0 and `size`.
      - `counselling`: size 1-100; level, `list_price_minor` and partner fields NULL; `price_per_workout_minor` NULL or 0-10000000.
    - `import_package_rows_error_data_check`: an `error` row has every data and id column NULL.
    - `import_package_rows_ids_check`: ids are NULL unless the row is `applied`.
    - `import_package_rows_applied_check`: on `applied`, `package_id` is set, `sale_id` is NULL exactly for counselling, and `partner_package_id` is set exactly for couples.
    - Trigger `import_package_rows_guard` → `app.guard_import_package_row()`. It is a copy of `guard_import_row` whose apply exception allows only the columns `state`, `sale_id`, `package_id`, `partner_package_id`, `version` and `updated_at`.
    - Also: `touch_version`, RLS enabled and forced, and policies like `import_rows` (SELECT for the manager family or the operator; INSERT and UPDATE for the operator; no DELETE). `GRANT SELECT, INSERT, UPDATE` to `app_api`.
  - **`app.couples`**: `linked_by_staff_id` becomes nullable. New `import_batch_id uuid` (FK `couples_import_batch_fk` → `import_batches(organization_id, branch_id, id)`) and `couples_linker_check`: `num_nonnulls(linked_by_staff_id, import_batch_id) = 1`.
  - **`app.credit_ledger`**
    - `credit_ledger_kind_check` gains `import_used`.
    - `credit_ledger_kind_shape_check` is restated from `pg_get_constraintdef`, plus the arm `entry_kind = 'import_used' AND package_id IS NOT NULL AND override_id IS NULL AND appointment_id IS NULL AND reverses_entry_id IS NULL AND credit_request_id IS NULL AND delta < 0`.
    - Unique index `credit_ledger_import_used_once ON (package_id) WHERE entry_kind = 'import_used'`.
    - BEFORE INSERT trigger `credit_ledger_import_used_source` → `app.check_import_used_source()` (definer). It raises `LEDGER_MISMATCH` unless the package's `source = 'import'`.
    - `app.check_package_ledger()` is replaced (SECURITY DEFINER restated). It adds `v_import_used := coalesce(-sum(delta) FILTER (WHERE entry_kind = 'import_used'), 0)` and the condition `v_used <> v_consumes - v_returns + v_import_used`.
  - **Audit**: an AFTER UPDATE trigger `import_batches_record_applied` with `WHEN (OLD.state <> 'applied' AND NEW.state = 'applied')` → `app.record_import_applied()` (definer). It inserts one `audit_log` row: `subject_kind 'import_batch'`, `subject_id NEW.id`, `action 'import_applied'`, `actor_role 'operator'`, `actor_operator_id app.ctx_operator()`, and `after_redacted {"members": valid_count, "excluded": error_count, "packages": <applied package rows of the batch>}`.

- [ ] **Step 1: Write the failing tests** in `tests/integration/db/import-staging.test.ts`. Use the existing helpers `owner`, `asApi`, `expectSqlState`, `expectRule`, `seedBranch`, `seedImportBatch`, `seedImportRow`, `seedManager`, `seedMember`, `assignTrainer`, `seedProvider`, `seedPackage`, `seedOperation`, `seedStaffActor`, `managerActor` and `operatorActor`. Add a local `approvedBatch()` copied from `hardening2.test.ts:41-53`.

```ts
it('error_rows_hold_no_member_data', async () => {
  // seedImportRow, then: update state='error' with the name still set
  await expectSqlState(updateToError, '23514', 'import_rows_state_data_check');
  // the same update with every data column null resolves
});
it('valid_rows_need_key_name_phone_and_activity', /* active=null, state='valid' → 23514 import_rows_state_data_check */);
it('pending_skeleton_rows_hold_only_a_row_number', /* insert (org, branch, batch, row_number 3) → resolves */);
it('an_applied_batch_may_list_excluded_rows', /* validated, error_count 2, approved → state 'applied', applied_at now() resolves */);
it('mappings_are_empty_or_trainer_and_consultant_maps', /* '{"trainer":{}}' → 23514 import_batches_mappings_shape; '{"trainer":{"12":"<uuid>"},"consultant":{}}' → ok */);
it('price_snapshot_is_an_array', /* '{}' → 23514 import_batches_price_snapshot_array */);
it('package_row_shape_per_kind', /* each → 23514 import_package_rows_shape_check:
   personal level null; counselling level 2; couples without partner_remaining; remaining 13 of size 12;
   expires_on 2026-02-01 before sold_on 2026-03-01. A correct personal 12/level 2/remaining 5 → ok */);
it('error_package_rows_hold_no_data', /* state 'error' with kind 'personal' → 23514 import_package_rows_error_data_check */);
it('package_rows_point_at_their_own_batchs_member_rows', /* import_row_id of another batch → 23503 import_package_rows_member_row_fk */);
it('package_rows_freeze_with_the_batch_approval', async () => {
  // approved batch: insert → expectRule IMPORT_APPROVAL_REQUIRED; update remaining → IMPORT_APPROVAL_REQUIRED;
  // valid→applied with package_id set (an owner-made import package) → ok; any later update → IMPORT_ALREADY_EXISTS
});
it('package_rows_follow_import_rows_rls', /* manager reads 1 row; a receptionist reads 0; operator inserts; manager insert → 42501 */);
it('an_imported_couple_names_its_batch_and_no_linker', async () => {
  // both linker columns null → 23514 couples_linker_check; both set → 23514 couples_linker_check
  // one owner transaction: two seedMember'd members, assignTrainer(same trainer) for both,
  // couple with import_batch_id only, both couple_id set → commits
});
it('an_import_package_opens_at_count_and_records_its_used_part', /* owner tx: source 'import' package count 12, used 5,
   import_row_id = seedImportRow; opening +12 and import_used −5 → commits; sum(delta) = 7 */);
it('import_used_is_negative_and_bare', /* delta 0 → 23514 credit_ledger_kind_shape_check; with appointment_id → same */);
it('import_used_at_most_once_per_package', /* a second import_used → 23505 credit_ledger_import_used_once */);
it('import_used_only_on_import_packages', /* on a seedPackage (consultant_entry) package → expectRule LEDGER_MISMATCH */);
it('the_ledger_check_counts_import_used_by_its_size', /* used 5 with import_used −4 → LEDGER_MISMATCH at commit */);
it('applying_a_batch_writes_one_import_applied_audit_row', async () => {
  // approved batch with 2 valid rows (member_id set on apply) and 1 error row; owner sets state 'applied'
  // → exactly one audit_log row: action 'import_applied', after_redacted {members: 2, excluded: 1, packages: 0}
});
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project db tests/integration/db/import-staging.test.ts`. Expected: FAIL (`column "membership_expires_on" does not exist`, `relation "app.import_package_rows" does not exist`).

- [ ] **Step 3: Write the migration** `supabase/migrations/20261105000100_import_staging.sql` with the objects listed under Produces. Restate `credit_ledger_kind_shape_check` from the live definition:

  ```bash
  docker exec supabase_db_omnichannel-platform psql -U postgres -At -c "select pg_get_constraintdef(oid) from pg_constraint where conname = 'credit_ledger_kind_shape_check'"
  ```

  Copy `guard_import_row` from `20261019001000_hardening2.sql:38-80` for the package-row guard.

- [ ] **Step 4: Dry-run, then apply.** The dry run should print nothing. `npx supabase migration up --local` should apply `20261105000100_import_staging.sql`.

- [ ] **Step 5: Update the fixtures.** In `seedImportRow`, add `active` to the column list with `true`. In the two `apps/api/test/import-approval.test.ts` updates, null the data columns alongside `state = 'error'`.

- [ ] **Step 6: Run the new and touched tests.**
  - `npx vitest run --project db tests/integration/db/import-staging.test.ts tests/integration/db/hardening2.test.ts tests/integration/db/hardening3.test.ts tests/integration/db/ops.test.ts tests/integration/db/manager-family-rls.test.ts tests/integration/db/actor-rls.test.ts tests/integration/db/import-approval.test.ts tests/integration/db/couples.test.ts tests/integration/db/package-sales.test.ts tests/integration/db/counselling.test.ts`
  - `npx vitest run --project api apps/api/test/import-approval.test.ts apps/api/test/couples.test.ts`

  Expected: all PASS.

- [ ] **Step 7: Commit.** `git add` the migration, the test and the two fixture files, then `git commit -m "feat(db): import staging, package rows, imported couples and import_used ledger entries"`.

---

### Task 2: Migration B: operator access, definer reads, recheck, and `IMPORT_STALE`

**Files:**
- Create: `supabase/migrations/20261105000200_import_operator_access.sql`
- Create: `tests/integration/db/import-access.test.ts`
- Modify: `packages/booking-domain/src/errors.ts:78`. Add `IMPORT_STALE: 409` after `IMPORT_INVALID`.
- Modify: `packages/strings/src/errors.ts`. Add the `IMPORT_STALE` text to both halves (Hebrew after :87, English after :194; see the strings list).
- Regenerate: the Android `Generated.kt`, with `npx -y pnpm@12.4.1 strings:kotlin`.

**Interfaces:**
- Consumes: Task 1's tables and columns.
- Produces SQL functions. All are `SET search_path = ''`, `REVOKE ALL … FROM PUBLIC` and `GRANT EXECUTE … TO app_api`. The table-returning and void functions begin with `IF NOT app.actor_is_operator() THEN RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'FORBIDDEN'`; the boolean helpers return false instead.
  - `app.ctx_import_batch() RETURNS uuid` (STABLE, not definer, like `app.ctx_operator()`): `nullif(current_setting('app.import_batch_id', true), '')::uuid`.
  - `app.import_applying() RETURNS boolean` (definer, STABLE). True when all of these hold:
    - `actor_is_operator()`;
    - the batch named by `ctx_import_batch()` is in `ctx_org()` and `ctx_branch()`;
    - its `state = 'validated'`;
    - `approved_digest IS NOT NULL AND approved_digest = validated_digest`.
  - `app.import_row_in_batch(p_row uuid) RETURNS boolean` (definer, STABLE): `import_applying()` and the `import_rows` row belongs to `ctx_import_batch()`.
  - `app.import_package_in_batch(p_package uuid) RETURNS boolean` (definer, STABLE): a `workout_packages` row with `source = 'import'` whose `import_row_id` is in the batch.
  - `app.import_branch(p_branch uuid) RETURNS TABLE(organization_id uuid, timezone text)`. It works before any org or branch context is set.
  - `app.import_staff_directory() RETURNS TABLE(staff_number integer, staff_id uuid, display_name text, provider_kind text)`. It lists staff of the context branch's organization who meet all of these:
    - `state <> 'disabled'`;
    - a live grant (`revoked_at IS NULL`) in the context branch whose `role` equals the kind;
    - an `enabled` provider profile of that kind in the context branch.

    Each staff member appears once per kind.
  - `app.import_price_list() RETURNS TABLE(id uuid, kind text, size smallint, level smallint, price_minor bigint)`: the context branch's entries with `retired_at IS NULL`.
  - `app.import_collisions(p_batch uuid, p_row_numbers integer[], p_client_ids text[], p_phones text[]) RETURNS TABLE(row_number integer, field text, code text)`. The arrays align by index.
    - The batch must be in the context branch, else `NOT_FOUND`.
    - A row hits `('external_member_key', 'collision')` when its client ID is in the org's `customer_numbers`, or in `import_source_links` of the context branch under the batch's `source_system`.
    - A row hits `('phone_e164', 'collision')` when its phone is in the context branch's `member_records` or `phone_registry`.
    - Results are ordered by `row_number, field`.
  - `app.import_recheck(p_batch uuid) RETURNS void` raises `IMPORT_STALE` when any of these holds:
    - `approved_at <= now() - interval '7 days'`;
    - the approver lacks a live `import.approve` write grant in the branch (the `EXISTS` of `check_import_approver`, `20261101000200_permission_functions.sql:115-122`);
    - for any `(kind, serial, staff_id)` in `trainer_mappings`, after locking the provider profiles `FOR SHARE ORDER BY id`: the serial no longer equals `staff_members.staff_number`, the staff member is `disabled`, the live grant is gone, or the profile is disabled;
    - for any `price_snapshot` entry, after locking `package_prices` by id `FOR SHARE ORDER BY id`: the row is gone or retired, or its `price_minor` differs.
- Produces policies. All are `PERMISSIVE … TO app_api`; wrap each helper as `(SELECT app.f())`.
  - Start every arm with the uncorrelated `(SELECT app.import_applying()) AND …`, before any row-correlated call such as `import_row_in_batch(import_row_id)`. Staff reads of `member_records` evaluate the SELECT arm on every row, so the arm must fail once, not call a definer function per row.
  - `customers_import_insert`: org and `import_applying()` and `form_of_address IS NULL`.
  - `customer_numbers_import_insert`: org and `import_applying()`.
  - `member_records_import_insert`, `member_records_import_select` and `member_records_import_update`: org, branch and `import_row_in_batch(import_row_id)`.
  - `phone_registry_import_insert`: the same, plus `registered_by_staff_id IS NULL`.
  - `admission_events_import_insert`:
    - org, branch and `import_applying()`;
    - `event_kind = 'register'`, `actor_role = 'operator'` and `actor_operator_id = ctx_operator()`;
    - `actor_user_id` and `actor_staff_id` NULL.
  - `trainer_assignments_import_insert` and `consultant_assignments_import_insert`: `import_applying()`, `reason = 'import'`, `actor_role = 'operator'` and `actor_operator_id = ctx_operator()`.
  - `couples_import_insert`: `import_applying()`, `import_batch_id = ctx_import_batch()` and `linked_by_staff_id IS NULL`.
  - `workout_packages_import_insert`: `source = 'import'` and `import_row_in_batch(import_row_id)`.
  - `credit_ledger_import_insert`:
    - `entry_kind IN ('opening', 'import_used')`;
    - `actor_role = 'operator'` and `actor_operator_id = ctx_operator()`;
    - `import_package_in_batch(package_id)`.
  - `api_operations_import_insert`:
    - `import_applying()` and `operation_kind = 'import.apply'`;
    - `idempotency_key = ctx_import_batch()::text`;
    - `account_id IS NULL` and `request_principal_id = ctx_operator()`.
  - `package_sales_insert`: re-created with its `sale` and `free_workout` arms verbatim (copy from `pg_policies`). The import arm becomes `source = 'import' AND (SELECT app.import_row_in_batch(import_row_id))`.

- [ ] **Step 1: Write the failing tests** in `tests/integration/db/import-access.test.ts`.
  - Helper `approvedImportBatch(b)`: an owner-built validated and approved batch with one `valid` import row, `trainer_mappings` naming one seeded trainer serial, and a `price_snapshot` holding one seeded default price.
  - Helper `inImport(ctx, batchId, fn)`: `asApi`, whose transaction first runs `select set_config('app.import_batch_id', $1, true)`.

```ts
it('import_arms_open_only_for_an_approved_batch_in_the_context_branch', async () => {
  // uploaded → app.import_applying() false and inserting a customer → 42501; validated, unapproved → same;
  // approved → true and the insert succeeds (throw a sentinel to roll back)
});
it('another_branchs_operator_gets_no_arm', /* ctx = second branch of the same org, import_batch_id = branch A's approved batch
   → import_applying() false; member_records insert into branch A → 42501 */);
it('a_manager_as_app_api_gets_no_import_arm', /* managerActor with app.import_batch_id set → import_applying() false;
   phone_registry insert with import_row_id → 42501 */);
it('definer_reads_refuse_non_operators', /* as manager: import_branch, import_staff_directory, import_price_list,
   import_collisions, import_recheck → each expectRule FORBIDDEN */);
it('import_branch_returns_org_and_timezone', /* operator context with no org → { organization_id: b.orgId, timezone: 'Asia/Jerusalem' } */);
it('staff_directory_lists_eligible_providers_with_their_serials', async () => {
  // listed: seedProvider(b,'trainer') and seedProvider(b,'consultant'), with staff_members.staff_number and display_name
  // absent: profile enabled=false; grant revoked; staff state 'disabled'; a trainer of another branch
});
it('price_list_returns_live_entries_only', /* 15 default entries; retire one → 14, the retired id is absent */);
it('collisions_name_rows_fields_and_codes_only', async () => {
  // branch member: client '01234', phone P1. Same-org other-branch member: client '05555', phone P2.
  // Another org: client '07777'. Source link in the branch: key '08888'.
  // rows [3,4,5,6,7], ids ['01234','05555','07777','08888','09999'], phones [P9,P2,P1,P8,P7] →
  expect(rows).toEqual([
    { row_number: 3, field: 'external_member_key', code: 'collision' },
    { row_number: 4, field: 'external_member_key', code: 'collision' },
    { row_number: 5, field: 'phone_e164', code: 'collision' },
    { row_number: 6, field: 'external_member_key', code: 'collision' },
  ]);
});
it('recheck_passes_for_a_fresh_approval', /* resolves */);
it.each([
  ['approval_older_than_seven_days'],   // owner, `set local session_replication_role = replica`, approved_at = now() - interval '8 days'
  ['approver_grant_revoked'],           // staff_role_grants.revoked_at = now()
  ['mapped_trainer_disabled'],          // provider_profiles.enabled = false
  ['snapshot_price_edited'],            // package_prices.price_minor + 100
  ['snapshot_price_retired'],           // package_prices.retired_at = now()
])('recheck_refuses_%s', /* expectRule IMPORT_STALE */);
it('package_sales_import_arm_needs_an_approved_batch', /* operator with no import_batch_id inserting a source 'import' sale → 42501 */);
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project db tests/integration/db/import-access.test.ts`. Expected: FAIL (`function app.import_applying() does not exist`).

- [ ] **Step 3: Write the migration.** Write `20261105000200_import_operator_access.sql` with the functions and policies above. Add `IMPORT_STALE` to `packages/booking-domain/src/errors.ts` and to both halves of `packages/strings/src/errors.ts` (Edit tool; Hebrew from the strings list).

- [ ] **Step 4: Dry-run, then apply.** Expected: `20261105000200_import_operator_access.sql` is applied.

- [ ] **Step 5: Regenerate the Kotlin strings and run the tests.**
  - `npx -y pnpm@12.4.1 strings:kotlin`
  - `npx vitest run --project db tests/integration/db/import-access.test.ts tests/integration/db/package-sales.test.ts tests/integration/db/actor-rls.test.ts tests/integration/db/rls.test.ts`
  - `npx vitest run --project domain packages/strings packages/booking-domain`
  - `npx vitest run --project api apps/api/test/free-workouts.test.ts apps/api/test/member-packages.test.ts`

  Expected: PASS.

- [ ] **Step 6: Commit.** `git add` the migration, the test, both `errors.ts` files and the regenerated `Generated.kt`, then `git commit -m "feat(db): import operator access arms, definer reads and stale-approval recheck"`.

---

### Task 3: Package scaffold, template writer, reader and normaliser

**Files:**
- Create:
  - `packages/member-import/package.json`. Fields: `"name": "@omni/member-import"`, `private`, `"type": "module"`, `exports {".": "./src/index.ts"}`. Dependencies: `@omni/api-contract` and `@omni/booking-domain` as `workspace:*`, `exceljs` as `4.4.0` (exact), `postgres` as `^3.4.9`, `temporal-polyfill` as `^1.0.6`.
  - `packages/member-import/tsconfig.json`, copied from `packages/booking-domain/tsconfig.json`.
  - `packages/member-import/src/template-v1.ts`, `template.ts`, `cells.ts`, `reader.ts`, `normalise.ts` and `index.ts`.
  - `packages/member-import/test/support/workbook.ts`, plus the tests `template.test.ts`, `reader.test.ts` and `normalise.test.ts`.
- Modify:
  - Root `package.json`:
    - devDependency `"@omni/member-import": "workspace:*"`;
    - script `"member-import": "tsx packages/member-import/src/cli.ts"` (cwd stays the repo root);
    - `typecheck`, which gets `&& tsc -p packages/member-import/tsconfig.json`.
  - `pnpm-lock.yaml` (`npx -y pnpm@12.4.1 install`).
  - `.gitignore`: add `*.xlsx` under `# Local files`.

**Interfaces:**
- Produces in `template-v1.ts`:
  - `TEMPLATE_VERSION = 1`;
  - `SHEET = { info: 'מידע', members: 'חברים', packages: 'חבילות' }`;
  - `INFO_LABEL = 'גרסת תבנית'` (A1; the version sits in B1);
  - `DATA_FIRST_ROW = 3`, `TEMPLATE_DATA_ROWS = 3000`;
  - `interface Column { key: string; label: string; kind: 'text' | 'date' | 'number' | 'list'; list?: readonly string[] }`;
  - `MEMBER_COLUMNS` and `PACKAGE_COLUMNS`, with keys, labels and order exactly as the spec §1 tables. `active` is the list `['פעיל', 'לא פעיל']` and `kind` the list `['אישי', 'זוגי', 'ייעוץ']`. `client_id`, `phone` and `partner_client_id` are `text`. Dates use `dd/mm/yyyy`.
- Produces in `template.ts`: `writeTemplate(): Promise<Buffer>`.
  - All three sheets: views `[{ state: 'frozen', ySplit: 2, rightToLeft: true }]` (`מידע` without the freeze).
  - Text columns: `getColumn(n).numFmt = '@'`.
  - Rows 3 to `TEMPLATE_DATA_ROWS + 2`: per-cell `dataValidation = { type: 'list', allowBlank: true, formulae: ['"פעיל,לא פעיל"'] }` (the documented 4.4.0 API).
- Produces in `cells.ts`:
  - `type CellRead = { kind: 'blank' } | { kind: 'text'; text: string } | { kind: 'number'; value: number } | { kind: 'date'; date: Date } | { kind: 'error' }`.
  - `readCell(value: ExcelJS.CellValue): CellRead`:
    - `{richText}` joins its `.text` parts;
    - `{formula|sharedFormula, result}` reads `result`;
    - `{text, hyperlink}` reads `text`;
    - `{error}` is `error`.
  - `normaliseText(s: string): string`:
    - removes `\u200E\u200F\u202A-\u202E\u2066-\u2069\uFEFF`;
    - maps `\u00A0\u2007\u202F` to a space;
    - collapses whitespace and trims (an empty result reads as `blank`).
- Produces in `reader.ts`:
  - `class ImportFileError extends Error { readonly code: 'not_a_workbook' | 'sheet_missing' | 'template_version' | 'header_mismatch' }`.
  - `interface RawRow { rowNumber: number; cells: Readonly<Record<string, CellRead>> }`.
  - `interface RawWorkbook { templateVersion: 1; members: RawRow[]; packages: RawRow[] }`.
  - `readWorkbook(bytes: Uint8Array): Promise<RawWorkbook>`:
    - columns are matched by their row-2 key;
    - an unknown non-blank key, a missing key or a duplicate key is `header_mismatch`;
    - so is a row-1 label that differs after `normaliseText`;
    - a row whose mapped cells are all blank is skipped.
- Produces in `normalise.ts`:
  - `type Norm<T> = { ok: true; value: T } | { ok: false; code: 'missing' | 'malformed' | 'invalid' }`.
  - Functions: `clientId`, `fullName`, `phone`, `localDate`, `activity`, `packageKind`, `wholeNumber` and `shekelsToAgorot`. Each is `(c: CellRead) => Norm<…>`.
    - `localDate` returns `'YYYY-MM-DD'`, a date cell through its UTC components.
    - `packageKind` returns `'personal' | 'couples' | 'counselling'`.
    - `wholeNumber` returns a number ≥ 0.
  - Blank is `missing`; the caller decides what is optional.
- Produces in `test/support/workbook.ts`:
  - `syntheticMobile(n: number): { local: string; e164: string }` gives `050000${pad4(n)}` and `+97250000${pad4(n)}`.
  - `buildWorkbook(members: Record<string, unknown>[], packages: Record<string, unknown>[], opts?: { version?: number; edit?: (wb: ExcelJS.Workbook) => void }): Promise<Buffer>` starts from `writeTemplate()` and fills rows from row 3 by key.

- [ ] **Step 1: Write the failing tests.**

```ts
// template.test.ts
it('the_template_reads_back_as_an_empty_version_1_workbook', async () => {
  expect(await readWorkbook(await writeTemplate())).toEqual({ templateVersion: 1, members: [], packages: [] });
});
it('the_template_sets_rtl_frozen_views_text_formats_and_dropdowns', /* load with exceljs: both data sheets
   views[0] ⊇ {rightToLeft: true, state: 'frozen', ySplit: 2}; numFmt '@' on members client_id/phone/partner_client_id
   and packages client_id; row 3 active → formulae ['"פעיל,לא פעיל"']; kind → ['"אישי,זוגי,ייעוץ"'];
   rows 1-2 = labels/keys; מידע A1 'גרסת תבנית', B1 1 */);
it('two_templates_have_the_same_structure', /* sheet names, rows 1-2, column numFmts and row-3 validations equal */);
// reader.test.ts
it('refuses_bytes_that_are_not_a_workbook', /* rejects with { code: 'not_a_workbook' } */);
it('refuses_a_missing_sheet', /* removeWorksheet(חבילות) → 'sheet_missing' */);
it('refuses_another_template_version', /* B1 = 2 → 'template_version' */);
it('refuses_a_label_that_does_not_match_its_key', /* phone label 'טלפון' → 'header_mismatch' */);
it('matches_columns_by_their_row_2_key_in_any_order', /* swap full_name and phone columns → values read by key */);
it('skips_preformatted_blank_rows', /* row 3 filled; row 4 only formats and validation; row 9 full_name '  ' → members [row 3] */);
it('reads_rich_text_formula_results_and_hyperlinks_as_text', /* full_name richText → 'מנוי בדיקה א';
   client_id {formula:'"0"&"1234"', result:'01234'} → '01234'; phone {text:'0500001234', hyperlink:'tel:0500001234'} → text */);
it('strips_bidi_marks_and_nbsp', /* label 'שם מלא\u00A0' matches; active '\u200Fפעיל\u200F' → text 'פעיל' */);
// normalise.test.ts (it.each tables; text cells unless marked)
// clientId: '01234'→'01234'; '1234'→'1234'; '\u200E01234'→'01234'; '123'→invalid; '123456'→invalid; 'A1234'→invalid;
//           number 1234→malformed; blank→missing
// phone:    '0500001234','050-000-1234','050 000 1234','+972500001234','+972-50-000-1234','972500001234',
//           number 500001234 → '+972500001234'; text '500001234'→invalid; '031234567'→invalid;
//           '+14155550100'→invalid; '05000012345'→invalid; blank→missing
// localDate: date cell Date.UTC(2026,1,28)→'2026-02-28'; Date.UTC(2026,1,28,22,30)→'2026-02-28'; '28/02/2026'→'2026-02-28';
//           '1/2/2026'→'2026-02-01'; '2026-02-28'→'2026-02-28'; '31/02/2026'→invalid; '2026-13-01'→invalid;
//           '02/28/2026'→invalid; '28.02.2026'→malformed; number 46081→malformed; blank→missing
// activity: 'פעיל'→true; 'לא פעיל'→false; 'active','Active'→true; 'inactive'→false; 'כן'→invalid; blank→missing
// packageKind: 'אישי'→personal; 'זוגי'→couples; 'ייעוץ'→counselling; 'personal'→invalid; blank→missing
// wholeNumber: number 12→12; '12'→12; number 12.5→invalid; number -1→invalid; 'שתים עשרה'→malformed
// shekelsToAgorot: number 120→12000; number 120.5→12050; '120.50'→12050; '120.555'→invalid; '-5'→invalid; 'abc'→malformed
// fullName: '  מנוי   בדיקה ' → 'מנוי בדיקה'; 121 characters → invalid; blank → missing
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project domain packages/member-import/`. Expected: FAIL (module `../src/template.js` not found).

- [ ] **Step 3: Implement the modules.** Create the package files, run `npx -y pnpm@12.4.1 install`, then implement `template-v1.ts`, `template.ts`, `cells.ts`, `reader.ts` and `normalise.ts` with the signatures above.
  - Use `ExcelJS.Workbook#xlsx.load` and `#xlsx.writeBuffer`.
  - `shekelsToAgorot` parses text as a decimal string, never as float × 100.
  - Before relying on any other exceljs API, query context7 (`/exceljs/exceljs/v4.4.0`).

- [ ] **Step 4: Run the tests and the type check.** Run `npx vitest run --project domain packages/member-import/` and `npx -y pnpm@12.4.1 typecheck`. Expected: PASS.

- [ ] **Step 5: Commit.** `git add` the new `packages/member-import/` files, `package.json`, `pnpm-lock.yaml` and `.gitignore`, then `git commit -m "feat(member-import): template v1, workbook reader and value normaliser"`.

---

### Task 4: Validator, digest, named report, and the shared issue vocabulary

**Files:**
- Create:
  - `packages/api-contract/src/imports.ts`, exported from `packages/api-contract/src/index.ts`, tested by `packages/api-contract/test/imports.test.ts`;
  - `packages/member-import/src/validate.ts`, `digest.ts`, `report-text.ts` and `report.ts`;
  - `packages/member-import/test/support/raw.ts`, plus the tests `validate.test.ts`, `digest.test.ts` and `report.test.ts`.
- Modify:
  - `apps/api/src/routes/imports.ts:42-61`, where `ISSUE_FIELDS` and `ISSUE_CODES` become `new Set(IMPORT_ISSUE_FIELDS)` and `new Set(IMPORT_ISSUE_CODES)`;
  - `apps/api/test/import-approval.test.ts`, with a new case.

**Interfaces:**
- Produces in `packages/api-contract/src/imports.ts`:
  - `IMPORT_ISSUE_FIELDS`: the existing 8 fields, plus `membership_expires_on`, `consultant_external_key`, `partner_external_key`, `packages`, `kind`, `size`, `level`, `sold_on`, `partner_remaining` and `price_per_workout_minor`, all `as const`.
  - `IMPORT_ISSUE_CODES`: the existing 8 codes, plus `not_listed`, `mismatch` and `cascade`.
  - Types `ImportIssueField` and `ImportIssueCode`.
  - `importShortCode(hex: string): string`. It requires `/^[0-9a-f]{64}$/i` and returns `` `${hex.slice(0, 4)}-${hex.slice(-4)}`.toLowerCase() ``.
- Produces in `validate.ts`:
  - `StaffEntry { staffNumber: number; staffId: string; displayName: string; kind: 'trainer' | 'consultant' }`.
  - `PriceEntry { id: string; kind: 'personal' | 'couples'; size: number; level: number; priceMinor: number }`.
  - `Collision { rowNumber: number; field: 'external_member_key' | 'phone_e164'; code: 'collision' }`.
  - `ValidationContext { cutover: string; staff: StaffEntry[]; prices: PriceEntry[]; collisions: Collision[] }`.
  - `Issue { field: ImportIssueField; code: ImportIssueCode }`.
  - `IncludedMember { rowNumber; clientId; fullName; phone; active: boolean; membershipExpiresOn: string | null; trainerNo: string | null; trainerStaffId: string | null; consultantNo: string | null; consultantStaffId: string | null; partnerClientId: string | null }`.
  - `IncludedPackage { rowNumber; clientId; partnerClientId: string | null; kind; size; level: number | null; soldOn: string; expiresOn: string | null; remaining; partnerRemaining: number | null; listPriceMinor: number | null; pricePerWorkoutMinor: number | null; priceId: string | null }`.
  - `ExcludedRow { sheet: 'members' | 'packages'; rowNumber; clientId: string | null; fullName: string | null; issues: Issue[] }`.
  - `StaffMappings { trainer: Record<string, string>; consultant: Record<string, string> }`, keyed by serial.
  - `Validation { members: IncludedMember[]; packages: IncludedPackage[]; excluded: ExcludedRow[]; orphanPackageRows: number[]; staffMappings: StaffMappings; priceSnapshot: PriceEntry[] }`.
  - `probeKeys(raw: RawWorkbook): { rowNumbers: number[]; clientIds: string[]; phones: string[] }`, from member rows whose client ID and phone both normalise.
  - `validateWorkbook(raw: RawWorkbook, ctx: ValidationContext): Validation`.
- Produces in `digest.ts`:
  - `DigestInput { templateVersion: number; sourceChecksum: string; cutover: string; staffMappings: StaffMappings; priceSnapshot: PriceEntry[]; members: IncludedMember[]; packages: Omit<IncludedPackage, 'priceId'>[]; excluded: { sheet: 'members' | 'packages'; rowNumber: number; codes: string[] }[] }`.
  - `canonicalJson(value: unknown): string`. It sorts keys and writes no whitespace. It throws on non-safe-integer numbers, `undefined`, `Date` and `bigint`.
  - `computeDigest(input: DigestInput): Buffer`. Before hashing it sorts members and packages by `rowNumber`, excluded rows by `(sheet, rowNumber)`, each row's codes (`field:code`), and `priceSnapshot` by `id`. The hash is `sha256(canonicalJson(sorted))`.
- Produces in `report.ts`:
  - `ReportInput { batchId: string; digestHex: string; cutover: string; validation: Validation; staff: StaffEntry[] }`.
  - `writeReport(input: ReportInput): Promise<Buffer>`, with the sheets and headers in the strings list, all RTL.
- Produces in `report-text.ts`: `REPORT_SHEETS`, `FIELD_LABELS: Record<ImportIssueField, string>`, `CODE_TEXT: Record<ImportIssueCode, string>` and `reasonText(issues: Issue[]): string`.

**Validation rules** (in this order):
1. **Normalise.** Normalise every cell. A failed `Norm` becomes `{field, code}`; see the column-to-field map below.
2. **Optional and required fields.** `membership_expires_on`, `consultant_no`, `partner_client_id`, `expires_on`, `partner_remaining` (outside couples) and `session_price` are optional. `active` is required (D352).
3. **Duplicates.** Every member row sharing a client ID gets `external_member_key:duplicate`, and every row sharing a phone gets `phone_e164:duplicate`.
4. **Collisions.** Apply `ctx.collisions`.
5. **Staff.**
   - `trainer_no` must be a `StaffEntry` of kind `trainer`, else `trainer_external_key:foreign`. The same applies to `consultant_no` (`consultant_external_key:foreign`).
   - A trainer is required (`trainer_external_key:missing`) when the member has a partner, or a personal or couples package with `remaining > 0` or `partner_remaining > 0` on their side.
6. **Packages.**
   - `client_id` must match a member row, else `external_member_key:foreign`, and the row is recorded in `orphanPackageRows`.
   - Size: personal and couples use 1/6/12/24/48, else `size:invalid`; counselling uses 1-100.
   - Level: required for personal and couples (`level:missing`); it must be a live price entry, else `level:not_listed`; counselling must leave it blank (`level:invalid`).
   - `sold_on` is required and must be ≤ the cutover (`sold_on:invalid`). `expires_on` must be ≥ `sold_on`.
   - `remaining` must be 0 to `size` (`remaining_workouts:invalid`).
   - Couples: the member's current partner must be on the sheet, else `partner_external_key:mismatch`, fully used packages included. `partner_remaining` is required (`missing`) and must be 0 to `size`.
   - `partner_remaining` outside couples is `partner_remaining:invalid`, and `session_price` outside counselling is `price_per_workout_minor:invalid`.
7. **Couples on the Members sheet.**
   - A partner pointing at the member itself is `partner_external_key:invalid`.
   - A partner not on the sheet is `partner_external_key:foreign`.
   - A one-sided link gives both rows `partner_external_key:mismatch`.
   - Partners whose trainers differ both get `trainer_external_key:mismatch`.
8. **Fixed-point exclusion (D351).** Repeat until nothing changes:
   - A member with an erroring package row (as owner or as the couples partner) gets `packages:cascade`.
   - A member whose partner is excluded gets `partner_external_key:cascade`.
   - A package row of an excluded member with no issue of its own gets `external_member_key:cascade`.
9. **Collect.** Gather the included members and packages, then the excluded rows (with `clientId` and `fullName` when they normalised, for the report only). `staffMappings` takes the serials used by included rows, and `priceSnapshot` the entries used by included packages.

**Column-to-field map:**

| Sheet | Column | Field |
|---|---|---|
| Members | `client_id` | `external_member_key` |
| Members | `full_name` | `display_name` |
| Members | `phone` | `phone_e164` |
| Members | `active` | `active` |
| Members | `membership_expires_on` | `membership_expires_on` |
| Members | `trainer_no` | `trainer_external_key` |
| Members | `consultant_no` | `consultant_external_key` |
| Members | `partner_client_id` | `partner_external_key` |
| Packages | `client_id` | `external_member_key` |
| Packages | `kind`, `size`, `level`, `sold_on`, `expires_on`, `partner_remaining` | the same name |
| Packages | `remaining` | `remaining_workouts` |
| Packages | `session_price` | `price_per_workout_minor` |

- [ ] **Step 1: Write the failing tests.** Build `RawWorkbook` objects with `test/support/raw.ts`, using the context `cutover '2026-11-30'`, trainer serials 12 and 13, consultant 20, and the default price list (personal 12/level 2 at 210000, personal 6/level 1 at 108000, couples 12/level 1 at 288000; personal 12/level 1 is absent).

```ts
it('a_clean_member_with_a_personal_package_is_included', /* member '01234' trainer 12; package personal 12/2 sold 2026-03-01
   remaining 5 → included; listPriceMinor 210000; staffMappings.trainer {'12': T}; priceSnapshot = [that entry] */);
it('in_file_duplicates_exclude_every_row_that_shares_the_value', /* two '01234' rows → both external_member_key:duplicate;
   two rows with one phone → both phone_e164:duplicate */);
it('collisions_from_the_database_exclude_the_member');
it('blank_activity_is_missing', /* → active:missing */);
it('trainer_required_with_workouts_left_or_a_partner', /* personal remaining 1, no trainer → trainer_external_key:missing;
   personal remaining 0 only → included without a trainer; counselling remaining 2 → included without a trainer */);
it('serials_of_the_wrong_kind_or_unknown_are_foreign', /* trainer_no 20 → trainer_external_key:foreign; consultant_no 99 → consultant_external_key:foreign */);
it.each([/* [label, package override, expected issue] */
  ['personal size 7', {size: 7}, 'size:invalid'], ['remaining 13 of 12', {remaining: 13}, 'remaining_workouts:invalid'],
  ['personal level blank', {level: undefined}, 'level:missing'], ['personal 12/1', {level: 1}, 'level:not_listed'],
  ['counselling 101', {kind: 'ייעוץ', size: 101, level: undefined}, 'size:invalid'],
  ['counselling level', {kind: 'ייעוץ', size: 3, level: 2}, 'level:invalid'],
  ['session price on personal', {session_price: 150}, 'price_per_workout_minor:invalid'],
  ['sold after cutover', {sold_on: '01/12/2026'}, 'sold_on:invalid'], ['sold blank', {sold_on: undefined}, 'sold_on:missing'],
  ['expiry before sale', {expires_on: '01/02/2026'}, 'expires_on:invalid'],
  ['partner_remaining on personal', {partner_remaining: 2}, 'partner_remaining:invalid'],
])('package_bounds_%s');
it('counselling_session_price_is_stored_in_agorot', /* session_price 150 → pricePerWorkoutMinor 15000, listPriceMinor null */);
it('a_package_error_excludes_its_member_with_cascade', /* the member gets packages:cascade */);
it('a_package_for_an_unknown_client_id_is_excluded_and_counted', async () => {
  // member '01234' (one clean package) and an extra package row 9 with client_id '1234'
  expect(v.members.map((m) => m.clientId)).toEqual(['01234']);
  expect(v.excluded).toContainEqual(expect.objectContaining({ sheet: 'packages', rowNumber: 9,
    issues: [{ field: 'external_member_key', code: 'foreign' }] }));
  expect(v.orphanPackageRows).toEqual([9]);
});
it('couples_link_must_be_symmetric', /* A→B, B blank → both partner_external_key:mismatch; A↔B → included;
   A→A → partner_external_key:invalid; A→'09999' (not on the sheet) → partner_external_key:foreign */);
it('partners_must_share_the_trainer', /* A trainer 12, B trainer 13 → both trainer_external_key:mismatch */);
it('a_couples_package_names_either_partner_and_needs_partner_remaining', /* couples 12/1 on A, partner_remaining 6 →
   included with partnerClientId B; without partner_remaining → partner_remaining:missing, then A and B are excluded */);
it('couples_packages_without_a_current_partner_are_errors', /* no partner: remaining 3 → partner_external_key:mismatch;
   remaining 0 and partner_remaining 0 → still partner_external_key:mismatch */);
it('cascade_reaches_a_fixed_point', /* A↔B; B's package has an error → B packages:cascade → A partner_external_key:cascade →
   A's clean package external_member_key:cascade */);
// digest.test.ts
it('canonical_json_sorts_keys_and_has_no_whitespace', () => {
  expect(canonicalJson({ b: 1, a: { d: null, c: 'x' } })).toBe('{"a":{"c":"x","d":null},"b":1}');
});
it('canonical_json_refuses_what_it_cannot_pin', /* 1.5, NaN, {a: undefined}, new Date(), 10n → throw */);
it('the_digest_hashes_the_canonical_form', /* computeDigest(tiny) equals createHash('sha256').update(<literal canonical string>).digest() */);
it('the_digest_ignores_input_order', /* shuffled members, packages, excluded, codes and priceSnapshot → same digest */);
it.each([/* the sourceChecksum, cutover, templateVersion, a staff mapping uuid, a snapshot priceMinor, a member phone,
   active, membershipExpiresOn null→'2027-01-31', a package remaining, expiresOn null→'2027-06-15', an excluded row's codes,
   an extra excluded row */])('the_digest_changes_with_%s');
// report.test.ts
it('the_report_names_excluded_members_with_hebrew_reasons', /* sheet 'לא ייובאו' has ['חברים', 5, '01234', 'מנוי בדיקה ד',
   'טלפון נייד: ערך לא תקין'] */);
it('the_summary_carries_counts_orphans_the_full_digest_and_the_short_code', /* 'סיכום' has the digest hex and importShortCode(hex) */);
it('staff_mapping_reads_serial_name_and_role', /* 'מיפוי עובדים' row [12, 'מאמן בדיקה', 'מאמן'] */);
it('every_report_sheet_is_rtl');
// packages/api-contract/test/imports.test.ts
it('import_short_code_is_the_first_and_last_four_hex', () => {
  expect(importShortCode('ABCD' + '0'.repeat(56) + '1234')).toBe('abcd-1234');
  expect(() => importShortCode('xyz')).toThrow();
});
// apps/api/test/import-approval.test.ts (new)
it('issues_sample_passes_the_importer_vocabulary', /* stored [{field:'membership_expires_on',code:'cascade'},
   {field:'packages',code:'not_listed'},{field:'partner_external_key',code:'mismatch'}] → returned unchanged */);
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project domain packages/member-import/ packages/api-contract/` and `npx vitest run --project api apps/api/test/import-approval.test.ts`. Expected: FAIL (missing modules, and `unknown` in place of the new codes).

- [ ] **Step 3: Implement the modules.** Implement `imports.ts` in the contract, then `validate.ts`, `digest.ts`, `report-text.ts` and `report.ts` with the signatures and rules above. Point `apps/api/src/routes/imports.ts` at the shared vocabulary.

- [ ] **Step 4: Run the tests and the type check.** Run the same three commands, plus `npx -y pnpm@12.4.1 typecheck`. Expected: PASS.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(member-import): validator, digest, named report and shared issue vocabulary"`.

---

### Task 5: Operator database layer and CLI: `template`, `stage`, `validate` and `status`

**Files:**
- Create:
  - `packages/member-import/src/db.ts`, `staging.ts`, `paths.ts`, `output.ts` and `cli.ts`;
  - `packages/member-import/.env.op`, holding only:

    ```text
    IMPORT_DATABASE_URL=op://Projects/omni-import-staging/database_url
    IMPORT_OPERATOR_ID=op://Projects/omni-import-staging/operator_id
    ```

  - `packages/member-import/test/cli-args.test.ts` and `paths.test.ts`;
  - `tests/integration/db/support/imports.ts` and `tests/integration/db/import-validate.test.ts`.

**Interfaces:**
- Produces in `db.ts`:
  - `OperatorContext { orgId: string | null; branchId: string | null; operatorId: string; importBatchId: string | null }`.
  - `openOperator(url: string): postgres.Sql`, with `max: 1`, `connection: { application_name: 'omni-import' }` and `onnotice` a no-op.
  - `assertOperatorLogin(sql): Promise<void>`. `select session_user` must be `app_operator`, else `ImportCliError('WRONG_LOGIN')`.
  - `withOperator<T>(sql, ctx, fn: (tx: postgres.TransactionSql) => Promise<T>): Promise<T>`. It runs `SET LOCAL ROLE app_api`, then `set_config(…, true)` for `app.org_id`, `app.branch_id`, `app.acting_role = 'operator'`, `app.operator_id` and `app.import_batch_id`; a null value is set as `''`.
  - `branchOf(sql, operatorId, branchId): Promise<{ orgId: string; timezone: string }>`, through `app.import_branch`.
- Produces in `staging.ts`:
  - `stageBatch(tx, ctx, a: { checksum: Buffer; cutover: string; memberRows: number[]; packageRows: number[] }): Promise<string>`.
    - The batch: `uploaded`, `source_system 'legacy'`, `template_version 1`, `trainer_mappings '{}'` and `source_cutover_at = (cutover::date::timestamp AT TIME ZONE 'Asia/Jerusalem')`, with `row_count`, `valid_count 0`, `error_count 0`, `actor_role 'operator'` and `actor_operator_id`.
    - Skeleton rows hold only the row number and `pending`.
  - `BatchMeta { id; state; checksumHex; cutover: string; templateVersion; approvedDigestHex: string | null; validatedDigestHex: string | null; approvedAt: string | null; version: number }`.
  - `lockBatch(tx, batchId): Promise<BatchMeta>` locks `FOR UPDATE`; a missing batch is `ImportCliError('NOT_FOUND')`.
  - `withdrawApproval(tx, batchId): Promise<void>` is one UPDATE setting `state = 'uploaded'` and nulling `validated_digest` and the three approval columns, as `guard_import_batch` requires.
  - `writeValidation(tx, ctx, batchId, v: Validation): Promise<void>` is set-based (`UPDATE … FROM unnest(…)`).
    - It writes every column of every row, except `import_rows.remaining_workouts`, which stays NULL.
    - Excluded rows get `state 'error'`, `issues` and NULL data.
    - Package rows resolve `import_row_id` and `partner_import_row_id` by the member row number.
    - The batch gets `trainer_mappings`, `price_snapshot`, `valid_count` and `error_count`, counting member rows.
  - `loadDigestInput(tx, batchId): Promise<DigestInput>`. This is the one staging-to-domain mapper. It selects:
    - dates through `to_char(…, 'YYYY-MM-DD')`;
    - the cutover through `to_char(source_cutover_at AT TIME ZONE 'Asia/Jerusalem', 'YYYY-MM-DD')`;
    - money as `::int`, uuids as `::text` and the checksum through `encode(…, 'hex')`;
    - jsonb parsed and re-keyed;
    - codes as sorted `field:code` strings.
  - `markValidated(tx, batchId, digest: Buffer): Promise<void>`.
  - `BatchStatus { id; state; members: { valid; error; pending }; packages: { valid; error; pending }; approved: boolean }` and `batchStatus(tx, batchId): Promise<BatchStatus>`.
- Produces in `paths.ts`:
  - `repoRoot(): string` (`fileURLToPath(new URL('../../../', import.meta.url))`).
  - `assertOutsideRepo(p: string, root = repoRoot()): void`. It compares resolved paths, case-insensitively on win32, and throws `PATH_IN_REPO`.
  - `reportDir(env: NodeJS.ProcessEnv, batchId: string): string`, which is `join(env.LOCALAPPDATA ?? join(homedir(), '.local', 'share'), 'omni-import', batchId)`.
- Produces in `output.ts`:
  - `type CliErrorCode = 'USAGE' | 'WRONG_LOGIN' | 'CONFIRM_REQUIRED' | 'OPERATOR_ID' | 'PATH_IN_REPO' | 'NOT_FOUND' | 'CHECKSUM_MISMATCH' | 'LOCK_BUDGET' | 'IMPORT_ALREADY_EXISTS' | 'IMPORT_NOT_VALIDATED' | 'IMPORT_APPROVAL_REQUIRED' | 'IMPORT_COLLISION' | 'IMPORT_STALE' | 'IMPORT_INVALID'`.
  - `class ImportCliError extends Error { code: CliErrorCode; rows: number[] }`.
  - `formatError(err: unknown): string`:
    - `ImportCliError` → `error <CODE>` and, when there are rows, ` rows 3, 7`;
    - `ImportFileError` → `error IMPORT_INVALID <code>`;
    - a postgres P0001 → `error <message>`;
    - another postgres error → `error SQLSTATE <code>[ <constraint_name>]`;
    - anything else → `error unexpected`.
  - `exitCodeOf(err): 1 | 2`. It is 2 for `USAGE`, `WRONG_LOGIN`, `CONFIRM_REQUIRED`, `OPERATOR_ID` and `PATH_IN_REPO`, and 1 otherwise.
- Produces in `cli.ts`:
  - `CliIo { out(line: string): void; err(line: string): void }`.
  - `main(argv: readonly string[], env: NodeJS.ProcessEnv, io: CliIo): Promise<number>`, which parses with `node:util` `parseArgs` (strict).
  - `requireConfirm(databaseUrl: string, branchId: string, confirm: string | undefined): void`. Hosts `127.0.0.1`, `localhost` and `::1` need nothing; otherwise `confirm` must equal `branchId.slice(0, 8)`, else `CONFIRM_REQUIRED`.
  - Running the file directly sets `process.exitCode`.
  - The commands and their exact output lines:

    | Command | Output |
    |---|---|
    | `template --out <path>` | `template written` |
    | `stage <file> --branch <id> --cutover <YYYY-MM-DD> [--confirm <x>]` | `batch <id> staged: <m> member rows, <p> package rows` |
    | `validate <batch> --file <file> [--confirm <x>]` | the lines below |
    | `status <batch>` | `batch <id> <state>: members <v>/<e>/<p>, packages <v>/<e>/<p>, approved <yes\|no>` |

    `validate` prints these lines, then at most 50 lines of `row <n> (<members|packages>): <field:code>, …`:

    ```text
    batch <id> validated: <i> members included, <x> members left out, <pi> packages included, <px> package rows left out (<o> without a member)
    digest <hex>
    check code <short>
    report written to <dir>
    ```

  - `validate` runs one `withOperator` transaction:
    1. `lockBatch`. An applied batch is `IMPORT_ALREADY_EXISTS`.
    2. A checksum that differs from the batch's is `CHECKSUM_MISMATCH`.
    3. If the batch is approved, `withdrawApproval` first.
    4. Read `import_staff_directory()`, `import_price_list()`, `probeKeys` and `import_collisions`.
    5. `validateWorkbook`, then `writeValidation`.
    6. `computeDigest(await loadDigestInput(tx, id))`, then `markValidated`.

    After commit it writes `report-<batch>.xlsx` into `reportDir`.
- Produces in `tests/integration/db/support/imports.ts`:
  - `IMPORT_URL = roleUrl('app_operator', 'local-only-operator')`.
  - `importEnv(dir: string): NodeJS.ProcessEnv`, which is `{ IMPORT_DATABASE_URL: IMPORT_URL, IMPORT_OPERATOR_ID: randomUUID(), LOCALAPPDATA: dir }`.
  - `runCli(argv, env): Promise<{ code: number; lines: string[] }>`.
  - `ImportWorld { b: Branch; trainer: { staffId: string; serial: number }; trainer2: { staffId; serial }; consultant: { staffId; serial }; manager: Actor; dir: string }`.
  - `seedImportWorld(): Promise<ImportWorld>`, where `dir` is a `mkdtemp(join(tmpdir(), 'omni-import-test-'))`.
  - `writeFile(w, members, packages): Promise<string>`, which calls `buildWorkbook` and writes into `w.dir`.
  - `approveAsManager(w, batchId): Promise<void>`, which goes through `asApi` as the manager, setting `approved_digest = validated_digest`, `approved_by_staff_id` and `approved_at`.
  - `STANDARD_FILE(w)`: the Task 6 fixture data.

- [ ] **Step 1: Write the failing tests.**

```ts
// cli-args.test.ts
it.each([
  ['postgresql://app_operator:x@127.0.0.1:54322/postgres', undefined, 'ok'], ['postgresql://u:x@localhost/p', undefined, 'ok'],
  ['postgresql://u:x@[::1]:5432/p', undefined, 'ok'],
  ['postgresql://u:x@aws-0-eu-central-1.pooler.supabase.com:5432/postgres', undefined, 'CONFIRM_REQUIRED'],
  ['postgresql://u:x@aws-0-eu-central-1.pooler.supabase.com:5432/postgres', 'deadbeef', 'CONFIRM_REQUIRED'],
  ['postgresql://u:x@aws-0-eu-central-1.pooler.supabase.com:5432/postgres', BRANCH.slice(0, 8), 'ok'],
])('require_confirm_%s_%s', /* … */);
// paths.test.ts
it('refuses_paths_inside_the_repo', /* join(repoRoot(), 'x.xlsx') and, on win32, its upper-case form → PATH_IN_REPO; tmpdir() → ok */);
it('the_report_dir_is_under_local_app_data', /* reportDir({LOCALAPPDATA: 'C:\\L'}, id) === join('C:\\L', 'omni-import', id) */);
// import-validate.test.ts
it('template_writes_outside_the_repo_and_refuses_inside', /* exit 0 and readWorkbook ok; --out in the repo → exit 2, 'error PATH_IN_REPO' */);
it('stage_creates_an_uploaded_batch_with_row_numbers_only', async () => {
  // cutover 2026-11-30 → source_cutover_at '2026-11-29T22:00:00.000Z'; state 'uploaded'; source_system 'legacy';
  // every import_rows row pending with num_nonnulls(external_member_key, display_name, phone_e164, active) = 0;
  // import_package_rows pending with num_nonnulls(kind, size, sold_on, remaining) = 0
});
it('stage_refuses_the_same_file_twice', /* second run → exit 1, 'error SQLSTATE 23505 import_batches_source_checksum_key' */);
it('validate_refuses_a_different_file', /* → exit 1, 'error CHECKSUM_MISMATCH' */);
it('validate_stores_values_for_included_rows_and_only_issues_for_excluded_ones', /* synthetic only: row 6 (invalid phone) has
   display_name null and issues [{field:'phone_e164',code:'invalid'}]; row 3 phone '+972500001001', active true,
   mapped_trainer_staff_id = trainer; batch state 'validated', valid_count 4, error_count 1,
   trainer_mappings {trainer:{[serial]: id}, consultant:{[serial]: id}}, price_snapshot holds 3 entries, 32-byte digest */);
it('validate_excludes_members_that_already_exist', /* seedMember with row 4's phone → row 4 phone_e164:collision */);
it('the_validated_digest_equals_a_recompute_from_staging', async () => {
  // STANDARD_FILE plus an orphan package row: leading-zero '01234', a couple with a couples package, counselling price 150,
  // a null expiry, an inactive member
  const hex = await withOperator(sqlOp, ctx, async (tx) => computeDigest(await loadDigestInput(tx, id)).toString('hex'));
  expect(hex).toBe(storedValidatedDigestHex);
});
it('revalidating_an_approved_batch_withdraws_its_approval', /* approve, then validate the same file → approval columns null,
   one audit_log 'import_approval_withdrawn' with actor_operator_id = env.IMPORT_OPERATOR_ID, state 'validated',
   unchanged digest */);
it('status_prints_counts_only', /* exactly one line matching /^batch [0-9a-f-]{36} validated: members 4\/1\/0, packages 4\/1\/0, approved no$/ */);
it('cli_output_never_carries_names_phones_or_client_ids', async () => {
  // template, stage, validate and status with captured lines; remove the tmp dir path, uuids, 64-hex digests and the short code;
  // for every synthetic member, no line contains fullName, local phone, E.164 phone, the phone without its 0, or the client ID
});
it('the_report_is_written_outside_the_repo_and_names_the_members', /* join(dir, 'omni-import', id, `report-${id}.xlsx`):
   'ייובאו' holds the included names and 'לא ייובאו' the excluded one */);
it('the_cli_refuses_a_login_other_than_app_operator', /* IMPORT_DATABASE_URL = DATABASE_URL → exit 2, 'error WRONG_LOGIN' */);
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project domain packages/member-import/` and `npx vitest run --project db tests/integration/db/import-validate.test.ts`. Expected: FAIL (missing modules).

- [ ] **Step 3: Implement the modules.** Implement `db.ts`, `staging.ts`, `paths.ts`, `output.ts` and `cli.ts` with the signatures above. Export `main`, `withOperator`, `openOperator`, `loadDigestInput` and `computeDigest` from `src/index.ts`. Create `.env.op` with the two `op://` lines; create it, don't read it back.

- [ ] **Step 4: Run the tests, the type check and the CLI.**
  - The two test commands from Step 2.
  - `npx -y pnpm@12.4.1 typecheck`.
  - `npx -y pnpm@12.4.1 member-import template --out "$TEMP/omni-template.xlsx"`. Expected: tests PASS, and the command prints `template written`.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(member-import): operator connection, staging, CLI stage/validate/status and named report"`.

---

### Task 6: The apply transaction

**Files:**
- Create:
  - `packages/member-import/src/apply.ts`;
  - `tests/integration/db/import-apply.test.ts` and `tests/integration/db/import-apply-concurrency.test.ts`;
  - `apps/api/test/import-registration-race.test.ts`.
- Modify:
  - `packages/member-import/src/cli.ts`, adding `apply <batch> --digest <hex> [--confirm <x>]`. It prints `batch <id> applied: <m> members, <p> packages, <x> left out` or `batch <id> was already applied: …`.
  - `packages/member-import/src/index.ts`, exporting `applyBatch`.

**Interfaces:**
- Consumes: `withOperator`, `lockBatch`, `loadDigestInput`, `computeDigest`, `ImportCliError` and `formatError` (Task 5), plus `app.import_collisions`, `app.import_recheck` and the import arms (Task 2).
- Produces:
  - `ApplySummary { batchId: string; alreadyApplied: boolean; members: number; packages: number; excluded: number }`.
  - `applyBatch(sql: postgres.Sql, ctx: Omit<OperatorContext, 'importBatchId'>, batchId: string, digestHex: string, opts?: { lockTimeoutMs?: number }): Promise<ApplySummary>`.
    - `lockTimeoutMs` defaults to `5000`, and the CLI never sets it.
    - Tests that park the apply on a held lock pass `30000`, so the park-observe-release window does not race the 5-second limit on CI. The timeout test passes `1000`.
  - `COLLISION_CONSTRAINTS = ['customer_numbers_org_number_key', 'member_records_org_branch_phone_key', 'phone_registry_org_branch_phone_key', 'import_source_links_source_key']`. A 23505 on one of these is mapped to `ImportCliError('IMPORT_COLLISION')`.

**Apply order** (one `withOperator` transaction with `importBatchId = batchId`, first `SET LOCAL lock_timeout` to `opts.lockTimeoutMs` (default `'5s'`) and `SET LOCAL statement_timeout = '120s'`):
1. **Lock the batch.** `lockBatch`. An applied batch returns the summary with `alreadyApplied: true`.
2. **Check state and approval.**
   - A state other than `validated` is `IMPORT_NOT_VALIDATED`.
   - No approval is `IMPORT_APPROVAL_REQUIRED`.
   - A `digestHex` that differs from `approved_digest` is `IMPORT_STALE`.
3. **Recompute the digest.** A `computeDigest(loadDigestInput)` that differs from `validated_digest` is `IMPORT_APPROVAL_REQUIRED`.
4. **Check the lock budget.** More phones than `floor(max_locks_per_transaction × max_connections / 2)` is `LOCK_BUDGET`.
5. **Take the phone locks** in ascending order:

   ```sql
   select count(pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || p, 0)))
   from (select p from unnest($1::text[]) p order by p collate "C" offset 0) s
   ```

   `offset 0` fences the sort before the locks.
6. **Check collisions.** `app.import_collisions` over the included members; any hit is `IMPORT_COLLISION` with its row numbers.
7. **Recheck.** `select app.import_recheck($1)`; P0001 `IMPORT_STALE` propagates.
8. **Insert set-based** (`INSERT … SELECT … FROM unnest(…)`), with ids made by `randomUUID()` in TypeScript and no `RETURNING`:
   - `customers`, with `form_of_address` NULL;
   - `customer_numbers`;
   - `member_records`: `active`, `membership_expires_on` and `import_row_id`. `workout_history_state` is `has_purchase` when the member owns or partners an included personal or couples package, else `unknown`;
   - `phone_registry` (`import_row_id`);
   - `admission_events`: `member_id`, `registry_id`, `register`, `actor_role 'operator'`, `actor_operator_id` (as `register.ts:78-81`, with the operator as actor);
   - trainer and consultant assignments: `valid_from now()`, `reason 'import'`, operator actor;
   - `couples` (`member_a < member_b`, `import_batch_id`), then UPDATE both members' `couple_id`;
   - one `api_operations` row: `request_principal_id = operatorId`, `account_id` NULL, `operation_kind 'import.apply'`, `idempotency_key = batchId`, `request_hash = digest`, `state 'succeeded'`, `http_status 200`, `replay_until now() + interval '1 day'`, `finished_at now()`;
   - `package_sales` for personal and couples only: `source 'import'`, `kind`, `size`, `level`, `price_id` NULL, `price_minor = list_price_minor`, `sold_on`, the member, `couple_id` for couples, `import_row_id` = the member row;
   - `workout_packages`: `count = size`, `used = size − remaining` (the partner's `used = size − partner_remaining`), `purchased_at = (sold_on::timestamp AT TIME ZONE 'Asia/Jerusalem')`, `source 'import'`, `import_row_id` = the owning member's row, `kind`, `sale_id`, a shared `couple_purchase_id` for couples, `price_per_workout_minor` for counselling;
   - `credit_ledger`: `opening +count` per package, and `import_used −used` when `used > 0`, with `reason 'import'`, the operator actor and the `operation_id`;
   - `import_source_links` (`source_system` = the batch's);
   - `import_rows` → `applied` with `member_id`; `import_package_rows` → `applied` with their ids; the batch → `applied`, `applied_at now()`.
9. **Commit.** The deferred checks run at commit.

**Standard file** (`STANDARD_FILE` in `support/imports.ts`). The cutover is 2026-11-30, T is the trainer serial, C the consultant serial, and phones come from `syntheticMobile(1001…)`.

Members:

| Row | Client ID | Name | Status | Details |
|---|---|---|---|---|
| 3 | `01234` | `מנוי בדיקה א` | `פעיל` | membership `31/01/2027`; trainer T; consultant C |
| 4 | `1235` | `מנוי בדיקה ב` | `לא פעיל` | trainer T; partner `1236` |
| 5 | `1236` | `מנוי בדיקה ג` | `פעיל` | trainer T; partner `1235` |
| 6 | `1237` | `מנוי בדיקה ד` | `פעיל` | phone `0311111111`, which is invalid, so the row is excluded |
| 7 | `1238` | `מנוי בדיקה ה` | `פעיל` | no trainer |

Packages:

| Row | Client ID | Kind | Size / level | Sold | Expires | Remaining |
|---|---|---|---|---|---|---|
| 3 | `01234` | `אישי` | 12/2 | `01/03/2026` | `31/12/2026` | 5 |
| 4 | `01234` | `אישי` | 6/1 | `01/07/2026` | – | 0 |
| 5 | `1235` | `זוגי` | 12/1 | `15/06/2026` | `15/06/2027` | 4 (partner 6) |
| 6 | `1238` | `ייעוץ` | 3 | `01/10/2026` | – | 2 (session price 150) |
| 7 | `1237` | `אישי` | 6/1 | `01/05/2026` | – | 6 (cascade) |

- [ ] **Step 1: Write the failing tests.** These go in `import-apply.test.ts`. Each runs stage, validate, `approveAsManager`, then apply (through `runCli` unless it says otherwise).

```ts
it('end_to_end_writes_every_table', async () => {
  // customers + customer_numbers: 4, '01234' kept with its zero, form_of_address null; no customer named 'מנוי בדיקה ד'
  // member_records: 1235 active false; 01234 membership_expires_on '2027-01-31'; workout_history_state
  //   01234/1235/1236 'has_purchase', 1238 'unknown'; import_row_id set
  // phone_registry: 4 rows, registered_by_staff_id null; admission_events: 4 'register', actor_role 'operator',
  //   actor_operator_id = env id
  // trainer_assignments: 01234, 1235, 1236 → T, reason 'import'; consultant_assignments: 01234 → C
  // couples: one row, linked_by_staff_id null, import_batch_id = batch, both couple_id set
  // package_sales: 3 rows, source 'import', price_id null, price_minor 210000 / 108000 / 288000
  // workout_packages (count, used): (12,7), (6,6), 1235 (12,8), 1236 (12,6), 1238 counselling (3,1) with
  //   price_per_workout_minor 15000 and sale_id null
  // purchased_at: 2026-03-01 → '2026-02-28T22:00:00.000Z'; 2026-07-01 → '2026-06-30T21:00:00.000Z';
  //   2026-06-15 → '2026-06-14T21:00:00.000Z'; 2026-10-01 → '2026-09-30T21:00:00.000Z'
  // credit_ledger: per package, sum(delta) = count − used, one 'opening', import_used only where used > 0
  // monthly totals (sum of price_minor by date_trunc('month', sold_on), source in ('sale','import')):
  //   2026-03 210000, 2026-06 288000, 2026-07 108000
  // outbox_events in the branch: 0. audit_log 'import_applied' after_redacted {members: 4, excluded: 1, packages: 4}
  // batch 'applied'; rows applied with member_id; package rows applied with their ids
});
it('applying_twice_prints_the_summary_and_changes_nothing', /* exit 0, 'batch <id> was already applied: 4 members, 4 packages, 1 left out' */);
it('validate_refuses_an_applied_batch', /* → 'error IMPORT_ALREADY_EXISTS' */);
it('apply_refuses_a_digest_other_than_the_approved_one', /* random --digest → 'error IMPORT_STALE', nothing written */);
it('apply_refuses_tampered_staging', /* owner, session_replication_role = replica, changes row 3's phone → 'error IMPORT_APPROVAL_REQUIRED' */);
it('apply_refuses_an_unapproved_batch', /* validated, not approved → 'error IMPORT_APPROVAL_REQUIRED' */);
it.each(['approval_older_than_seven_days', 'approver_grant_revoked', 'snapshot_price_edited', 'mapped_trainer_disabled'])(
  'apply_refuses_a_stale_approval_%s', /* → 'error IMPORT_STALE', nothing written */);
it('revalidating_withdraws_the_approval_so_apply_needs_a_new_one', /* validate again → apply 'error IMPORT_APPROVAL_REQUIRED' */);
it('a_member_registered_after_approval_aborts_the_apply', /* seedMember with row 3's phone → 'error IMPORT_COLLISION rows 3';
   customers of the file names: 0 */);
it('a_second_file_with_the_same_members_collides', /* after apply, a new batch with the file plus one new member →
   the old rows are excluded with collision and only the new member applies */);
it('a_1000_member_batch_applies_in_one_transaction', /* 1000 members, each with a personal 6/1 package: applyBatch resolves;
   1000 member_records, 1000 packages; test timeout 120000 */);
```

These go in `import-apply-concurrency.test.ts`. Use a `connect()` connection to hold locks, and poll `select count(*) from pg_stat_activity where application_name = 'omni-import' and wait_event_type = 'Lock'` until it is 1.

```ts
it('bookings_on_a_mapped_trainer_and_elsewhere_do_not_block_the_apply', /* two open transactions, each running
   insertAppointment (one on T, one on an unrelated trainer) → applyBatch resolves while both are open; both then commit */);
it('a_client_number_registered_mid_apply_rolls_everything_back', async () => {
  // park: another connection holds the default price row `FOR UPDATE`; start applyBatch with { lockTimeoutMs: 30000 }; wait until it waits
  // commit seedMember(b, { clientNumber: '01234' }) with a new phone; release → rejects { code: 'IMPORT_COLLISION' }
  // the file's names: 0 customers; batch still 'validated' and approved; import_rows still 'valid'
});
it('a_lock_held_by_staff_work_times_out_cleanly_and_a_rerun_succeeds', async () => {
  // hold T's provider_profiles row FOR UPDATE; applyBatch with { lockTimeoutMs: 1000 } rejects; formatError(err) === 'error SQLSTATE 55P03';
  // nothing written; release; applyBatch resolves with members 4
});
```

This goes in `apps/api/test/import-registration-race.test.ts`, using `testApp`, `tokenFor` and the integration support helpers through relative imports, as `import-approval.test.ts:1-14` does:

```ts
it('a_registration_of_a_file_phone_waits_for_the_apply_then_finds_it_taken', async () => {
  // park the apply on the price row (lockTimeoutMs 30000); once it waits, POST /api/v1/branches/:b/members as a receptionist with row 3's E.164,
  // client_number '45678' and display_name 'רישום בדיקה'; wait until a second backend waits on an advisory lock
  // (pg_locks, locktype 'advisory', not granted); release → apply resolves, POST → 409 { code: 'PHONE_ALREADY_REGISTERED' }
});
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project db tests/integration/db/import-apply.test.ts tests/integration/db/import-apply-concurrency.test.ts` and `npx vitest run --project api apps/api/test/import-registration-race.test.ts`. Expected: FAIL (`applyBatch` is not exported).

- [ ] **Step 3: Implement `applyBatch`** in `packages/member-import/src/apply.ts` following the apply order. Wire the `apply` command into `cli.ts`.

- [ ] **Step 4: Run the tests.** Run the same commands, plus `npx vitest run --project db tests/integration/db/import-validate.test.ts tests/integration/db/import-access.test.ts`. Expected: PASS.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(member-import): apply transaction with digest, lock and collision checks"`.

---

### Task 7: Import batch list endpoint, contract, OpenAPI, client and bridge

**Files:**
- Modify:
  - `packages/api-contract/src/imports.ts`: add `ImportIssueEntry`, `ImportBatch`, `ImportBatchList`, `ImportBatchListQuery` and `ImportApprovalBody`.
  - `packages/api-contract/src/openapi/manifest.ts`: three routes beside the credit-request entries near :973, plus their component and body schema registrations.
  - `packages/api-contract/openapi.json` (`npx -y pnpm@12.4.1 openapi:generate`) and the Android generated models (`npx -y pnpm@12.4.1 openapi:kotlin`).
  - `apps/api/src/routes/imports.ts`:
    - `ApprovalBody` is replaced by the contract's `ImportApprovalBody`;
    - `loadBatch` becomes `loadBatches(tx, where: SQL, limit: number)`;
    - a new `routes.get('/branches/:branch_id/import-batches', …)`.
  - `packages/api-client/src/client.ts`: add `importBatches`, `importBatch` and `approveImport` after `withdrawCreditRequest`.
  - `apps/desktop/src/shared/bridge.ts:48`: add `'importBatches'`, `'importBatch'` and `'approveImport'` to `ALLOWED_METHODS`.
  - `apps/api/test/import-approval.test.ts`: add the list tests.

**Interfaces:**
- Produces in the contract:
  - `ImportBatch`: `z.object({ id, state: z.string(), validated_digest: z.string().nullable(), row_counts: z.object({ valid, error, pending }), issues_sample: z.array(z.object({ row_number: z.number().int(), issues: z.array(ImportIssueEntry) })), approved_digest: z.string().optional(), approved_at: z.string().optional(), approved_by_staff_id: z.string().optional(), version: z.number().int() })`. This is the current projection.
  - `ImportBatchList = z.object({ batches: z.array(ImportBatch) })`.
  - `ImportBatchListQuery = z.strictObject({ state: z.enum(['validated']).default('validated') })`.
  - `ImportApprovalBody`: the existing `{ approved_digest, expected_version }`.
- Produces three manifest routes, all `branchRead` / `branchMutate`:
  - `GET /branches/{branch_id}/import-batches`, operationId `importBatches`, query `ImportBatchListQuery`, response `ImportBatchList`;
  - `GET /branches/{branch_id}/import-batches/{id}`, operationId `importBatch`, response `ImportBatch`;
  - `POST /branches/{branch_id}/import-batches/{id}/approval`, operationId `approveImport`, body `ImportApprovalBody`, response `ImportBatch`.
- Produces the client methods:
  - `importBatches(branchId: string, role: ActingRole, q?: ImportBatchListQuery): Promise<ImportBatch[]>`;
  - `importBatch(branchId: string, id: string, role: ActingRole): Promise<ImportBatch>`;
  - `approveImport(branchId: string, id: string, b: ImportApprovalBody, role: ActingRole, m?: Mutation): Promise<ImportBatch>`.
- The list route uses `requirePermission(actor.role, 'import.approve')`, reads through `withActor`, filters `state = 'validated'`, orders by `created_at desc`, and returns at most 20 batches.

- [ ] **Step 1: Write the failing tests.** In `apps/api/test/import-approval.test.ts`:

```ts
describe('GET /branches/:branch_id/import-batches', () => {
  it('returns_validated_batches_newest_first_with_the_batch_projection', /* two validated and one uploaded → 2 batches,
     newest first, each with exactly the keys of the GET-one projection */);
  it('needs_import_approve', /* receptionist → 403; fitness_manager → 403 (FAMILY_NO_FITNESS) */);
  it('another_branchs_batches_are_absent', /* batch of branch B, read in branch A → [] */);
  it('never_carries_names_or_phones', /* JSON.stringify(body) contains neither the seeded rows' display_name nor phone_e164 */);
  it('refuses_another_state', /* ?state=uploaded → 400 */);
});
```

Also, in `packages/api-contract/test/openapi.test.ts` the operations listed already follow `ROUTES`, so no edit is needed. Run it to see the three new operations once they are added.

- [ ] **Step 2: Run them and confirm they fail.** Run `npx vitest run --project api apps/api/test/import-approval.test.ts`. Expected: FAIL (404 on the list).

- [ ] **Step 3: Implement the contract schemas, manifest routes, list route, client methods and bridge entries**, with the names above. Regenerate `openapi.json` and the Kotlin models.

- [ ] **Step 4: Run the tests and checks.**
  - `npx vitest run --project api apps/api/test/import-approval.test.ts`
  - `npx vitest run --project domain packages/api-contract packages/api-client`
  - `node scripts/openapi/check.mjs`
  - `npx -y pnpm@12.4.1 typecheck`
  - `npx -y pnpm@12.4.1 test:desktop`

  Expected: PASS; the OpenAPI check reports no drift.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(api): list validated import batches; import routes in the contract, client and bridge"`.

---

### Task 8: Windows approve-only window

**Files:**
- Create: `apps/desktop/src/renderer/branch/ImportApproval.tsx`, tested by `apps/desktop/test/renderer/branch/importApproval.test.tsx`.
- Modify:
  - `apps/desktop/src/renderer/branch/api.ts`: add `importBatches`, `importBatch` and `approveImport`, like `team` and `saveCard`.
  - `apps/desktop/src/renderer/branch/BranchPage.tsx:24`: render `<ImportApproval branchId={branchId} role={role} />` above the team list when `staff.approvesImport`.
  - `apps/desktop/src/renderer/branch/branch.css`, only if the existing classes don't fit; load `frontend-design` first.
  - `packages/client-core/src/staff.ts` (`StaffPowers.approvesImport: has('import.approve')`) and `packages/client-core/test/staff.test.ts` (role table: manager, vice and area manager `true`; fitness manager and receptionist `false`).
  - `packages/strings/src/catalog.he.ts` and `catalog.en.ts`: the nine `importApproval.*` keys, using the Edit tool.
  - The Android `Generated.kt`, regenerated with `npx -y pnpm@12.4.1 strings:kotlin`.

**Interfaces:**
- Consumes: the bridge methods from Task 7; `importShortCode` from `@omni/api-contract`; `useSubmit`, `failureOf` and `useFailureText` (`apps/desktop/src/renderer/app/`); and `ConfirmDialog` (`open`, `title`, `body`, `confirmLabel`, `pending`, `failure`, `onConfirm`, `onClose`).
- Produces: `ImportApproval({ branchId, role }: { branchId: string; role: StaffRole | null }): JSX.Element | null`.
  - It reads `importBatches(branchId, role, { state: 'validated' })` and renders nothing when the list is empty.
  - Each batch shows `row_counts.valid` (`importApproval.included`), `row_counts.error` (`importApproval.excluded`), and `importShortCode(validated_digest)` in a `<bdi>` (`importApproval.code`, with `importApproval.codeHint`).
  - An unapproved batch shows the `importApproval.approve` button, which opens `ConfirmDialog` with title `importApproval.title`, body `importApproval.confirm {count, code}` and confirm label `importApproval.approve`.
  - Confirming submits `{ approved_digest: validated_digest, expected_version: version }` through `useSubmit`, so the idempotency key is kept after a lost answer.
  - An approved batch shows `importApproval.approved` and no button.
  - `VERSION_CONFLICT` or `IMPORT_NOT_VALIDATED` re-reads with `importBatch`, shows `importApproval.changed`, and blocks resending that version (the `useConflictBlock` pattern).

- [ ] **Step 1: Write the failing tests.** Use `installApi` (`test/renderer/calendar/fakeApi.ts`), `render`, `click`, `flush`, `buttonByText` and `powersOf`.

```ts
it('hidden_without_import_approve', /* powersOf('receptionist') → no panel and no importBatches call */);
it('shows_counts_and_the_short_code_without_names', /* batch {valid: 412, error: 9, validated_digest 'abcd…1234'} →
   text has '412', '9', 'abcd-1234'; no element carries a name or phone */);
it('nothing_validated_renders_nothing');
it('approve_confirms_then_posts_digest_and_version', /* click approve → ConfirmDialog body
   'לאשר ייבוא של 412 מנויים עם קוד הבדיקה abcd-1234?' (he); confirm → approveImport(branch, id,
   {approved_digest: <hex>, expected_version: 3}, 'manager', {idempotencyKey: <uuid>}) */);
it('a_lost_answer_resends_with_the_same_key', /* first answer { kind: 'network' }, confirm again → same idempotencyKey */);
it('a_version_conflict_rereads_and_shows_the_changed_notice', /* VERSION_CONFLICT → importBatch called, 'הייבוא השתנה. צריך לבדוק אותו שוב.' shown,
   and a confirm with the old version is not sent again */);
it('an_approved_batch_shows_approved_and_no_button');
```

- [ ] **Step 2: Run them and confirm they fail.** Run `npx -y pnpm@12.4.1 --filter @omni/desktop exec vitest run test/renderer/branch/importApproval.test.tsx` and `npx vitest run --project domain packages/client-core`. Expected: FAIL.

- [ ] **Step 3: Implement the window.** Load `frontend-design`. Then implement `approvesImport`, the strings, `ImportApproval.tsx`, the `api.ts` exports and the `BranchPage` mount. Regenerate the Kotlin strings.

- [ ] **Step 4: Run the tests and checks.**
  - `npx -y pnpm@12.4.1 test:desktop`
  - `npx vitest run --project domain packages/client-core packages/strings`
  - `npx tsx packages/strings/scripts/generate-kotlin.ts --check` (the drift check `scripts/android-gate.sh` runs)
  - `npx -y pnpm@12.4.1 typecheck`

  Expected: PASS.

- [ ] **Step 5: Commit.** Run `git commit -m "feat(desktop): approve-only import window in the Branch section"`.

---

### Task 9: `import_used` contract kind, documentation and handoff

**Files:**
- Modify: `packages/api-contract/src/members.ts:117`, adding `'import_used'` to `CREDIT_ENTRY_KINDS`.
- Modify: `docs/pilot/DATA_MODEL_AND_API.md`:
  - :132 (`workout_packages`): note the `import_used` ledger entry.
  - :187-188 (`import_batches`, `import_rows`): the new columns and `price_snapshot`, nullable personal columns, the `error` row rule, and the new `import_package_rows` row after :188.
  - :348-349: the template v1 workbook, per-member exclusion (D351), validation through `app.import_collisions`, the apply order with phone locks first, `IMPORT_STALE`, and no outbox events.
  - :582-583: add the list route.
  - :587: replace `ImportInput` with the template v1 columns. Under D302, a fully used package is a sale; this supersedes :188's "zero creates no package".
- Modify: `docs/pilot/LAUNCH_READINESS.md`:
  - O4 (:93): add the importer runbook as `template → stage → validate → report via 1Password (D355) → approve in Windows (D354) → apply on cutover night → delete the local workbook and report folder → delete the 1Password item 30 days after go-live` (spec §3, §8).
  - O9 (:103): add a preflight item for applying `20261105000100` and `20261105000200` to staging.
- Modify: `docs/STATUS.md` and `docs/WORKLOG.md` (append-only handoff in the `docs/COLLABORATION.md` format), following `.claude/rules/docs.md` (keep line endings, then `update-manifest` after `git add`). The handoff covers:
  - the Hebrew strings awaiting approval;
  - that the local stack now carries the two migrations, which affects other worktrees;
  - that the staging `app_operator` password and the 1Password item `omni-import-staging` are the user's.

**Interfaces:**
- Consumes: everything above.
- Produces: no new code interfaces.

- [ ] **Step 1: Write the failing test.** In `packages/api-contract/test/contract.test.ts`, add `it('credit_entry_kinds_include_import_used', () => expect(CREDIT_ENTRY_KINDS).toContain('import_used'))`.

- [ ] **Step 2: Run it and confirm it fails.** Run `npx vitest run --project domain packages/api-contract`. Expected: FAIL.

- [ ] **Step 3: Add the kind and update the docs.** Add the kind, regenerate OpenAPI if `CREDIT_ENTRY_KINDS` appears in it (`node scripts/openapi/check.mjs` tells), and update the documents listed above.

- [ ] **Step 4: Run the full gate without a reset.** Run `bash scripts/gate.sh` (the migrations are already applied). Expected:
  - `typecheck ok`;
  - db, api, domain, desktop and hooks all pass, with counts printed;
  - `GATE_ANDROID=1 bash scripts/android-gate.sh` passes the OpenAPI, Kotlin-model and strings drift checks.

- [ ] **Step 5: Commit.** Run `git commit -m "docs: member importer data model, runbook and handoff"`.
