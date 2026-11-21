# First-sign-in details form, member fields and member list cards (L25, L27, L29) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Execution worktree:** `.claude/worktrees/details-form`, branch `feat/first-sign-in-details`, created from `docs/change-list-9-decisions` (which is main plus the D461-D473 rows). Every path below is relative to that worktree.

## Answered 2026-11-19

1. **Members who are also staff: D473.** A phone number is a client's or a staff member's, never both. There is no shared form for a person who is both. Task 1c makes the database refuse a client with a staff phone, staff with a client phone, and an import row with a staff phone. The rule is per organization (ruling 12).
2. **Who changes a client's email after registration: D467, "Only the client".** Staff may type it at registration (D466). After that only the client changes it, in Settings (`PATCH /me/details`). The API refuses any staff write of a client's email: the bodies are strict, and the database guard is in Task 3. Both apps show the email to staff as read-only text (Tasks 6, 9b, 11b).
3. **Who sees the details: D467, "As proposed".**
   - Every staff member who can see a client sees the client's gender and age.
   - Staff who may edit the client's names (`members.edit_names` and its reach, D442; a trainer only for their own trainees) also see the birth date and email.
   - Only `staff.admin` holders (managers other than the fitness manager) see a staff member's birth date, email and home address.
   - Clients never see other people's details.
   - Tasks 6 and 6b enforce this in the API projections, with tests per role. Tasks 9b and 11b show only what the projection carries.
4. **Still waiting: the L29 card words** ("אישיים: 3 · זוגיים: 1", "אישיים: צריך לחדש") and every other new Hebrew string below. They stay in the copy table for the user's approval (D471). The PR does not merge before that.

## Spec

Decisions D464, D465, D466, D467, D468, D471 and D473 in `docs/DECISIONS.md`, rows 622-627, 629 and 631, quoted here. Change-list items: L25, L27 and L29 in `docs/superpowers/plans/2026-11-11-android-change-list.md`, lines 63, 65 and 67.

- **D464:**
  - The one-time form-of-address screen becomes a details form. Every person completes it at first sign-in, before using the app.
  - Clients give a full name in at least one language, gender and birth date; email is optional.
  - Staff give full names in Hebrew and in English, gender, birth date, home address and email, all required.
  - Everyone gets an optional round profile photo at the top. Staff also get optional certificates at the bottom.
  - The form opens filled with whatever staff or the import already recorded.
  - Gender replaces the form of address: male reads masculine, female reads feminine, and other and prefer-not-to-say read in the slash form.
  - Revises D149 and D152. On this form only, it also revises D442.
  - Email is for contact only (D376).
  - Both apps.
  - Claude's rulings:
    - An existing account that lacks a required detail meets the form at its next sign-in.
    - Age is computed from the birth date in Asia/Jerusalem and never stored.
    - No minimum age (LAUNCH_READINESS I9).
- **D465:** Gender is one of male, female, other or prefer not to say.
- **D466:**
  - Client phones are registered by the branch, vice and area managers, the chain admin and receptionists. Trainers, consultants and the fitness manager no longer register clients (revises D094).
  - Staff phones are registered by managers other than the fitness manager (`staff.admin`).
  - Registering a client needs the phone and the client number (D286). Names, gender, birth date and email are optional.
  - Ruling: registering staff needs the phone and the roles.
- **D467:**
  - After the form, a person changes their own photo and email in Settings. Staff also change their home address and certificates there.
  - Names, gender and birth date are then changed only by staff with permission.
  - After registration only the client changes their email. Staff cannot.
  - Visibility:
    - Every staff member who can see a client sees the client's gender and age.
    - Staff with `members.edit_names` and its reach also see the client's birth date and email.
    - Only `staff.admin` sees a staff member's birth date, email and home address.
    - Clients never see other people's details.
  - Ruling: for a member, that permission is `members.edit_names` and its reach. For a staff member, it is `staff.admin`.
- **D468:**
  - Import template v3 refuses a row without gender or birth date. Email is an optional column.
  - The three membership plans wait until the user names them. **Nothing in this plan builds them.**
- **D471:**
  - A member card shows a round photo, the name, an active badge, a gender icon, the age and one line of workouts left.
  - A type the member never bought is hidden.
  - A type that was bought and used up shows "needs to renew", marked to stand out. Otherwise the line shows the label and the number.
  - Rulings:
    - "Label: number" ("אישיים: 3 · זוגיים: 1").
    - An expired package with workouts left also reads "needs to renew".
    - Other and prefer-not-to-say get no gender icon.
- **D473:**
  - One phone number belongs either to a client or to a staff member.
  - The following are refused: registering a client with a staff member's phone, registering staff with a client's phone, and an import row with a staff phone.
  - Rulings:
    - The database enforces it, not only the apps.
    - Existing local and staging data that breaks it is fixed before the rule goes on.

**Claude's rulings in this plan** (for the user to overrule; each is repeated in its task):

1. **Who meets the form.** It is shown only to an account linked to a person: a live member binding or an active staff member. An account still waiting for admission goes to the pending screen as today.
2. **Writing the details.** They are written to every person record of the account: each live member binding's customer, and each active staff row. A home address is written only to staff rows.
   - After D473, an account holds both kinds only across organizations, for example staff at one chain and a client at an independent one. Within one organization it never holds both.
   - Such an account gets the staff form (`me_details` prefers the staff row), because the staff form asks for everything the client form asks for.
3. **The account's form of address follows gender.** A trigger keeps each record's form of address and each linked account's form of address equal to the form derived from the last gender written. So `notice_subject_form`, the inbox and the worker keep reading `form_of_address` unchanged.
4. **Backfill.** `masculine` becomes `male` and `feminine` becomes `female`. `prefer_not_to_say` and null stay unset, and the person picks at the form.
5. **Nameless people.** Names are optional at registration (D466), so a person can have no name.
   - `app.name_in` returns the fallback "ללא שם" / "No name yet" when both names are null.
   - The worker does the same through a catalog key.
   - A drift test pins the SQL text to the catalog.
   - A trigger refuses an update that clears both names of a row that had one (`NAME_REQUIRED`).
6. **Member photo.**
   - It belongs to the member record in that branch, with a new media purpose `member_photo` and a small version (D429).
   - Only the member sets or removes it.
   - Staff see it on the list cards through a separate batched photo endpoint, so the list stays fast (D470).
7. **Staff photo and certificates.**
   - Every staff role may own a card for its own photo and certificates. Today only trainers and consultants can (`cardEdit.mediaNeedsRole`).
   - A card is shown to members only for trainers and consultants, as today.
