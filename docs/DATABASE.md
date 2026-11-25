# Database

> Historical schema proposal, not a complete current-pilot schema. [Pilot authentication](pilot/AUTHENTICATION.md) adds admission, manual activity and identity linking; notification/device/reminder and staff-grant persistence need an explicit design. See [audit](pilot/END_TO_END_AUDIT.md). No migrations authorized.

Source: proposed booking schema M022; larger-platform sketch M012 and payment sketch M016. This is a schema specification, not executable production migrations. Column types, nullability, enums, indexes, lifecycle transitions, and full tenant constraints need implementation review.

## Booking tables and original columns

| Table | Columns from M022 |
|---|---|
| organizations | id, name, status |
| branches | id, organization_id, name, timezone, status |
| customers | id, organization_id, home_branch_id, auth_user_id, display_name, phone, photo_path |
| staff_memberships | id, organization_id, auth_user_id, role, status |
| staff_branch_access | staff_membership_id, branch_id, can_view, can_edit, can_manage_schedule |
| services | id, organization_id, name, category, active |
| service_offerings | id, service_id, branch_id, duration_min, buffer_before_min, buffer_after_min, price_minor, currency, active |
| resources | id, organization_id, type, name, staff_membership_id |
| resource_branches | resource_id, branch_id |
| offering_resources | offering_id, resource_id |
| resource_schedule_rules | id, resource_id, branch_id, weekday, local_start, local_end, valid_from, valid_until |
| resource_schedule_exceptions | id, resource_id, branch_id, starts_at, ends_at, kind |
| branch_booking_policies | branch_id, booking_window_days, minimum_notice_min, cancellation_notice_min, slot_interval_min |
| appointments | id, organization_id, branch_id, customer_id, offering_id, provider_resource_id, starts_at, ends_at, status, price_minor, currency, version |
| resource_reservations | id, appointment_id, resource_id, occupied_from, occupied_until |
| appointment_events | id, appointment_id, actor_user_id, event_type, metadata, created_at |
| api_idempotency_keys | id, actor_user_id, operation, key, request_hash, response_data |
| outbox_events | id, aggregate_id, event_type, payload, published_at |

All business-owned records must be tenant-scoped directly or through enforced parents. Use appropriate composite foreign keys/checks so customers, branches, offerings, resources, schedules, and appointments cannot link across organizations. Do not mistake the simplified historical SQL below for complete tenant enforcement.

Authentication identities are separate from customer and staff business records. A person can be both customer and staff. A customer belongs to an organization, with an optional administrative home branch; a provider may work at several branches and offer several services. Exactly one provider resource is required initially, while the general resource model leaves room for exclusive rooms/equipment later.

## Reservation invariant

The appointment holds service start/end; the reservation holds the occupied range including buffers. Enforce provider overlap globally across branches using resource identity. Half-open ranges allow adjacent bookings when buffers permit. Create appointments and reservations atomically. Only active bookings retain reservation rows; cancellation removes them in the same transaction while retaining historical appointments/events. Clients must not directly mutate reservation rows.

Historical example from M022:

```sql
CREATE EXTENSION IF NOT EXISTS btree_gist;

CREATE TABLE resource_reservations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  appointment_id uuid NOT NULL REFERENCES appointments(id),
  resource_id uuid NOT NULL REFERENCES resources(id),
  occupied_from timestamptz NOT NULL,
  occupied_until timestamptz NOT NULL,
  CONSTRAINT valid_reservation_period CHECK (occupied_from < occupied_until),
  CONSTRAINT one_reservation_per_resource UNIQUE (appointment_id, resource_id),
  CONSTRAINT no_overlapping_reservations EXCLUDE USING gist (
    resource_id WITH =,
    tstzrange(occupied_from, occupied_until, '[)') WITH &&
  )
);
```

This snippet depends on preexisting appointments/resources, appropriate privileges, tenant constraints, and RLS. It is preserved for design context, not presented as a standalone complete migration.

## Atomic operations

Creation authenticates and checks scope; loads active offering/provider, price/duration/buffers/policy; validates provider eligibility, hours, exceptions, and advance notice; inserts appointment/reservations; records appointment/outbox events; commits. Exclusion conflicts return `409 SLOT_UNAVAILABLE`.

Cancellation validates permission, expected version, and cancellation policy; marks cancelled, releases reservations, and records an event together. Rescheduling must reserve the new slot, release the old slot, update the appointment, and increment version atomically. If it fails, the original appointment and reservations remain intact. The reserve/release description is a logical invariant, not a literal SQL order: a new interval overlapping this same appointment's old reservation must not conflict with itself. Review an in-transaction update/replacement strategy that remains protected from other bookings and rolls back fully on failure; do not blindly insert a second overlapping reservation before changing the old one.

The original idempotency sketch requires actor, operation, key, request hash, and stored response. Namespace/uniqueness, tenant scope, concurrency behavior, retention, response authorization, and expiry are unresolved implementation details. The version field supports optimistic concurrency; full status transition rules are not specified.

## Scheduling and values

Use timezone-aware instants for appointments/exceptions and IANA-local working-hour rules. Holidays, sick leave, breaks, manual blocks, temporary changes, variable durations, and buffers affect availability. The proposed defaults were 15-minute start intervals, a 30-day window, 120-minute notice, and 24-hour cancellation cutoff. They are configurable proposals, not user-approved business policies.

Money is integer minor units: `18000 ILS` means ₪180.00. Retain booked price history after offering price changes. UUIDs were recommended for stable identities.

## Future tables and concepts

M012 sketched `members`, `memberships(member_id, branch_id, plan_id)`, `products(organization_id, barcode, vendor_id)`, and `branch_inventory(branch_id, product_id, quantity)`. These are early concepts, not the booking MVP migration list. Use transactional stock movements for sales, returns, transfers, and adjustments rather than only a mutable quantity. Memberships need billing status, validity, entitlements, and audit history; cross-branch rights must not depend solely on purchase branch.

M016 proposed payments with organization_id, branch_id, sale_id, terminal_id, amount_minor, currency, status, provider_reference, idempotency_key, created_by, created_at, plus append-only `payment_events`. Recurring payment references/agreements are a separate future flow. Store private photo object paths rather than image blobs in PostgreSQL. No raw card/PIN/authentication data belongs in application tables or logs.

## Required validation

Test simultaneous overlaps, distinct providers, cross-branch overlaps, tenant-consistent foreign keys, authorization/RLS, cancellation release, failed reschedule rollback, idempotent retries, version conflicts, daylight saving, buffers, exceptions, and policy cutoffs against a real PostgreSQL database.

## Roles, numbers and staff linking: plan 30 (migrations `20261101000100` to `20261101000610`)

Implemented. Details of behaviour are in `docs/pilot/DATA_MODEL_AND_API.md` section 2.2a and `docs/PERMISSIONS.md`.

