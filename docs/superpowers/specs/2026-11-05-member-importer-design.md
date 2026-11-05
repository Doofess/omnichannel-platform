# Member importer: technical design

**Date:** 2026-11-05. **Base:** `main` at `c5eb422`. **Decisions:** D121, D140, D161, D206, D220, D227, D286, D287, D302, D305, D350-D357. **Status:** agreed with the user on 2026-11-05 (D350-D357); the rulings below are Claude's, drafted by an Opus design pass and compared with an independent Codex sketch.

Today only the approval half exists: the staging tables (`supabase/migrations/20261019000700_ops_notifications_import.sql:269-398`), the approval trigger and audit (`20261019002200_import_approval_capture.sql`), and `GET`/`POST .../import-batches/:id[/approval]` (`apps/api/src/routes/imports.ts`). No template, parser, validator, report or apply exists; the tests fake validated batches in SQL. Under D302 a fully used package is still a sale, which supersedes `docs/pilot/DATA_MODEL_AND_API.md:188` ("zero creates no package").

## 1. Template (version 1)

**Ruling: one `.xlsx` workbook (D350) with three sheets: `מידע`, `חברים` and `חבילות`.** `מידע!B1` holds the template version (`1`). On the data sheets row 1 is the Hebrew label, row 2 the English key, and data starts at row 3. The parser matches on row 2 and refuses the file if row 1 does not match the version's labels. *Why:* staff read Hebrew; the code needs stable keys.

**Ruling: the generated template sets the sheet view to RTL, formats the ID and phone columns as text (`@`), adds dropdowns for enumerated values and freezes rows 1-2.** *Why:* it prevents most format errors at the source.

Members sheet (`חברים`):

| Key | Hebrew | Rule |
|---|---|---|
| `client_id` | מספר לקוח | Required. A **text cell** matching `CLIENT_NUMBER` (`packages/api-contract/src/members.ts:11`), 4-5 digits (D305). A numeric cell is `malformed` (1234 may have been 01234). Unique in the file. |
| `full_name` | שם מלא | Required, trimmed, at most 120 characters. |
| `phone` | טלפון נייד | Required. Accepts `05XXXXXXXX`, `+9725…`, `9725…`, separators, or a numeric `5XXXXXXXX` that lost its zero; output `+9725` and 8 digits. Anything else (including non-Israeli mobiles) is `invalid`. Unique in the file. |
| `active` | סטטוס מנוי | Required (D352): `פעיל` / `לא פעיל` (aliases `active` / `inactive`). Sets the manager switch (D213, D220). |
| `membership_expires_on` | תוקף מנוי | Optional (D206); blank means none recorded. |
| `trainer_no` | מאמן – מספר עובד | Staff serial number (D287). Required when the member has a partner or a personal or couples package with workouts left. |
| `consultant_no` | יועץ – מספר עובד | Optional (D245). |
| `partner_client_id` | בן/בת זוג – מספר לקוח | Optional; see couples. |

Packages sheet (`חבילות`), one row per purchase. It carries every package with workouts left plus every package sold in the 12 months before cutover (D356):

| Key | Hebrew | Rule |
|---|---|---|
| `client_id` | מספר לקוח | Must appear on the Members sheet. |
| `kind` | סוג | `אישי` (personal), `זוגי` (couples) or `ייעוץ` (counselling, D240/D242). |
| `size` | גודל | Personal or couples: 1, 6, 12, 24 or 48. Counselling: 1-100 sessions. |
| `level` | רמה | Personal or couples: required, and kind + size + level must be a live price-list entry, else `not_listed` (D357). Counselling: blank. |
| `sold_on` | תאריך מכירה | Required (D302); not after the cutover date. |
| `expires_on` | תוקף | Optional; blank means no expiry (D161); not before `sold_on`. |
| `remaining` | נותרו | 0 to `size`. Zero imports as a sale with every workout used. |
| `partner_remaining` | נותרו לבן/בת הזוג | Couples only, 0 to `size` (counts follow each member, D215). |
| `session_price` | מחיר לפגישה ₪ | Counselling only, optional; stored in agorot in `price_per_workout_minor`. |

