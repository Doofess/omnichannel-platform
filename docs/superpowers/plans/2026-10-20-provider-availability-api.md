# Provider Availability API Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trainers and consultants (and, per D185, their branch manager) can read and edit a provider's default week and unlocked draft weeks. Trainers can also set their own booking notice and WhatsApp contact.

**Architecture:**
- The domain package gets two pure functions: one validates and normalizes submitted windows (D187), and one finds confirmed bookings an edit would remove (D129).
- A SECURITY DEFINER SQL function checks the caller's authority and takes the edit's locks, in the same order bookings and publication use. Tightened RLS policies back it up.
- The API adds one route module that loads the rows, runs the domain check, writes the rows, and adds an audit row for manager edits.
- No new tables.

**Tech Stack:** TypeScript, Hono, zod, drizzle `sql`, temporal-polyfill, PostgreSQL 17 (Supabase local), Vitest, pnpm.

**Spec:**
- `docs/DECISIONS.md` D185 (manager edits, audit only), D186 (worker-only drafts, no POST), D187 (15-minute steps).
- Still binding: D104, D106/D183, D114, D125, D129, D139, D150, D151, D153, D154, D169.
- `docs/pilot/DATA_MODEL_AND_API.md`:
  - §2.3, for the availability tables and the D129/D154 rules.
  - §5.6 rows at lines 424–431, for the routes.
  - §5.1, for idempotency, versions and the `B/` prefix.
  - §6, for error status codes.
- `docs/pilot/SCREEN_JOURNEYS.md` T-06, T-07, T-08, C-05 and R-05.

## Global Constraints

- Time zone `Asia/Jerusalem` (`PILOT_TIME_ZONE`). Days in a week are `day_offset` 0–6, counted from the period's Sunday.
- **Window edges** use local `HH:mm` on 15-minute steps (D187), from `00:00` to `23:45`, with `local_start < local_end`.
  - Windows on the same day may not overlap, or the request fails with `WINDOW_INVALID`. Windows that touch are merged before storing.
  - At most 8 windows per day.
- **Edit window:** an edit is admitted only while the database clock (`clock_timestamp()`) is strictly before the period's `locks_at`; otherwise `PERIOD_LOCKED`. Nobody edits a `published_locked` period (D185).
- **Booked time:** an edit that would remove time holding a confirmed booking is rejected with `AVAILABILITY_HAS_BOOKINGS` (409), and nothing changes (D129). A booking that was already outside the effective windows before the edit (D154) never counts as removed.
- **Authority:**
  - **Own provider:** acting role equals the profile's `provider_kind`, and the profile's `staff_id` is the actor's.
  - **Manager:** acting role `manager` with a write grant in the branch. A `reason` is required (1–500 characters after trim). The edit writes an `app.audit_log` row (D185). The provider is not notified.
  - **Receptionist:** reads templates and periods of consultant profiles only (R-05). Receptionists never write.
  - Trainer notice and contact preferences are the own trainer's only (D114, D104). Managers neither read nor write them through these routes.
- **Routes** are under `/api/v1/branches/:branch_id/providers/:profile_id/...`, where `:profile_id` is a `provider_profiles.id`. A staff member with two roles has two profiles.
- Every mutation needs `Idempotency-Key` (`runIdempotent`) and returns RFC 7807 problems through `toProblem`.
- **Lock order:**
  1. the `branch_pilot_settings` row FOR SHARE;
  2. the periods FOR UPDATE, ordered by `id`;
  3. the template FOR UPDATE.

  Bookings (`app.lock_booking_scope`) and publication (`app.worker_lock_period`) take the settings row and then the period.
- Synthetic data only; no secrets in Git. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- `FILE_MANIFEST.json`: refresh changed and new tracked files with working-tree sha256 and bytes. The file stays CRLF.

## Review Focus