8. **Who checks the details.** Self-service details writes are not audited, as the form-of-address and preferences writes are not today. Staff edits of another person's details are audited.
9. **Workout line.** The L29 line covers personal and couples workouts, as L29 asks; counselling is not shown on the card. It is shown only where `credit` is not null (D133: not for receptionists, nor for a trainer who is not the member's trainer).
10. **Age rule.** The age counts whole years in Asia/Jerusalem. A 29 February birthday counts on 1 March in non-leap years. Both ports use the same explicit rule, pinned by shared vectors.
11. **Birth date range.** From 1900-01-01 to today in Asia/Jerusalem, inclusive. Email is at most 254 characters and matches `^[^\s@]+@[^\s@]+\.[^\s@]+$` after trimming. Home address is 2 to 200 characters after trimming.
12. **D473 scope: per organization.** This follows how phone uniqueness already works:
    - A staff phone is unique per organization (`staff_members_org_phone_key`, `20261101000500_staff_admin.sql:5`).
    - A client phone is unique per branch (`member_records_org_branch_phone_key`, `20261019000200_identity.sql:156`).
    - A client phone in any branch of an organization and a staff phone of that organization collide.
    - Two organizations never see each other's rows (tenant isolation). A global rule would tell a receptionist at one chain that a number is staff at another, so the rule is not global.
13. **Only live records hold a number for the other kind (D473, user 2026-11-19: "Allowed (Recommended)").** A `revoked` member record and a `disabled` staff row do not block the other kind, so a former staff member can join as a client on the same number. Re-enabling such a record (a staff row back to active, a member record back from revoked) is refused with the same error while a live record of the other kind holds the number. Each kind's own unique keys are unchanged. A NULL staff phone never collides.
14. **Existing data.** The Task 1c migration refuses to apply while any organization holds a phone as both kinds. It raises `PHONE_KIND_CONFLICT_IN_DATA` with the count and no phone, so dirty data is never fixed silently. The local seed and the review demo seed already give staff and clients different numbers:
    - `apps/api/test/local-seed/roster.test.ts:32-34` pins every roster phone distinct.
    - `packages/branch-setup/src/demo-cli.ts:25` refuses equal member and trainer numbers.
    - Task 1c proves it on the reset local stack. Task 16 checks staging before the migration reaches it.
15. **Email and home address stay with the person (D467).** A database guard refuses an `app_api` write of `customers.email`, `staff_members.email` or `staff_members.home_address` that does not come through the person's own definer functions (Task 3). Registration still writes a client's email on INSERT (D466).

**Goal:** Every person completes a details form at first sign-in, with gender in place of the form of address. Members and staff get their new fields: gender, birth date, email, home address and photo. Only the D466 roles register phones. A phone is a client's or a staff member's, never both (D473). Each viewer sees only the details D467 allows. The import moves to v3. Member list cards show the photo, badge, gender icon, age and workout line. All of this on the server, Android and Windows.

**Architecture:**
- Data lives on the existing person rows: `app.customers` and `app.staff_members` get gender, birth date and email, and staff rows also get a home address. Nothing in this plan stores an age.
- The member photo sits on `app.member_records` and uses the media slot pattern.
- One shared field rule module provides the gender values, the date, email and address checks, `missingDetails`, `ageOn`, `formForGender` and the L29 `workoutLine`. It has a TS copy, a Kotlin port and one vectors file.
- `/me` carries the details and the old `profile_completion_required` flag, now meaning "the details form is needed".
- A new `PUT /me/details` replaces `PUT /me/signup-profile`. A `PATCH /me/details` covers what the person changes later.
- Staff edits extend the names endpoints to gender and birth date.
- D473 is one SECURITY DEFINER trigger function, `app.guard_phone_one_kind()`, on `app.member_records` and `app.staff_members`. It takes the per-phone advisory lock that every phone path already takes, then looks for the other kind in the same organization. A shared registry table was not chosen: one client phone may sit in several branches of an organization, so a registry would need reference counts. `phone_registry` needs no trigger of its own, because its deferred FK ties each row's phone to its `member_records` row.
- D467 visibility is applied in the API projections (`apps/api/src/members/project.ts`, `apps/api/src/staff/admin.ts`). The apps show only what they receive.

**Tech Stack:**
- Postgres 17: Supabase migrations, RLS, SECURITY DEFINER functions.
- Hono, Drizzle `sql` and postgres-js.
- Zod and OpenAPI 3.1, with generated Kotlin models.
- `@omni/member-import`.
- Kotlin/Compose on Android, React/Electron on Windows.
- vitest, JUnit and Robolectric.
- pnpm 12.4.1 through `npx -y pnpm@12.4.1`.

## Global Constraints

**Shared rules**
- AGENTS.md and `.claude/rules/*` (environment, tools, migrations, strings, android, docs) bind every task.
- D431: each Android change gets its Windows counterpart in the same branch. Members do not use Windows (D145), so the member side of the form, member Settings and the member photo are Android only. The handoff lists them as not paired.
- Business rules live in the domain or shared rule module. Postgres constraints are the final guard (D157).
- Staff writes use expected-version handling, idempotency (`runIdempotent`) and an audit row.
- Task order is the numbering: 1, 1b, 1c, 2, 3, 4, 5, 6, 6b, 7, 7b, 8, 9, 9b, 10, 11, 11b, 12, 12b, 13, 14, 15, 16. A "b" task is a split of the task before it and needs that task's commit. Task 1c (D473) stands on its own and needs no earlier task.

**Windows API calls**
- The Windows renderer reaches the API only through `packages/api-client/src/client.ts` (one method per operation) and the main-process allowlist `ALLOWED_METHODS` in `apps/desktop/src/shared/bridge.ts`. A Windows task that calls a new endpoint adds the method to both, then to the screen's thin wrapper (for members, `apps/desktop/src/renderer/members/api.ts`). `packages/api-client/test/client.test.ts` covers new methods.

**Files and secrets**
- Never read `.env` files.
- Do not open `packages/api-contract/src/openapi/manifest.ts`. Grep for `updateMemberNames` and `updateStaffNames` and edit next to them.

**Migrations**
- Two new files:
  - `supabase/migrations/20261119000200_phone_one_kind.sql` (Task 1c);
  - `supabase/migrations/20261119000300_first_sign_in_details.sql` (Task 3), which must sort after it.
- Before writing either, renumber it after the last file in `supabase/migrations/`. The L26 plan uses `20261119000500_trainee_colours.sql`; whichever merges second renumbers.
- Never edit a migration that is on main.
- SECURITY DEFINER functions use `SET search_path = ''` and schema-qualify every name.
- Every new column gets a CHECK. Every new write path gets an RLS policy or a definer function with tenant and branch checks, plus authorization and tenant-isolation tests.
- Load `supabase-postgres-best-practices` before Tasks 1c and 3.

**Error codes**
- Error codes are bare strings. Each needs an entry in `packages/booking-domain/src/errors.ts` and in both halves of `packages/strings/src/errors.ts`.
- New codes:
  - Task 1: `DETAILS_INVALID` (400), `DETAILS_INCOMPLETE` (400) and `NAME_REQUIRED` (409).
  - Task 1c: `PHONE_IS_STAFF` (409) and `PHONE_IS_CLIENT` (409).
- New import issue code `staff_phone` (Task 1c) goes in `IMPORT_ISSUE_CODES`, `packages/api-contract/src/imports.ts`.
- `PHONE_KIND_CONFLICT_IN_DATA` is raised only by the Task 1c migration. It is not an API code.

**Generated files**
- Generated files are never edited by hand: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/**`, `strings/Generated.kt` and `openapi.json`.
- Regenerate with `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin` and `strings:kotlin`, then check with `openapi:check`.
- New contract fields go last in their schema, so the Kotlin constructor order holds.

**Copy**
- Copy follows `.claude/rules/strings.md`: buttons are gerunds; labels and titles take no period.
- New guidance sentences follow D462: a direct instruction in the reader's form through `g(m, f, slash)`, never "ניתן ל...".
- Both catalogs keep the same keys and placeholders.
- Hebrew is written only with the Write or Edit tools, never from a Bash heredoc.
- Every new Hebrew string is in the "Copy for the user's approval" table below. The PR does not merge until the user approves it (precedent D337).
- Reuse approved keys where the text is the same.

**Android**
- Gradle runs only through `apps/android/gradlew`.
- The gate is `ANDROID_HOME="C:/Users/HighL/AppData/Local/Android/Sdk" bash scripts/android-gate.sh`. That path is `sdk.dir` in the main checkout's `apps/android/local.properties`; the worktree has none.
- Expected gate output: `android: tests ok`, `android: drift ok`, `android: kotlin models ok`, `android: strings ok`, `android: calendar vectors ok`, `apk: ...`.

**Windows and styling**
- Desktop tests: `npx -y pnpm@12.4.1 test:desktop`.
- Typecheck: `npx -y pnpm@12.4.1 typecheck`.
- Load `frontend-design` before any layout or styling: Tasks 8, 9, 9b, 10, 11, 11b, 14 and 15. Keep D143/D144: yellow is never text on white. Icons are Phosphor duotone, mirrored between `ui/AppIcons.kt` and the desktop icon set.

**Local stack**
- Tasks 1c, 3 to 7b, 12b and 13 need the local Supabase stack, already running.
- Only the coordinator runs `npx supabase db reset` and `npx supabase migration up`. Workers never start Docker, Supabase, the API or an emulator.
- Synthetic data only. No live WhatsApp.

**Coordination**
- L28 (`2026-11-19-trainee-list-speed.md`) rewrites `apps/api/src/members/project.ts` and both member lists.
- L30 (`2026-11-19-trainer-books-member-first.md`) changes `MemberSearch.kt`.
- L23 (`2026-11-19-android-change-list-9.md`) changes many `ניתן` strings.
- Whichever branch merges second rebases, then reruns `strings:kotlin` and the OpenAPI generators.

## Copy for the user's approval (before merge)

Approved by the user on November 21, 2026 (the table below).

Hebrew new to this plan; English beside it. `g(m / f / slash)` marks gendered text. Reused approved keys are not listed.

| Key | Hebrew | English |
|---|---|---|
| `details.title` | הפרטים שלך | Your details |
| `details.subtitle` | g(בדוק את הפרטים ומלא את מה שחסר. / בדקי את הפרטים ומלאי את מה שחסר. / בדוק/י את הפרטים ומלא/י את מה שחסר.) | Check your details and fill in what is missing. |
| `details.optional` | לא חובה | Optional |
| `details.gender` | מגדר | Gender |
| `gender.male` | זכר | Male |
| `gender.female` | נקבה | Female |
| `gender.other` | אחר | Other |
| `gender.preferNotToSay` | מעדיף/ה לא לציין (text of the approved `formOfAddress.preferNotToSay`) | Prefer not to say |
| `details.birthDate` | תאריך לידה | Birth date |
| `details.birthDateInvalid` | תאריך הלידה צריך להיות בעבר. | The birth date must be in the past. |
| `details.email` | אימייל | Email |
| `details.emailHelp` | לפנייה בלבד. הכניסה לאפליקציה נשארת בקוד בוואטסאפ. | For contact only. You still sign in with a WhatsApp code. |
| `details.emailInvalid` | כתובת האימייל אינה תקינה. | The email address is not valid. |
| `details.homeAddress` | כתובת מגורים | Home address |
| `details.required` | צריך למלא את השדה הזה. | This field is required. |
| `details.bothNamesRequired` | צריך למלא שם בעברית וגם באנגלית. | Fill in a name in Hebrew and in English. |
| `details.certificates` | תעודות | Certificates |
| `details.save` | שמירה והמשך | Save and continue |
| `details.photoFailed` | g(הפרטים נשמרו, אבל התמונה לא. נסה שוב במסך "הגדרות". / ...נסי שוב... / ...נסה/י שוב...) | Your details were saved, but the photo was not. Try again in Settings. |
| `details.edit` | עריכת פרטים | Edit details |
| `details.editTitle` | עריכת הפרטים של {name} | Edit {name}'s details |
| `account.details` | הפרטים שלי | My details |
| `account.photoAndCertificates` | תמונה ותעודות | Photo and certificates |
| `register.moreDetails` | פרטים נוספים (לא חובה) | More details (optional) |
| `person.noName` | ללא שם | No name yet |
| `memberCard.personal` | אישיים: {n} | Personal: {n} |
| `memberCard.couples` | זוגיים: {n} | Couples: {n} |
| `memberCard.personalRenew` | אישיים: צריך לחדש | Personal: needs to renew |
| `memberCard.couplesRenew` | זוגיים: צריך לחדש | Couples: needs to renew |
| `memberCard.age` | גיל {n} | Age {n} |
| `errors.DETAILS_INVALID` | אחד הפרטים אינו תקין. | One of the details is not valid. |
| `errors.DETAILS_INCOMPLETE` | חסרים פרטי חובה. | Some required details are missing. |
| `errors.NAME_REQUIRED` | לא ניתן למחוק את כל השמות. | All the names cannot be removed. |
| `errors.PHONE_IS_STAFF` | המספר הזה שייך לעובד. מספר יכול להיות של מתאמן או של עובד, לא של שניהם. | This number belongs to a staff member. A number can be a client's or a staff member's, not both. |
| `errors.PHONE_IS_CLIENT` | המספר הזה שייך למתאמן. מספר יכול להיות של מתאמן או של עובד, לא של שניהם. | This number belongs to a client. A number can be a client's or a staff member's, not both. |
| import issue `staff_phone` (`report-text.ts`) | שייך לעובד | |
| import column `gender` | מגדר (values: זכר, נקבה, אחר, לא לציין, or male/female/other/prefer_not_to_say) | |
| import column `birth_date` | תאריך לידה | |
| import column `email` | אימייל | |

The gender icons on the member card use `gender.male` and `gender.female` as their descriptions; no separate keys.

`details.subtitle` uses "מלא/י", not "השלם/י": `.claude/rules/strings.md` skips slash forms of verbs whose masculine form ends in a final letter (השלם).

Keys removed in Task 12b: `formOfAddress.*` and `account.form.*`. `formOfAddress.preferNotToSay` is removed after its text moves to `gender.preferNotToSay`. `cardEdit.mediaNeedsRole` ("only in the trainer or consultant role") is stale once every staff role may upload to its own card (ruling 7); Task 9 stops showing it on the owner's card, and Task 12b removes the key if nothing else uses it.

## Privacy (flag, do not resolve)

The new personal data is birth date, gender, email, home address and member photos.

- **LAUNCH_READINESS I3:** the collection notice must say which fields are mandatory (names, gender, birth date; for staff also address and email) and which are voluntary (photo, certificates, member email). It must also give each field's purpose.
- **LAUNCH_READINESS I9:** each field needs a purpose and a retention period. No minimum age is set, so minors are a counsel item.
- Task 16 adds **O29** to `docs/pilot/LAUNCH_READINESS.md`: "Privacy policy and collection notice name the first-sign-in details (D464-D468)". It is a launch blocker beside O28.
- No field is shown to members about other people. Email is never a sign-in, recovery or code channel (D376).

## Review Focus

1. **An account in two organizations.** After D473 an account holds a client record and a staff record only in different organizations. One `PUT /me/details` must update every linked record and the account's form. Task 3 has the test `set_my_details writes every live customer and active staff row of the account`.
2. **Changing gender later through a staff edit.** The member's notices must switch to the new form at once, because the account form follows the record. Task 3 has the test `staff gender edit moves the bound account's form_of_address`.
3. **A nameless member registered by reception.** The member must read as "ללא שם" in the list, the calendar, the booking sheet and notices, never as an empty row or a crash. Tasks 3 and 4 have the tests `name_in falls back when both names are null` and `nameless member in list, appointment read and rendered notice`.
4. **An old app still sending `form_of_address` or calling `PUT /me/signup-profile` after Task 12b.** It gets `INVALID_REQUEST` or 404, which is acceptable before release, and the PR says so. Until Task 12b, both paths work: Task 5 has the test `signup-profile still works until Task 12b`.
5. **A birth date in the future, or someone born on 29 February.** The form refuses the first, and the age on the card follows the rule on both platforms. The shared vectors in Task 1 cover both: `2004-02-29` gives age 20 on `2025-02-28` and 21 on `2025-03-01`, and tomorrow's date is invalid.
6. **Member photos are private to staff and the member.** Today any member of a branch may select every attached `media_objects` row there. Task 3 narrows that for `member_photo` rows, and `set_member_photo` takes only a row the member uploaded. Tests: `a member cannot select another member's photo row` and `a media row uploaded by another account is refused`.
7. **D473 under a race and across tenants.** A client registration and a staff create of one phone at the same moment must leave exactly one of them. The same phone in two organizations must still be allowed. The guard also runs for the owner, so a seed cannot break the rule. Task 1c has the tests `concurrent client and staff registration of one phone: exactly one commits` and `the same phone is a client in one organization and staff in another`. The refusal tells a receptionist that a number belongs to staff, but only within their own organization. That is no more than `PHONE_ALREADY_REGISTERED` already tells.
8. **Only the client changes their email (D467).** Staff cannot change a client's email through any endpoint, and `app_api` cannot do it with a direct UPDATE. Tests: Task 3 `app_api cannot update customers.email directly; set_my_contact can`, and Task 6 `a staff PATCH of member details with email is 400 INVALID_REQUEST`.
9. **Who sees what (D467).** A trainer who sees a client only through an appointment gets gender and age, and no `birth_date` or `email` key. A receptionist and a fitness manager get no staff birth date, email or home address anywhere: not on cards, not on the team list. Tests: Task 6 `member projection per role (D467)` and Task 6b `staff details reach only staff.admin (D467)`.

---

### Task 1 (worker): the shared details rules (TypeScript)

**Files:**
- Create: `packages/api-contract/src/details.ts`, `packages/client-core/src/details.ts`, `packages/client-core/test/details-vectors.json`, `packages/client-core/test/details.test.ts`
- Modify: `packages/api-contract/src/index.ts` and `packages/client-core/src/index.ts` (exports), `packages/client-core/package.json` (add `"./details": "./src/details.ts"` to `exports`, beside `./staff`), `packages/booking-domain/src/errors.ts`, `packages/strings/src/errors.ts` (three new codes, Hebrew from the table)

**Interfaces:**
- Produces, in `packages/api-contract/src/details.ts`:
  - `GENDERS = ['male', 'female', 'other', 'prefer_not_to_say'] as const`; `type Gender`
  - `Gender` (Zod enum)
  - `BIRTH_DATE_MIN = '1900-01-01'`; `isBirthDate(s: string, today: string): boolean`
  - `EMAIL_MAX = 254`; `isEmail(s: string): boolean`
  - `ADDRESS_MIN = 2`; `ADDRESS_MAX = 200`; `isHomeAddress(s: string): boolean`
  - `formForGender(g: Gender | null): 'masculine' | 'feminine' | 'prefer_not_to_say' | null`
  - `type PersonKind = 'member' | 'staff'`
  - `type DetailField = 'name_he' | 'name_en' | 'names' | 'gender' | 'birth_date' | 'email' | 'home_address'`
  - `missingDetails(kind: PersonKind, d: { name_he: string | null; name_en: string | null; gender: string | null; birth_date: string | null; email: string | null; home_address: string | null }): DetailField[]`. For a member, `'names'` means neither name is present. For staff, each missing name is listed on its own.
  - `ageOn(birth: string, today: string): number` (ruling 10)
  - `type WorkoutPart = { kind: 'personal' | 'couples'; state: 'count' | 'renew'; n: number }`
  - `workoutLine(credit: Credit | null, couples: Credit | null): WorkoutPart[]`, where `Credit = { available: number; expired_unused: number; bought: boolean }`. A credit that is null or has `bought: false` adds nothing. `available <= 0` gives `renew`; otherwise `count` with `n = available`. Personal comes first.
- `client-core/src/details.ts` re-exports these for the desktop. Task 1b ports them to Kotlin.

- [ ] **Step 1: Write `details-vectors.json`.** It has one array per function, `{ in, out }` cases. These must be there:
  - `ageOn("2004-02-29", "2025-02-28") = 20` and `ageOn("2004-02-29", "2025-03-01") = 21`.
  - `ageOn("2000-06-15", "2026-06-14") = 25` and `ageOn("2000-06-15", "2026-06-15") = 26`.
  - `isBirthDate(today + 1 day) = false`; `isBirthDate("1899-12-31") = false`; `isBirthDate(today) = true`; `isBirthDate("2025-02-29") = false` (not a date). Each `isBirthDate` case carries its own fixed `today` in the vector, never the real clock.
  - `isEmail(" a@b.co ") = true`; `isEmail("a@b") = false`; `isEmail("a b@c.co") = false`; a 255-character address is false.
  - `isHomeAddress("x") = false`.
  - `missingDetails('member', all null)` is `['names','gender','birth_date']`.
  - `missingDetails('staff', { name_he: 'דנה', others null })` is `['name_en','gender','birth_date','email','home_address']`.
  - `formForGender('other') = 'prefer_not_to_say'`.
  - `workoutLine`:
    - never bought gives `[]`;
    - `{available: 0, expired_unused: 2, bought: true}` gives renew;
    - personal 3 with couples null gives one count part;
    - personal 0 bought plus couples 1 gives `[renew personal, count couples 1]`.
- [ ] **Step 2:** Write `details.test.ts`, which reads the vectors. Run `npx -y pnpm@12.4.1 test -- details`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the TS module. The age rule: `today.year - birth.year`, minus 1 when `(today.month, today.day) < (birth.month, birth.day)`. Run again: PASS.
- [ ] **Step 4:** Add the three error codes, then run `npx -y pnpm@12.4.1 --filter @omni/strings test` and `npx -y pnpm@12.4.1 test`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(domain): shared details rules and vectors (D464, D465, D471)`.

### Task 1b (worker, Android): the Kotlin port of the details rules

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/PersonDetails.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/PersonDetailsTest.kt`
- Read only: `packages/api-contract/src/details.ts` (Task 1, the reference), `packages/client-core/test/details-vectors.json`, `apps/android/app/src/test/kotlin/dev/omni/pilot/ui/PersonNamesTest.kt` (how a test finds a repo JSON file, lines 30-40).

**Interfaces:** `object PersonDetails { val GENDERS; fun isBirthDate(s: String, today: String): Boolean; fun isEmail; fun isHomeAddress; fun formForGender; fun missingDetails; fun ageOn(birth: String, today: String): Int; fun workoutLine }`, the Task 1 names in camelCase. `workoutLine` takes the generated `MemberCredit?` models once Task 7b adds `bought`; until then it takes a local `data class Credit(val available: Int, val expiredUnused: Int, val bought: Boolean)`, and Task 14 maps the model onto it.

- [ ] **Step 1:** Write `PersonDetailsTest.kt`, which reads every case of `details-vectors.json` by the relative path, as `PersonNamesTest.kt` does. Run the gate (Global Constraints, Android). Expected: `android: tests FAILED` (class missing).
- [ ] **Step 2:** Implement `PersonDetails.kt` with the Task 1 age rule written out by hand, not `java.time.Period`, which differs on 29 February. Run the gate. Expected: `android: tests ok`.
- [ ] **Step 3:** Commit: `feat(android): Kotlin port of the details rules (D464, D471)`.

### Task 1c (worker, effort high, stack up): a phone is a client's or a staff member's, never both (D473)

**How phones are stored today** (checked in the code, so the worker does not need to search):
- A client phone is `app.member_records.phone_e164`, unique per `(organization_id, branch_id)` (`20261019000200_identity.sql:156`).
- `app.phone_registry.phone_e164` repeats it, with a deferred FK to `(organization_id, branch_id, id, phone_e164)` of `member_records` (`:193-195`).
- A staff phone is `app.staff_members.phone_e164`. It is nullable and unique per organization through `staff_members_org_phone_key` (`20261101000500_staff_admin.sql:5`).
- An account's `app_accounts.verified_phone_e164` is global.
- Every path that writes a phone first takes `pg_advisory_xact_lock(hashtextextended('phone:' || <phone>, 0))`:
  - client registration (`apps/api/src/members/register.ts:40`);
  - staff linking (`app.link_staff_for_phone`, `20261101000600_staff_account_link.sql:100`);
  - account recovery (`app.account_recover`, `20261108000300_recovery_both_records.sql`);
  - the import apply (`packages/member-import/src/apply.ts:300-303`);
  - the review demo seed (`packages/branch-setup/src/demo.ts:40-43`).

**Files:**
- Create:
  - `supabase/migrations/20261119000200_phone_one_kind.sql` (renumber per Global Constraints).
  - `tests/integration/db/phone-one-kind.test.ts`.
  - `apps/api/test/phone-one-kind.test.ts`.
- Modify:
  - `packages/booking-domain/src/errors.ts`: `PHONE_IS_STAFF: 409` and `PHONE_IS_CLIENT: 409`, beside `STAFF_PHONE_TAKEN`.
  - `packages/strings/src/errors.ts`: both halves, Hebrew from the copy table, written with the Edit tool.
  - Import, so that an import row with a staff phone is refused (D473):
    - `packages/api-contract/src/imports.ts`: `IMPORT_ISSUE_CODES` gains `'staff_phone'`, last.
    - `packages/member-import/src/validate.ts:31-35`: `Collision.code` becomes `'collision' | 'staff_phone'`.
    - `packages/member-import/src/cli.ts:233`: the row type takes `Collision['code']`.
    - `packages/member-import/src/report-text.ts:91`: `staff_phone: 'שייך לעובד'`, beside `collision`.
    - `packages/member-import/src/apply.ts` needs no change. A `staff_phone` hit at apply raises `IMPORT_COLLISION` with its row numbers, as `collision` does today.
  - Android: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/RegisterMemberModel.kt:298-305` (`registerFailed`) and `apps/android/app/src/main/kotlin/dev/omni/pilot/staff/StaffWindowModel.kt:67` (`BACK_TO_FORM` gains `"PHONE_IS_CLIENT"`).
  - Windows: `apps/desktop/src/renderer/members/RegisterMemberDialog.tsx:104,121` and `apps/desktop/src/renderer/staff/StaffWindow.tsx:97`.
  - `tests/integration/db/account-recovery.test.ts:391-600`, the D389 block `account_recover moves both records of a person (D389)`. Its tests seed one phone as both a member and a staff member of one organization, which the guard now refuses.
    - Delete each test that needs such a person.
    - Keep each test that does not.
    - Add the two recovery refusals listed in Step 1.
    - Leave the both-records code in `app.account_recover` in place. It is unreachable within an organization now. Removing it is a later clean-up, and Task 16 notes it.
- Tests: the new test files, `packages/member-import/test/validate.test.ts`, `packages/member-import/test/report.test.ts`, `tests/integration/db/import-validate.test.ts`, `apps/android/app/src/test/kotlin/dev/omni/pilot/members/RegisterMemberModelTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/staff/StaffWindowModelTest.kt`, `apps/desktop/test/renderer/members/register.test.tsx` and `apps/desktop/test/renderer/staff/staff.test.tsx`.

**Interfaces:**
- Produces:
  - `app.guard_phone_one_kind() RETURNS trigger`: plpgsql, SECURITY DEFINER, `SET search_path = ''`. It is attached as `member_records_phone_one_kind` (BEFORE INSERT OR UPDATE OF phone_e164 and the status column ON app.member_records) and `staff_members_phone_one_kind` (BEFORE INSERT OR UPDATE OF phone_e164 and the status column ON app.staff_members), each `FOR EACH ROW WHEN (NEW.phone_e164 IS NOT NULL)`; the function returns early when NEW is not live (revoked or disabled).
  - It raises `PHONE_IS_STAFF` (a client phone that a staff row of the organization holds) or `PHONE_IS_CLIENT` (a staff phone that a member record of the organization holds), with plain `RAISE EXCEPTION '<CODE>'` (P0001), so `mapPgError` (`apps/api/src/http/problem.ts:51`) maps it with no API code change.
  - A new body of `app.import_collisions` (copied whole from `20261105000210_import_operator_access_fix.sql:10`, the latest). It gains one more UNION arm, `field = 'phone_e164'`, `code = 'staff_phone'`, for a phone held by `app.staff_members` with `organization_id = app.ctx_org()`. Its signature and grants are unchanged.
- Scope (ruling 12): the same organization, every branch. Only live rows block the other kind; re-enabling a row is checked too, so the triggers also fire on the status column (ruling 13; read the exact status column names and values in the migrations). The guard is not judged on `current_user`, unlike `guard_staff_phone`, so it binds the owner, the seeds and the import too.

- [ ] **Step 1: Load `supabase-postgres-best-practices`.** Then write the failing tests.
  - `tests/integration/db/phone-one-kind.test.ts`. Use `seedBranch`, `seedBranchIn`, `seedMember(b, { phone })`, `seedStaff(orgId, phone)`, `randomPhone` from `support/fixtures.ts` and `expectRule` from `support/db.ts`. Each item is one test.
    - `a member record with a staff phone of the organization raises PHONE_IS_STAFF`, also when the member is in another branch of that organization.
    - `a staff row with a member phone of the organization raises PHONE_IS_CLIENT`.
    - `changing a staff phone to a member phone raises PHONE_IS_CLIENT`, as the owner.
    - `changing a member phone to a staff phone raises PHONE_IS_STAFF`, as the owner.
    - `a disabled staff row does not block a client with its phone, and a revoked member record does not block staff with its phone` (ruling 13).
    - `re-enabling a disabled staff row whose phone a live member record holds raises PHONE_IS_CLIENT`, and `restoring a revoked member record whose phone a live staff row holds raises PHONE_IS_STAFF` (ruling 13).
    - `a staff row with a NULL phone never collides`.
    - `the same phone is a client in one organization and staff in another` (allowed: tenant scope, ruling 12).
    - `concurrent client and staff registration of one phone: exactly one commits`. Use two separate owner connections, as `concurrency.test.ts` does. Transaction A inserts the member record and holds; transaction B inserts the staff row and blocks on the phone lock. A commits, and B gets `PHONE_IS_CLIENT`. Run it in both orders.
    - `import_collisions reports staff_phone for a staff phone of the organization and nothing for a staff phone of another organization` (as `app_operator`, following `import-validate.test.ts:210-216`).
    - `account_recover of a member to a staff member's number raises PHONE_IS_STAFF`.
    - `account_recover of a staff member to a member's number raises PHONE_IS_CLIENT`.
  - `apps/api/test/phone-one-kind.test.ts`:
    - `a receptionist registering a client with a staff member's phone gets 409 PHONE_IS_STAFF, and nothing is written` (no customer, customer number, member record or registry row).
    - `a manager creating staff with a client's phone gets 409 PHONE_IS_CLIENT, and no staff row or grant is written`.
    - `two concurrent requests, POST members and POST staff with one phone: one 201, one 409 with the other kind's code`.
    - `a receptionist of organization A registers a phone that is staff in organization B: 201`.
  - `packages/member-import/test/validate.test.ts`: `a staff_phone collision marks the row excluded with phone_e164/staff_phone`.
  - `packages/member-import/test/report.test.ts`: `the report text names שייך לעובד`.
  - Android:
    - `RegisterMemberModelTest`: `PHONE_IS_STAFF keeps the form open with the phone and shows the error`.
    - `StaffWindowModelTest`: `PHONE_IS_CLIENT goes back to the form`.
  - Windows:
    - `register.test.tsx`: `PHONE_IS_STAFF returns to the form and shows errors.PHONE_IS_STAFF under the phone`.
    - `staff.test.tsx`: `PHONE_IS_CLIENT returns to the add form`.
- [ ] **Step 2:** Coordinator: `npx -y pnpm@12.4.1 test:db -- phone-one-kind` and `npx -y pnpm@12.4.1 test:api -- phone-one-kind`. Expected: FAIL (no guard).
- [ ] **Step 3: Write the migration, in this order.**
  1. **The data check.** A `DO` block counts the pairs (`app.member_records m JOIN app.staff_members s ON s.organization_id = m.organization_id AND s.phone_e164 = m.phone_e164`). If the count is above 0 it runs `RAISE EXCEPTION 'PHONE_KIND_CONFLICT_IN_DATA: % pairs', n`. Never put a phone in the message (ruling 14).
  2. **The guard function.**
     - It runs `PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone:' || NEW.phone_e164, 0))`. The lock is re-entrant, so the API paths that already hold it are unaffected.
     - The check is a separate statement after the lock. Under READ COMMITTED (the API's level; nothing in `apps/api/src` sets another), it sees a competing transaction's commit.
     - On `member_records` it checks `app.staff_members` with the same `organization_id` and `phone_e164`. On `staff_members` it checks `app.member_records` the same way.
     - On UPDATE it acts only when the phone changes (`NEW.phone_e164 IS DISTINCT FROM OLD.phone_e164`).
  3. **The two triggers.** Name them so they sort after the existing guards (`staff_members_ceiling_guard`, `staff_members_phone_guard` and `staff_members_phone_held_guard`). A write those refuse is still refused with FORBIDDEN or `PHONE_CHANGE_NEEDS_RECOVERY`.
  4. **Grants.** `REVOKE ALL ON FUNCTION app.guard_phone_one_kind() FROM PUBLIC`. A trigger function needs no EXECUTE grant to fire.
  5. **`CREATE OR REPLACE app.import_collisions`** with the new arm. Keep the `ORDER BY hits.row_number, hits.field`.
  6. **A comment** that D473 makes D389's "other record" case impossible within an organization.
- [ ] **Step 4:** Implement the app sides:
  - Android `registerFailed`: `"PHONE_IS_STAFF" -> it.copy(confirming = false, error = code)`. The form stays and shows the catalog text.
  - Desktop `RegisterMemberDialog.tsx`: add `'PHONE_IS_STAFF'` to the line-104 `setStep('form')` condition. Show `failureText(regFailure)` under the phone field.
  - Both staff screens: add `PHONE_IS_CLIENT` beside `STAFF_PHONE_TAKEN`.
  - The import changes listed under Files.
  - Rewrite the D389 block.
- [ ] **Step 5:** Coordinator: `npx supabase migration up`. Expected: applies (local data is clean). Then:
  - `npx -y pnpm@12.4.1 test:db`, `test:api`, `test`, `test:desktop`, `typecheck`, `--filter @omni/strings test`, `strings:kotlin`, `openapi:check` and the Android gate. Expected: all pass.
  - Another fixture may give one phone both kinds in one organization. In that case, give it a second `randomPhone()`. If the test is about that duality, make it expect the refusal. List each such change in the report.
- [ ] **Step 6: The seed data check.** Coordinator, on the local stack:
  1. Run `npx supabase db reset`.
  2. Run `npx -y pnpm@12.4.1 seed:local`.
  3. Run `SETUP_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:54322/postgres REVIEW_LOGINS='[{"phone_e164":"+972500000901","code":"111111"},{"phone_e164":"+972500000902","code":"222222"}]' npx -y pnpm@12.4.1 review:seed-demo`. These are synthetic numbers.
  4. Run `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -c "select m.organization_id, count(*) from app.member_records m join app.staff_members s on s.organization_id = m.organization_id and s.phone_e164 = m.phone_e164 group by 1"`.

  Expected: both seeds succeed (neither hits the guard), and the query returns `(0 rows)`.
  - If a seed hits `PHONE_IS_STAFF` or `PHONE_IS_CLIENT`, fix the seed's phone assignment, not the guard:
    - `apps/api/src/local-seed/roster.ts:48-59` (`LOCAL_PHONES`);
    - `apps/api/src/local-seed/notices.ts:11` (`MANAGER_PHONE`);
    - `scripts/android/device-setup.mts:17`;
    - `packages/branch-setup/src/demo.ts`.
  - Then extend `apps/api/test/local-seed/roster.test.ts:32-34` so it also covers the manager phone.
- [ ] **Step 7:** Commit: `feat(db): a phone is a client's or a staff member's, never both (D473)`.

### Task 2 (coordinator): the copy

**Files:** `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, regenerated `Generated.kt`

- [ ] **Step 1:** Add every key from the "Copy for the user's approval" table, apart from the import columns and errors, with the Edit tool. Put them in a new block after `names.*`, plus `account.details` and `account.photoAndCertificates` next to `account.myCard`. Use `g()` for the gendered keys. Do not remove `formOfAddress.*` or `account.form.*` yet.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 strings:kotlin`, then `npx -y pnpm@12.4.1 --filter @omni/strings test`. Expected: PASS, catalogs in parity.
- [ ] **Step 3:** Commit: `feat(strings): details form, gender and member card copy, pending approval (D464, D471)`.

### Task 3 (worker, effort high, stack up): the migration

**Files:**
- Create: `supabase/migrations/20261119000300_first_sign_in_details.sql` (renumber per Global Constraints), `tests/integration/db/person-details.test.ts`
- Modify:
  - `tests/integration/db/profile-cards.test.ts:763-865`. The `reception_phone_e164` cases become a check that the column and the function output are gone.
  - `apps/api/test/branch-info.test.ts:316-336`: the test writes and reads `reception_phone_e164` as owner; keep only the `INVALID_REQUEST` half. `apps/api/src/branch-info/load.ts:121`: drop the comment about the column.
  - `packages/booking-domain/src/roles.ts:76-77`: `'members.register'` becomes `[R, ...FAMILY_NO_FITNESS]` (receptionist, manager, vice_manager, area_manager, chain_admin) and the D442 comment no longer ties names to registering. This lands with the migration because `tests/integration/db/roles-permissions.test.ts` (`equals ROLE_PERMISSIONS`) compares the SQL rows with this map.

**Interfaces:**
- Consumes:
  - `app.person_names_sync` (`20261117000100_names_two_languages.sql:57`), `app.name_in` (`:87`) and `app.set_member_names` (`:122`).
  - The insert policies `customers_insert` (last created in `20261024000500_member_admin.sql:156`), `member_records_insert` (last altered in `20261105000300_import_provenance_guards.sql:26`) and `phone_registry_insert` (`20261105000210_import_operator_access_fix.sql:55`).
  - `customer_numbers_insert` (`20261101000400_customer_numbers.sql:91-92`) already checks `app.actor_can('members.register')`, so the row deletion alone narrows it.
  - The import policy `customers_import_insert` (`20261105000200_import_operator_access.sql:304-307`).
  - The media policies `media_objects_select`, `media_objects_insert` and `media_objects_update` (`20261025000300_media_cards_branch_info.sql:528-539`). Today they let any member of the branch read every attached row and let only staff insert and update.
  - The worker grants (`20261019002900_worker_role.sql:49-56`).
  - `app.public_branch_info` (`20261116000200_media_small_versions.sql:67-103`).
  - Error mapping: `apps/api/src/http/problem.ts:51` turns a `RAISE EXCEPTION '<CODE>'` (SQLSTATE `P0001`) into that API code. Any other SQLSTATE is not mapped, so every rule the functions raise uses plain `RAISE EXCEPTION '<CODE>'`.
- Words used below: an account's **live member binding** is an `app.member_auth_bindings` row with `revoked_at IS NULL`; an **active staff row** is `app.staff_members` with `state = 'active'` and `account_id` = the account.
- Produces (later tasks rely on these names):
  - `app.customers`: `gender text`, `birth_date date` and `email text`.
  - `app.staff_members`: `gender`, `birth_date`, `email` and `home_address text`.
  - `app.app_accounts.details_confirmed_at timestamptz`.
  - `app.member_records`: `photo_media_id uuid` and `photo_purpose text GENERATED ALWAYS AS ('member_photo') STORED`, with the composite FK `(organization_id, branch_id, photo_media_id, photo_purpose)` to `media_objects` and a unique partial index.
  - The media purpose `member_photo` and its small purpose `member_photo_small`.
  - `app.import_rows`: `gender`, `birth_date` and `email`.
  - `app.form_for_gender(text) RETURNS text` (IMMUTABLE).
  - `app.me_details() RETURNS jsonb`. It returns `{ kind, name_he, name_en, gender, birth_date, email, home_address, confirmed }` for the staff row (first by id) if the account has an active one, else for the customer of the first live binding, else `null`.
  - `app.set_my_details(p_name_he text, p_name_en text, p_gender text, p_birth_date date, p_email text, p_home_address text) RETURNS bigint` (the new account version). It writes rulings 1 and 2, sets `details_confirmed_at = now()`, raises `UNAUTHENTICATED` without a session and `NOT_FOUND` for an account with no live member binding and no active staff row. It raises `DETAILS_INVALID` for a birth date after today in Asia/Jerusalem (`(now() AT TIME ZONE 'Asia/Jerusalem')::date`).
  - `app.set_my_contact(p_email text, p_home_address text, p_set_email boolean, p_set_address boolean) RETURNS bigint`.
  - `app.set_member_details(p_member_id uuid, p_expected_version bigint, p_gender text, p_birth_date date) RETURNS bigint`. It has the reach of `set_member_names` and the same Asia/Jerusalem future-date refusal.
  - `app.set_member_photo(p_member_id uuid, p_media_id uuid) RETURNS bigint`. Only `app.actor_member_id() = p_member_id` may call it, and a non-null `p_media_id` must be a row of the member's branch with `uploaded_by_account_id = app.ctx_account()` (`FORBIDDEN` otherwise), so a member cannot attach someone else's upload.
  - `app.guard_person_contact() RETURNS trigger` (SECURITY INVOKER, `SET search_path = ''`, the `guard_staff_phone` pattern of `20261019002500_staff_phone.sql:22-37`, judged on `current_user`). It is attached as:
    - `customers_contact_guard`: BEFORE UPDATE OF email ON `app.customers`.
    - `staff_members_contact_guard`: BEFORE UPDATE OF email, home_address ON `app.staff_members`.
    - It raises `FORBIDDEN` when `current_user = 'app_api'` and the value changes. The person's definer functions (`set_my_details`, `set_my_contact`) run as the owner and pass. An INSERT is not guarded, so registration keeps writing a client's email (D466). This is D467's "only the client changes their email" in the database (ruling 15).

- [ ] **Step 1: Load `supabase-postgres-best-practices`.** Then write `person-details.test.ts` as `owner` and as `app_api` actors, using `seedStaffActor` and `seedBranchIn` from `tests/integration/db/support/fixtures.ts`. Each item below is one test.
  - **Checks:**
    - `gender check refuses 'x' on customers and staff_members` (23514).
    - `birth_date before 1900 is refused`.
    - `email over 254 or without @ is refused`.
    - `home_address on customers does not exist`.
  - **Form sync:**
    - `setting gender to female sets customers.form_of_address to feminine and the bound account's form to feminine`.
    - `staff gender edit moves the bound account's form_of_address`.
    - `gender null leaves an existing form_of_address`.
  - **Backfill:** `masculine becomes male, prefer_not_to_say stays null` (run the backfill statement on a seeded row in a transaction).
  - **Names:**
    - `a customer insert with no names is allowed and display_name is null`.
    - `name_in falls back when both names are null` (`'he'` gives `ללא שם`, `'en'` gives `No name yet`).
    - `an update that clears both names of a named row raises NAME_REQUIRED` (`expectRule(..., 'NAME_REQUIRED')`, SQLSTATE P0001).
  - **`members.register` narrowing (D466):**
    - Acting as a trainer, a consultant and a fitness manager, an insert into `customers`, `member_records`, `phone_registry` and `customer_numbers` fails with RLS (42501).
    - As a receptionist, a manager, a vice manager, an area manager and the chain admin, each succeeds.
    - `role_permissions` no longer holds the three removed rows.
  - **`set_my_details`:**
    - `set_my_details writes every live customer and active staff row of the account`. Use one account bound as a member in two organizations, plus a staff row in a third organization. D473 (Task 1c) refuses one phone as both kinds within an organization, so the staff row cannot be in either of the first two.
    - `writes home_address only to staff rows`.
    - `sets details_confirmed_at`.
    - `refuses without a session`.
    - `refuses an account with only a pending admission` (`NOT_FOUND`).
    - `refuses tomorrow in Asia/Jerusalem and accepts today` (compute both dates in the test from `now() AT TIME ZONE 'Asia/Jerusalem'`, so it holds at any hour of the run).
    - `another account's rows are untouched` (tenant isolation).
    - `a revoked binding's customer and a disabled staff row are untouched`.
  - **`me_details`:**
    - `me_details prefers the staff row` (the staff row in one organization, the member binding in another; ruling 2).
    - `returns null for an account with only a pending admission`.
  - **`set_member_details`:**
    - `a trainer edits only their own current trainee` (another trainee gives FORBIDDEN).
    - `a receptionist in another branch is refused` (branch isolation).
    - `the version moves`.
  - **`set_member_photo`:**
    - `only the member themself`.
    - `a staff_photo media row is refused by the FK purpose`.
    - `a media row of another branch is refused`.
    - `a media row uploaded by another account is refused`.
  - **Member photo media rows:**
    - `a member inserts and updates their own pending member_photo row`.
    - `a member cannot insert a staff_photo row`.
    - `a member cannot select another member's photo row` (attached, same branch).
    - `a member still selects attached staff_photo and certificate rows` (no change for cards).
    - `staff of the branch select member_photo rows; staff of another branch do not`.
  - **Email and address stay with the person (D467, ruling 15):**
    - `app_api cannot update customers.email directly; set_my_contact can` (FORBIDDEN as `app_api` with a staff actor of the branch who holds `members.edit_names`).
    - `app_api cannot update staff_members.email or home_address directly, even with staff.admin`.
    - `set_my_details and set_my_contact write email through the guard`.
    - `an INSERT of a customer with an email as app_api is allowed` (registration, D466).
  - **Import:** `the import insert policy admits gender and birth_date` (as `app_operator`, following the existing import-access tests).
  - **Worker:** `app_worker cannot select gender, birth_date, email or home_address` (it reads `form_of_address`, which the trigger keeps).
  - **Branch profile:** `branch_profiles has no reception_phone_e164 column and public_branch_info returns no such column`.
- [ ] **Step 2:** Coordinator: `npx -y pnpm@12.4.1 test:db -- person-details`. Expected: FAIL (columns missing).
- [ ] **Step 3: Write the migration, in this order.**
  1. Add the columns with their CHECKs (ruling 11; gender in the D465 list). The birth-date CHECK holds only the lower bound (`birth_date >= '1900-01-01'`); "not in the future" depends on the clock and lives in the functions and the API, not in a CHECK.
  2. Backfill gender (ruling 4).
  3. Create `form_for_gender` and the BEFORE trigger `person_gender_sync` on `customers` and `staff_members`, for INSERT and UPDATE OF gender. It sets `form_of_address`.
  4. Create the AFTER trigger `account_form_follow` (SECURITY DEFINER). It updates `app_accounts.form_of_address` for accounts bound through live `member_auth_bindings` to a member of the customer, or through `staff_members.account_id`.
  5. Drop `customers_name_present` and `staff_members_name_present`. Drop NOT NULL on both `display_name` columns. Keep `*_display_name_nonblank` as it is: a CHECK passes on NULL.
  6. `CREATE OR REPLACE` `person_names_sync`: when both names are null on UPDATE and OLD had one, `RAISE EXCEPTION 'NAME_REQUIRED'` (plain, SQLSTATE P0001, so the API maps it). Keep the INSERT branch that places a legacy `display_name` by its letters. `display_name` becomes `COALESCE(name_he, name_en)` with no legacy fallback on update.
  7. `CREATE OR REPLACE app.name_in`, falling back to `ללא שם` / `No name yet`.
  8. The member photo slot. Follow the `staff_cards_photo_fk` pattern (`20261025000300_media_cards_branch_info.sql:93`), extend the `media_slot_check` in-use test (`:266`), and add the purposes to the purpose check exactly as `20261116000200:7-16` did.
  8a. The media policies. `media_objects_insert` and `media_objects_update` gain a second arm for a member: `purpose IN ('member_photo', 'member_photo_small')`, `uploaded_by_account_id = (SELECT app.ctx_account())` and `(SELECT app.actor_member_id()) IS NOT NULL`, same organization and branch checks. `media_objects_select` keeps the staff arm; its member arm excludes `member_photo` and `member_photo_small` rows unless `uploaded_by_account_id = (SELECT app.ctx_account())`. Re-create each policy with DROP and CREATE in this migration and keep the uncorrelated `(SELECT ...)` wrappers.
  9. Delete the `role_permissions` rows for `members.register` held by trainer, consultant and fitness_manager. ALTER the three insert policies `customers_insert`, `member_records_insert` and `phone_registry_insert` to add `(SELECT app.actor_can('members.register'))`, keeping every existing condition (copy each current text from the files named under Consumes). `customer_numbers_insert` already has it. The local seed and the demo setup run as the owner and bypass RLS; the import has its own `*_import_insert` arms.
  10. Add the import_rows columns. Re-create `customers_import_insert` without `form_of_address IS NULL` but with `form_of_address IS NULL OR form_of_address = app.form_for_gender(gender)`. Do not add the new columns to `import_rows_state_data_check`: applied v1 and v2 rows have none, and L16 left the names out of it too. D468 is enforced by the importer's validation (Task 13).
  11. No new table grants. `app_api` already holds table-level SELECT, INSERT and UPDATE on both person tables (`20261019000900_rls_grants.sql:60`), so the new columns are covered and the existing update policies scope them. Self-service writes go through the definer functions above. `app_worker` gets nothing new.
  12. Create the five functions, with `REVOKE ALL ... FROM PUBLIC` and `GRANT EXECUTE ... TO app_api`.
  12a. Create `app.guard_person_contact()` and its two triggers (Produces). `REVOKE ALL ... FROM PUBLIC` and `GRANT EXECUTE ... TO app_api`, as `guard_held_phone` has (`20261107000600_account_recovery.sql:70-71`).
  13. `DROP FUNCTION app.public_branch_info(uuid)`, then `ALTER TABLE app.branch_profiles DROP COLUMN reception_phone_e164`, then re-create the function without that column, with the same grants.
  14. Fix the two stale comments: the demo-trainer comment in `20261107000700_demo_orgs.sql` cannot be edited, so add a note in this migration that the demo trainer no longer holds `members.register`.
- [ ] **Step 4:** Coordinator: `npx supabase migration up`, then `npx -y pnpm@12.4.1 test:db`. Expected: all pass, including `person-details`, `profile-cards`, `names` and `roles-permissions`. Fix fixtures that relied on trainers registering (grep `tests/integration/db` for `'trainer'` next to `insert into app.customers`). Then `npx -y pnpm@12.4.1 test:api -- branch-info`: PASS. The API tests in which a trainer or consultant registers a member now fail at RLS; Task 6 rewrites them, so note the failing names in the report rather than fixing them here.
- [ ] **Step 5:** Commit: `feat(db): person details, member photo, narrower members.register, drop reception phone (D464-D468)`.

### Task 4 (worker, stack up): nameless people in every read

**Files:**
- Modify:
  - `apps/api/src/worker/recipients.ts` (names; lines 52 and 76 read the forms, which stay)
  - the worker's notice rendering, wherever it picks `name_he`/`name_en` (grep `name_en` in `apps/api/src/worker`)
  - `apps/api/src/local-seed/write.ts:165`, `packages/branch-setup/src/demo.ts:119` and `apps/api/src/members/register.ts:51` (no `display_name` is written when there is no name)
  - any reader that selects `c.display_name`/`sm.display_name` raw (grep `display_name` in `apps/api/src` and `packages/*/src`, excluding `shown_name`)
- Test: `apps/api/test/nameless-member.test.ts`

**Interfaces:** Consumes the Task 3 `name_in` fallback. Produces: every wire `display_name` is a non-empty string.

- [ ] **Step 1:** Write the test `nameless member in list, appointment read and rendered notice`. Seed a member with no names directly as the database owner (the API still requires a name until Task 6), book them with a trainer, then assert:
  - `GET members` returns `display_name: 'ללא שם'`;
  - the English viewer gets `No name yet`;
  - the appointment read carries the fallback;
  - a rendered notice to the trainer contains the fallback;
  - `worker` does not throw.
  Add a drift test, `SQL fallback equals person.noName in both catalogs`, which compares `select app.name_in(null, null, 'he')` with the catalog.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test:api -- nameless-member`. Expected: FAIL.
- [ ] **Step 3:** Route raw reads through `app.shown_name`. In the worker, use the `person.noName` key when both names are null.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 test:api`. Expected: PASS.
- [ ] **Step 5:** Commit: `fix(api): a person without a name reads as the fallback everywhere (D466)`.

### Task 5 (worker, stack up): contract and `/me`

**Files:**
- Modify:
  - `packages/api-contract/src/requests.ts:56-72`: add `MyDetailsBody` and `MyContactBody`. `SignupProfileBody` stays until Task 12b.
  - `packages/api-contract/src/responses.ts`: add `MyDetails`. `Me` gains `details: MyDetails.nullable()` last.
  - `packages/api-contract/src/openapi/manifest.ts` (grep only).
  - `apps/api/src/routes/me.ts:63-118`.
- Regenerate: `openapi.json` and the Kotlin models.
- Test: `apps/api/test/me-details.test.ts`

**Interfaces:**
- `MyDetails = { kind: 'member' | 'staff', name_he: string | null, name_en: string | null, gender: Gender | null, birth_date: string | null, email: string | null, home_address: string | null, missing: DetailField[] }`. `home_address` is always null for `member`.
- `MyDetailsBody = strictObject({ name_he: PersonName.nullable(), name_en: PersonName.nullable(), gender: Gender, birth_date: string (YYYY-MM-DD), email: string.nullable(), home_address: string.nullable(), expected_version: int })`.
- `MyContactBody = strictObject({ email?: string | null, home_address?: string, expected_version })`, with at least one of the two fields.
- `GET /me`: `profile_completion_required = details !== null && (details.missing.length > 0 || !confirmed)`. The old `form_of_address` key stays.
- `PUT /me/details` (`me.details`, idempotent) gives 200 with the new `/me`-style `{ account_version, details }`.
- `PATCH /me/details` (`me.contact`) gives the same.

- [ ] **Step 1:** Tests:
  - `a fresh member account needs the form`.
  - `after PUT /me/details it does not`.
  - `an account with form_of_address but no gender needs the form` (D464 ruling).
  - `a staff PUT without home_address is 400 DETAILS_INCOMPLETE`.
  - `a member PUT with only name_en, gender and birth_date succeeds`.
  - `a future birth_date is 400 DETAILS_INVALID` (today from the injected clock in Asia/Jerusalem).
  - `a Latin name in name_he is NAME_INVALID`.
  - `the PUT sets the account form from gender` (`GET /me` gives `form_of_address: 'feminine'`).
  - `PATCH /me/details changes email; a member sending home_address is 400 DETAILS_INVALID; a staff member clearing email is 400 DETAILS_INCOMPLETE; names in the PATCH body are INVALID_REQUEST`.
  - `a pending account has details null and no form`.
  - `signup-profile still works until Task 12b`.
  - The idempotent replay returns the same body.
  - `two concurrent PUT /me/details with the same expected_version: one 200, one 409 VERSION_CONFLICT` (start both before either commits, as the existing concurrency tests in `apps/api/test` do).
  - `a member's PUT does not touch another account's customer` (tenant isolation through the API).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test:api -- me-details`. Expected: FAIL.
- [ ] **Step 3:** Implement in `apps/api/src/routes/me.ts`, beside `PUT /me/signup-profile` (line 92). Hand-check with the Task 1 rules, in this order: `missingDetails(kind, body)` first, which gives `DETAILS_INCOMPLETE` (one name for a member, both for staff); then the letter rule on the names (reuse `checkedNames` from `apps/api/src/members/names.ts`, which now always has at least one name), which gives `NAME_INVALID`; then the format checks, which give `DETAILS_INVALID` (`today` = `localDateOf(nowOf(deps), PILOT_TIME_ZONE)`, as `routes/members.ts:109` does). Then call `lockAccountVersion(tx, body.expected_version)` (`me.ts:32`) and `app.set_my_details`. `GET /me` reads `app.me_details()` and adds `details` and the new `profile_completion_required`. Register the routes in the manifest.
- [ ] **Step 4:** Regenerate (`openapi:generate`, `openapi:kotlin`). Run `openapi:check`, `npx -y pnpm@12.4.1 --filter @omni/api-contract test` and `test:api`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): /me details and the details form endpoints (D464, D467)`.

### Task 6 (worker, stack up): member registration by the D466 roles, member details edits

**Files:**
- Modify:
  - `packages/api-contract/src/members.ts`:
    - `RegisterMemberBody` (line 81) gains optional `gender`, `birth_date` and `email` (last).
    - `Member` gains `gender: z.string().nullable().optional()`, `age: z.number().int().nullable().optional()`, `birth_date: z.string().optional()` and `email: z.string().optional()`, last.
    - Add `UpdateMemberDetailsBody = strictObject({ gender: Gender.nullable(), birth_date: string (YYYY-MM-DD).nullable(), expected_version })`, beside `UpdateMemberNamesBody`.
  - `apps/api/src/members/names.ts`: `checkRawNames` (line 35) and `namesOrProblem` (line 50) accept a create with no name at all (D466); an edit that would leave no name keeps `NAME_INVALID` (the database's `NAME_REQUIRED` is the backstop). Add `updateMemberDetails` beside `updateMemberNames` (line 94), calling `app.set_member_details`.
  - `apps/api/src/members/register.ts` (the insert at line 51 writes `gender`, `birth_date` and `email`, and no `display_name` when there is no name).
  - `apps/api/src/members/project.ts` (`MEMBER_COLUMNS` at line 38 gains `c.gender`, `c.birth_date::text`, `c.email`; `age` is computed in TS with `ageOn` on the request's local date, never in SQL).
  - `apps/api/src/routes/members.ts`: the register route (lines 98-112) and a new `PATCH /branches/:branch_id/members/:id/details` beside the names route (line 162).
  - The manifest, by grep (`updateMemberNames`).
- Test: `apps/api/test/member-details.test.ts`, and updated `apps/api/test/members.test.ts`, `apps/api/test/client-number.test.ts` and `apps/api/test/member-names.test.ts` wherever a trainer, consultant or fitness manager registers (switch those to a receptionist or manager).

**Interfaces:**
- `PATCH /branches/:branch_id/members/:id/details` takes `UpdateMemberDetailsBody`. It needs `members.edit_names` with its reach (a trainer only for current trainees), is idempotent (`runIdempotent(c, 'member.details', ...)`), writes an audit row `member.details` with before and after, and returns `Member`.
- Member projection visibility (D467, "As proposed"):
  - `gender` and `age` go to every staff viewer who can see the member.
  - `birth_date` and `email` go only where `hasPermission(role, 'members.edit_names')` (`apps/api/src/auth/permissions.ts`) holds and the reach holds. The reach is the one `updateMemberNames` checks: a trainer only for their own current trainees. Elsewhere the two keys are left out of the object, not sent as null, so a client cannot tell "hidden" from "empty".
  - A member viewer reading themself gets `gender`, `age`, `birth_date` and `email`.
  - The same rule applies to every route that returns `Member`: the list, `GET .../members/:id`, the register response and the names and details PATCH responses. Put it in one place in `project.ts`, not per route.
- Email after registration (D467, "Only the client"): no staff endpoint takes a member's `email`. `UpdateMemberDetailsBody` and `UpdateMemberNamesBody` are strict and have no `email`, and the Task 3 guard refuses a direct UPDATE.

- [ ] **Step 1:** Tests:
  - `a trainer, a consultant and a fitness manager get 403 STAFF_GRANT_REQUIRED on register` (the route checks the permission before the transaction).
  - `a receptionist registers with phone and client number only` (no name: the list shows the fallback).
  - `registration with gender sets form_of_address`.
  - `registration with a future birth_date is 400 DETAILS_INVALID`.
  - `member projection per role (D467)`. Seed one member M with email and birth date, trainee of trainer T1. Trainer T2 sees M only through an appointment with M.
    - Receptionist, consultant, fitness manager and branch manager: `GET members` and `GET members/:id` each carry gender, age, birth_date and email.
    - T1: all four.
    - T2: gender and age only. The `birth_date` and `email` keys are absent.
    - M reading themself: all four.
  - `a staff PATCH of member details with email is 400 INVALID_REQUEST` (D467, "Only the client"). The names PATCH with `email` gives the same.
  - `PATCH member details by own trainer ok, other trainer 403, member 403`.
  - `PATCH member details for a member of another branch is NOT_FOUND` (branch isolation).
  - `a stale expected_version is 409 VERSION_CONFLICT`.
  - `the audit row holds before and after`.
  - `age is computed in Asia/Jerusalem at 22:30 UTC on the day before a birthday` (clock `2027-01-04T22:30:00Z`, which is 00:30 on 5 January in Jerusalem, with birth `2000-01-05` gives 27; the same instant read as UTC would give 26).
  - `age in summer time` (clock `2027-07-04T21:30:00Z`, 00:30 on 5 July in Jerusalem at UTC+3, birth `2000-07-05`, gives 27).
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test:api -- member-details members client-number member-names`. Expected: FAIL.
- [ ] **Step 3:** Implement. Registration validates the optional fields with the Task 1 rules. Replace the register route guard `if (!STAFF.has(actor.role)) throw new DomainError('STAFF_GRANT_REQUIRED')` with `requirePermission(actor.role, 'members.register', 'STAFF_GRANT_REQUIRED')`.
- [ ] **Step 4:** Regenerate (`openapi:generate`, `openapi:kotlin`). Run `test:api`, `test`, `openapi:check` and `typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): member registration by D466 roles and member details edits (D466, D467)`.