**Tables.**
- `app.role_permissions (role, permission)`, primary key `(role, permission)`, seeded from `ROLE_PERMISSIONS` (a db test compares them). Read-only to clients.
- `app.org_counters (organization_id, counter, last_value >= 0)`, primary key `(organization_id, counter)`. Forced RLS, no policy, no `app_api` grant: only the SECURITY DEFINER numbering trigger touches it.
- `app.customer_numbers`: see above; `UNIQUE (organization_id, client_number)`, CHECK `^[0-9]{4,5}$`, index `customer_numbers_prefix_idx` (`text_pattern_ops`), `touch_version` trigger, composite foreign key to `customers`. `app_api` has `SELECT`, `INSERT` and `UPDATE (client_number)` only.

**Columns and indexes.** `staff_members.staff_number` (unique per organization, `>= 1`); unique index `staff_members_org_phone_key (organization_id, phone_e164) WHERE phone_e164 IS NOT NULL`. The role CHECKs on `staff_role_grants` and the persisted actor-role columns accept the four new roles.

**Functions** (all with `search_path = ''`; `SECURITY DEFINER` marked D, and why):
- `app.actor_can(permission)` D: reads grants and `staff_role_grants` that RLS would hide from the caller; true for a live writable grant in `ctx_branch()` (with the D202 phone check) whose role holds the permission in `role_permissions`. `app.actor_has_role` and `app.actor_is_staff` (both D) were redefined: the argument `'manager'` matches any manager-family acting role; `actor_is_staff` accepts every role in the mirror.
- `app.role_in_manager_family(role)`, `app.role_rank(role)`: IMMUTABLE SQL mirrors of `MANAGER_FAMILY` and `ROLE_RANK`.
- `app.staff_outranks_actor(staff)` D and `app.staff_in_actor_branch(staff)` D: need the grants of other branches, which RLS hides. Used by `guard_staff_member_ceiling`.
- `app.staff_has_live_grant(staff)` D: decided the move to `disabled` on deactivation (D307) across branches; the deactivate route is gone since D499.
- `app.assign_staff_number()` D: the trigger must update `org_counters`, which `app_api` cannot touch.
- `app.link_staff_rows(account, phone, org)` D, `app.link_staff_by_phone(account, phone)` D (all organizations), `app.link_staff_for_phone(phone)` D (the create-time call: needs `staff.admin`, the context organization only): they update `staff_members` and read other accounts' rows. They are executable by `app_api` (the rls test requires it) but self-guarded: nothing is linked unless the account is enabled and its verified phone equals the phone. `sign_in_bind` (code sign-in, through `link_staff_by_phone`, every organization) and `desk_sign_in_bind` (desk pickup, through `link_staff_rows`, the request's organization) call them (both D); invited rows are code- and desk-eligible (`sign_in_code_eligible`, `desk_sign_in_approve`), disabled never.
- Many existing D functions were redefined for the new roles with only the role logic changed (`actor_may_write_appointment`, `check_import_approver`, `check_override_manager`, `couple_request_answer`, `desk_request_*`, `record_import_approval`, `me_branches`, and others); `me_branches` adds `role_permissions` per branch.