1. **A booking races an edit.** A staff booking into a draft window commits while a template or period edit that removes that time is waiting. The edit must see the booking and fail with `AVAILABILITY_HAS_BOOKINGS`; it must never save over it. → Task 2 `edit_lock_blocks_a_booking_scope_lock_on_the_same_period`, and Task 4 re-reads the bookings after `lock_availability_edit`.
2. **An edit at the lock instant.** The API clock says 11:59 while the DB clock says 12:00:01. The DB clock decides, and the result is `PERIOD_LOCKED`. → Task 2 `edit_is_refused_once_the_db_clock_passes_locks_at`.
3. **A late worker.** An `inherit` week is past its lock but not yet published, and the provider edits the default week. The edit fails with `PERIOD_LOCKED`, so that week still publishes the default as it stood at the lock. → Task 2 `template_edit_refused_while_an_inherit_week_awaits_publication`.
4. **Hours shrank under a booking (D154).** A booking that already sits outside branch hours does not block an unrelated edit. → Task 1 `a_booking_not_covered_before_the_edit_is_not_removed`.
5. **Two profiles and the acting role.** A trainer who is also a consultant, acting as trainer, cannot edit their consultant profile. A manager who is also the provider, acting as trainer, needs no reason and writes no audit row. → Task 4 `acting_role_must_match_the_profile_kind` and `own_edit_by_a_manager_acting_as_trainer_is_not_audited`.

---

### Task 1: Domain — window normalization and removed-booking check

**Files:**
- Create: `packages/booking-domain/src/availability-edit.ts`
- Modify: `packages/booking-domain/src/index.ts` (export the new module)
- Test: `packages/booking-domain/test/availability-edit.test.ts`

**Interfaces:**
- Produces:
  - `type WindowInput = { day_offset: number; local_start: string; local_end: string }`
  - `normalizeWindows(input: readonly WindowInput[]): OffsetWindow[]` throws `DomainError('WINDOW_INVALID')`. It returns windows sorted by `(dayOffset, start)`, with touching windows merged. It uses `OffsetWindow` from `availability.ts`.
  - `type BookedRange = { id: string; startsAt: Temporal.Instant; endsAt: Temporal.Instant }`
  - `removedBookings(before: readonly Window[], after: readonly Window[], booked: readonly BookedRange[]): BookedRange[]` returns the bookings that lie wholly inside one `before` window and inside no single `after` window.
  - `windowsToWire(w: readonly OffsetWindow[]): WindowInput[]` is the inverse, for responses.

- [ ] **Step 1: Write the failing tests.** Each test name below gets one `it`:
  - `accepts_quarter_hour_edges_and_sorts`: input `[{1,'10:00','11:15'},{0,'06:00','07:15'}]` → day 0 first; `07:15` kept.
  - `rejects_non_quarter_edges`: `'06:10'` → `WINDOW_INVALID`.
  - `rejects_start_not_before_end`: `'08:00'-'08:00'` and `'09:00'-'08:00'` → `WINDOW_INVALID`.
  - `rejects_overlap_same_day`: `06:00-08:00` and `07:45-09:00` on day 2 → `WINDOW_INVALID`. The same pair on days 2 and 3 is accepted.
  - `merges_touching_windows`: `06:00-08:00` and `08:00-09:30` on day 0 → one `06:00-09:30`.
  - `rejects_bad_offset_and_format`: offsets `-1` and `7`, non-integer `1.5`, `'6:00'`, `'24:00'` → `WINDOW_INVALID`.
  - `rejects_more_than_eight_windows_a_day`: nine non-touching windows on day 4 → `WINDOW_INVALID`.
  - `empty_list_is_valid`: `[]` → `[]`.
  - `a_booking_inside_removed_time_is_reported`:
    - before: one window 2027-01-03 06:00–12:00 local;
    - after: 06:00–09:00;
    - a booking 10:00–11:00 → returned; a booking 07:00–08:00 → not returned.
  - `a_booking_not_covered_before_the_edit_is_not_removed`: a booking 13:00–14:00 that lies in no `before` window (D154) → not returned, even with `after` empty.
  - `a_booking_split_across_two_after_windows_is_removed`: before 06:00–12:00; after 06:00–09:00 and 09:00–12:00 as two separate windows; a booking 08:30–09:30 → returned. Containment is in one window, as in `containingWindow`.
  - `wire_round_trip`: `windowsToWire(normalizeWindows(x))` equals the sorted, merged `x`.

