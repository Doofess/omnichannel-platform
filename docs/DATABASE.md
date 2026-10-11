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