### Task 6b (worker, stack up): staff details edits

**Files:**
- Modify:
  - `packages/api-contract/src/staff.ts`:
    - `CreateStaffBody` (line 48) keeps its optional names; the route no longer requires one (D466 ruling: phone and roles).
    - Add `UpdateStaffDetailsBody = strictObject({ gender: Gender.nullable(), birth_date: string.nullable(), expected_version })` beside `UpdateStaffNamesBody` (line 80).
    - `StaffRow` (line 20) gains `gender`, `birth_date`, `email` and `home_address` (nullable, optional, last). The staff list is already `staff.admin` only (`routes/staff-admin.ts:31`), which matches D467: only `staff.admin` sees a staff member's birth date, email and home address.
    - `UpdateStaffDetailsBody` has no `email` or `home_address`. After the form, only the staff member changes those, through `PATCH /me/details` (D467).
  - Leave the card and team-list reads (`apps/api/src/cards/load.ts`, `app.branch_team()`) without the new columns. Members, receptionists and the fitness manager read those.
  - `apps/api/src/routes/staff-admin.ts`: the create route (line 36) drops `checkRawNames(raw)`'s no-name refusal (keep the letter rule on names that are sent); add `PATCH /branches/:branch_id/staff/:id/details` beside the names route (line 60).
  - `apps/api/src/staff/admin.ts`: `updateStaffDetails` beside `updateStaffNames` (line 319), with `assertReach(tx, staffId, true)` and an audit row `staff.details`; `listStaff` returns the four new fields.
  - The manifest, by grep (`updateStaffNames`).