- [ ] **Step 2:** Run `pnpm test -- availability-edit`. Expected: FAIL, because the module is not found.
- [ ] **Step 3: Implement the module.** Parse with `/^([01]\d|2[0-3]):(00|15|30|45)$/` into `Temporal.PlainTime`. Use instant comparisons for containment.
- [ ] **Step 4:** Run `pnpm test`. Expected: all domain tests pass (189 + 12).
- [ ] **Step 5: Commit** `feat(domain): availability window normalization and removed-booking check (D129, D187)`.

---

### Task 2: Database — edit authority and lock function, tightened RLS

**Files:**
- Create: `supabase/migrations/20261020000500_provider_availability_edits.sql`
- Test: `tests/integration/db/provider-availability-edits.test.ts`
- Modify: `tests/integration/db/rls.test.ts`, only if its policy-classification expectations name the replaced policies.

**Interfaces:**
- Produces:
  - **`app.lock_availability_edit(p_profile uuid, p_period uuid DEFAULT NULL)`**
    - Signature: `RETURNS TABLE (period_id uuid, version bigint, starts_on date, ends_on date, override_mode text, locks_at timestamptz)`, `LANGUAGE plpgsql SECURITY DEFINER SET search_path = ''`, `EXECUTE` to `app_api`.
    - **Checks:**
      - The session is live (`actor_session_ok`), or it raises `UNAUTHENTICATED`.
      - The profile is in the context org and branch, or it raises `NOT_FOUND`.
      - The profile is enabled, or it raises `PROVIDER_UNAVAILABLE`.
      - Authority (own provider or manager, per Global Constraints), or it raises `FORBIDDEN`.
    - **Locks:** follows the Global Constraints order.
    - **With `p_period`:** that period must belong to the profile, or it raises `NOT_FOUND`. If it is `published_locked`, or `clock_timestamp() >= locks_at` after the lock is taken, it raises `PERIOD_LOCKED`. Returns that one row.
    - **Without `p_period` (a template edit):**
      - If any `draft` period of the profile has `override_mode = 'inherit'` and `locks_at <= clock_timestamp()`, it raises `PERIOD_LOCKED`.
      - Otherwise it returns every `draft` period with `locks_at > clock_timestamp()`, locked, and also locks the template row if one exists.
      - The clock is read after the locks.
  - **`app.actor_owns_profile(p_profile uuid) RETURNS boolean`:** STABLE, SECURITY DEFINER, same shape as `actor_owns_template`.
  - **RLS replacements:**
    - The INSERT, UPDATE and DELETE policies of `availability_templates`, `availability_template_windows` and `availability_override_windows`, and the UPDATE policy of `availability_periods`, become: scope AND (`actor_has_role('manager', true)` OR the matching `actor_owns_profile` / `actor_owns_template` / `actor_owns_period`).
    - The `availability_periods` INSERT policy for `app_api` admits no row (D186); the worker keeps its own policy.
    - `trainer_settings` INSERT and UPDATE become: `organization_id = ctx_org() AND staff_id = actor_staff_id() AND actor_has_role('trainer', true)`. Managers lose write (D114).
  - **`app.save_contact_preferences(p_profile uuid, p_expected_version bigint, p_opt_in boolean, p_phone text)`**
    - Signature: `RETURNS TABLE (applied boolean, whatsapp_opt_in boolean, whatsapp_phone_e164 text, version bigint)`, SECURITY DEFINER.
    - The caller must be the own trainer, with acting role `trainer` and a `trainer` profile. Otherwise it raises `FORBIDDEN`; an unknown profile raises `NOT_FOUND`.
    - It locks the profile FOR UPDATE.
    - On a version mismatch it returns `applied=false` with the current values. Otherwise it updates the two columns and returns `applied=true`. The table's CHECKs still apply.
- Consumes: the existing `actor_*` helpers, `lock_booking_scope` (for the lock-order test), and the `fixtures.ts` seeders `seedStaffActor`, `seedPeriod`, `seedRegularHours`.

