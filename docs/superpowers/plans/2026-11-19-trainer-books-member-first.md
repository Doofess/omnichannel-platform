# A trainer books member first (L30) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A trainer's new workout on Android and Windows starts with the member: only their trainees who can book are listed, and the type step follows only for a trainee with a partner, with the usable type chosen and the other greyed with its reason. A member's own self-booking follows the same type rule, and the couples type is greyed for a linked member with no couples workouts, or whose partner has none, wherever the member is already known to staff (D410, D472). A couples type counts as usable only when both partners hold usable couples workouts, the check booking itself makes (D215, `PARTNER_NO_CREDIT`).

**Architecture:**
- The server's member list gets one new filter, `with_workouts=true`. It is applied in SQL, so paging stays right. The server allows it only for roles that see workout credit, and narrows a trainer to their own current trainees (D133). A linked trainee counts for couples only when both partners hold usable couples workouts (one more `exists` over the partner's packages; no migration, since partners always share the current trainer, D224).
- One additive contract field, `CouplePartner.couples_available`: the partner's usable couples workouts, for staff viewers only (null where the viewer does not see the member's credit, D133; the key is left out for a member viewer, D225). It lets the apps grey the couples type when the partner has none. It sits on the nested `CouplePartner`, not at the end of `Member`, so it never collides with the fields the L29 and L26 plans append to `Member` and `MemberCredit`.
- Booking itself is unchanged. The domain and `booking/book.ts` still refuse with `NO_CREDIT`, `PARTNER_NO_CREDIT` and `COUPLE_REQUIRED`, so the UI filter is only a convenience.
- One small type rule per app decides which workout types a known member can book and which type to start on:
  - Kotlin: `appointments/MemberTypes.kt`.
  - TypeScript: `apps/desktop/src/renderer/appointments/choices.ts`.
- These use the rule: the trainer's booking form, the member's self-booking (Android only) and the standing-times form.
- Managers, consultants and receptionists keep type, staff member, member (D449). Their member search now also greys, under a couples type, a linked member with no couples workouts or whose partner has none.

**Tech Stack:** Zod + OpenAPI 3.1 (`packages/api-contract`), Hono + Drizzle `sql` (`apps/api`), vitest; Kotlin/Compose + Robolectric (`apps/android`); React/Electron + vitest/testing-library (`apps/desktop`); `packages/strings`.

**Spec:** in `docs/DECISIONS.md`:
- D472, the rule this plan builds (the user's answers of 2026-11-19: "Trainer only (Recommended)", "Show both, grey one (Recommended)", "Hidden, with a hint (Recommended)"; then the plan's questions: "Greyed, 'inactive' (Recommended)" and "Both have workouts (Recommended)").
- D215 and D225: a couples session needs a usable couples workout from each partner; a member sees only their own couples count.
- D410: couples greyed with the reason; a member is judged by their own count; the standing-times form follows; Windows is asked, and D431 now settles that it follows too.
- D449, D450 and D454: the type, staff, member order the other roles keep.
- Also D098, D101, D115/D135, D133, D205, D224, D282, D300, D303 and D431.
- Row L30 of `docs/superpowers/plans/2026-11-11-android-change-list.md`.

**Worktree and branch:** `.claude/worktrees/trainer-member-first` on `feat/trainer-books-member-first`, branched off `docs/change-list-9-decisions` (which carries D461-D472 and this plan).

## Answered 2026-11-19 (D472)

1. **An inactive trainee who has workouts** stays listed, greyed with "לא פעיל" (`appointments.memberInactive`) and not pickable, as `MemberSearch` already draws it (D098; "Greyed, 'inactive' (Recommended)").
2. **A trainee is bookable for couples only when both partners hold usable couples workouts**, the check booking itself makes (`PARTNER_NO_CREDIT`; "Both have workouts (Recommended)"). Partners always share the current trainer (D224, enforced by the `trainer_assignments_couple_link_check` constraint trigger in `20261025000100_couples.sql`), so the trainer already reads the partner's packages under today's RLS: the server filter needs one more `exists` and no migration. The apps learn the partner's count from the new staff-only `CouplePartner.couples_available` (Task 1).
3. **A linked trainee with both types usable:** nothing is preselected and the trainer chooses (D449). The same holds for a member's own self-booking.
4. **Hebrew, the user's answers of 2026-11-19 (AskUserQuestion):** `booking.onlyWithWorkouts` "Approve as written (Recommended)"; the greyed-type reasons "Reuse the count lines (Recommended)"; the partner reason "New staff line (Recommended)", the new key `booking.partnerNoCouples` below. Both new strings are approved.

## Global Constraints