- Test: `apps/api/test/staff-details.test.ts`; update `apps/api/test/staff-admin.test.ts` where it expects a no-name create to fail.

**Interfaces:** `PATCH /branches/:branch_id/staff/:id/details` takes `UpdateStaffDetailsBody`, needs `staff.admin` plus `assertReach`, is idempotent, and returns `StaffRow`.

- [ ] **Step 1:** Tests:
  - `PATCH staff details needs staff.admin; fitness manager 403, receptionist 403`.
  - `a manager of another branch is refused` (reach).
  - `a staff gender edit moves the staff member's account form_of_address` (through the API).
  - `the audit row holds before and after`.
  - `creating staff with phone and roles only succeeds`.
  - `staff details reach only staff.admin (D467)`. Use a staff member S with birth date, email and home address set.
    - A branch manager's staff list carries all three for S.
    - A fitness manager and a receptionist get 403 on the staff list.
    - S's card, read by a member, a receptionist and a fitness manager, carries none of `gender`, `birth_date`, `email` or `home_address`. The team list read by the same three carries none of them either.
  - `a staff details PATCH with email or home_address is 400 INVALID_REQUEST`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test:api -- staff-details staff-admin`. Expected: FAIL.
- [ ] **Step 3:** Implement. Regenerate (`openapi:generate`, `openapi:kotlin`).
- [ ] **Step 4:** Run `test:api`, `test`, `openapi:check` and `typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): staff details edits; staff registration needs phone and roles (D466, D467)`.

### Task 7 (worker, stack up): member photos and own cards for every staff role

**Files:**
- Modify:
  - `packages/api-contract/src/profiles.ts:17-24` (`MEDIA_PURPOSES` gains `member_photo`).
  - `packages/booking-domain/src/profile.ts` (MEDIA_RULES: `member_photo` is a picture with a small version, like `staff_photo`).
  - `apps/api/src/routes/media.ts:17-53`: `mayUploadCardFile` (line 17) lets every staff role upload `staff_photo` and `certificate_*` for its own card; `member_photo` is allowed only for the acting role `member`.
  - `apps/api/src/media/uploads.ts`.
  - `apps/api/src/cards/load.ts:117-132` and `apps/api/src/cards/save.ts:30` (ruling 7: `app.branch_team()` lists only trainers and consultants, so when `cardAccess(...).isOwner` the owner reads and saves their own card without `teamMember`; `teamMember` stays for everyone else, so members still see only trainer and consultant cards).
  - `packages/api-contract/src/members.ts`: `Member` gains `photo: { url, small_url, expires_at }.nullable().optional()`, last (after Task 6's fields); add the photos response schema.
  - `apps/api/src/routes/members.ts` (two routes, below).
  - The manifest, by grep.
- Test: `apps/api/test/member-photo.test.ts` and updates to `apps/api/test/cards.test.ts` and `apps/api/test/cards-manage.test.ts`.

**Interfaces:**
- `PUT /branches/:branch_id/members/me/photo` takes `{ photo_media_id: uuid | null, expected_version }`, acting role `member`. It calls `app.set_member_photo` and retires the old media, as card photos do.
- `GET /branches/:branch_id/members/photos?ids=<comma list, max 50>` returns `OkList({ member_id, url, small_url | null, expires_at })`. It answers only for members the viewer can see (RLS), signs reads in one batch (`apps/api/src/media/sign.ts`), and returns no row for a member without a photo. Register it before `GET /branches/:branch_id/members/:id` (line 90), or Hono matches `photos` as an `:id`.
- A member reading themself through `GET /branches/:branch_id/members/:id` gets `photo`; every other viewer gets it left out.

- [ ] **Step 1:** Tests:
  - `a member uploads, attaches and replaces their photo; the old one is retired`.
  - `staff cannot PUT another member's photo` (403).
  - `photos endpoint returns only visible members` (a trainer asking for a member who is neither a trainee nor in one of their appointments gets no row).
  - `photos endpoint returns no row for a member of another branch` (branch isolation).
  - `photos endpoint refuses 51 ids` (400).
  - `a receptionist saves their own card photo and a certificate; another receptionist cannot read it; a member cannot read a receptionist's card`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test:api -- member-photo cards`. Expected: FAIL.
- [ ] **Step 3:** Implement. Regenerate (`openapi:generate`, `openapi:kotlin`).
- [ ] **Step 4:** `test:api`, `test`, `openapi:check`, `typecheck`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): member photos and own cards for every staff role (D464)`.