- [ ] **Step 1: Write the failing tests.** All run under `app_api` with an actor context, as `rls.test.ts` does:
  - `own_trainer_may_lock_own_profile`: returns the profile's draft rows.
  - `other_trainer_and_receptionist_are_forbidden`: `FORBIDDEN`.
  - `manager_may_lock_any_profile_in_branch`.
  - `acting_role_must_match_profile_kind_in_sql`: a staff member with trainer and consultant profiles, acting as trainer, on the consultant profile → `FORBIDDEN`.
  - `disabled_profile_is_unavailable`: `PROVIDER_UNAVAILABLE`.
  - `published_period_is_locked`: `PERIOD_LOCKED`.
  - `edit_is_refused_once_the_db_clock_passes_locks_at`: seed a draft whose `locks_at` is in the past (choose `starts_on` so the CHECK holds) → `PERIOD_LOCKED`.
  - `template_edit_refused_while_an_inherit_week_awaits_publication`: an overdue `inherit` draft → `PERIOD_LOCKED`. The same overdue draft with `override_mode='replace'` → allowed.
  - `edit_lock_blocks_a_booking_scope_lock_on_the_same_period`: tx A calls `lock_availability_edit` and holds it. Tx B, with `SET LOCAL lock_timeout = '200ms'`, calls `lock_booking_scope` for that period. B fails with SQLSTATE `55P03`.
  - `receptionist_cannot_write_template_windows`: a direct INSERT is denied by RLS (`42501`, or zero rows on UPDATE).
  - `trainer_cannot_write_another_trainers_override_windows`.
  - `trainer_writes_own_trainer_settings_manager_cannot`.
  - `app_api_cannot_insert_periods`.
  - `contact_preferences_own_trainer_only_and_version_checked`: own trainer → `applied=true`, version +1. A stale version → `applied=false` with the current version. A manager → `FORBIDDEN`. Opt-in with a NULL phone → `23514`.