**Triggers.** `guard_staff_member_ceiling` (BEFORE INSERT OR UPDATE on `staff_members`, INVOKER, judged on `current_user = 'app_api'`: refuses an insert with an account, an update of `account_id` or `organization_id`, a row above the actor's ceiling, or a row outside the actor's branch); `guard_staff_phone` (redefined: a phone write needs `staff.admin`, never on the actor's own row); `staff_members_number_assign` and `staff_members_number_guard` (numbering, fixed once assigned); `customers_require_number` (deferred constraint trigger, DEFINER, so the check sees the number table); `customer_numbers_touch_version`.

**Policies.** The unlisted coarse manager checks stay `actor_has_role('manager', ...)`. Moved to `actor_can`: `staff_role_grants` and `staff_members` writes (`staff.admin`, with the D297 ceiling in WITH CHECK), branch hours and info, `appointment_types` writes (`catalog.manage`), import batches, member activity and admission, desk decisions, client numbers, `credit_ledger` and `credit_overrides` inserts.


## Price list and package sales: plan 31 (migrations `20261102000100` to `20261102000400`)

Implemented. Details of behaviour are in `docs/pilot/DATA_MODEL_AND_API.md` sections 2.2b and 5.6b.

**Migrations.** `20261102000100` moves `price_list.edit` to the chain admin only (D310; it deletes the branch manager's `price_list.edit` row from `role_permissions`); `20261102000200` the price list; `20261102000300` the sales and `workout_packages.sale_id`; `20261102000400` the lock function.

**Tables.**
- `app.package_prices (id, organization_id, branch_id, kind, size, level, price_minor, retired_at, created_at, updated_at, version)`: prices in integer agorot (`> 0`), kinds `personal` and `couples`, sizes 1, 6, 12, 24, 48, levels 1-9. Partial unique index `package_prices_live_key (branch_id, kind, size, level) WHERE retired_at IS NULL`; `UNIQUE (organization_id, id)` and `UNIQUE (organization_id, branch_id, id, kind, size, level)`. Forced RLS; `app_api` has `SELECT`, `INSERT` and `UPDATE (price_minor, retired_at)`; every policy carries the organization and branch predicates.
- `app.package_sales (id, organization_id, branch_id, source, kind, size, level, price_minor, price_id, sold_on, member_id, couple_id, sold_by_staff_id, reason, import_row_id, created_at)`: append only (`deny_change`), `app_api` has `SELECT` and `INSERT`. The price FK `(organization_id, branch_id, price_id, kind, size, level)` binds a sale to its list entry.
- `app.workout_packages.sale_id` (nullable composite FK to `package_sales`, partial index `workout_packages_sale_idx`).

**Functions** (all with `search_path = ''`; `SECURITY DEFINER` marked D, and why):
- `app.seed_default_prices(branch)` D: inserts Landmark TLV's 15 default rows (D294) when the branch has no price rows at all (retired ones count), under an advisory lock; returns the number inserted. Owner only (`REVOKE ... FROM PUBLIC`, no grant); the migration runs it for every branch and the db test fixture calls it.
- `app.operator_set_price(branch, kind, size, level, price_minor, reason)` D: the operator's price edit; updates the live entry or creates one and returns its id; `FORBIDDEN` unless `actor_is_operator()`, `INVALID_REQUEST` for a blank reason, `NOT_FOUND` for an unknown branch. Writes an `audit_log` row (`price.update` or `price.create`, `actor_role 'operator'`). `EXECUTE` to `app_operator` only.
- `app.operator_retire_price(price_id, reason)` D: retires a live entry (`NOT_FOUND`; `INVALID_REQUEST` when already retired or the reason is blank) and audits `price.retire`. `EXECUTE` to `app_operator` only.
- `app.lock_price_for_sale(price_id)` D: returns the price row `FOR SHARE` to an actor with `packages.sell` in the context branch, nothing to anyone else. Definer because the lock applies the UPDATE policy (chain admin only), which would hide the row from every seller.
- `app.check_sale_price()` D (trigger function): the `FOR SHARE` read, `PRICE_RETIRED` and `PRICE_MISMATCH`; silent for an API caller who may not sell in the branch.
- `app.check_sale_packages()` D (trigger function): the deferred check that a sale has exactly its packages. Definer because a member's session never reads the partner's package row.
- `app.staff_sees_sale(sale)` D: sale visibility, trainers by current trainees (see section 2.2b).
- `app.guard_package_price()` (trigger function, invoker): the immutable identity of a price entry and of `retired_at`.
- `app.guard_package_admin_update()` redefined: also refuses a change of `sale_id`, `kind` and `couple_purchase_id` by `app_api`.

**Triggers.** `package_prices_touch_version`, `package_prices_guard` (BEFORE UPDATE); `package_sales_immutable` (BEFORE UPDATE OR DELETE); `package_sales_price_check` (BEFORE INSERT, `source = 'sale'` only); constraint triggers `package_sales_packages_trigger` (AFTER INSERT on sales), `workout_packages_sale_insert_trigger` and `workout_packages_sale_update_trigger` (`UPDATE OF sale_id, count, member_id, expires_on`), all deferred.

**Policies.** `package_prices`: select `price_list.read` or `packages.sell`; insert and update `price_list.edit`. `package_sales`: select `history.read_counts` and `staff_sees_sale(id)`; insert by source (`sale` and `packages.sell`, `free_workout` and `credits.grant_free_workout`, each with `sold_by_staff_id = actor_staff_id()`; `import` operator only).

**Operator runbook: editing the price list.** The platform operator connects as `app_operator` (the owner-side login, not through the API; no `SET ROLE app_api`) and calls the functions directly, in one transaction that first sets the operator context (without it every call answers `FORBIDDEN`). Prices are integer agorot; `kind` is `'personal'` or `'couples'`; the casts are needed because the arguments are `smallint`:

```sql
BEGIN;
-- both settings are required: app.actor_is_operator() checks them, and the audit row records the operator id
-- (your operator uuid is the field operator_id of the 1Password item "GymBro - operator", D369)
SELECT set_config('app.acting_role', 'operator', true),
       set_config('app.operator_id', '<your operator uuid>', true);
-- add an entry, or change the price of the live entry with that kind, size and level; returns the price id
SELECT app.operator_set_price('<branch uuid>', 'personal', 12::smallint, 2::smallint, 210000, 'reason for the change');
-- take a live entry off the list for good (sales already made keep their price); returns nothing
SELECT app.operator_retire_price('<price uuid>', 'reason for the retirement');
COMMIT;

-- separately, as the owner login (not app_operator): give a new branch the 15 default entries
-- (returns the number inserted, 0 when it already has prices)
SELECT app.seed_default_prices('<branch uuid>');
```

A reason is required and lands in `audit_log` (`price.create`, `price.update`, `price.retire`, `actor_role 'operator'`). An entry's kind, size and level never change: to change them, retire the entry and set a new one. The chain admin does the same through the API (`docs/API.md`).

## Credit requests: plan 32 (migrations `20261102000500`, `20261102000510`, `20261102000600`)

Implemented. Details of behaviour are in `docs/pilot/DATA_MODEL_AND_API.md` sections 2.2c and 5.6c.

**Migrations.** `20261102000500` the table, the ledger link, the guards, the ledger insert policy and the override retirement; `20261102000510` hardening after the Task 2 review (scoped helpers, withdraw in the requested role, immutable `id`); `20261102000600` the outbox policy and the worker's read of `role_permissions`.

**Tables.**
- `app.credit_requests (id, organization_id, branch_id, kind, member_id, couple_id, workout_kind, appointment_id, requested_by_staff_id, requested_role, reason, state, decided_by_staff_id, decided_role, decision_note, decided_at, expires_on, sale_id, created_at, updated_at, version)`: kinds `free_workout` and `no_charge_cancel`, states `open`, `approved`, `rejected`, `withdrawn`. `CHECK` that decider differs from requester (D313). Unique open no-charge request per appointment; unique `sale_id`. A closed request is immutable; no delete. Forced RLS.
- `app.credit_ledger.credit_request_id` (nullable composite FK; only `return` entries carry it; unique `(credit_request_id, member_id)`).

**Functions** (`search_path = ''`; D = `SECURITY DEFINER`, because a trainer's or member's session cannot read the rows the check needs):
- `app.credit_request_problem(org, branch, kind, member, couple, appointment)` D: NULL when a new request is well formed, else `INVALID_REQUEST`. Answers only for the context organization and branch and to a staff actor.
- `app.credit_request_sale_fits(...)` D: the sale an approval points at is the free-workout sale of that member or couple by the deciding staff member.
- `app.ledger_request_return_allowed(request, appointment, member)` D: a linked `return` passes the commit-time guard when its request is an approved no-charge cancel of that appointment.
- `app.guard_credit_request_insert()`, `app.guard_credit_request_update()` (trigger functions; API sessions only): the insert check and the column limits of a decision or withdrawal.
- `app.check_ledger_return_cancelled()` redefined: a linked return passes when its request allows it; every other return keeps the unlinked rule.

**Policies.** `credit_requests`: select for the requester or a `requests.decide_*` role by kind; insert open, as the acting staff member and role holding `credits.request_*`; update only an open request, by a decider of that kind or by the requester withdrawing in the requested role. `credit_ledger_insert` redefined (a `return` on a trainer or couples session needs `credits.cancel_no_charge`; `override_consume` is no longer written by `app_api`). `credit_overrides_insert` dropped (D303); existing rows and the update policy stay. `outbox_events_insert` adds the `credit_request` events. `role_permissions_worker_select` lets `app_worker` read `app.role_permissions` (only).

**Note.** The comment at `20261101000210:23` is stale after this plan; the applied migration is not edited.

## Couples: direct link (plan 33, migrations `20261103000100` and `20261103000200`)

- `20261103000100_couple_linked_worker.sql`: `app_worker` gets `SELECT (id, organization_id, branch_id, member_a, member_b, unlinked_at)` on `app.couples` and the policy `couples_worker_select`, so the worker can check a `couple.linked` event (live couple, event's organization and branch, the payload's two members) before it sends `couple_linked` notices (D320). It writes nothing.
- `20261103000200_couple_requests_closed.sql` (D318, D321): `app.close_open_couple_requests()` (owner only) closes every open request, unexpired ones as `withdrawn` with `withdrawn_by_staff_id` = their requester and past-due ones as `expired`, and runs once in the migration. `app.couple_link_requests` becomes history: `app_api` loses `SELECT`, `INSERT` and `UPDATE`, `app_worker` loses `SELECT`, the five policies are dropped, and `app.couple_request_answer` and `app.member_couple_requests` are dropped; the immutable, no-delete and touch triggers stay. `outbox_events_insert` is redefined without the `couple_request` branch (nobody writes `couple_request.*` events; `couple.linked` and `couple.unlinked` stay for consultants and the manager family). `couples_insert` now also requires `linked_by_staff_id = actor_staff_id()` and a live row (no unlink fields), because staff insert couples directly through `app_api` (the deferred trigger `app.check_couple_link` stays the final guard; its errors surface at COMMIT).
- The cutover function relies on the owner role's `BYPASSRLS`, as `20261019000900` and `20261019001300` do. The error `COUPLE_MEMBER_INACTIVE` (422) is raised by the API, not by a database function.

## Receptionist tours (D382, D396-D404; migrations `20261110000100` and `20261110000150`)

- `20261110000100_tours.sql`: `app.tours` (a 10-minute visit by a receptionist giver to a guest known by name and phone; `status` confirmed or cancelled; `guest_name`, `guest_phone_e164` and `guest_erased_at` agree by a check; `attended`, `joined`, `joined_source`, cancel reason and note; no delete or truncate; `app_api` has SELECT, INSERT, UPDATE) and `app.staff_time_blocks` (one block per confirmed appointment or tour, with no grant and no policy, reached only by definer triggers).
- Exclusion constraints: `tours_giver_no_overlap` (giver and slot, confirmed rows) and `staff_time_blocks_no_overlap` (staff and slot), the latter being what refuses a tour over the same person's meeting and the reverse across tables and branches; both surface as 23P01, mapped to `SLOT_UNAVAILABLE`. The block triggers on `app.appointments` (insert, change of slot, provider or status, and delete) and `app.tours` keep the blocks, and the migration back-fills one per confirmed appointment.
- Guards and triggers on `app.tours`: `check_tour_giver` (active staff with a live, writable receptionist grant at the branch, share-locked; `TOUR_GIVER_INVALID`), `check_branch_hours` on insert and on a start, end or giver change (D153/D154), `guard_tour_creator` (an API insert names the acting account, role and staff and starts confirmed, unmarked, not joined, not erased), `guard_tour_update` (identity, creator and `guest_erased_at` are fixed; `joined_source = 'auto'` only from the definer trigger; the canceller is the acting staff), `guard_tour_terminal` (a cancelled tour is final for the API, `APPOINTMENT_CANCELLED`), plus the version-touch and no-delete triggers.
- `app.provider_busy` is replaced to add a UNION ALL of the person's confirmed tours in the context branch, for staff; `20261110000300_member_busy_tours.sql` also gives a member the times of their assigned trainer's tours (D407), as start and end only, never the tour itself.
- Joined (D401): `app.tour_mark_joined()` (definer) runs after an insert of an active `app.member_records` row, or an update of `active` or `phone_e164` that leaves it active, and marks the confirmed, started, unerased, not-joined tours of the member record's branch that ended less than 90 days ago with that phone as joined with source `auto`; `20261110000400_tour_guest_phone_join.sql` limits it to that branch (D408) and adds `tours_join_on_guest_phone` (after an update of `guest_phone_e164` on a confirmed, not-joined tour), which runs the same check for that one tour through `app.tour_join_on_guest_phone()` (definer), counting only a member record created or made active since the tour started.
- Guest erase (D398): `app.tour_guest_erase_sweep(p_limit)` (definer; `app_worker` only) nulls name, phone and cancel note and stamps `guest_erased_at` on tours that ended 90 days ago, oldest first with `FOR UPDATE SKIP LOCKED`, and returns the count.
- Permissions `tours.read`, `tours.manage_own` and `tours.manage` are inserted into `app.role_permissions`; the select, insert and update policies follow them (D380, D397), and the insert and update policies let `tours.manage_own` act only where the giver is the actor.
- `20261110000150_tour_outbox.sql`: `outbox_events_insert` gains one branch for aggregate kind `tour` (event kinds `tour.created`, `tour.moved`, `tour.cancelled`; pending, unleased; actor holds `tours.manage` or `tours.manage_own`).

## Names in Hebrew and English (L16, D441-D444; migration `20261117000100_names_two_languages.sql`)

- Columns: `name_he text` and `name_en text` on `app.customers`, `app.staff_members` and `app.import_rows`. Checks `*_name_he_shape` and `*_name_en_shape` (trimmed, 1 to 120 characters) on all three, and `customers_name_present` and `staff_members_name_present` (at least one name). The letter rule (D443) is not a database check, so a name moved from before that breaks it stays valid; the API and both apps enforce it.
- Backfill: each existing `display_name` with any Hebrew letter became `name_he`, any other `name_en`, without changing `version` or `updated_at`.
- `display_name` stayed NOT NULL on both tables until D466 made names optional (see "First-sign-in details" below). The trigger function `app.person_names_sync()` (`customers_names_sync`, `staff_members_names_sync`, BEFORE INSERT OR UPDATE) places a `display_name` given without names by its letters, then keeps `display_name` equal to the Hebrew name, or the English one when there is no Hebrew name.
- Readers: `app.name_in(p_he, p_en, p_lang)` (immutable; the English name for `'en'` when there is one, otherwise Hebrew first; `app_api` and `app_worker`) and `app.shown_name(p_he, p_en)` (stable; reads the transaction setting `app.viewer_lang`, which the API sets from the account's saved language; unset or any other value means Hebrew first; `app_api` only). `app_worker` may select `name_he` and `name_en` on both tables and chooses by the recipient's language.
- `app.set_member_names(p_member_id, p_expected_version, p_name_he, p_name_en) returns bigint` (SECURITY DEFINER, `search_path = ''`, `app_api` only): the one write of a member's names. It needs `members.edit_names` (a trainer only for their own current trainees), checks the member record's version, locks `member_records` then `customers`, and returns the new version. The API writes the audit row. Staff names are a plain update under the existing policies.
- Permission `members.edit_names` is inserted into `app.role_permissions` for every staff role.
- The viewer-facing functions read each person name through `app.shown_name`, with signatures, security and privileges unchanged: `app.me_branches()`, `app.branch_team()`, `app.member_provider_directory()`, `app.member_partner()`, `app.member_partner_names(uuid[])` and `app.desk_requests_open()`.

## Member visibility once per statement (L28, D470; migration `20261119000100_member_visibility_once.sql`)

- `app.actor_trainer_member_ids() returns uuid[]` (STABLE, SECURITY DEFINER, `search_path = ''`) returns the acting staff member's visible member ids in one array:
  - their current trainees in the acting branch;
  - members with an appointment where they are the provider in that branch, cancelled ones included.
  - It returns an empty array for an actor who is not staff.
- Changed SELECT policies: `member_records`, `customers`, `trainer_assignments`, `workout_packages` and `credit_ledger`.
  - Before, they called `app.staff_sees_member(member)` once per row: two index scans per row for a trainer, repeated for `customers` on every visible `member_records` row.
  - Now the trainer role tests `member_id = ANY ((SELECT app.actor_trainer_member_ids())::uuid[])`; the other staff roles see the branch's members as before. The cast makes the sub-select one array expression, which Postgres evaluates once per statement (an InitPlan).
- Only the `staff_sees_member` call changed in each policy; every other condition is as `pg_policies` showed it at `20261117000100`. The visible rows are the same for every role (D380, D133); `tests/integration/db/member-visibility-once.test.ts` checks that.
- `app.staff_sees_member` itself is unchanged, and so are the policies and definer functions that still call it. `customer_numbers_select` and `consultant_assignments_select` never called it.
- Session, grant, role and branch checks still run in every statement (D162, D377); nothing is cached across statements or requests.
- Measured: the trainer's list query as `app_api`, with 2000 members in the branch, went from 6184 ms to 30 ms (`EXPLAIN ANALYZE`; plan `docs/superpowers/plans/2026-11-19-trainee-list-speed.md`).

## Trainee and couple colours (L26, D469; migration `20261119000500_trainee_colours.sql`)

- `app.user_member_colours(account_id, organization_id, branch_id, member_id, colour_key, updated_at)`, primary key `(account_id, member_id)`.
- `app.user_couple_colours(account_id, organization_id, branch_id, member_a, member_b, colour_key, updated_at)`, primary key `(account_id, member_a, member_b)`, check `member_a < member_b` (the order of `app.couples`). The couple is the member pair, not an `app.couples` id.
- Composite foreign keys onto `app.member_records (organization_id, branch_id, id)`, `ON DELETE CASCADE`, are the tenant constraint (D157, D408); each member column has an index for them. Unlike the plan 22 tables, these rows carry the organisation and branch.
- Row security is on and forced; `app_api` has SELECT, INSERT, UPDATE and DELETE and `app_worker` has nothing. Every policy needs the owning account, the acting organisation and branch, and `ctx_role() = 'trainer'`, so the feature is trainer-only (D469, D380).
- Writes also need `app.actor_trains_member(member)`, for a couple both members and a live `app.couples` row of that pair (`unlinked_at IS NULL`). Reads need neither, so after a reassignment or an unlink the colour stays visible on retained history and cannot be changed.
- The colour check on `user_type_colours`, `user_appointment_colours` and both new tables lists the eleven keys. No triggers: a colour write changes no version and writes no outbox row.

## One phone per kind (D473; migration `20261120000100_phone_one_kind.sql`)

- Rule: a phone number is a client's (`app.member_records.phone_e164`, unique per branch) or a staff member's (`app.staff_members.phone_e164`, unique per organization) within an organization, never both. The scope is the organization, every branch (ruling 12); two organizations never see each other's rows, so one number may be a client in one and staff in another.
- Revised by D500: the scope is one branch, not the organization; see "Phone pools per branch (D500)" below. Where this section says organization, read branch.
- Guard: `app.guard_phone_one_kind()`, a trigger function on `app.member_records` (`member_records_phone_one_kind`, BEFORE INSERT OR UPDATE OF `phone_e164`, `admission_state`) and on `app.staff_members` (`staff_members_phone_one_kind`, BEFORE INSERT OR UPDATE OF `phone_e164`, `state`), each only for a non-null phone. It takes the per-phone advisory lock (`hashtextextended('phone:' || phone, 0)`) that every phone path already takes, then looks for the other kind in the same organization and raises `PHONE_IS_STAFF` (a client phone held by staff) or `PHONE_IS_CLIENT`. A NULL staff phone never collides. It is not judged on `current_user`, so it binds the owner, the seeds and the import as well as `app_api`. It sorts after the existing guards of each table, so `FORBIDDEN` and `PHONE_CHANGE_NEEDS_RECOVERY` still come first. A shared registry table was not used: one client phone may sit in several branches of an organization.
- Live records only (ruling 13): a member record whose `admission_state` is `revoked` and a staff row whose `state` is `disabled` hold no number against the other kind, so a former staff member can join as a client. Re-enabling one of them is checked like a new row while a live record of the other kind holds the number.
- Existing data (ruling 14): the migration starts with a data check and raises `PHONE_KIND_CONFLICT_IN_DATA: N pairs` while any organization holds a phone as a live client and live staff member. The message carries the count, never a phone, and nothing is fixed silently.
- Import: `app.import_collisions` gains a `staff_phone` arm (a live staff row of the organization holds the row's phone), with the same signature and grants; hits are ordered by row number, field and code.
- D389: within one organization a person can no longer hold both records, so the both-records case of `app.account_recover` is unreachable. Its code stays until a later clean-up.
- Before a second organization or branch (issue #165; the user deferred these to the multi-organization rollout, and none can happen with one organization and one branch):
  - `app.sign_in_bind` for an existing account links an invited staff row through `app.link_staff_rows`, and the `account_form_on_link` trigger then takes the account row while the phone's staff rows are held; `app.set_my_details` takes the account first. An account with a linked staff row of the phone in one organization, an invited row of it in another and an empty form of address, saving its details in the same instant, ends one of the two as a retryable 503 (the comment in `20261121000300_form_of_address_link.sql`). Locking the account row inside `link_staff_rows` would add a staff-then-account order to `createStaff`'s revive path, so the fix has to cover both.
  - `lockStaffInOrder` runs before `assertReach` in `apps/api/src/staff/admin.ts`, so a staff id outside the caller's branch is locked briefly before the call answers `NOT_FOUND`.
  - An account that is staff in one organization and a client in another gets the staff details form only (D489); which record's values the form shows is still to decide.

## First-sign-in details (L25, L27, D464-D468; migration `20261120000200_first_sign_in_details.sql`)

- Columns: `gender`, `birth_date` and `email` on `app.customers`, `app.staff_members` and `app.import_rows`; the home address on `app.staff_members` (first one `home_address` text, since D507 four columns, see the end of this section); `details_confirmed_at timestamptz` on `app.app_accounts` (set when the person has been through the details form). Checks: gender is `male`, `female`, `other` or `prefer_not_to_say`; birth date is not before 1900-01-01 ("not in the future" depends on the clock, so the functions and the API check it); email is trimmed, at most 254 characters and matches `^[^\s@]+@[^\s@]+\.[^\s@]+$`; the home address check is now the street check (below). The three import columns stay out of `import_rows_state_data_check`: the importer's validation, not a check, refuses a v3 row without gender or birth date. Age is never stored.
- Backfill (ruling 4): `masculine` became `male` and `feminine` became `female`; `prefer_not_to_say` and null stay unset and the person picks at the form. `version` and `updated_at` do not move.
- The form of address follows the gender (D464): `app.form_for_gender(text)` (male masculine, female feminine, other and prefer not to say `prefer_not_to_say`), the BEFORE trigger `person_gender_sync` on both person tables (keeps the record's `form_of_address` equal to it when a gender is written) and the AFTER trigger `account_form_follow` (SECURITY DEFINER; the accounts bound to the record, a staff row's `account_id` or the accounts with a live `member_auth_bindings` row to the customer, take the same form). Clearing a gender clears that record's form (D493, migration `20261121000600_gender_clear_form.sql`): the accounts already bound keep theirs, an account bound later gets none, and an insert without a gender keeps the form it was given. The `form_of_address` columns stay, so `notice_subject_form`, the inbox and the worker read them unchanged.
- Names are optional (D466; revises the names section above): `customers_name_present` and `staff_members_name_present` are dropped and `display_name` may be null. `app.person_names_sync()` still places a `display_name` given without names by its letters on insert, then sets `display_name` to the Hebrew name or else the English one. An update that leaves both names null on a row that had one raises `NAME_REQUIRED`; a row that never had a name can be updated freely. `app.name_in` returns "ללא שם" or "No name yet" (by language) when both names are null, so every `app.shown_name` read follows; the worker uses the same text through a catalog key, and a drift test pins the SQL text to the catalog. `app.desk_requests_open()` is re-created so a name shows only when the person row exists.
- Member photo (ruling 6): `app.member_records.photo_media_id` and `photo_purpose` (an ordinary `NOT NULL DEFAULT 'member_photo'` column with a check, not a generated one, because a generated column is null in `NEW` inside BEFORE triggers and the whole-row guards of `member_records` would see every update as a change), the composite foreign key `member_records_photo_fk (organization_id, branch_id, photo_media_id, photo_purpose)` onto `app.media_objects`, and a unique index so a file belongs to one slot. The media purposes `member_photo` and `member_photo_small` join `media_objects_purpose_check` and `app.media_slot_check`. The media policies let a member insert, update and read only their own `member_photo` rows (`uploaded_by_account_id`); no other member's row is readable by a member, attached or not; staff read every row of the branch as before.
- `members.register` is deleted from `app.role_permissions` for trainer, consultant and fitness manager (D466). `customers_insert`, `member_records_insert` and `phone_registry_insert` now need `app.actor_can('members.register')`; `customers_import_insert` accepts a null form of address or the one `app.form_for_gender(gender)` gives.
- Functions (SECURITY DEFINER, `search_path = ''`, `app_api` only):
  - `app.me_details()`: the staff row (first by id) when the account has an active one, else the customer of the first live member binding, else null; readable while the account is recovery-locked. It also returns `staff_photo`, true when an active staff row of the account has a card photo, and `staff_acts`, true when the account can act as staff at some branch (D505).
  - `app.set_my_details(...)`: the details form. It writes every live customer of the account's member bindings and every active staff row (a home address to staff rows only), sets `details_confirmed_at` and returns the account's new version. A first form overwrites every record. A reopened form only fills what is empty: `name_he`, `name_en`, `gender` and `birth_date` keep a held value (COALESCE), and the gender is written by a statement limited to rows without one, so a kept gender fires neither gender trigger. A birth date after today in Asia/Jerusalem is `DETAILS_INVALID`. An account that has not finished the form, can act as staff and has no staff photo is refused with `DETAILS_INCOMPLETE` (D505). Not audited.
  - `app.set_my_contact(p_email, p_home_city_code, p_home_street, p_home_house_number, p_set_email, p_set_address)`: the person's own email to every live customer and active staff row of the account, and the home address to staff rows only, each only when its flag is true (since D507 the address arrives as a city code, a street and a house number, in `app.set_my_details` too; an unknown city is `DETAILS_INVALID`, a broken tree is `DETAILS_INCOMPLETE`).
  - `app.set_member_details(p_member_id, p_expected_version, p_gender, p_birth_date)`: a staff edit with the reach of `app.set_member_names` (`members.edit_names`, a trainer only for their own trainees; `FORBIDDEN` for another trainer's member, `NOT_FOUND` outside the branch); the expected version is the member record's.
  - `app.set_member_photo(p_member_id, p_media_id)`: only the member sets or clears their photo; a non-null media row must be of the member's branch, uploaded by the caller's account and attached.
  - `app.account_has_staff_photo(account)` and `app.account_acts_as_staff(account)` (D505, migration `20261124000100_staff_photo_required.sql`): the first is true when an active staff row of the account has a card with a photo, in any branch; the second when the account has an active staff row with an unrevoked grant in a branch where staff access is on.
  - `app.guard_staff_photo` (trigger `staff_cards_photo_keep`): `app_api` may replace a staff photo but never clear it (`FORBIDDEN`).
- Email and address stay with the person (D467, ruling 15): `app.guard_person_contact()` (triggers `customers_contact_guard` BEFORE UPDATE OF `email` and `staff_members_contact_guard` BEFORE UPDATE OF `email` and the four address columns) raises `FORBIDDEN` for an `app_api` update that changes them, a manager with `staff.admin` included. The person's own definer functions run as the owner and pass; an INSERT is not guarded, so registration still writes a client's email.
- The staff contact barrier (D506, D467; migration `20261124000200_staff_contact_barrier.sql`): the API's role `app_api` has no table-level `SELECT` on `app.staff_members`, only `SELECT` on every column except `email`, `home_country`, `home_city_code`, `home_street`, `home_house_number` and `birth_date`, so it cannot read a staff member's email, home address or birth date directly in any context (gender stays readable). `INSERT` and `UPDATE` are unchanged, so `app.guard_person_contact()` still answers `FORBIDDEN`. The one read path is `app.staff_admin_contacts()` (definer), which returns `(staff_id, email, home_address, birth_date)` for the staff in the acting role's reach (`app.staff_in_actor_branch`, this organization) only when the acting role holds `staff.admin`, and no rows to anyone else. The person's own values come from `app.me_details()`; writes stay guarded by `app.guard_person_contact`. `app_worker`'s column grants are unchanged. A new column on `app.staff_members` is unreadable to `app_api` until it gets its own `GRANT SELECT (...) TO app_api`: the statements that name it, and any whole-row read, fail (`staff-contact-barrier.test.ts` fails first). The audit rows of a staff member's details (`app.audit_log`, action `staff.details`) hold the birth date before and after, so the policy `audit_log_select` shows them only to an acting role holding `staff.admin`. Since D510 (migration `20261125000100_staff_started_on.sql`) the staff start date, `started_on date` (nullable; `staff_members_started_on_check` refuses a date before 1980-01-01), is a seventh column `app_api` cannot read: it gets no column grant, `app.staff_admin_contacts()` returns it as a fifth column (`started_on`), and the API writes it under the `staff.admin` row policies of the table like the birth date. The upper limit, one year after today in Asia/Jerusalem, is the API's rule, not a constraint.
- The staff home address as four fields (D507, D505; migration `20261123000300_staff_address_fields.sql`): `home_country` (`'IL'` exactly when a city is set), `home_city_code` (foreign key to the new read-only table `app.localities(code, name_he, name_en)`, seeded with the government's list of 1,316 localities downloaded November 23, 2026; 27 have no English name), `home_street` (trimmed, 2 to 200 characters; it received every old `home_address` value, then `home_address` was dropped) and `home_house_number` (1 to 10 characters of digits, Latin letters, Hebrew letters and `/`). The tree rule (a street needs a city; a house number needs a street and a city; a city alone is allowed) is enforced by two table CHECKs, by `app.guard_person_contact()` for every role when an address column changes, and by the write functions; a legacy address (a street with no city) stays valid until it is changed. The trigger moves to all four columns, so `app_api` still cannot change them directly. No row's version moved at deploy.
- `app.branch_profiles.reception_phone_e164` is dropped (D411 retired it; nothing read it) and `app.public_branch_info(uuid)` is re-created without it, with the same grants. No table grants are new, and `app_worker` gets none of the new columns.

## Staff access per branch (D499; migrations `20261122000100_staff_branch_access.sql` and `20261122000200_staff_access_permission.sql`)

- Table `app.staff_branch_access_off` (`organization_id`, `branch_id`, `staff_id`, `turned_off_at`, `turned_off_by_account_id`; primary key `(staff_id, branch_id)`, tenant foreign keys). A row means the person's access to that branch is off; no row means on. RLS is enabled and forced: writes need `ctx_org()`, `ctx_branch()`, `app.actor_can('staff.access')` and `staff_id <> app.actor_staff_id()`; reads need a staff actor of the organization; `app_worker` may read it.
- `staff.access` is in `app.role_permissions` for `manager`, `area_manager` and `chain_admin`.
- Functions (SECURITY DEFINER, `search_path = ''`): `app.staff_access_on(staff, branch)`; `app.account_staff_access_off(account)` for the PIN unlock; `app.require_provider_access_on(staff, branch)` takes `FOR SHARE` on the staff row, so a booking in flight and the switch (which updates the staff row before writing the off row) are serialised, and raises `PROVIDER_ACCESS_OFF`.
- Redefined: `app.actor_has_role` (no role counts in an off branch), `app.sign_in_code_eligible` (a staff row whose live grants are all in off branches gets no code; a row with no live grant keeps the old rule) and `app.me_branches` (an off branch reads `staff_roles: []` with `staff_access_off: true`, plus any member part).
- Guards: `appointments_provider_access_insert` and `tours_access_insert` (confirmed rows only), and `appointments_provider_access_update` and `tours_access_update` (BEFORE UPDATE OF the times and the provider or giver, when the row is confirmed and they change) call `require_provider_access_on`. A cancel never trips them, and a hand-off to someone whose access is on passes.
- No session is revoked: the refusal acts on the person's next request.

## Phone pools per branch (D500; migration `20261122000400_phone_pools_per_branch.sql`)

- Rule: within one branch a phone is in the member pool (a live `app.member_records` row of the branch: `admission_state <> 'revoked'` and `hidden_at IS NULL`) or in the staff pool (a non-disabled `app.staff_members` row with that phone holding a live grant in the branch and no `app.staff_branch_access_off` row for it, D499), never both. Other branches never count, so a person may be staff in one branch and a client in another. It revises the organization-wide rule of D473.
- Columns: `app.member_records.hidden_at timestamptz` and `hidden_staff_id uuid` (check `member_records_hidden_pair_check`: both null or both set; composite foreign key `member_records_hidden_staff_fk` to `app.staff_members`; partial index `member_records_hidden_staff_idx`). A hidden card keeps every other column as it was and has `active = false`.
- Guard: `app.guard_phone_one_kind()` is rewritten per branch and fires on `app.member_records` (`member_records_phone_one_kind`), `app.staff_members`, `app.staff_role_grants` (`staff_role_grants_phone_one_kind`) and `app.staff_branch_access_off` (`staff_branch_access_off_phone_one_kind`). It takes the per-phone advisory lock first on every path and checks in a separate statement after it. It is the final word (D157).
- Functions (SECURITY DEFINER, `search_path = ''`): `app.member_hide_for_staff(member, staff)` hides the card (needs `staff.admin` or `staff.access`); `app.member_restore(member)` brings it back and returns the paused days, moving every package expiry on or after the hidden local date (Asia/Jerusalem) later by them. Remaining workouts stay as they were (frozen) and future appointments stay booked. Both write an audit-log row.
- Redefined to leave a hidden card out: `app.actor_member_id`, `app.sign_in_code_eligible`, `app.me_branches`, `app.admit_account`, `app.desk_requests_open`, `app.desk_sign_in_approve` and `app.desk_sign_in_bind`. New `app.actor_member_hidden()` tells the API that the signed-in person's card was hidden, which answers `MEMBER_NOW_STAFF`. `app.import_collisions` counts the staff pool of the context branch only.
- Existing data: the migration starts with a data check and raises `PHONE_POOL_CONFLICT_IN_DATA: N pairs` while a branch holds a phone as a live client and in its staff pool; the message carries a count, never a phone.
- Hidden-column guard: `app.guard_member_hidden()` (SECURITY INVOKER, trigger `member_records_hidden_guard`, before insert or update of `hidden_at, hidden_staff_id`) refuses with `FORBIDDEN`, for `app_api` only, an insert that carries a hidden card and an update that changes either column; the two definer functions run as the owner and pass.
- Restore couples shift: `app.member_restore` also moves the expiry of the partner's row of every couples purchase it shifts (rows sharing `couple_purchase_id`), in the same statement, so the purchase keeps one expiry (D218). When the partner's card is also hidden, the purchase moves only by the days before the partner's own pause began, so overlapping pauses count once.
- Phone re-check: `app.guard_phone_one_kind()`, `app.member_hide_for_staff` and `app.member_restore` read the phone again after taking the phone lock and the row lock; a changed phone raises `VERSION_CONFLICT`. `member_hide_for_staff` needs a staff row of the organization with the card's phone (`NOT_FOUND` otherwise), not a grant in this branch.
- `app.member_partner()` leaves out a hidden partner. `app.set_my_details` skips a hidden card and its customer row (the customer of a visible card is still written).
- No hiding a linked client (D501; migration `20261123000100_no_staff_move_for_linked_client.sql`): `app.member_hide_for_staff` refuses a card with `couple_id` set with `CLIENT_LINKED_TO_PARTNER`, read under the member row lock, so a link that commits while a move is in flight is seen. A card that is already hidden is a no-op. The hidden-partner handling above stays as a backstop.

## Per-branch sign-out (D502, S03 part 1; migration `20261123000200_branch_sign_out.sql`)

- Table `app.account_branch_signouts` (`id`, `account_id`, `organization_id`, `branch_id`, `signed_out_at timestamptz`, `signed_out_by_staff_id`; unique `(account_id, branch_id)`; foreign keys to `app.app_accounts` and `(organization_id, branch_id)` of `app.branches`; index on the branch key). One marker row per person and branch, written by the two revokes below. RLS is enabled and forced with no policy, and `app_api` and `app_worker` have no table grant: only the SECURITY DEFINER functions reach it.
- Columns `code_proved_at timestamptz` and `desk_branch_id uuid` on `app.session_access` and on `app.desktop_devices`. `code_proved_at` is the clock time of the last WhatsApp code or reception approval; `desk_branch_id` is the branch a reception approval proved (NULL for a WhatsApp code). No backfill: NULL means no proof newer than any marker. Both times that are compared (`signed_out_at`, `code_proved_at`) are `pg_catalog.clock_timestamp()` read after the account row is held, never `now()`, so a code sign-in that took the account row before a revoke is signed out of the branch and one that took it after gets in.
- The rule: a branch is signed out for a session when a marker exists for the account and the branch and the session's `code_proved_at` is NULL, or is not newer than `signed_out_at`, or its `desk_branch_id` is set and differs from the branch. A session nobody stamped (a row from before the migration, or one made by `app.register_session`) is therefore signed out at a marked branch only, and unaffected at every other branch.
- Stamping: `app.session_register_for` stamps `code_proved_at` for the proofs `code`, `desktop_code` and `desk` (NULL for `pin`). `app.desk_sign_in_complete` sets `desk_branch_id` to the request's branch and `code_proved_at` to the approval's time (`decided_at`), not the time of the claim, because an approval stays claimable for 30 minutes and one given before a sign-out must not reopen the branch when it is claimed after it. `app.desktop_pin_complete` copies the device's two values onto the new session (a PIN proves nothing new). `app.desktop_quick_complete` stamps the device with the clock and clears `desk_branch_id`, so later PIN sessions on that PC are signed in. `app.desktop_device_issue_for` copies the issuing session's two values onto the new device.
- Helper functions (SECURITY DEFINER, `search_path = ''`): `app.session_branch_signed_out(session, branch)` (the rule above; no grant); `app.actor_branch_signed_out()` for the request's session and branch (EXECUTE to `app_api`); `app.account_has_other_branch(account, branch)` (true when the account has, in another branch, a staff row with a live `can_read` grant whose access is on and whose phone is the account's verified phone (the test of `app.actor_staff_phone_ok`), or a live member binding to a card that is not hidden, and that other branch is not itself signed out for the whole account, as `app.account_branch_signed_in` reads it; no grant); `app.account_branch_signed_in(account, branch)` (false only when a marker exists and no valid, unexpired session of the account in its current security epoch is signed in to the branch; EXECUTE to `app_worker`, for the push worker).
- Redefined: `app.actor_has_role` and `app.actor_member_id` add `AND NOT app.actor_branch_signed_out()` beside `app.actor_session_ok()`, so every branch request is refused for a signed-out branch. `app.actor_session_ok` is not changed: account routes use it, and a signed-out person still reads `/me`. `app.me_branches` entries gain `branch_name_he`, `branch_name_en` (left out when null) and `signed_out`; a signed-out branch stays listed with its roles.
- The two revokes (`app.staff_sessions_revoke`, `app.member_sessions_revoke`) keep every check and the audit row. With an account they take the account row `FOR UPDATE`, then, when `app.account_has_other_branch` is true, upsert the marker (`signed_out_at` = the clock now, `signed_out_by_staff_id` = the acting staff) and leave sessions, Windows devices and push tokens alone; `revoked_sessions` counts the account's valid sessions and `revoked_devices` is 0. With no other usable branch they call `app.account_revoke_sessions` as before; a branch that is still closed since its own sign-out (no session has proved a newer code) is not usable, so a sign-out at the person's last open branch is account-wide and writes no marker. The audit row's `after_redacted` gains `"scope": "branch"` or `"scope": "account"`; the returned JSON keeps its two keys. A second revoke moves the marker forward.
- Lock order: the order in `20261108000100_pin_lock_order.sql` gains a line between the account row and the registry, member and staff rows: 1. advisory `code:phone:` then `phone:` lock; 2. request rows; 3. the account row; **3a. `account_branch_signouts`, right after the account row**; 4. registry, member and staff rows; 5. `auth.sessions`, `session_access`, `desktop_devices`, `desktop_pins`, `device_push_tokens`. The checks take no row lock.

## Branch chooser, server side (S03 part 2; migration `20261124000300_branch_chooser.sql`)

- Column `session_id uuid` on `app.device_push_tokens`: the session that registered the token. Nullable, no backfill and no foreign key; the functions below join on it and check that the session belongs to the token's account. A token registered before this migration has no session.
- `app.push_token_branch_signed_in(device, branch)` (SECURITY DEFINER, STABLE, EXECUTE to `app_worker`): true when the token exists and either no marker exists for its account and the branch, or its session is valid, unexpired, in the account's current epoch and not signed out of the branch (`app.session_branch_signed_out`). A token with no session is therefore pushed to only at a branch with no marker. This closes #186: a manager's sign-out of one branch stops the pushes of the devices signed out of it, and a device that signed in again after it keeps getting them.
- `app.account_branch_signed_in` stays, but the push worker no longer calls it.
- `app.push_branch_label(account, branch, language)` (SECURITY DEFINER, STABLE, EXECUTE to `app_worker`): the branch name for a push title, chosen with `app.name_in` in the reader's language, when `app.account_has_other_branch(account, branch)` is true, else NULL. Inactive members' branches count, as they do for the revoke; branches with access off or a staff phone that is not the verified phone do not.
- `app.admit_staff_client_branches()` (SECURITY DEFINER, VOLATILE, EXECUTE to `app_api`): the sign-in lookup that the admission route calls after `app.admit_account`. It returns 0, without raising, unless the request has an account and a live session, the account row (taken `FOR UPDATE`) is not recovery-locked and has a verified phone, and the session's phone proof is current (`app.account_phone_proven`). The organizations searched are those where the account passes the staff test of `app.account_has_other_branch` (an active staff row whose phone is the verified phone, a live `can_read` grant, access on). In them it takes the registry rows of the verified phone in `branch_id` order (`FOR UPDATE`), skipping branches where the account already has a live staff grant or a live binding, and for each takes the member row `FOR UPDATE`. A card that is hidden, not `registered`, or that has a revoked binding of this account is skipped. Every other card is bound as `app.admit_account` binds it, with one `admission_events` row of kind `bind`; a unique violation (a card bound to another account) skips that branch only. It never writes `pending_check`. It returns the number of bindings made.
- `app.me_branches` entries that have a `staff_id` gain `staff_phone_ok`: true when that staff row's `phone_e164` is set and equals the account's `verified_phone_e164`, false when either is NULL or they differ. An entry with no staff row leaves the key out. Every other key is kept.
- Lock order (D502): the lookup takes the account row, then the registry rows in `branch_id` order, each followed by its member row. The push functions and the label take no row lock.