### Task 7b (worker, stack up): the credit bought flag

**Files:**
- Modify:
  - `packages/booking-domain/src/funding.ts:61` (`creditSummary` also returns `bought: boolean`: true when any package of that kind exists, used up or expired included).
  - `apps/api/src/members/project.ts:225-254` (`bought` into all three credits; the package query at line 210 already reads every package row, used-up ones included).
  - `packages/api-contract/src/members.ts:17-21` (`MemberCredit.bought: z.boolean()`, last).
- Test: `packages/booking-domain/test/funding.test.ts`, `apps/api/test/member-packages.test.ts`.

- [ ] **Step 1:** Tests:
  - `creditSummary marks bought for a used-up package and not for none`.
  - `creditSummary marks bought for an expired package`.
  - `member list credit.bought is false for a member with no personal package`.
  - `bought is true when used = count`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test -- funding` and `npx -y pnpm@12.4.1 test:api -- member-packages`. Expected: FAIL.
- [ ] **Step 3:** Implement. Regenerate (`openapi:generate`, `openapi:kotlin`).
- [ ] **Step 4:** `test`, `test:api`, `openapi:check`. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(api): credit bought flag for the member cards (D471)`.

### Task 8 (worker, Android): the details form

All paths in this task are under `apps/android/app/src/main/kotlin/dev/omni/pilot/` (main) or `apps/android/app/src/test/kotlin/dev/omni/pilot/` (test) unless written in full.