- [ ] **Step 2:** Run `pnpm exec supabase db reset; pnpm test:db -- provider-availability-edits`. Expected: FAIL, because the functions do not exist.
- [ ] **Step 3: Write the migration.** First grep `supabase/migrations` and `apps/api/src` for writers of `trainer_settings` and `availability_*` that rely on the old policies (import approval, fixtures); ledger what you find. Error messages are raised as `RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = '<CODE>'`, so `mapPgError` maps them.
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test:db; pnpm test:api`. Expected: all pass. Existing tests that wrote these tables as a receptionist or manager are fixed only by seeding as the owner connection or the right actor, never by loosening the new policies. Ledger each changed test.
- [ ] **Step 5: Commit** `feat(db): availability edit authority and locks; own-trainer settings (D114, D185, D186)`.

---

### Task 3: API — read routes

**Files:**
- Create: `apps/api/src/availability/load.ts`, which holds the row loaders shared with Task 4.
- Create: `apps/api/src/routes/provider-availability.ts`, which exports `providerAvailabilityRoutes(deps: AppDeps): Hono<AppEnv>`.
- Modify: `apps/api/src/app.ts`, to mount the routes as `app.route('/api/v1', ...)`.
- Test: `apps/api/test/provider-availability-read.test.ts`.
- Modify: `apps/api/test/support/booking.ts`, adding helpers only if needed.

**Interfaces:**
- Produces (all `GET`, no idempotency key):
  - **`/branches/:branch_id/providers/:profile_id/availability-template`**
    - Returns `{ template: { id, provider_profile_id, period_kind, windows: WindowInput[], explicitly_cleared, version } }`.
    - With no template, returns `{ template: null, default_windows: WindowInput[] }`. `default_windows` are the branch's regular hours by weekday as offsets 0–6 (Sunday = 0), so the client can show the D139 starting point.
    - Readers: own provider, manager, and a receptionist for consultant profiles. Others get `FORBIDDEN`; an unknown profile gets `NOT_FOUND`.
  - **`.../availability-periods?starts_on=YYYY-MM-DD&ends_on=YYYY-MM-DD`**
    - The range is required, with `starts_on < ends_on` and at most 63 days; otherwise `TIME_RANGE_INVALID`. There is no cursor, because the horizon holds at most five weeks per profile.
    - Returns `{ items: Period[] }`, where each `Period` is `{ id, provider_profile_id, period_kind, starts_on, ends_on, locks_at, lock_reminder_at, state, override_mode, windows: WindowInput[], effective_windows: [{ starts_at, ends_at }], published_windows?: [{ id, starts_at, ends_at }], published_at?, version }`.
    - `windows` are the override windows. For a draft, `effective_windows` come from `effectiveDraftWindows`, using the template (or branch hours) and branch hours plus special dates. `published_windows` are present when the period is published.
    - Same readers as the template route.
  - **`.../trainer-settings`**
    - Returns `{ min_notice_hours, version }` or `{ configured: false }`.
    - Own trainer only (acting role `trainer`, trainer profile). Others get `FORBIDDEN`.
  - **`.../contact-preferences`** (added by this plan, since the screen needs current values)
    - Returns `{ whatsapp_opt_in, whatsapp_phone_e164, version }`.
    - Own trainer only.
- Consumes: Task 1 `windowsToWire`; `effectiveDraftWindows`; the booking loaders `templateWindows`, `overrideWindows` and `periodsOverlapping` from `booking/load.ts` (reuse them, don't copy); the branch-hours loaders used by `booking/assemble.ts`.

- [ ] **Step 1: Write the failing tests:**
  - `template_null_returns_branch_default_windows`: with D150 hours seeded, day 0 is `06:00-23:00` and day 6 is `08:00-13:00` plus `17:00-22:00`.
  - `template_returns_saved_windows_and_version`.
  - `receptionist_reads_consultant_template_not_trainer_template`.
  - `other_trainer_is_forbidden`.
  - `unknown_profile_is_not_found`.
  - `periods_list_draft_with_effective_windows_clipped_to_hours`: a template window `05:00-07:00` on a day that opens at 06:00 → effective `06:00-07:00` local.
  - `periods_list_published_period_has_published_windows`.
  - `periods_range_over_63_days_is_rejected`.
  - `trainer_settings_own_only`: returns `configured:false` before any save.
  - `contact_preferences_own_only`.
- [ ] **Step 2:** Run `pnpm test:api -- provider-availability-read`. Expected: FAIL with 404 (the routes don't exist).
- [ ] **Step 3: Implement the routes.** The authority check for reads lives in the route (`loadProfile` plus the acting role). RLS still applies underneath.
- [ ] **Step 4:** Run `pnpm test:api` and `pnpm typecheck`. Expected: both pass.
- [ ] **Step 5: Commit** `feat(api): provider availability read routes`.

---

### Task 4: API — template and draft-week writes

**Files:**
- Create: `apps/api/src/availability/edit.ts`.
- Modify: `apps/api/src/routes/provider-availability.ts`.
- Test: `apps/api/test/provider-availability-write.test.ts`.

**Interfaces:**
- **`PUT .../availability-template`**
  - Body: `z.strictObject({ windows: WindowInput[] (max 56), expected_version: int ≥ 1 optional, reason: string optional })`.
  - Omitting `expected_version` means create. If a template already exists, that is `VERSION_CONFLICT` with the current version. A version supplied when no template exists is also `VERSION_CONFLICT`, with `current_version: 0`.
  - `period_kind` is not accepted; it is derived from the profile (`periodKindFor`).
  - `windows: []` sets `explicitly_cleared = true`; any non-empty list sets it to false.
  - `revision` increments on every save.
  - Returns the Task 3 template shape (200).
- **`PUT .../availability-periods/:period_id`**
  - Body: `z.strictObject({ override_mode: 'inherit' | 'replace', windows: WindowInput[] (max 56), expected_version: int ≥ 1, reason: string optional })`.
  - With `inherit`, `windows` must be `[]`, or the request fails with `WINDOW_INVALID`. Override windows are deleted.
  - With `replace`, the override windows are replaced with the normalized list. An empty list means deliberately no availability.
  - An endpoint that is nonexistent or ambiguous on its local date gives `INVALID_LOCAL_TIME` (use `localInstant`).
  - Returns the Task 3 `Period` shape.
- **Flow for both writes**, inside `runIdempotent`:
  1. Validate and normalize the body (Task 1).
  2. Call `app.lock_availability_edit`.
  3. Check `expected_version`.
  4. Load the before-state: template and override windows, branch hours, specials.
  5. Compute `before` and `after` with `effectiveDraftWindows` for every returned period.
  6. Load the confirmed appointments of the profile within each period, read after the lock.
  7. `removedBookings` → if any are removed, throw `AVAILABILITY_HAS_BOOKINGS` with a `conflicts: [{ starts_at, ends_at }]` extension. Add it to `toProblem` the way `current_version` is added; no member data goes in it.
  8. Write the rows: delete and re-insert the windows, then update the parent so the touch trigger bumps `version`.
  9. If the acting role is `manager` and the profile is not the actor's own, insert an `audit_log` row.
- **Manager rules:** a manager editing another provider must send `reason`, or the request fails with `INVALID_REQUEST` and field `reason`. Own edits ignore `reason`.
- **Audit row:**
  - `subject_kind`: `'availability_template'` or `'availability_period'`.
  - `action`: `'availability_template_updated'` or `'availability_period_updated'`.
  - `before_redacted` and `after_redacted`: `{ override_mode?, windows }`.
  - `operation_id`: the idempotency operation id.

- [ ] **Step 1: Write the failing tests:**
  - `own_trainer_creates_then_updates_template`: the create has no version; the update with the returned version bumps it. Replaying the same key returns the same body.
  - `template_create_when_one_exists_is_version_conflict`.
  - `template_edit_flows_into_inherit_drafts`: after the edit, GET periods shows the new effective windows for an `inherit` draft and unchanged ones for a `replace` draft.
  - `template_edit_removing_a_booked_draft_slot_is_rejected`:
    - Book as a receptionist into an inherit consultant draft (or as a trainer into the trainer's own draft).
    - A template edit that removes that hour → 409 `AVAILABILITY_HAS_BOOKINGS` with `conflicts[0].starts_at`.
    - The template is unchanged.
  - `period_replace_and_back_to_inherit`.
  - `period_edit_removing_a_booking_is_rejected`.
  - `period_inherit_with_windows_is_invalid`.
  - `period_after_lock_is_locked`: use a draft with past `locks_at` → 409 `PERIOD_LOCKED`.
  - `acting_role_must_match_the_profile_kind` → 403 `FORBIDDEN`.
  - `manager_edit_needs_reason_and_is_audited`: no reason → 400. With a reason → 200 and one `audit_log` row with the reason and the operation id.
  - `own_edit_by_a_manager_acting_as_trainer_is_not_audited`.
  - `receptionist_cannot_write` → 403.
  - `quarter_hour_edges_saved_and_returned`: `07:15` round-trips.
- [ ] **Step 2:** Run `pnpm test:api -- provider-availability-write`. Expected: FAIL (404).
- [ ] **Step 3: Implement** `edit.ts` and the two routes.
- [ ] **Step 4:** Run `pnpm exec supabase db reset; pnpm test; pnpm test:db; pnpm test:api; pnpm typecheck`. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): edit default and draft availability with booking protection (D129, D185)`.