- AGENTS.md and `.claude/rules/*` bind every task (`environment.md`, `android.md`, `strings.md`, `docs.md`; `tools.md` for frontend-design, context7 and LSP). Never read `.env` files.
- No migration, no SECURITY DEFINER function and no importer change. Credit stays derived from `app.workout_packages`.
- **One additive contract change:** `CouplePartner` (`packages/api-contract/src/members.ts:25`) gains `couples_available: z.number().int().nullable().optional()`, declared last. A staff viewer gets the partner's usable couples workouts when it sees the member's own credit, and `null` otherwise. A member viewer never gets the key (D225), and couple-link results (`Couple.member_a`, `Couple.member_b`) leave it out. Nothing is removed or renamed.
- The server stays the judge: no booking rule moves into the UI and no refusal is removed. `credit_override` stays an unknown field (D303).
- **Usable** means the domain's `creditSummary(...).available > 0` for that kind on today's Asia/Jerusalem date: a package whose `expires_on` is today counts, yesterday does not (D115, D135). This holds for the partner's packages too. A credit or partner count that is `null` or absent (the viewer may not see it) never blocks in the UI.
- **The type rule** (`memberTypeOptions`), for a known member and the role's bookable types:
  - A trainer session is always offered. It is blocked when `credit?.available == 0`.
  - A couples session is offered only when `couple_id != null`. It is blocked when `couples_credit?.available == 0` (the member's own block), or else when `partner?.couples_available == 0` (the partner block). The own block wins when both apply.
  - A consultant meeting passes through unblocked.
  - The step shows when more than one option is offered. A lone option is used without a step.
  - The preselection is the only unblocked option, or none: with both types usable nothing is preselected (D449, D472).
- **The bookable-trainee rule** (the server filter only; the apps do not repeat it): usable personal workouts, or `couple_id != null` and usable couples workouts held by both the trainee and the live partner.
- **Reasons reuse approved copy:**
  - Blocked trainer session: `appointments.workoutsLeft` with `n = 0` ("אימונים שנותרו: 0").
  - Blocked couples session, own block: `member.couplesLeft` with `n = 0` ("אימונים זוגיים שנותרו: 0").
  - Blocked couples session, partner block: the new staff line `booking.partnerNoCouples` ("לבן/בת הזוג לא נשארו אימונים זוגיים."), `str(K.BOOKING_PARTNER_NO_COUPLES)` on Android and `t('booking.partnerNoCouples')` on Windows (the user's answer, 2026-11-19: the `PARTNER_NO_CREDIT` error is worded for the member, "Your partner ..."). A refusal from the server and the member's own banner keep `PARTNER_NO_CREDIT`.
  - No usable type at all: the `NO_CREDIT` error text.
  - Unlinked under a couples type: `couples.notLinked`.
  - Inactive: `appointments.memberInactive` ("לא פעיל"), as `MemberSearch` already draws it on both apps.
- **New Hebrew, approved by the user on 2026-11-19 (Answered, item 4):**

  | Key | Hebrew (proposed) | English |
  |---|---|---|
  | `booking.onlyWithWorkouts` | מוצגים רק מתאמנים שנשארו להם אימונים. | Only trainees with workouts left are listed. |
| `booking.partnerNoCouples` | לבן/בת הזוג לא נשארו אימונים זוגיים. | Their partner has no couples workouts left. |

  It is a plain statement, so D462's direct-instruction rule does not apply. The user kept the reused count lines for the blocked types and chose the staff line `booking.partnerNoCouples` for the partner reason (Answered, item 4).
- Generated files are never edited by hand. Regenerate them with `npx -y pnpm@12.4.1 openapi:generate`, `openapi:kotlin` and `strings:kotlin`. `apps/android/.../api/Endpoints.kt` is hand-written.
- Load `frontend-design` before any styling or layout change: Tasks 3-7. Within D143/D144, yellow is never text on white. A greyed entry uses the existing muted colour or alpha 0.6, as `MemberSearch` already does. Touch targets are at least 48 dp. Check Hebrew RTL and English LTR.
- **D431 pairing:**
  - The trainer's booking form, the couples greying in member search and the standing-times form are built on both apps.
  - Member self-booking is not paired, because Windows has no member screen (D145).
- **Who commits:** workers do not commit, push or touch `docs/`. The session owner runs the checks and commits each task.
- **Parallel change-list-9 plans touch the same files:** `2026-11-19-trainee-list-speed.md` (L28, D470) rewrites `apps/api/src/routes/members.ts`, `apps/api/src/members/project.ts` and `packages/api-contract/src/members.ts`; L25 (D464) replaces `form_of_address` with gender, which `tAbout(m.form_of_address, ...)` and `formFor(m.form_of_address)` below use; L29 (D471) changes the member card rows that `MemberSearch` draws; every plan edits `catalog.he.ts`. L28's Task 4 merges `creditOf` into one statement and moves the viewer read into the main query; this plan's Task 1 runs `partnersOf` before `creditOf` and widens `creditOf`'s id list by the partners, with no extra statement, so L28's 7-statement budget holds whichever merges first. L29 (`2026-11-19-first-sign-in-details.md` Tasks 6, 7 and 7b) appends to `Member` and `MemberCredit` and L26 (`2026-11-19-trainee-colours.md` Task 4a) appends `trainee_colour` to `Member`; this plan touches only `CouplePartner`, so the generated Kotlin constructors do not collide. Whichever branch merges second rebases, keeps both changes, and re-runs `openapi:generate`, `openapi:kotlin` and `strings:kotlin`. Before starting a task, the session owner checks which of them has merged.
- **Commands:**
  - Android: set `ANDROID_HOME` to `sdk.dir` from `C:/dev/omnichannel-platform/apps/android/local.properties` (un-escape `\:` and `\\`), because worktrees have no `local.properties`.
  - Android subset run: `cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest --tests '<pattern>'`. Exit 0 is a pass.
  - Desktop: `npx -y pnpm@12.4.1 --filter @omni/desktop test -- <file>`.
  - Typecheck: `npx -y pnpm@12.4.1 typecheck`.
  - API subset run (vitest project `api`): `npx vitest run --project api apps/api/test/<file>`. Shared-package tests (project `domain`): `npx vitest run --project domain packages/<pkg>/test/<file>`.
- **Local stack:** API tests (Task 1) need the local Supabase stack. The coordinator checks `npx supabase status` first. Only the coordinator ever runs `npx supabase db reset`. This plan adds no migration, so a reset is needed only if the stack is behind `main`.

## Behaviour

**Trainer, new workout (Android `BookingScreen`, Windows `BookDialog`, role `trainer` only):**
- The provider is the trainer, with no staff field, as today. The form opens on the member search, before any type.
- The list loads before anything is typed. It is `GET members?assigned_trainer_id=<own>&with_workouts=true` plus `search` when text is typed.
- An empty result shows `appointments.noMembers` and under it `booking.onlyWithWorkouts`.
- The list holds a trainee with usable personal workouts, or a linked trainee whose partner and they both hold usable couples workouts (the server filter). A linked trainee with personal workouts whose partner has no usable couples workouts is listed; couples is then greyed with the partner reason.
- An inactive trainee with workouts is listed greyed with "לא פעיל" and cannot be picked (D098, D472).
- After a pick the type step follows when the rule offers more than one type: the `appointments.typeLabel` dropdown with the blocked entry disabled and its reason beside it. With both types usable nothing is chosen (D449). Without a step the lone type is set. Then the times.
- Changing the member drops the type, the time and the step. They are worked out again for the new member.
- A member preset by the member page's Book button, or by an empty calendar time for the trainer, is not filtered. The rule still applies to them.
- When no type is usable, the `NO_CREDIT` notice shows and no times are read.

**Other staff roles:** the form order is unchanged (D449). Under a couples type the member list greys these members, and the form refuses to pick them:
- an unlinked member, with `couples.notLinked` (Android already does this; Windows gains it);
- a linked member at zero couples workouts, with `member.couplesLeft` n = 0;
- a linked member whose partner is at zero couples workouts (`partner.couples_available == 0`), with `booking.partnerNoCouples`.

A row whose reason is that couples line does not print the couples line a second time.

**Member self-booking (Android `SelfBookingScreen`):**
- The member's own record is read first, as today.
- Unlinked: one type, no step, as today.
- Linked: the type step shows both types:
  - the blocked one is a disabled segment, and its reason is the banner already at the top;
  - a lone usable type is preselected and its times are read;
  - with both usable nothing is preselected (D449, D472);
  - with none usable, both segments are disabled and the `NO_CREDIT` banner shows.
- The member is judged by their own couples count only: their own record carries no partner count (D225). When the partner has none, the times read answers as today, with the `PARTNER_NO_CREDIT` banner (`book-ineligible`), and booking refuses with it.
- A failed own read counts as unlinked with unknown credit, as today.

**Standing times (Android `SeriesFormScreen`, Windows `SeriesDialog`):**
- For a new series, the couples chip of a linked member at zero couples workouts, or whose partner is at zero, is disabled, with the reason under the chips. The start choice is the first unblocked type.
- A series being changed keeps its fixed type.
- The personal type is not greyed here: D410 speaks of couples only.

## Review Focus

- A trainee with own couples workouts whose partner has none (used up, or a relink after which only the partner's package expired, D315) is not listed by the filter unless they also hold usable personal workouts, and wherever staff meet them couples is greyed with the partner reason (Task 1, 3, 4 and 6 tests). If the partner's last workout goes between the list and the booking, the server still answers `PARTNER_NO_CREDIT` (422); the form shows that refusal and keeps the member and type (Task 4 test).
- `couples_available` is the partner's figure, never the member's own, and is null for a viewer who does not see the member's credit (a receptionist; a trainer who is not the current trainer). A member viewer never gets the key (D225): the exact `toEqual` partner assertions in `apps/api/test/couples.test.ts:503` and `apps/api/test/couples-notices.test.ts:671` (both member viewers) pass unchanged.
- The partner count is computed only from rows the viewer may read. Partners share the current trainer (D224), so a trainer reads both; a partner whose packages were hidden would read as 0 and grey couples wrongly, so a test pins the trainer's partner figure to the seeded count (Task 1).
- A package that expires today is usable and one that expired yesterday is not, the same on the server filter (own and partner side), in `couples_available` and on the client rule (Task 1 and Task 3 tests). "Today" is the Asia/Jerusalem date, not the UTC date (Task 1 runs at 00:30 Israel time, still the day before in UTC).
- The filter and the type rule judge by today's date, but booking judges by the session's local date (D135). A trainee whose only package expires today is listed, and a time on a later day is refused with `PACKAGE_EXPIRED`; the form shows that refusal like any other (no new handling).
- More than one page of trainees under the filter: every page holds only matching rows, and the cursor walks them all (Task 1 test with `limit=1`).
- Tenant isolation is unchanged: the partner `exists` and the partner credit read join on the member's own organization, branch and `couple_id` (Task 1 `tenant_isolation`).
- A trainer who changes the member after a type and time were chosen never books the old type. A couples choice made for a linked trainee cannot survive a switch to an unlinked one (Task 4 and Task 6 tests).
- A trainer opened from a member page for a trainee with zero of everything sees both types disabled, the `NO_CREDIT` notice and no Book button. There is no crash and no times read (Task 4 and Task 6 tests).

---

### Task 1 (worker, needs the local stack): the `with_workouts` member-list filter and the partner's couples count

**Files:**
- Modify: `packages/api-contract/src/members.ts` (the `MemberListQuery` at about line 92; `CouplePartner` at line 25), `apps/api/src/routes/members.ts` (the list route at about lines 46-80), `apps/api/src/members/project.ts` (`loadMemberViews`, the `creditOf`/`partnersOf` calls at about lines 153-155; `partnersOf` at about line 174), `packages/api-client/src/client.ts` (the `members` query type at about line 555, hand-written, not derived from the contract), `packages/api-contract/openapi.json` and `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/CouplePartner.kt` (generated; the route's manifest entry at `packages/api-contract/src/openapi/manifest.ts:903-912` already takes `query: MemberListQuery`, and `CouplePartner` is already registered there, so no manifest edit)
- Test: create `apps/api/test/members-with-workouts.test.ts`; extend `packages/api-client/test/client.test.ts` (beside `members sends phone_e164 and active=false (plan 38)`, about line 872)

**Interfaces:**
- Produces: `MemberListQuery.with_workouts?: 'true'` (`z.enum(['true'], { error: 'Must be true.' }).optional()`, with a doc comment that names D472). Wire: `GET /api/v1/branches/:branch_id/members?with_workouts=true`.
- Produces: `CouplePartner.couples_available?: number | null` (`z.number().int().nullable().optional()`, declared last, with a doc comment: "Staff viewers only: the partner's usable couples workouts on the request's local date (D472); null where the viewer does not see the member's credit (D133). Left out for a member viewer (D225) and in couple-link results."). Generated Kotlin: `val couples_available: Int? = null` last in `CouplePartner`, so existing `CouplePartner(member_id, display_name)` calls still compile.
- Produces: `client.members(branchId, role, { ..., with_workouts?: boolean })` in `@omni/api-client`; `qs` writes `true` as `with_workouts=true`. Windows (Task 6) calls it through `fetchMembers`.

- [ ] **Step 1: Write the failing tests.**
  - Follow `apps/api/test/members-list-names.test.ts` for the harness: `testApp({ now: () => new Date('2027-01-03T22:30:00Z') })` (00:30 on 4 January in Asia/Jerusalem, still 3 January in UTC, so a UTC-date bug shows), `seedBranch`, `seedBranchIn`, `seedStaffActor`, `seedMember(b, { active: false })`, `seedPackage(b, id, { count, expiresOn })`, `linkCouple`, `seedCouplesPackage` (all from `tests/integration/db/support/fixtures.ts`), `assignTrainer`. To set a used count, write `owner\`update app.workout_packages set used = count where member_id = ...\`` (`used <= count` is allowed).
  - The seed (branch `b`): trainer T with trainees:
    - `personal` (3 personal, no expiry);
    - `expToday` (1 personal, `expiresOn: '2027-01-04'`);
    - `expYesterday` (1 personal, `expiresOn: '2027-01-03'`);
    - `none` (no package);
    - `usedUp` (a personal package with `used = count`);
    - `coupleA` and `coupleB` (linked, a couples package of 2 with `expiresOn: '2027-01-04'`, today in Jerusalem, so both sides count; no personal);
    - `linkedNoCouples` and `partnerNC` (both T's trainees, linked, one couples package of 1 with `used = count` on both rows, no personal). A link needs both partners on the same current trainer (D224; the link check fires at commit), so the partner cannot be another trainer's trainee;
    - `ownCouples` and `partnerZero` (linked, a couples package of 2, then `used = count` on `partnerZero`'s row only, no personal). Writing `used` does not fire the purchase-pair trigger (`workout_packages_couple_purchase_trigger` watches count, price, expiry, kind, purchase and member only);
    - `relinked`, `former` and `partnerExpired` (all T's trainees, no personal): link `relinked` with `former` and seed their couples package of 2 with no expiry; unlink them in one `owner.begin` transaction as `unlinkCouple` in `apps/api/src/couples/link.ts` does (`update app.couples set unlinked_at = now(), unlinked_by_staff_id = <a staff id>, unlink_reason = 'test'`, then `update app.member_records set couple_id = null where couple_id = <that couple>`); then link `relinked` with `partnerExpired` and seed their couples package of 1 with `expiresOn: '2027-01-03'` (yesterday in Jerusalem, still today in UTC). The two rows of one purchase must share one expiry (`app.check_couple_purchase`), which is why the relink is needed: `relinked` keeps 2 usable from the old purchase, `partnerExpired` has none usable, and `former` is unlinked;
    - `inactiveWith` (2 personal, `active = false`).
  - The seed also has trainer U's trainee `other` (3 personal).
  - Tests (assert on the seeded ids; the exact-set assertions hold because branch `b` has no other members):
    - `trainer_filter_lists_only_trainees_who_can_book`: T with `?with_workouts=true&limit=100` gets ids = {personal, expToday, coupleA, coupleB, inactiveWith}. The last one comes back with `bookable: false`. `ownCouples`, `partnerZero`, `relinked`, `former` and `partnerExpired` are all left out.
    - `partner_at_zero_couples_makes_the_trainee_not_bookable_for_couples`: without the filter T's list holds `ownCouples` with `couples_credit.available` 2; with `?with_workouts=true` it holds neither `ownCouples` nor `partnerZero`.
    - `partner_package_expired_by_jerusalem_date_leaves_the_trainee_out`: with `?with_workouts=true` T's list holds neither `relinked` nor `partnerExpired`, while `coupleA` and `coupleB` (expiring today in Jerusalem) are in it.
    - `staff_member_body_carries_the_partners_couples_count`: `GET members/<ownCouples>` as T gives `partner.couples_available` 0 and `couples_credit.available` 2; as T for `relinked`, 0; as T for `coupleA`, 2; as a manager for `ownCouples`, 0; the list rows (no filter) carry the same figures.
    - `partner_count_is_null_where_credit_is_hidden`: a receptionist reading `GET members/<coupleA>` gets `couples_credit: null` and `partner.couples_available: null`.
    - `trainer_filter_never_shows_another_trainers_trainee`: in a separate `describe` on `seedBookingWorld()` (`apps/api/test/support/booking.ts`), give a member assigned to `w.trainerB` a personal package and book it with `w.trainerA` through `bookTrainerSession(owner, w.b, {...})` on a window from `addWindow(w.b, w.perA1, w.trainerA.staffId, ...)`, as `hiddenTrainerSession` in `apps/api/test/book.test.ts:766-773` does. Without the filter, trainerA's list contains that member (RLS shows a trainer members with an appointment with them); with `?with_workouts=true` it does not.
    - `manager_and_consultant_may_use_the_filter`: a manager gets the T set plus `other`, and so does a consultant (assert each id is present).
    - `receptionist_filter_is_forbidden`: 403 `FORBIDDEN`.
    - `bad_value_is_invalid_request`: `?with_workouts=yes` gives 400 `INVALID_REQUEST`.
    - `filter_pages_with_the_cursor`: T with `?with_workouts=true&limit=1` follows `next_cursor` until `has_more` is false and collects exactly the five ids of the first test, in name order.
    - `filter_combines_with_search`: `?with_workouts=true&search=<part of personal's name>` gives only `personal`.
    - `tenant_isolation`:
      - a second branch of the same organization (`seedBranchIn(b.orgId)`), where T also holds a trainer grant (insert into `app.staff_role_grants` as `apps/api/test/booking-read.test.ts:980-982` does): T listing the second branch with `?with_workouts=true` gets none of branch `b`'s ids;
      - a trainer of another organization (`seedBranch()`), given branch `b`'s id, gets 403 `STAFF_GRANT_REQUIRED` (as `apps/api/test/acting-role.test.ts:96-103`).
      - These two cases are unchanged by the partner rule; they also assert that none of the new couple ids (`ownCouples` through `partnerExpired`) appears in the second branch's list.
  - The existing member-viewer assertions `apps/api/test/couples.test.ts:503` and `apps/api/test/couples-notices.test.ts:671` (exact `toEqual` on a member's own `partner`) are the D225 guard: they must pass unchanged, which proves a member viewer gets no `couples_available` key.
  - In `client.test.ts`: `members sends with_workouts=true (D472)`, and no `with_workouts` key when the option is left out.
- [ ] **Step 2: Run** `npx vitest run --project api apps/api/test/members-with-workouts.test.ts` and `npx vitest run --project domain packages/api-client/test/client.test.ts`. Expected: FAIL, with the unknown query key refused as `INVALID_REQUEST`, `partner.couples_available` undefined, and the client test failing to typecheck or send the key.
- [ ] **Step 3: Implement.**
  - Contract fields as above; `with_workouts?: boolean` on the api-client `members` query type.
  - In the route, when `query.with_workouts === 'true'`:
    - Refuse with `DomainError('FORBIDDEN')` unless `actor.role === 'trainer'` or `seesWorkoutCredit(actor.role)` (import from `../auth/permissions.js`).
    - For a trainer, push `ta.trainer_staff_id = app.actor_staff_id()`.
    - Push this condition, with `today` as the request's local date (already in scope):

      ```sql
      (exists (select 1 from app.workout_packages p
               where p.organization_id = m.organization_id and p.branch_id = m.branch_id and p.member_id = m.id
                 and p.kind = 'personal' and p.used < p.count and (p.expires_on is null or p.expires_on >= ${today.toString()}::date))
       or (m.couple_id is not null
           and exists (select 1 from app.workout_packages p
               where p.organization_id = m.organization_id and p.branch_id = m.branch_id and p.member_id = m.id
                 and p.kind = 'couples' and p.used < p.count and (p.expires_on is null or p.expires_on >= ${today.toString()}::date))
           and exists (select 1 from app.member_records pm
               join app.workout_packages p
                 on p.organization_id = pm.organization_id and p.branch_id = pm.branch_id and p.member_id = pm.id
               where pm.organization_id = m.organization_id and pm.branch_id = m.branch_id
                 and pm.couple_id = m.couple_id and pm.id <> m.id
                 and p.kind = 'couples' and p.used < p.count and (p.expires_on is null or p.expires_on >= ${today.toString()}::date))))
      ```

    The existing indexes `workout_packages_member_expiry_idx (organization_id, branch_id, member_id, expires_on, id)` and `member_records_couple_idx (organization_id, branch_id, couple_id) where couple_id is not null` serve it.
  - In `apps/api/src/members/project.ts` `loadMemberViews`:
    - Run `partnersOf` before `creditOf`.
    - Call `creditOf` once over the ids of `withCredit` plus, deduplicated, the partner ids of the visible rows for which `seesCredit(viewer, r)` holds. Still one call, so no statement is added.
    - For a staff viewer, set `partner.couples_available` to the partner's `couplesCredit.available` when `seesCredit(viewer, r)` holds, and to `null` otherwise. For a member viewer leave the partner as `partnersOf` returns it, with no key (D225; `app.member_partner()` gives the name only).
    - `partnersOf` and the couple-link results in `apps/api/src/couples/link.ts` are otherwise unchanged.
  - Run `npx -y pnpm@12.4.1 openapi:generate` and `npx -y pnpm@12.4.1 openapi:kotlin`. Expected: `CouplePartner.kt` gains `val couples_available: Int? = null`.
- [ ] **Step 4: Run** `npx vitest run --project api apps/api/test/members` (every `members*` file, the new one included), `npx vitest run --project api apps/api/test/couples apps/api/test/contract-responses.test.ts apps/api/test/member-packages.test.ts`, `npx vitest run --project domain packages/api-client/test/client.test.ts`, then `npx -y pnpm@12.4.1 typecheck` and `npx -y pnpm@12.4.1 openapi:check`. Expected: all pass, no drift.

### Task 2 (session owner): the one new string

**Files:** `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`, `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (generated)

- [ ] **Step 1:** Add `booking.onlyWithWorkouts` and `booking.partnerNoCouples` beside `booking.noCounselling` in both catalogs, with the text from Global Constraints (plain strings: neither addresses the reader). Edit with the Edit tool, never a heredoc.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 strings:kotlin` and `npx -y pnpm@12.4.1 --filter @omni/strings test`. Expected: `K.BOOKING_ONLY_WITH_WORKOUTS` and `K.BOOKING_PARTNER_NO_COUPLES` are generated and the tests pass.
- [ ] **Step 3:** Quote the two approved strings and the user's answers (Answered, item 4) in the PR description.

### Task 3 (Android worker): the type rule, the list call and greyable choices

**Files:**
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/MemberTypes.kt`
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/api/Endpoints.kt` (`ApiClient.members`, about line 364), `.../ui/OmniDropdown.kt` (`DropdownOption`, the menu loop), `.../ui/Segmented.kt`, `.../appointments/staff/MemberSearch.kt`
- Test: create `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/MemberTypesTest.kt`; extend `.../ui/OmniDropdownTest.kt`

**Interfaces:**
- Consumes: `CouplePartner.couples_available: Int?` (Task 1, generated into `api/model/CouplePartner.kt`); run Task 3 after Task 1.
- Produces, in package `dev.omni.pilot.appointments`:
  - `enum class TypeBlock { NO_WORKOUTS, NO_COUPLES_WORKOUTS, PARTNER_NO_COUPLES_WORKOUTS }`
  - `data class TypeOption(val type: AppointmentType, val block: TypeBlock?)`
  - `fun memberTypeOptions(types: List<AppointmentType>, member: Member): List<TypeOption>`, keeping the order of `types`; the couples block reads `member.couples_credit?.available` first, then `member.partner?.couples_available` (Task 1's generated field)
  - `fun preselectedType(options: List<TypeOption>): AppointmentType?`
  - `@Composable fun TypeBlock.reason(): String` (`str(K.APPOINTMENTS_WORKOUTS_LEFT, "n" to 0)`, `str(K.MEMBER_COUPLES_LEFT, "n" to 0)`, or `str(K.BOOKING_PARTNER_NO_COUPLES)`)
- Produces, elsewhere:
  - `ApiClient.members(..., active: Boolean? = null, withWorkouts: Boolean = false)`, which sends `with_workouts=true` only when true.
  - `DropdownOption(id, text, note = null, enabled = true)`: `note` already exists (`ui/OmniDropdown.kt:43`); add only `enabled`. A disabled entry is drawn muted, cannot be picked, and shows its `note`.
  - `Segmented(..., disabled: Set<String> = emptySet())`: a disabled option is muted, `selectable(enabled = false)`, and has the semantics `disabled()`.
  - `MemberSearch(..., hint: String? = null)`: drawn under `member-none` with the tag `member-hint`. Also, the couples line (`MemberSearch.kt:88-89`) is not printed when `disabledReason(m)` equals it. The default `disabledReason` (inactive greyed with `appointments.memberInactive`) stays as it is (D472 answer 1).
- Tests for these: `OmniDropdownTest` below; the `Segmented` disabled state and the `MemberSearch` hint are tested through the screens in Tasks 4 and 5 (`blocked_segment_is_disabled`, `trainer_sees_member_search_first_and_the_hint_when_empty`).

- [ ] **Step 1: Write the failing tests.**
  - `MemberTypesTest` uses one trainer-session type and one couples type. Tests:
    - `unlinked_member_gets_one_option_and_no_step`;
    - `linked_member_gets_both_in_type_order`;
    - `zero_personal_blocks_the_session_and_preselects_couples`;
    - `zero_couples_blocks_couples_and_preselects_the_session`;
    - `both_usable_preselects_nothing`;
    - `both_zero_blocks_both_and_preselects_nothing`;
    - `partner_at_zero_couples_blocks_couples_with_the_partner_block` (own couples 2, `partner.couples_available` 0: couples gets `PARTNER_NO_COUPLES_WORKOUTS` and the session is preselected);
    - `own_zero_couples_wins_over_the_partner_block` (both 0: `NO_COUPLES_WORKOUTS`);
    - `null_credit_never_blocks` (also a partner with `couples_available` null or left out, as a member's own record has it);
    - `consultant_meeting_passes_unblocked`.
  - `OmniDropdownTest.a_disabled_entry_shows_its_note_and_cannot_be_picked`.
- [ ] **Step 2: Run** `--tests 'dev.omni.pilot.appointments.MemberTypesTest' --tests 'dev.omni.pilot.ui.OmniDropdownTest'`. Expected: FAIL to compile.
- [ ] **Step 3: Implement** to the interfaces, following the rule in Global Constraints. Load `frontend-design` before the disabled looks in `OmniDropdown` and `Segmented`.
- [ ] **Step 4: Run** the same tests and `--tests 'dev.omni.pilot.appointments.*'`. Expected: exit 0.

### Task 4 (Android worker): the trainer's member-first booking form, and couples greying for the other roles

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/staff/BookingViewModel.kt`, `.../appointments/staff/BookingScreen.kt`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/appointments/staff/BookingViewModelTest.kt`, `.../staff/BookingScreenTest.kt`

**Interfaces:**
- Consumes: everything Task 3 produces.
- Produces:
  - `BookingState.memberFirst: Boolean` (true for `ActingRole.trainer`).
  - `BookingState.typeOptions: List<TypeOption>`.
  - The test tags `book-type` (now under the member for a trainer) and `member-hint`.

- [ ] **Step 1: Write the failing tests.**
  - In `BookingViewModelTest`, as a trainer:
    - `a_trainer_lists_trainees_before_any_type` (the first members request carries `assigned_trainer_id=<own>` and `with_workouts=true` and no `search`; `state.type` is null);
    - `picking_an_unlinked_trainee_sets_the_session_and_reads_times`;
    - `picking_a_linked_trainee_with_both_usable_waits_for_the_type`;
    - `zero_couples_preselects_the_session_and_setType_refuses_couples`;
    - `partner_at_zero_couples_preselects_the_session_and_setType_refuses_couples` (the picked trainee has couples 2 and `partner.couples_available` 0; the couples option carries `PARTNER_NO_COUPLES_WORKOUTS`);
    - `changing_member_drops_type_time_and_options`;
    - `a_preset_member_with_nothing_usable_shows_NO_CREDIT_and_reads_no_times`;
    - `partner_no_credit_from_the_server_keeps_member_and_type` (the partner's last workout went after the list was read: the book POST answers 422 `PARTNER_NO_CREDIT`);
    - `a_times_answer_for_the_old_member_is_dropped_after_a_change` (hold the first availability read, change the member, then release it: the state shows no times for the old member and the type options are the new member's).
  - In `BookingViewModelTest`, as a manager:
    - `manager_order_is_unchanged`, the D449 start;
    - `couples_type_refuses_a_linked_member_at_zero_couples`;
    - `couples_type_refuses_a_linked_member_whose_partner_is_at_zero`.
  - In `BookingScreenTest`:
    - `trainer_sees_member_search_first_and_the_hint_when_empty`, in Hebrew: "לא נמצאו תוצאות." and then the new hint;
    - `an_inactive_trainee_with_workouts_is_listed_greyed_and_cannot_be_picked` ("לא פעיל" on the row; a click picks nothing);
    - `blocked_type_entry_shows_its_reason`, with "אימונים זוגיים שנותרו: 0" beside the couples entry;
    - `partner_blocked_type_entry_shows_the_partner_reason`, with "לבן/בת הזוג לא נשאר אימון זוגי בחבילה." beside the couples entry;
    - `no_type_step_for_an_unlinked_trainee`.
  - Update the existing trainer tests whose expectation was type first: `a trainer session searches only the trainer's trainees` and `a trainer at zero credit sees NO_CREDIT and no override`. Keep their intent: own trainees only, and no `credit_override`.
- [ ] **Step 2: Run** `--tests 'dev.omni.pilot.appointments.staff.*'`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement**, as in Behaviour. Load `frontend-design` before the layout change.
  - `queryMembers` (about line 360) runs for `memberFirst` once the provider is known, with no type needed (today it returns early when `s.type == null`), and sends `assignedTrainerId = provider.id` and `withWorkouts = true`. `load()` calls it once after the provider is set, so the list shows before anything is typed.
  - The screen passes `hint = str(K.BOOKING_ONLY_WITH_WORKOUTS)` to `MemberSearch` for `memberFirst` only.
  - `pickMember`, when `memberFirst`, sets `typeOptions` and `type = preselectedType(...)`, then reads times only when the type is set.
  - `setType` ignores a blocked id.
  - `changeMember`, when `memberFirst`, also clears `type`, `typeOptions` and `chosen`.
  - `fits` is true for `memberFirst` with no type.
  - `notices` adds `NO_CREDIT` when `memberFirst`, a member is set, `typeOptions` is not empty and every option is blocked.
  - A preset member goes through the same path as a pick.
  - The screen draws `MemberPart` and then the type dropdown (only when `typeOptions.size > 1`) for `memberFirst`, and draws `Choices` then `MemberPart` otherwise.
  - For `memberFirst` the `disabledReason` keeps only the inactive case (`!m.bookable`, "לא פעיל"), so an inactive trainee with workouts is listed greyed and cannot be picked (D098, D472).
  - The other roles add the own zero-couples case and the partner case (`m.partner?.couples_available == 0`, with `TypeBlock.PARTNER_NO_COUPLES_WORKOUTS.reason()`) in two places: the `disabledReason` lambda passed to `MemberSearch` in `BookingScreen.kt` `MemberPart` (about line 164, beside the `COUPLES_NOT_LINKED` case), and the guard at the top of `BookingViewModel.pickMember`.
- [ ] **Step 4: Run** `--tests 'dev.omni.pilot.appointments.*'`. Expected: exit 0.

### Task 5 (Android worker): the member's self-booking follows the type rule

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/appointments/member/SelfBookingViewModel.kt` (`offered`, `load`, `pickType`, `readOwn`), `.../appointments/member/SelfBookingScreen.kt` (the type step, about lines 58-70)
- Test: `.../test/kotlin/dev/omni/pilot/appointments/member/SelfBookingViewModelTest.kt`, `SelfBookingScreenTest.kt`

**Interfaces:**
- Consumes: `memberTypeOptions`, `preselectedType`, `TypeBlock`, and `Segmented(disabled = ...)` (Task 3).
- Produces: `SelfBookingState.typeOptions: List<TypeOption>` replaces the role of `types` for the step. Keep `types` as the offered list so callers compile.

- [ ] **Step 1: Write the failing tests:**
  - `linked_member_with_zero_couples_opens_on_the_session`;
  - `linked_member_with_zero_personal_opens_on_couples`;
  - `linked_member_with_both_usable_preselects_nothing` (no type set and no times read until the member taps one; D449, D472);
  - `linked_member_with_nothing_usable_sees_both_disabled_and_NO_CREDIT`;
  - `own_record_without_a_partner_count_never_blocks_couples` (the own `Member` has `partner = CouplePartner(id, name)` with no `couples_available`, as a member viewer gets it, D225: couples stays enabled; when the times read answers eligibility `PARTNER_NO_CREDIT`, the `book-ineligible` banner shows it, as today);
  - `pickType_ignores_a_blocked_type`;
  - `unlinked_member_is_unchanged`;
  - `a_failed_own_read_offers_the_session_only` (this pins today's behaviour);
  - in the screen test, `blocked_segment_is_disabled` (an assertIsNotEnabled on `type-<id>`).
- [ ] **Step 2: Run** `--tests 'dev.omni.pilot.appointments.member.*'`. Expected: FAIL.
- [ ] **Step 3: Implement**, as in Behaviour.
  - Keep the own `Member` from `readOwn` and build the options from it.
  - Open the preselected type with `openType` and `readTimes(jump = true)` as the single-type path does today. With no preselection (both usable) open no type and read no times: `load()` (about line 140) no longer opens `types.firstOrNull()` for a linked member, and does not call `openType(null)`; the provider is resolved when the member picks a type (`pickType`, about line 155). An unlinked member keeps today's path.
  - Show a `NO_CREDIT` banner (`resolveError("NO_CREDIT", ctx)`, tag `book-ineligible`) when every option is blocked.
  - Load `frontend-design` before the disabled segment's look.
- [ ] **Step 4: Run** the same pattern. Expected: exit 0.

### Task 6 (Windows worker): the trainer's member-first form and couples greying

**Files:**
- Modify: `apps/desktop/src/renderer/appointments/choices.ts`, `.../appointments/ChoiceSelect.tsx`, `.../appointments/MemberSearch.tsx`, `.../appointments/BookDialog.tsx`, `apps/desktop/src/renderer/appointments/appointments.css` (only if a muted option needs a rule)
- Test: `apps/desktop/test/renderer/appointments/choices.test.ts`; create `apps/desktop/test/renderer/appointments/trainerMemberFirst.test.tsx` (mount through `installBookApi` from `bookFixtures.tsx`, as `book.test.tsx` does)

**Interfaces:**
- Consumes: `with_workouts: true` on the `fetchMembers` query (`appointments/api.ts:17`, which forwards to `@omni/api-client`'s `members`, typed in Task 1); `Member.partner.couples_available` (Task 1, through the contract's `Member` type); `booking.onlyWithWorkouts` (Task 2).
- Produces:
  - In `choices.ts`:
    - `type TypeBlock = 'no_workouts' | 'no_couples_workouts' | 'partner_no_couples_workouts'` (the couples block reads `member.couples_credit?.available` first, then `member.partner?.couples_available`, as in Global Constraints)
    - `type TypeOption = { type: AppointmentType; block: TypeBlock | null }`
    - `memberTypeOptions(types: readonly AppointmentType[], member: Member): TypeOption[]`
    - `preselectedType(options: readonly TypeOption[]): AppointmentType | null`
  - `Choice = { id: string; text: string; disabled?: boolean; note?: string }`. A disabled option renders `<option disabled>` with the text `${text} · ${note}`.
  - `MemberSearch` gains these props:
    - `withWorkouts?: boolean`, which sends `with_workouts: true`;
    - `listWhenEmpty?: boolean`: empty text fetches without `search` (today the effect returns early when `search === ''`, `MemberSearch.tsx:56`), and the list opens on focus;
    - `emptyHint?: string`, shown in `.member-empty` after `appointments.noMembers`.

- [ ] **Step 1: Write the failing tests.**
  - In `choices.test.ts`, the same ten cases as Task 3's `MemberTypesTest`, by the same names.
  - In `trainerMemberFirst.test.tsx`:
    - `a_trainer_sees_the_member_list_before_typing_and_no_type_select` (the request has `assigned_trainer_id` and `with_workouts=true`);
    - `an_empty_list_shows_the_hint`;
    - `an_inactive_trainee_with_workouts_is_listed_greyed_and_cannot_be_picked` (`appointments.memberInactive` on the row);
    - `an_unlinked_trainee_gets_no_type_select_and_the_times`;
    - `a_linked_trainee_at_zero_couples_gets_the_session_chosen_and_couples_disabled`;
    - `a_linked_trainee_whose_partner_is_at_zero_gets_the_session_chosen_and_couples_disabled_with_the_partner_reason`;
    - `a_linked_trainee_with_both_usable_gets_no_type_chosen_and_no_times` (D449, D472);
    - `changing_the_member_clears_type_and_time`;
    - `a_member_page_trainee_with_nothing_usable_shows_NO_CREDIT_and_cannot_book`;
    - `a_manager_couples_search_greys_unlinked_zero_couples_and_partner_zero_members`.
  - Update the existing tests that assumed a trainer types first, if any fail: `newAppointment.test.tsx` (`a_trainer_sees_no_staff_select`) and `book.test.tsx`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/desktop test -- test/renderer/appointments/choices.test.ts test/renderer/appointments/trainerMemberFirst.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement**, as in Behaviour. Load `frontend-design` first.
  - In `BookForm`, when `locked` (a trainer):
    - Render `MemberSearch` first with `trainerId={ownStaffId}`, `withWorkouts` and `listWhenEmpty`, and `emptyHint={t('booking.onlyWithWorkouts')}`.
    - Keep `MemberSearch`'s default `disabledReason` (inactive greyed with `appointments.memberInactive`, D098, D472).
    - Then render the type `ChoiceSelect` from `memberTypeOptions(typeList, member)`, only when there is more than one option. Each blocked option is disabled, with its note `t('appointments.workoutsLeft', { n: 0 })`, `t('member.couplesLeft', { n: 0 })` or `t('booking.partnerNoCouples')`.
    - Then the `TimePicker` once the type is set.
  - A member change sets `choice.typeId = preselectedType(...)?.id ?? null` and calls `dropTime()`.
  - `startChoice` for a trainer with a preset member uses the same preselection.
  - The `NO_CREDIT` banner shows when every option is blocked.
  - For the other roles, pass `disabledReason`:
    - an inactive member, as today;
    - under couples, `couples.notLinked` through `tAbout(m.form_of_address, ...)`;
    - under couples, the zero-couples line;
    - under couples, the partner line (`m.partner?.couples_available === 0`, `booking.partnerNoCouples`).
- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 --filter @omni/desktop test` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass.

### Task 7a (Android worker): standing times grey the couples type (D410)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/members/SeriesFormViewModel.kt` (`derive`, about line 167; `setType`, about line 191), `.../members/SeriesFormScreen.kt` (the type chips, about lines 128-135), `.../members/ChoiceChip.kt` (add `enabled: Boolean = true`; the weekday chips keep the default)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/members/SeriesFormViewModelTest.kt`, `.../members/SeriesFormScreenTest.kt`

**Interfaces:**
- Consumes: `memberTypeOptions`, `TypeBlock` and `TypeBlock.reason()` (Task 3, `dev.omni.pilot.appointments`).
- Produces: `SeriesFormState.blocked: Map<String, TypeBlock>` (type id to block, couples only: `NO_COUPLES_WORKOUTS` or `PARTNER_NO_COUPLES_WORKOUTS`).

- [ ] **Step 1: Write the failing tests:**
  - `new_series_for_linked_member_at_zero_couples_disables_couples_and_starts_on_the_session`;
  - `new_series_for_linked_member_whose_partner_is_at_zero_disables_couples` (`partner.couples_available` 0);
  - `setType_ignores_blocked_couples`;
  - `a_changed_series_keeps_its_fixed_type`;
  - in the screen test, `blocked_chip_is_disabled_with_reason` ("אימונים זוגיים שנותרו: 0" under the chips) and `partner_blocked_chip_shows_the_partner_reason` ("לבן/בת הזוג לא נשאר אימון זוגי בחבילה.").
- [ ] **Step 2: Run** `--tests 'dev.omni.pilot.members.SeriesForm*'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Only the couples block applies here; a blocked personal option is treated as unblocked (Behaviour). The start choice is the first unblocked type. Load `frontend-design` first.
- [ ] **Step 4: Run** `--tests 'dev.omni.pilot.members.*'`. Expected: exit 0.

### Task 7b (Windows worker): standing times grey the couples type (D410)

**Files:**
- Modify: `apps/desktop/src/renderer/members/SeriesDialog.tsx` (`offered` and `chosenTypeId`, about lines 136-138; the type chips, about lines 228-236)
- Test: create `apps/desktop/test/renderer/members/seriesType.test.tsx` (mount with `mountStanding` and `series` from `standingFixtures.tsx`, as `standing.test.tsx` does)

**Interfaces:**
- Consumes: `memberTypeOptions` from `apps/desktop/src/renderer/appointments/choices.ts` (Task 6).

- [ ] **Step 1: Write the failing tests:** `couples_chip_is_disabled_with_reason_for_a_linked_member_at_zero` (the chip is `disabled`, the reason line reads `member.couplesLeft` with n = 0, and the start choice is the personal type), `couples_chip_is_disabled_with_the_partner_reason_when_the_partner_is_at_zero` (`partner.couples_available` 0; the reason line is `booking.partnerNoCouples`) and `a_series_change_keeps_its_type`.
- [ ] **Step 2: Run** `npx -y pnpm@12.4.1 --filter @omni/desktop test -- test/renderer/members/seriesType.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Only the couples block applies; a blocked personal option is treated as unblocked. The blocked chip is `disabled` with `aria-describedby` pointing at the reason line; `chosenTypeId` for a new series is the first unblocked offered type. Load `frontend-design` first.
- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 --filter @omni/desktop test -- test/renderer/members` and `npx -y pnpm@12.4.1 typecheck`. Expected: pass.

### Task 8 (session owner): gates, a look by hand, documents

- [ ] **Step 1: Gates:**
  - `npx -y pnpm@12.4.1 typecheck`;
  - `npx -y pnpm@12.4.1 test:api` (local stack) and `npx -y pnpm@12.4.1 test` (shared packages, api-client included);
  - `npx -y pnpm@12.4.1 openapi:check`;
  - `npx -y pnpm@12.4.1 --filter @omni/desktop test`;
  - `bash scripts/android-gate.sh`.

  Expected: "android: tests ok", lint clean, no drift. Quote the outputs in the WORKLOG.
- [ ] **Step 2: By hand** on the emulator and the Windows dev build, using synthetic local data:
  - Trainer: open new workout, see the list and the hint, try a linked trainee at zero couples, one whose partner is at zero, one with both types usable (nothing chosen), then an unlinked one; an inactive trainee shows greyed.
  - Member: self-book as a linked member at zero couples.
  - Hebrew and English, light and dark. Take screenshots for the user.
- [ ] **Step 3: Documents.** Edit them with a byte-preserving script. After `git add`, run `node scripts/update-manifest.mjs`.
  - `docs/DECISIONS.md`: an implementation-notes bullet saying:
    - D472 is built: the `with_workouts` filter, refused for roles without workout credit and narrowed for a trainer, counting a couples trainee only when both partners hold usable couples workouts;
    - the staff-only `CouplePartner.couples_available` field, left out for a member viewer (D225), so a member's own self-booking judges couples by their own count and meets the partner's lack through the times read and booking (`PARTNER_NO_CREDIT`);
    - D410's "managers keep the override (D226)" has had no effect since D303 removed the override, so managers see the same greying.
  - `docs/pilot/DATA_MODEL_AND_API.md` line 514: add `with_workouts?` (`true`; trainers own trainees only; a couples trainee only when both partners hold usable couples workouts; `FORBIDDEN` for roles that do not see workout credit), and note `partner.couples_available` on the member body (staff only; null where credit is hidden).
  - `docs/FRONTEND_PLAN.md`: a bullet in the "Android change list (2026-11-11)" section (about line 290; the "Phone appointment screens (plan 18)" section describes the retired Expo app, D296) and a clause on the Windows "Booking" bullet of plan 2a (about line 171), for the trainer's member-first order and the couples greying.
  - L30 row of the change-list plan: mark it built.
  - One `docs/STATUS.md` line.
  - A `docs/WORKLOG.md` entry in the `docs/COLLABORATION.md` format. Under "not paired", name member self-booking (no Windows member screen, D145).
- [ ] **Step 4:** Commit, open the PR with the Hebrew checklist, and run the `pre-merge-review` skill. Merge only after the user approves the Hebrew.