**Files:**
- Create: main `onboarding/DetailsFormScreen.kt` and `onboarding/DetailsFormModel.kt`; test `onboarding/DetailsFormModelTest.kt` and `onboarding/DetailsFormScreenTest.kt`.
- Modify:
  - `gate/Gate.kt:16,29`: `GateRoute.FormOfAddress` becomes `GateRoute.Details`.
  - `gate/GateViewModel.kt`, `shell/AppRoot.kt` (route wiring), `api/Endpoints.kt` (`putMyDetails` beside the `PUT /me/signup-profile` call at line 191, and `putMyPhoto`).
  - test `gate/GateTest.kt` and `gate/GateViewModelTest.kt`.
- Leave `onboarding/FormOfAddressScreen.kt` in place; Task 12 deletes it.

**Interfaces:**
- Consumes: `Me.details` and the other generated models (Task 5, 7), `PersonDetails` (Task 1b), `PUT /me/details`, `PUT /branches/:b/members/me/photo`, the card endpoints (staff photo and certificates), `MediaUploader` and `UploadBatch` (`shell/AppRoot.kt:177-178`), and the certificate editor pieces from `branch/edit/`.
- Produces: `DetailsFormModel(api, me, pilotBranchId, uploads, onDone)`, exposing a `state: StateFlow<DetailsFormState>` and `fun save()`.