---

### Task 5: API — trainer notice and WhatsApp contact writes

**Files:**
- Modify: `apps/api/src/routes/provider-availability.ts`.
- Test: `apps/api/test/provider-settings-write.test.ts`.

**Interfaces:**
- **`PUT .../trainer-settings`**
  - Body: `z.strictObject({ min_notice_hours: int, expected_version: int ≥ 1 optional })`.
  - A value outside 6–36 → 422 `NOTICE_OUT_OF_RANGE` (use `isValidNoticeHours`).
  - Create when absent (`expected_version` omitted); otherwise check the version.
  - Own trainer only.
  - Returns `{ min_notice_hours, version }`.
  - Takes the `trainer_settings` row FOR UPDATE, which bookings hold FOR SHARE, so a notice change and a member booking serialize.
- **`PATCH .../contact-preferences`**
  - Body: `z.strictObject({ whatsapp_opt_in: boolean, whatsapp_phone_e164: string optional, expected_version: int ≥ 1 })`.
  - A phone that fails `^\+[1-9][0-9]{1,14}$`, or opt-in without a phone, → 400 `PHONE_INVALID`.
  - Opting out keeps a supplied or stored number.
  - Calls `app.save_contact_preferences`; `applied=false` → `VersionConflictError`.
  - Returns `{ opted_in, whatsapp_phone_e164, version }`.