Value rulings:
- **Dates:** a date cell is read through its UTC components into a `PlainDate`; text is accepted as `DD/MM/YYYY` or `YYYY-MM-DD` only. Anything else is `malformed`; an impossible date is `invalid`.
- **Staff by serial number:** a serial must map to a staff member of the organization with a live grant and an enabled provider profile of the right kind in the branch, else `foreign`. The report shows "serial 12 = name" so the manager can check the mapping.
- **No form-of-address column** (LAUNCH_READINESS I9): `customers.form_of_address` stays null, the app uses the slash forms, and members set it themselves (D152).
- **Couples:** the partner link must be symmetric and both rows valid; both partners must share the trainer (D224, D322), else both get `mismatch`. If one partner is excluded the other is excluded with `cascade`. A couples package row names either partner (the sale's `member_id`) and must carry `partner_remaining`; it becomes one sale and two packages with one expiry (D218, D300). The link is kept from the file even when a partner is inactive (D324 governs new staff links). Couples credit with a former partner, or left after an unlink, is an error row.
- **Exclusion is per member (D351):** any error on a member's row, package rows or partner leaves the whole member out. *Why:* no member is half imported.

## 2. Library

**Ruling: exceljs (MIT), pinned to 4.4.0, only in the new package `packages/member-import`.** SheetJS CE on npm (`xlsx@0.18.5`) carries CVE-2023-30533 and CVE-2024-22363, fixed builds ship only from its own CDN, and CE cannot write number formats, dropdowns or RTL views, which the template generator needs. Text cells come back as strings; numeric ID cells are refused, so formatted-value reading is not needed.

## 3. Operator pipeline

**Ruling: a private workspace package `@omni/member-import`** with the template, reader, normaliser, validator, digest, report writer, operator database layer and CLI (`src/cli.ts`, root script `pnpm import <cmd>`). *Why:* `withActor` refuses the operator role (`apps/api/src/db/client.ts:32`), and `registerMember`, `linkPair` and `createPackage` need a staff actor (`apps/api/src/members/register.ts:36`, `apps/api/src/couples/link.ts:30`), so the apply writes its own SQL; a separate package also keeps exceljs out of the Vercel API. A small `withOperator()` mirrors `asApi` in `tests/integration/db/support/db.ts:62-75`: connect as `app_operator`, `SET LOCAL ROLE app_api`, and set the organization, branch, `acting_role=operator`, `app.operator_id` and `app.import_batch_id`.

Commands:
- `template --out <path>` writes a blank, deterministic template.
- `stage <file> --branch <id> --cutover <date>` stores the SHA-256 checksum, creates the batch (`uploaded`, `source_system='legacy'`) and inserts the parsed rows.
- `validate <batch> --file <file>` re-parses (refusing a different checksum), runs the database checks through `app.import_collisions()`, writes the staff mappings and the price snapshot, updates the rows in place (`import_rows` has no DELETE policy), computes the digest, sets `validated` and writes the named report. On an approved batch it first withdraws the approval (audited as `import_approval_withdrawn`).
- `apply <batch> --digest <hex>`: §5.
- `status <batch>` prints counts only.

**Ruling: the digest is SHA-256 over canonical JSON** of the template version, source checksum, cutover, staff mappings and price snapshot, every valid member and package row (all normalised fields), and every excluded row as sheet, row number and issue codes. One function in `digest.ts` serves validate and apply. *Why:* the source checksum binds the excluded content, so excluded people's data never needs to enter the database.

**Database access.** Locally `IMPORT_DATABASE_URL` points at `app_operator` on 127.0.0.1:54322. On staging: `op run --env-file=packages/member-import/.env.op -- pnpm import …`, the file holding only `op://` references for the `app_operator` session-pooler URL (`sslmode=require`) and `IMPORT_OPERATOR_ID`. **Ruling: the CLI refuses any login other than `app_operator`, and outside localhost requires `--confirm <branch-slug>`.** *Why:* the scoped credential (NOINHERIT, NOBYPASSRLS) is the security boundary. Whether staging's `app_operator` has a password is unverified; setting one is the user's action.

**The named report (D355):** `report-<batch>.xlsx`, written outside the git work tree (`%LOCALAPPDATA%\omni-import\<batch>\`), with sheets Summary, Excluded (client ID, name, reasons in Hebrew), Included, Staff mapping and Prices, the full digest and a short code (first and last 4 hex characters). The operator puts it in a 1Password item shared only with the manager's email, expiring after 7 days; the item is deleted 30 days after go-live.

**Approval (D354): an approve-only window in the Windows staff app,** in the Branch section, for roles with `import.approve`, when the branch has a validated, unapproved batch. It shows the existing GET projection (counts, no names) and the short code for the manager to match against the report, and approves through the existing POST with a D278 confirmation and an idempotency key. It needs one new endpoint, `GET /branches/:branch_id/import-batches?state=validated`, with the same projection. No upload, edit or apply. *Why:* the database's self-only approver check (`20261101000200_permission_functions.sql:84-125`) rules out anyone submitting with the manager's token.

## 4. Schema changes

**Migration A (staging and ledger):**
1. `import_rows`: drop NOT NULL on `external_member_key`, `display_name`, `phone_e164` and `remaining_workouts`; add `membership_expires_on`, `consultant_external_key`, `mapped_consultant_staff_id` (FK staff) and `partner_external_key`. CHECK: `valid`/`applied` require key, name, phone and `active`; `error` requires name and phone NULL, so excluded people's details never enter the database.
2. `import_batches`: replace `import_batches_applied_check` (`:312-316`) without `error_count = 0`. `trainer_mappings` becomes `{"trainer":{serial:uuid},"consultant":{…}}`.
3. New `app.import_package_rows` (org, branch, batch, `import_row_id`, `partner_import_row_id`, `row_number`, kind, size, level, `sold_on`, `expires_on`, `remaining`, `partner_remaining`, `list_price_minor`, `price_per_workout_minor`, state, issues, `sale_id`, `package_id`, `partner_package_id`), shape CHECKs per kind, a freeze trigger like `guard_import_row` (`20261019001000_hardening2.sql:38-80`) allowing only valid→applied plus setting the ids from NULL, and RLS like `import_rows`.
4. `couples`: `linked_by_staff_id` nullable, add `import_batch_id` (FK) and a CHECK that exactly one is set. *Why:* an imported link has no staff linker.
5. `credit_ledger`: new `entry_kind` `import_used` (package required, no appointment or reversal, delta < 0, at most one per package, only on `source='import'` packages); `check_package_ledger` becomes `used = consumes − returns + import_used` (`20261019000500_appointments_credits.sql:346-380`), restating SECURITY DEFINER; `import_used` joins `CREDIT_ENTRY_KINDS` with client strings on Windows and Android.
6. An AFTER UPDATE trigger writes one `import_applied` audit row with counts when a batch becomes `applied`.
7. New error codes `IMPORT_COLLISION` and `IMPORT_STALE` (booking-domain and both string catalogues).

**Migration B (operator access):**
- `app.import_applying()`, SECURITY DEFINER: true only for `actor_is_operator()` with `app.import_batch_id` naming a `validated` batch in the context branch whose `approved_digest = validated_digest`.
- Separate PERMISSIVE `<table>_import_insert` policies gated on it plus provenance: customers and customer_numbers; member_records (`import_row_id` not null) and an UPDATE arm for `couple_id`; phone_registry (`import_row_id` not null); admission_events (`actor_role='operator'`); trainer and consultant assignments; couples (`import_batch_id` = the setting); workout_packages (`source='import'`); credit_ledger (`opening` and `import_used` on import packages); api_operations (`operation_kind='import.apply'`).
- `app.import_collisions(batch)`, SECURITY DEFINER, operator only, returning only row number, field and code for client IDs anywhere in the organization, phones registered in the branch, and existing source links.
- New issue fields and codes (`not_listed`, `mismatch`, `cascade`) in `ISSUE_FIELDS`/`ISSUE_CODES` (`apps/api/src/routes/imports.ts:42-61`).

**Migration C (provenance guards, `20261105000300`):** import provenance belongs to the operator's arms alone. `workout_packages_insert` refuses `source = 'import'` and any `import_row_id`; `member_records_insert` refuses an `import_row_id` (as `20261105000210` did for `phone_registry_insert`); `guard_couple_update` also freezes `import_batch_id` outside the operator session.

## 5. The apply transaction

One `db.transaction` through `withOperator`, `SET LOCAL lock_timeout='5s'`, `statement_timeout='120s'`, set-based inserts (`INSERT … SELECT` from staging joined to `unnest` of ids made in TypeScript):

1. Lock the batch `FOR UPDATE`. Already `applied`: print the summary and exit 0. Otherwise require `validated`, `approved_digest = validated_digest = --digest`, an approver still holding a live `import.approve` write grant, and an approval at most 7 days old, else `IMPORT_STALE`.
2. Recompute the digest from staging; a mismatch is `IMPORT_APPROVAL_REQUIRED`.
3. Per-phone advisory locks in ascending E.164 order (`hashtextextended('phone:' || phone, 0)`, as `register.ts:40`), after a preflight that the count fits `max_locks_per_transaction`. They come first among the row locks, as `.claude/rules/migrations.md` orders the phone paths, so the apply cannot deadlock against a staff registration.
4. Re-run `import_collisions`; any hit is `IMPORT_COLLISION` and the whole apply rolls back.
5. `import_recheck`: lock the mapped staff `provider_profiles` `FOR SHARE` in id order and re-check each serial's id, grant and profile, else `IMPORT_STALE`.
6. In the same call, lock the price entries `FOR SHARE` in id order; each must be live with the snapshot price, else `IMPORT_STALE`.
7. Insert `customers` (form of address null) and `customer_numbers`.
8. Insert `member_records` with `active` and `membership_expires_on` from the file, `workout_history_state` `has_purchase` when a personal or couples package is imported else `unknown`, and `import_row_id`.
9. Insert `phone_registry` (`import_row_id`) and `admission_events` `register` with the operator as actor.
10. Insert trainer and consultant assignments (`valid_from = now()`, reason `import`).
11. Insert `couples` (`member_a < member_b`, `import_batch_id`), then both members' `couple_id`.
12. Insert one `api_operations` row (kind `import.apply`, key = batch id, `request_hash` = digest) that every ledger row references.
13. Insert `package_sales` (`source='import'`, `price_id` null, the list-price snapshot, `sold_on`, `couple_id` for couples); counselling has no sale row.
14. Insert `workout_packages`: `count` = size, `used` = size − remaining, `purchased_at` = `sold_on` 00:00 Asia/Jerusalem (else funding order ties, `funding.ts:54`), a shared `couple_purchase_id` for couples.
15. Insert `credit_ledger`: `opening` +count, and `import_used` −used when used > 0.
16. Insert `import_source_links`; set rows `applied` with their ids; set the batch `applied` (the trigger audits it).
17. COMMIT; the deferred checks run (ledger, sale packages, couple trainer, client number required).

**Ruling: no outbox events** (no `couple_linked`, assignment or threshold notices). *Why:* `DATA_MODEL_AND_API.md:349` rules out retrospective notices, and members have no account yet.

## 6. Collisions, re-runs and cutover

- An existing member with the same client ID (anywhere in the organization) or phone (in the branch) is `collision` at validation: excluded and listed, never merged.
- A collision after approval aborts the apply with `IMPORT_COLLISION` (row numbers only); re-validating makes a new digest and needs a new approval.
- The same file again is refused (`import_batches_source_checksum_key`); a corrected or second file is a new, additive batch whose already-imported members collide.
- Applying an applied batch prints its summary.
- **Ruling: cutover** is an export after closing the evening before go-live with the old system frozen, applied that night; an approval is valid for 7 days.

## 7. Tests (synthetic data only, workbooks built in memory)

- **Unit** (`packages/member-import/test`): headers and version; client ID text versus numeric, 4-5 digits, leading zeros; a phone normalisation table; dates (serial, DD/MM/YYYY, ISO, 31/02); activity values and blank; package bounds per kind, counselling, `not_listed`; couples symmetry, shared trainer, cascade; duplicates in the file; digest stability and sensitivity; the report contains names and captured CLI output contains no synthetic name, phone or client ID.
- **Integration** (`tests/integration/db/import-*.test.ts`): end to end (stage, validate, approve as a manager, apply; every table, ledger reconciliation, monthly totals, `purchased_at`, couples, no outbox rows); rollback leaves nothing; concurrency with a booking on a mapped trainer, an unrelated booking, and a staff registration of a phone in the file; re-runs; tenant isolation (another branch's operator, import arms without an approved batch, a manager as `app_api`, the GET without names); digest mismatch and tampering; stale approval (revoked grant, edited price, disabled trainer, older than 7 days, re-validation withdrawing it).
- The approval window: renderer tests for visibility by permission, the short code, the confirmation, idempotency and conflicts.

## 8. Data hygiene

- CLI output carries only the batch id, counts, row numbers, issue codes and the digest; Postgres errors print SQLSTATE and constraint name only.
- Claude never reads the real workbook or report and never selects staging name or phone columns; checks go through `status`.
- The CLI refuses input and output paths inside the repo; the root `.gitignore` gets `*.xlsx`.
- Excluded rows hold no personal data; applied staging rows are the provenance record until a retention policy (Q18); local files are deleted after apply.
- The template labels and report reasons need the user's Hebrew approval (D319, D337).