- [ ] **Step 1: Load `frontend-design`.** The layout, top to bottom:
  - the round photo picker (optional, `details.optional` under it);
  - the names, with the `names.*` keys, and `details.bothNamesRequired` for staff;
  - gender as four choice chips (`gender.*`);
  - the birth date (the existing date-field pattern from `members/ExpiryField.kt`);
  - email with `details.emailHelp`;
  - for staff, the home address;
  - for staff, a certificates section (`details.certificates`, reusing `certificate.add`);
  - the primary button `details.save`.
  Hebrew RTL; the slash form before gender is chosen, and the chosen form once picked.
- [ ] **Step 2: Model tests.**
  - `prefills from me.details`.
  - `member needs one name, gender, birth date; email optional`.
  - `staff needs all six`.
  - `future birth date shows details.birthDateInvalid` (today from the injected clock in Asia/Jerusalem, as the other models take it).
  - `save sends PUT /me/details then the photo, then certificates`.
  - `a photo failure after a saved PUT still finishes and shows details.photoFailed`.
  - `DETAILS_INCOMPLETE from the server maps to field errors`.
  - `form follows chosen gender` (the subtitle renders masculine for male).
  - Screen tests use the tags `details-photo`, `details-name-he`, `details-name-en`, `details-gender-<value>`, `details-birth-date`, `details-email`, `details-address`, `details-certificates` and `details-save`.
  - Gate test: `profile_completion_required routes to Details`.
- [ ] **Step 3:** Run the gate. Expected: `android: tests FAILED` on the new tests.
- [ ] **Step 4:** Implement. A staff account (`me.details.kind == "staff"`) gets the staff form, and its photo and certificates go to its own card at `pilotBranchId` (ruling 7). A member's photo goes to `members/me/photo`, with the small version made as for staff photos (D429).
- [ ] **Step 5:** Run the gate. Expected: all `ok`.
- [ ] **Step 6:** Commit: `feat(android): first-sign-in details form (D464, D465)`.

### Task 9 (worker, Android): details in Settings and the owner's card

Paths as in Task 8.

**Files:**
- Modify:
  - `account/SettingsScreen.kt` and `account/AccountViewModel.kt`: the form-of-address choice (`account.form.*`) is replaced by a "My details" section (`account.details`). It reads the names, gender and birth date, which cannot be edited there (D467). It has email and, for staff, home address, both editable through `PATCH /me/details`. Members get a photo change. Staff get `account.photoAndCertificates`, which opens the existing card editor in owner mode.
  - `api/Endpoints.kt`: `patchMyDetails`.
  - `branch/edit/CardRules.kt:24` (`mayUploadCardFiles`): the owner may upload in every staff role; `branch/edit/CardEditModel.kt:184` passes whether the card is the actor's own. `cardEdit.mediaNeedsRole` no longer shows on the owner's card.
- Test: `account/SettingsScreenTest.kt`, `account/AccountViewModelTest.kt`, and a card-editor test under `branch/edit/`.

- [ ] **Step 1: Load `frontend-design`.** Write failing tests:
  - `settings shows no form-of-address choice and shows my details`.
  - `email edit sends PATCH /me/details`.
  - `a member changes their photo from Settings`.
  - `card editor shows photo controls to a receptionist on their own card`.
- [ ] **Step 2:** Run the gate: FAIL. Implement. Run the gate: all `ok`.
- [ ] **Step 3:** Commit: `feat(android): details and own card in Settings (D467)`.

### Task 9b (worker, Android): registration, member and staff edits

Paths as in Task 8.

**Files:**
- Modify:
  - `members/RegisterMemberDialog.kt` and `members/RegisterMemberModel.kt`: names become optional and the form-of-address choice goes (the body no longer sends `form_of_address`). A `register.moreDetails` group holds gender, birth date and email.
  - `members/MembersScreen.kt:39-42`: the register button shows only with `staff.registersMembers` (today `role.isStaff()`).
  - `staff/StaffRules.kt` (`registersMembers` from `members.register`, beside `editsNames` at line 65).
  - `members/EditNamesDialog.kt` and `members/EditNamesModel.kt` become an "Edit details" dialog (`details.edit`, `details.editTitle`) with names, gender and birth date. Names go to the names endpoint, the rest to the details endpoint, as one confirm. It has no email field: only the client changes their email after registration (D467).
  - `members/About.kt` shows gender and age, and the birth date and email only when the `Member` carries them. The API leaves them out for a viewer without the D467 reach (Task 6), so the screen never decides visibility itself. This replaces the member's form of address. The email is plain read-only text for staff, with no edit action.
  - `staff/StaffViews.kt` and `staff/StaffWindowModel.kt`: the staff admin add form drops the form-of-address choice; the edit form adds gender and birth date (`PATCH .../staff/:id/details`, `staff.admin`).
  - `api/Endpoints.kt`: `updateMemberDetails` and `updateStaffDetails`, beside the names calls.
- Test: `members/RegisterMemberModelTest.kt`, the `EditNames*` tests, `members/` About and Members screen tests, `staff/StaffRulesTest.kt`, `staff/StaffWindowModelTest.kt`.