- [ ] **Step 1: Write the failing tests:**
  - `trainer_sets_notice_then_member_sees_it`: after PUT 12, the member's `GET /availability` reflects 12 h notice.
  - `notice_out_of_range_rejected` (5 and 37).
  - `notice_stale_version_conflict`.
  - `manager_cannot_set_trainer_notice` → 403.
  - `consultant_profile_has_no_trainer_settings` → 403.
  - `contact_opt_in_needs_valid_phone`.
  - `contact_opt_in_then_member_contact_uses_trainer`: `GET appointments/:id/contact` returns `destination: trainer`.
  - `contact_stale_version_conflict`.
- [ ] **Step 2:** Run `pnpm test:api -- provider-settings-write`. Expected: FAIL (404).
- [ ] **Step 3: Implement** the two routes.
- [ ] **Step 4:** Run the full gate. Expected: all pass.
- [ ] **Step 5: Commit** `feat(api): trainer notice and WhatsApp contact settings (D104, D114)`.

---

### Task 6: Docs and final gate

**Files:**
- **`docs/pilot/DATA_MODEL_AND_API.md`:**
  - §5.6 rows 424–431: the profile-id path, the dropped POST (D186), managers per D185 with `reason`, the template body without `period_kind`, the period `effective_windows`, the template `default_windows`, the new GET contact-preferences, and the `conflicts` extension.
  - Q04: mark it resolved by D137 + D185.
  - §2.3: 15-minute steps (D187).
  - The test-matrix rows.
- **`docs/PERMISSIONS.md`:** line 17 (the manager column becomes "managed branch, unlocked drafts, reason + audit (D185)"; receptionist reads consultant periods) and line 23.
- **`docs/pilot/SCREEN_JOURNEYS.md`:** T-06, T-07 and C-05 get the 15-minute steps. A manager variant gets a reason field. R-05 is unchanged.
- **`docs/STATUS.md`:**
  - Plans 2–6 are merged; their "pending review/merge" wording is stale.
  - Rewrite "Next step".
  - Add a bullet for this branch.
- **`docs/WORKLOG.md`:** a handoff entry.
- **`FILE_MANIFEST.json`.**

- [ ] **Step 1:** Grep `docs` for `availability-periods` POST mentions and for "Q04" wording that is no longer true. Fix each non-historical hit.
- [ ] **Step 2:** Run the full gate: `pnpm exec supabase db reset; pnpm test; pnpm test:db; pnpm test:api; pnpm typecheck`. Expected: all pass.
- [ ] **Step 3: Commit** `docs: provider availability API (D185–D187); refresh STATUS`.

## Rulings this plan makes

- **Path id:** `:profile_id` is the provider profile, not the staff id, because one person may hold a trainer and a consultant profile. Cost if wrong: one route rename before any client exists.
- **No `OUTSIDE_BRANCH_HOURS` on edits:** windows outside branch hours are saved and clipped when read (`effectiveDraftWindows`, D139/D153). Cost if wrong: a validation step to add.
- **Late worker blocks template edits:** an overdue unpublished `inherit` week refuses template edits with `PERIOD_LOCKED` until it publishes, normally within one 15-second pass. Cost if wrong: a template snapshot column at lock instead.
- **Receptionist reads:** consultant profiles only (R-05). Cost if wrong: one predicate.
- **Periods list without a cursor:** a range of at most 63 days, against the five-week horizon. Cost if wrong: add a cursor later.
- **Window limits:** at most 8 windows per day and 56 per request, against oversized bodies. Cost if wrong: one constant.
- **`windows` in a Period** are the override windows only. `effective_windows` carry the result. Cost if wrong: a response field rename before clients exist.