- [ ] **Step 1: Load `frontend-design`.** Write failing tests:
  - `a trainer sees no register button`.
  - `a receptionist registers with phone and client number only`.
  - `edit details dialog sends names then details with one expected_version chain`.
  - `About shows age 26 for 2000-06-15 on 2026-06-15`.
  - `About shows gender and age only when the member carries no birth_date or email` (a trainer viewing another trainer's member, D467).
  - `About shows the email as text with no edit action`, and `the edit details dialog has no email field` (D467).
  - `staff edit sends gender and birth date to the details endpoint`, and `the staff edit form has no email or home address field`.
- [ ] **Step 2:** Run the gate: FAIL. Implement. Run the gate: all `ok`.
- [ ] **Step 3:** Commit: `feat(android): registration by D466 roles, member and staff details edits (D466, D467)`.

### Task 10 (worker, Windows): the staff details form

**Files:**
- Create: `apps/desktop/src/renderer/auth/DetailsForm.tsx`, `apps/desktop/test/renderer/auth/DetailsForm.test.tsx`
- Modify:
  - `apps/desktop/src/renderer/auth/gate.ts:5,21`: the route `'form-of-address'` becomes `'details'`. The staff-only check already comes first, so a member-only account never reaches it.
  - `apps/desktop/src/renderer/app/App.tsx:10,314-315`: the route switch renders `DetailsForm`.
  - `packages/api-client/src/client.ts` (`putMyDetails`, beside `putSignupProfile` at line 364) and `ALLOWED_METHODS` in `apps/desktop/src/shared/bridge.ts` (line 60).
  - `apps/desktop/test/renderer/gate.test.ts` and `apps/desktop/test/renderer/app.test.tsx` (the route name).
- Leave `apps/desktop/src/renderer/auth/FormOfAddress.tsx` in place; Task 12 deletes it.

**Interfaces:** Consumes `@omni/client-core/details` (Task 1) and the card editor and certificate editor in `apps/desktop/src/renderer/branch/` (`CardEditorDialog.tsx`, `CertificateEditor.tsx`). `FormOfAddress.tsx` shows the call pattern (`bridge.api.call(..., { idempotencyKey })`, `useIdempotentCall`, then a fresh `me`).

- [ ] **Step 1: Load `frontend-design`.** Use the same fields and order as Task 8, staff form only (Windows is staff-only, D145), inside `AuthCard`.
- [ ] **Step 2:** Tests:
  - `prefills from me.details`.
  - `all six staff fields required`.
  - `future birth date error`.
  - `save sends PUT /me/details then the photo upload and certificates`.
  - `photo failure still continues with details.photoFailed`.
  - `gate routes profile_completion_required to details`.
  Run `npx -y pnpm@12.4.1 test:desktop`. Expected: FAIL.
- [ ] **Step 3:** Implement. Run `test:desktop`, `npx -y pnpm@12.4.1 test -- api-client` and `typecheck`. Expected: PASS.
- [ ] **Step 4:** Commit: `feat(desktop): first-sign-in details form for staff (D464)`.

### Task 11 (worker, Windows): details on the account page and the owner's card

**Files:**
- Modify:
  - `apps/desktop/src/renderer/account/AccountPage.tsx`: as Task 9, without the member photo. The form-of-address choice goes.
  - `packages/api-client/src/client.ts` and `apps/desktop/src/shared/bridge.ts` (`patchMyDetails`).
  - The owner's card: every staff role may open its own card in `CardEditorDialog` (`mode: 'owner'`) and upload. Find the trainer-and-consultant limits with a grep for `'trainer' || r === 'consultant'` in `apps/desktop/src/renderer/branch/` (`StaffCard.tsx:124`, `TeamList.tsx:26`); change only the owner's own path, since members still see only trainer and consultant cards.
- Test: `apps/desktop/test/renderer/account.test.tsx`, `apps/desktop/test/renderer/account/preferencesKey.test.tsx`, and a test under `apps/desktop/test/renderer/branch/`.

- [ ] **Step 1: Load `frontend-design`.** Write failing tests, the Windows counterparts of Task 9's list without the member photo.
- [ ] **Step 2:** `test:desktop`: FAIL. Implement. `test:desktop` and `typecheck`: PASS.
- [ ] **Step 3:** Commit: `feat(desktop): details on the account page and own card for every staff role (D467)`.

### Task 11b (worker, Windows): registration, member and staff edits

**Files:**
- Modify:
  - `apps/desktop/src/renderer/members/RegisterMemberDialog.tsx` (names optional, no form-of-address choice, the `register.moreDetails` group).
  - `apps/desktop/src/renderer/members/MembersPage.tsx:68-69` (the register button only with `staff.registersMembers`).
  - `packages/client-core/src/staff.ts:27,60` (add `registersMembers: has('members.register')` beside `editsNames`).
  - `apps/desktop/src/renderer/members/EditNamesDialog.tsx` and `MemberDialogs.tsx:225`, which become the details dialog.
  - `apps/desktop/src/renderer/members/MemberPane.tsx:108-112`: gender and age, and the birth date and email only when the `Member` carries them (D467), in place of the `formKey` form-of-address line. The email is read-only text, and the details dialog has no email field.
  - `apps/desktop/src/renderer/staff/StaffWindow.tsx` and `apps/desktop/src/renderer/staff/api.ts` (the staff add form drops the form of address; the edit form adds gender and birth date).
  - `apps/desktop/src/renderer/members/api.ts`, `packages/api-client/src/client.ts` and `apps/desktop/src/shared/bridge.ts` (`updateMemberDetails`, `updateStaffDetails`).
- Test: `apps/desktop/test/renderer/members/register.test.tsx`, `members/EditNamesDialog.test.tsx`, `members/members.test.tsx`, `members/staffGates.test.tsx`, `staff/staff.test.tsx`, and `packages/client-core/test/staff.test.ts`.

- [ ] **Step 1: Load `frontend-design`.** Write failing tests, the Windows counterparts of Task 9b's list. They include the three D467 tests: the pane without birth date and email, the email as read-only text, and no email field in the details dialog or the staff edit form.
- [ ] **Step 2:** `test:desktop`: FAIL. Implement. `test:desktop`, `npx -y pnpm@12.4.1 test` and `typecheck`: PASS.
- [ ] **Step 3:** Commit: `feat(desktop): registration by D466 roles, member and staff details edits (D466, D467)`.

### Task 12 (worker, Android and Windows): remove the form of address from both apps

**Files:**
- Delete: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/FormOfAddressScreen.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/FormOfAddressScreenTest.kt` and `apps/desktop/src/renderer/auth/FormOfAddress.tsx` (it has no test file of its own).
- Modify: every remaining client use of the retired keys and calls. Find them with a grep over `apps/android/app/src`, `apps/desktop/src`, `apps/desktop/test` and `packages/client-core` for `account\.form\.|ACCOUNT_FORM_|formOfAddress\.|FORM_OF_ADDRESS_|putSignupProfile|signup-profile|SignupProfileBody` (excluding `Generated.kt` and `api/model/`). Reading a person's `form_of_address` from a model stays: the trigger keeps it filled.

- [ ] **Step 1:** Delete the files and fix each hit. Run the gate, `test:desktop` and `typecheck`. Expected: all pass, and the grep finds nothing outside the generated files and the catalogs.
- [ ] **Step 2:** Commit: `refactor(clients): gender replaces the form of address in both apps (D464)`.

### Task 12b (worker, stack up): retire the form-of-address endpoints and copy

**Files:**
- Modify:
  - `packages/api-contract/src/requests.ts:56-72`: remove `SignupProfileBody`; `PreferencesBody` loses `form_of_address`, and its `.refine` names only `language`.
  - `apps/api/src/routes/me.ts`: remove `PUT /me/signup-profile` (line 92) and the form branch of `PATCH /me/preferences` (line 106).
  - The manifest entries (grep `putSignupProfile`).
  - `packages/api-contract/src/members.ts` (`RegisterMemberBody`) and `packages/api-contract/src/staff.ts` (`CreateStaffBody`) lose `form_of_address`; `apps/api/src/members/register.ts` and `apps/api/src/staff/admin.ts` stop writing it.
  - `packages/api-client/src/client.ts` (`putSignupProfile`) and `apps/desktop/src/shared/bridge.ts` (`'putSignupProfile'` in `ALLOWED_METHODS`).
  - The catalogs `packages/strings/src/catalog.he.ts` and `catalog.en.ts`: remove `formOfAddress.*` and `account.form.*`, and `cardEdit.mediaNeedsRole` if the grep finds no user.
- Keep: the DB `form_of_address` columns and the `form_of_address` field of `Me` and `Member`. Readers still use them; the trigger fills them.

- [ ] **Step 1:** Tests:
  - `PUT /me/signup-profile is 404`.
  - `PATCH /me/preferences with form_of_address is 400 INVALID_REQUEST`.
  - `register with form_of_address is 400 INVALID_REQUEST`.
  The old test `signup-profile still works until Task 12b` is deleted.
- [ ] **Step 2:** Make the changes. Regenerate (`openapi:generate`, `openapi:kotlin`, `strings:kotlin`).
- [ ] **Step 3:** Run `test:api`, `test`, `--filter @omni/strings test`, `openapi:check`, `test:desktop`, `typecheck` and the gate. Expected: all pass, and a grep for `formOfAddress\.|account\.form\.|signup-profile|SignupProfile` in `apps/` and `packages/` finds nothing outside generated files.
- [ ] **Step 4:** Commit: `refactor(api): retire the form-of-address endpoints and copy (D464)`.

### Task 13 (worker, stack up): import template v3

**Files:**
- Create: `packages/member-import/src/template-v3.ts`
- Modify:
  - `packages/member-import/src/template.ts` (the writer uses v3).
  - `validate.ts` (`gender` and `birth_date` required, with code `missing`; `invalid` for a bad value or a birth date out of range against the import's run date in Asia/Jerusalem; `email` optional, `malformed` when bad).
  - `normalise.ts` (a new `gender` normaliser: `זכר`, `נקבה`, `אחר`, `לא לציין` and the English wire values; birth date through the existing `localDate` at line 90; `personNames` at line 51 widens its `version` to `1 | 2 | 3`).
  - `reader.ts:7-12` (reads v1, v2 and v3: `TemplateVersion` gains 3, and `memberColumns` returns the v3 set for it; v1 and v2 rows lack the new columns).
  - `staging.ts`, `apply.ts:342` (insert `gender`, `birth_date` and `email`; the trigger sets the form).
  - `report-text.ts:63` (`FIELD_LABELS` gains `gender`, `birth_date` and `email` from the v3 column labels).
  - `packages/api-contract/src/imports.ts:26` (`IMPORT_ISSUE_FIELDS` gains the three fields). No database CHECK lists issue fields (checked: issues are not stored in a constrained column), so no migration change. The `import_rows` columns come from Task 3.
- Test: `packages/member-import/test/template.test.ts`, `validate.test.ts`, `normalise.test.ts`, `tests/integration/db/import-apply.test.ts`

- [ ] **Step 1:** Tests:
  - `v3 writer has gender, birth_date, email after name_en`.
  - `a v3 row without gender is missing`.
  - `a v2 file reads and every row is refused for gender and birth_date` (D468).
  - `נקבה normalises to female`.
  - `birth date 2030-01-01 is invalid`.
  - `email blank is fine, "x@" is malformed`.
  - `apply writes gender and the form follows`.
  - `report text names מגדר: חסר`.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test -- template validate normalise` and `test:db -- import-apply`. Expected: FAIL.
- [ ] **Step 3:** Implement. `template-v3.ts` follows `template-v2.ts`, which builds `MEMBER_COLUMNS_V2` from v1's `MEMBER_COLUMNS` and exports `TEMPLATE_VERSION = 2`: v3 builds on v2 and exports `TEMPLATE_VERSION = 3`, and `template.ts` imports from it. Copy the v2 header comment style.
- [ ] **Step 4:** Rerun both. Expected: PASS. Then run `npx -y pnpm@12.4.1 member-import -- --help`. Expected: usage with no error.
- [ ] **Step 5:** Commit: `feat(import): template v3 requires gender and birth date, optional email (D468)`.

### Task 14 (worker, Android): member list cards (L29)

Paths as in Task 8.

**Files:**
- Create: main `members/MemberCard.kt` and `members/MemberPhotos.kt` (the new `data class PhotoRef(val url: String, val smallUrl: String?, val expiresAt: String)` and the per-page photo map); test `members/MemberCardTest.kt`.
- Modify:
  - `appointments/staff/MemberSearch.kt:43-90`: add a `row: @Composable (Member) -> Unit` slot, whose default is today's row, so L30's booking list is untouched.
  - `members/MembersScreen.kt:50` (passes `MemberCard`).
  - `members/MembersViewModel.kt` (asks `GET members/photos` for the visible ids after each page, at most 50 per call, and keeps a map).
  - `api/Endpoints.kt` (`memberPhotos(branchId, ids)`).
  - `ui/AppIcons.kt` (Phosphor duotone `GenderMale` and `GenderFemale`, written as `ImageVector`s like the others in that file, mirrored in Task 15).

**Interfaces:**
- Consumes: `PersonDetails.workoutLine` (Task 1b; map `Member.credit` and `Member.couples_credit` onto its `Credit`), `Member.gender`, `Member.age`, `MemberCredit.bought` (Task 7b), the existing `member.badgeActive`/`member.badgeInactive`, the `memberCard.*` keys, and `gender.male`/`gender.female` as the icon descriptions.
- Produces: `MemberCard(member: Member, photo: PhotoRef?, onClick: () -> Unit)`. Its tags are `member-card-<id>`, `member-card-photo`, `member-card-gender-male|female`, `member-card-age` and `member-card-workouts`.

- [ ] **Step 1: Load `frontend-design`.**
  - Layout: the round photo on the start side (the user icon when there is none).
  - Line 1: the name, the active badge and the gender icon.
  - Line 2: the age, then the workout line.
  - A `renew` part stands out with the danger tone of `Banner` and bold text. It is not colour alone (D143: never yellow text on white).
  - The parts are joined with " · ".
- [ ] **Step 2:** Tests:
  - `never-bought hides the type`.
  - `used-up personal shows אישיים: צריך לחדש marked`.
  - `expired with workouts left also renews` (D471 ruling).
  - `no credit for a receptionist shows no line`.
  - `other gender shows no icon`.
  - `age shows גיל 26`.
  - `photos are fetched once per page in one call`.
  - `the booking member search still renders the old row` (L30 guard).
- [ ] **Step 3:** Run the gate: FAIL. Implement. Run the gate: all `ok`.
- [ ] **Step 4:** Commit: `feat(android): member list cards (D471)`.

### Task 15 (worker, Windows): member list cards

**Files:**
- Create: `apps/desktop/src/renderer/members/MemberCard.tsx`, `apps/desktop/test/renderer/members/memberCard.test.tsx`.
- Modify: `apps/desktop/src/renderer/members/MemberList.tsx`, `apps/desktop/src/renderer/members/members.css`, `apps/desktop/src/renderer/members/api.ts` (`memberPhotos`), `packages/api-client/src/client.ts` and `ALLOWED_METHODS` in `apps/desktop/src/shared/bridge.ts` (`memberPhotos`), and `apps/desktop/src/renderer/ui/icons.ts` (`IconName` and `ICONS` gain the two Phosphor gender icons, the same as Task 14's).

**Interfaces:** Consumes `workoutLine` from `@omni/client-core/details`, `Member.gender`, `Member.age`, `MemberCredit.bought`, the `memberCard.*` keys and `gender.male`/`gender.female`.

- [ ] **Step 1: Load `frontend-design`.** Use the same content and rules as Task 14, in the Windows list's existing row layout. Tests mirror Task 14's list, apart from the L30 guard. L28 also rewrites `MemberList.tsx`; see Coordination.
- [ ] **Step 2:** `test:desktop` fails. Implement. Then `test:desktop` and `typecheck` pass.
- [ ] **Step 3:** Commit: `feat(desktop): member list cards (D471)`.

### Task 16 (coordinator): checks, emulator, documents

- [ ] **Step 1:** Run every check and quote the outputs in the WORKLOG:
  - `npx supabase db reset`;
  - `test:db`, `test:api`, `test`, `test:desktop` and `typecheck`;
  - `openapi:check`;
  - the Android gate;
  - `$TEMP/omni-meta/l18/ci_local.sh` if present.
- [ ] **Step 2:** Hand check on the emulator and the Windows dev app:
  - a fresh member sees the form and saves with a photo;
  - a staff member sees the staff form, and then the same account on Windows is not asked again;
  - a receptionist registers a nameless member who shows as "ללא שם";
  - a receptionist registering a client with a staff member's number sees `errors.PHONE_IS_STAFF` on both apps;
  - a trainer opening another trainer's member sees gender and age but no birth date or email;
  - the member list cards show the line, badge, icon and age.
- [ ] **Step 2b: Staging before the D473 migration (ruling 14).** Do this before the branch's migrations reach `gymbro-staging` for the D470 measurement.
  - Run the Task 1c Step 6 query read-only against staging, through `op run` with the staging database URL from 1Password (Projects vault, "GymBro staging - API keys"). Never print the URL.
  - Expected: `(0 rows)`.
  - Any row stops the rollout. Report the count to the user, never the phones, and ask how to fix the data. The migration itself would refuse with `PHONE_KIND_CONFLICT_IN_DATA` anyway.
- [ ] **Step 3: Documents.** Edit them with a byte-preserving Python script, keeping line endings, and run `node scripts/update-manifest.mjs` after `git add`.
  - `docs/STATUS.md`: one line for L25/L27/L29 done, pending the user's copy approval.
  - `docs/FRONTEND_PLAN.md`: a new section "First-sign-in details and member cards (L25, L27, L29) — D464-D468, D471".
  - `docs/pilot/AUTHENTICATION.md` and `docs/AUTH_AND_PILOT.md`: the details form replaces the form-of-address step.
  - `docs/PERMISSIONS.md:163`: `members.register` is no for trainer, consultant and fitness manager. Add the two details edits. Add the D467 visibility:
    - gender and age go to every staff viewer;
    - birth date and email go with `members.edit_names` reach;
    - staff birth date, email and home address go only to `staff.admin`;
    - only the client changes their email.
  - `docs/STAFF_MEMBER_FLOWS.md` and `docs/DATABASE.md`: D473, a phone is a client's or a staff member's per organization (ruling 12), with the guard `app.guard_phone_one_kind`. Note that D389's both-records recovery has no case left within an organization, and its code in `app.account_recover` is now unreachable.
  - `docs/DATABASE.md` and `docs/pilot/DATA_MODEL_AND_API.md`: the new columns, the member photo and the dropped `reception_phone_e164`.
  - `docs/API.md`: the `/me/details` routes, member and staff details, the photo routes, and the removal of `signup-profile`.
  - `docs/STAFF_MEMBER_FLOWS.md`: registration by D466 roles.
  - `docs/BRANCH_INFORMATION.md:15` if it still names three numbers.
  - `docs/pilot/LAUNCH_READINESS.md`: add O29 and a pointer under I3 and I9.
  - The import template: v3 with the gender, birth date and email columns, in the import section of `docs/pilot/DATA_MODEL_AND_API.md` (the only maintained doc that describes the template).
  - `docs/superpowers/plans/2026-11-11-android-change-list.md`, lines 63, 65 and 67: done, waiting for the user's check.
  - Append a `docs/WORKLOG.md` entry in the COLLABORATION format, with:
    - the changed files;
    - the decision sources (D464-D468, D471 and D473 user answers, including the 2026-11-19 D467 answers on email and visibility; the rulings above as Claude's);
    - the Task 1c seed data check and the Step 2b staging check, each with its output;
    - the verification output;
    - the Hebrew list pending approval;
    - the open questions;
    - what is not paired with Windows and why: the member form, member Settings, the member photo and the member's own card line (members do not use Windows, D145);
    - the coordination notes for L26, L28 and L30;
    - the branch and commit.
- [ ] **Step 4:** Commit: `docs: first-sign-in details, member fields and cards (D464-D468, D471, D473)`.
