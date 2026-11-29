# API

> Current-pilot overlay: [pilot scope](pilot/README.md) and [audit](pilot/END_TO_END_AUDIT.md) control these historical examples. Creation follows D100–D103: authorized staff identify the target customer; members may book their own assigned trainer under D102/D114–D115. Members cannot move/cancel (D104). Signup is Google/email-password, Apple later, with verified staff-pre-registered-phone admission (D091–D095); magic links are dropped. Complete payloads, field-level grants and account/device notification contracts still need specification.

Source: M022 booking contract and M016 future terminal adapter. Contracts below reproduce the historical proposal. They have not been implemented. Examples use placeholder IDs, not valid UUID fixtures. Unspecified responses and provider integration details remain open.

## Booking endpoint catalog

Base path: `/api/v1`. iOS/Android and staff-only Windows Electron use identical stable identifiers and contracts (D145); the earlier public web client is revised by D146. Authenticate protected operations and evaluate tenant, branch, role, ownership, and field permissions on the server.

| Method | Path under `/api/v1` | Purpose |
|---|---|---|
| GET | /branches | Visible/bookable branches |
| GET | /branches/{id}/offerings | Branch services |
| GET | /offerings/{id}/providers | Eligible providers |
| GET | /availability | Available slots |
| POST | /appointments | Create booking |
| GET | /appointments | Accessible bookings |
| GET | /appointments/{id} | Booking detail |
| POST | /appointments/{id}/cancel | Cancel |
| POST | /appointments/{id}/reschedule | Reschedule |
| GET | /me | Current identity and permitted scopes |
| GET | /staff/appointments | Staff calendar |
| PUT | /staff/resources/{id}/schedule | Maintain regular schedule |
| POST | /staff/resources/{id}/exceptions | Block time or create exceptions |

Service/offering/provider/branch-policy administration was proposed under `/api/v1/admin/...`; exact endpoint contracts were not supplied. Pagination, filters, rate limits, authentication refresh, success bodies for cancellation/rescheduling, and most list schemas require completion before implementation.

## A. Availability

```http
GET /api/v1/availability?branch_id=<uuid>&offering_id=<uuid>&date=2026-10-15&provider_id=<uuid>
```

`provider_id` is optional. Without it the backend can return eligible available providers. Availability is indicative; it does not reserve a slot.

```json
{
  "date": "2026-10-15",
  "timezone": "Asia/Jerusalem",
  "duration_minutes": 60,
  "slots": [
    {
      "starts_at": "2026-10-15T10:00:00+03:00",
      "ends_at": "2026-10-15T11:00:00+03:00",
      "provider_id": "provider-uuid"
    },
    {
      "starts_at": "2026-10-15T11:30:00+03:00",
      "ends_at": "2026-10-15T12:30:00+03:00",
      "provider_id": "provider-uuid"
    }
  ]
}
```

## B. Create appointment

```http
POST /api/v1/appointments
Authorization: Bearer <access-token>
Idempotency-Key: <unique-request-key>
Content-Type: application/json
```

```json
{
  "branch_id": "branch-uuid",
  "offering_id": "offering-uuid",
  "provider_id": "provider-uuid",
  "starts_at": "2026-10-15T10:00:00+03:00"
}
```

Current pilot: an authorized staff actor creates for a deliberately selected target customer; do not derive the target customer from the staff actor's identity. The exact required customer-reference field/error contract remains to be finalized (the historical example above omits it). The server validates duration against authorized type/instance rules (D099) and derives any applicable price. D102 supersedes D044/D056 for member assigned-trainer self-booking; derive that member target from the authorized member identity, with credit, published/open availability and D114–D115 checks. Do not trust unvalidated client price or duration. Revalidate schedules, policies, provider eligibility, and resource conflicts in the booking transaction.

`201 Created`:

```json
{
  "id": "appointment-uuid",
  "status": "confirmed",
  "branch_id": "branch-uuid",
  "offering_id": "offering-uuid",
  "provider_id": "provider-uuid",
  "starts_at": "2026-10-15T10:00:00+03:00",
  "ends_at": "2026-10-15T11:00:00+03:00",
  "price_minor": 18000,
  "currency": "ILS",
  "version": 1
}
```

The domain supports requesting automatic provider assignment, but the captured creation example requires a provider. How to represent and deterministically select an automatically assigned provider during creation remains unresolved. Do not invent a contract while claiming it was agreed.

## C. Cancellation

```http
POST /api/v1/appointments/{id}/cancel
```

```json
{
  "reason": "customer_request",
  "expected_version": 1
}
```

Authorize, enforce cutoff and version, mark cancelled, release reservations, and record the event atomically. The historical proposal did not specify the success response or whether all mutation endpoints require an idempotency header; define those consistently during contract review.

## D. Rescheduling

```http
POST /api/v1/appointments/{id}/reschedule
```

```json
{
  "starts_at": "2026-10-16T12:00:00+03:00",
  "provider_id": "provider-uuid",
  "expected_version": 1
}
```

Validate and reserve the new slot, release the old reservation, update the appointment, and increment version in one transaction. A conflict leaves the old appointment intact. Branch/offering changes and price changes on rescheduling were not specified.

## Error catalog

| HTTP | Code | Meaning |
|---|---|---|
| 400 | INVALID_REQUEST | Invalid parameters |
| 401 | UNAUTHENTICATED | Login required |
| 403 | BRANCH_ACCESS_DENIED | Insufficient scope |
| 404 | NOT_FOUND | Missing or inaccessible record |
| 409 | SLOT_UNAVAILABLE | Resource conflict |
| 409 | VERSION_CONFLICT | Appointment changed |
| 409 | IDEMPOTENCY_CONFLICT | Key reused for a different request |
| 422 | OUTSIDE_WORKING_HOURS | Invalid schedule |
| 422 | BOOKING_POLICY_VIOLATION | Booking/cancellation policy violation |

M022 proposed a consistent machine-readable error format such as RFC 9457 Problem Details plus a stable application `code`. The exact shape was not supplied. Idempotency must replay the original result for the same authorized operation/request and reject reuse for different input; retention and conflict details need design.

## Future payment adapter — historical internal interface

This is not a SHVA public API or a selected vendor SDK. `PaymentResult` was referenced but not defined. Verify supported status lookup, cancellation, refunds, and identifiers with the chosen provider before implementing.

```typescript
interface TerminalProvider {
  startPayment(input: {
    terminalId: string;
    amountMinor: number;
    currency: "ILS";
    reference: string;
    idempotencyKey: string;
  }): Promise<PaymentResult>;

  getPaymentStatus(providerTransactionId: string): Promise<PaymentResult>;
  cancelPayment(providerTransactionId: string): Promise<PaymentResult>;

  refundPayment(input: {
    providerTransactionId: string;
    amountMinor: number;
    idempotencyKey: string;
  }): Promise<PaymentResult>;
}
```

A timeout is not a decline. A future design must recover an unknown transaction even if the provider transaction ID was never received; lookup by merchant reference/provider idempotency reference is an unresolved provider capability. No raw PAN, CVV, PIN, track data, or EMV cryptograms enter application APIs/logs. Payments are outside the booking MVP.

## OpenAPI document (plan 26, D270)

`packages/api-contract/openapi.json` (OpenAPI 3.1) is generated from the Zod contract and a route manifest (`packages/api-contract/src/openapi/manifest.ts`) by `scripts/openapi/generate.ts` (`npx -y pnpm@12.4.1 openapi:generate`). It is committed and drift-checked by `openapi:check`; open enums carry `x-open-enum`. The native Android models are generated from it (`openapi:kotlin`). Only routes listed in the manifest are in the document; `/me/preferences` is `PATCH`.

## Desktop sign-in (plan 23, D250, D251, D255)

Implemented. The Windows staff app signs in with a WhatsApp code or a desk approval (`/auth/sign-in/codes`, `/auth/desk-sign-in`, below), which also returns the remembered-PC device token; a remembered user signs in again with the token plus a fresh WhatsApp code, or with the PIN (below). The old email, password and signed-in-session code routes (`/auth/desktop/sign-in-challenges` and its verify, `POST /auth/desktop/devices`) were removed in plan R. Bodies are strict JSON; the problem shape is the usual one. The device token is 32 random bytes as 43 base64url characters, sent only in request bodies; the server stores its sha256. Phone sessions do not use these routes.

| Method | Path | Caller | Body → response data | Errors |
|---|---|---|---|---|
| POST | `/auth/desktop/quick-challenges` | Public (no session) | `{device_token,locale}` → `{challenge_id,resend_after}`; sends a code | `DESKTOP_DEVICE_UNKNOWN`, `RATE_LIMITED` (with `Retry-After`) |
| POST | `/auth/desktop/quick-sessions` | Public (no session) | `{device_token,challenge_id,code}` → `{access_token,refresh_token,expires_at,device_token,device_expires_at}`; the old device token stops working | `DESKTOP_DEVICE_UNKNOWN`, `CHALLENGE_INVALID`, `CHALLENGE_EXPIRED`, `NOT_FOUND`, `RATE_LIMITED`, `TEMPORARILY_UNAVAILABLE` |
| POST | `/auth/desktop/devices/revoke` | Public (no session) | `{device_token}` → `{revoked:boolean}` | none beyond validation |

Notes. Any token the server cannot use (never issued, malformed, revoked, expired, replaced, or its account disabled, recovery-locked, epoch-bumped, without a verified phone or without a staff grant) is `DESKTOP_DEVICE_UNKNOWN`; the app then forgets that PC's user and never sends a code. The failed-check cap per phone number (10 in 24 hours) and the hourly send caps count desktop codes (PIN unlock, `desktop_quick`) as a class of their own, apart from phone-step and sign-in codes. The quick-session route is not recorded for idempotency, because their responses carry tokens; the challenge is single use instead. `SUPABASE_SECRET_KEY` (server only) mints the quick session; it is required unless `VERIFY_MODE=disabled`.

New error codes: `DESKTOP_DEVICE_UNKNOWN` (401), `DESKTOP_CODE_REQUIRED` (403).

## Staff administration and client numbers (plan 30, D137, D286, D297, D305-D307)

Implemented in `apps/api/src/routes/staff-admin.ts`, `staff/admin.ts` and the members client-number route; contract in `packages/api-contract/src/staff.ts` and `members.ts`. Paths are under `/api/v1`. Bodies are strict JSON. Writes need an `Idempotency-Key` (a replay returns the stored result; the same key with a different body is `IDEMPOTENCY_CONFLICT`) and the `X-Acting-Role` of a role holding the permission.

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| GET | `/branches/{branch_id}/staff` | `staff.admin` | → `{staff: StaffRow[]}` (staff with a live grant in the branch, by staff number) | `FORBIDDEN` |
| POST | `/branches/{branch_id}/staff` | `staff.admin`, `mayGrant` per role | `{phone_e164,roles,name_he?,name_en?}` (D466: the phone and the roles are enough; `display_name` is the older single name; `form_of_address` is no longer accepted) → `StaffRow`. **201** for a new person (`invited`, linked at once if the phone's account is already verified). **200** when the organization already has that phone: the missing grants are added in this branch, or nothing changes. | `PHONE_INVALID`,`INVALID_REQUEST`,`ROLE_GRANT_FORBIDDEN`,`STAFF_PHONE_TAKEN`,`PHONE_IS_CLIENT`,`NAME_INVALID`,`IDEMPOTENCY_KEY_REQUIRED` |
| POST | `/branches/{branch_id}/staff/{id}/roles` | `staff.admin` | `{add,remove,reason,expected_version}` → `StaffRow` (200); when the removal leaves the person with live roles only in other branches, the answer's `email`, `home_address` and `birth_date` are null (out of reach, D506) | `ROLE_GRANT_FORBIDDEN`,`LAST_OWN_MANAGER_ROLE`,`VERSION_CONFLICT`,`NOT_FOUND` |
| PUT | `/branches/{branch_id}/staff/{id}/access` | `staff.access` (D499), `mayGrant` for every live role here | `{access:'on'\|'off',expected_version}` → `StaffRow` (200); off writes `app.staff_branch_access_off`, on deletes it; the roles are kept; a call for the state the person already has, with the current version, is a 200 with no audit row (replaces `POST …/deactivate`) | `STAFF_ACCESS_SELF`,`ROLE_GRANT_FORBIDDEN`,`VERSION_CONFLICT`,`NOT_FOUND` (off for someone with no live role here) |
| GET | `/branches/{branch_id}/staff/{id}/future-appointments` | `staff.access` | → `{count}`: the person's future appointments and tours in this branch that are not cancelled (the turn-off confirmation) | `NOT_FOUND`,`FORBIDDEN` |
| PATCH | `/branches/{branch_id}/members/{id}/client-number` | `members.edit_client_number` | `{client_number,reason,expected_member_version}` → `Member` (200) | `CLIENT_NUMBER_INVALID`,`CLIENT_NUMBER_TAKEN`,`VERSION_CONFLICT`,`NOT_FOUND`,`FORBIDDEN` |
| POST | `/branches/{branch_id}/members` | (existing) | now also requires `client_number` | `CLIENT_NUMBER_INVALID`,`CLIENT_NUMBER_TAKEN` |

**Access per branch (D499).** `StaffRow.access` is `'on'` or `'off'` (absent reads as on), and the list puts on before off. Each `/me` branch entry carries `staff_access_off`; while it is true the entry has `staff_roles: []` and no `staff_id` or `role_permissions`, and its member part stays. Any staff request in a branch whose access is off answers `STAFF_ACCESS_OFF` (403), so at the next request the apps return to the branch chooser when the person has another usable branch, and otherwise end the session (D509); a PIN unlock (`/pin-sessions`) is refused with it only when every branch the person works in is off, before a try is counted. A number whose every branch is off gets no code. `GET /providers` leaves off staff out for staff viewers; a member viewer still gets their assigned trainer, with `taking_bookings: false` (`true` otherwise; staff entries leave it out). Availability for an off provider is empty, with `eligibility.reason_codes: ['PROVIDER_ACCESS_OFF']`. `GET /tour-givers` leaves off receptionists out. Staff appointment and tour reads carry `provider_access_off` (true only for a confirmed row whose provider or giver is off). Booking, self-booking, a hand-off or a tour with an off provider, and a time or duration change that keeps one, answer `PROVIDER_ACCESS_OFF` (409) before availability and overlap; a cancel, and a hand-off to someone whose access is on, succeed. Staff notices skip a branch whose access is off.
**Phone pools per branch (D500).** A phone is in a branch's member pool or its staff pool. `POST /branches/{branch_id}/staff`, `POST /branches/{branch_id}/staff/{id}/roles` (when it adds the person's first role here) and `PUT /branches/{branch_id}/staff/{id}/access` (turning on) take an optional `move_client: boolean`. When the phone is a live client of the branch, the call without `move_client: true` answers `CLIENT_MOVE_CONFIRMATION_REQUIRED` (409), nothing is written, and the problem carries `client: {member_id, name, workouts_left}` (the name in the actor's language). A phone whose client card is linked to a partner answers `CLIENT_LINKED_TO_PARTNER` (409) on all four paths, with or without `move_client`, before the confirmation question, and nothing is written (D501); the manager removes the couple link first. With `move_client: true`, the client card is hidden (inactive, remaining workouts frozen, package expiry paused, future appointments kept) and the number moves to the staff pool. `POST /branches/{branch_id}/members` answers `RegisteredMember`, a `Member` plus `restored`: 201 with `restored: false` for a new card, 200 with `restored: true` when the number's hidden card came back (still inactive); a staff-pool number whose access is on is still refused. A signed-in client whose card was hidden gets `MEMBER_NOW_STAFF` (403) at the next request and signs in again as staff. New codes: `CLIENT_MOVE_CONFIRMATION_REQUIRED` (409) and `MEMBER_NOW_STAFF` (403). `POST /branches/{branch_id}/couples/{id}/unlink` answers `CoupleResult` with `members` holding only the visible cards (one or two; a hidden partner's card is never returned), and a couple whose two cards are both hidden is `NOT_FOUND`. The register answer is 201 for a new card and 200 for a restored one (both documented in the OpenAPI file).

Notes. `expected_version` is the `StaffRow.version` last read; `expected_member_version` is the member card version. A no-op role change neither bumps the version nor writes an audit row. The caller's permission is checked first, whatever the body says; The order is: reach (`NOT_FOUND`, or `ROLE_GRANT_FORBIDDEN` when the person already holds a role above the caller's ceiling), then `VERSION_CONFLICT`, then `ROLE_GRANT_FORBIDDEN` per role on add and on each removed role the person actually holds; a `remove` entry they do not hold is a no-op. A person whose grants are all in other branches is `NOT_FOUND` on roles and deactivate. Staff rows holding an `area_manager` or `chain_admin` grant are not editable through the API. The OpenAPI document lists create as 201 only (the 200 is in its summary), and the client-number PATCH and register field are not in the manifest, like other member writes. Member-facing responses never carry `client_number` or `staff_number`.

New error codes: `CLIENT_NUMBER_INVALID` (400), `CLIENT_NUMBER_TAKEN` (409), `ROLE_GRANT_FORBIDDEN` (403), `STAFF_PHONE_TAKEN` (409), `LAST_OWN_MANAGER_ROLE` (409). `CLIENT_NUMBER_REQUIRED` is an internal database guard answered as `INTERNAL_ERROR` (500). `GET /me` branches also carry `role_permissions`.


## Price list, package sales, free workouts and purchase history (plan 31, D294, D295, D300, D303, D308-D310)

Implemented in `apps/api/src/routes/price-list.ts`, `routes/reports.ts`, the members routes and `apps/api/src/sales/*`; contract in `packages/api-contract/src/prices.ts`, `sales.ts` and `members.ts`. Paths are under `/api/v1`. Bodies are strict JSON. Writes need an `Idempotency-Key` and the `X-Acting-Role` of a role holding the permission. Amounts are integer agorot.

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| GET | `/branches/{branch_id}/price-list` | `price_list.read` | → `{prices: PriceEntry[]}` (live entries by kind, size, level); `PriceEntry` = `{price_id,kind,size,level,price_minor,version}` | `FORBIDDEN` |
| POST | `/branches/{branch_id}/price-list` | `price_list.edit` (chain admin) | `{kind,size,level,price_minor,reason}` → `PriceEntry` (201) | `PRICE_TAKEN`,`FORBIDDEN` |
| PATCH | `/branches/{branch_id}/price-list/{id}` | `price_list.edit` | `{price_minor,reason,expected_version}` → `PriceEntry` (200) | `PRICE_RETIRED`,`VERSION_CONFLICT`,`NOT_FOUND` |
| POST | `/branches/{branch_id}/price-list/{id}/retire` | `price_list.edit` | `{reason,expected_version}` → `PriceEntry` (200) | `PRICE_RETIRED`,`VERSION_CONFLICT`,`NOT_FOUND` |
| POST | `/branches/{branch_id}/members/{id}/packages` | `packages.sell`; counselling without `price_id`: `packages.sell_counselling` | personal or couples: `{price_id,expires_on?,first_trainer_staff_id?,expected_member_version,reason?}`; couples to a member with no partner yet adds `partner_member_id` and `expected_partner_version` (plan 33, D316); counselling: `{kind:'counselling',count,...}` → 201 `{package,member}` or `{packages:[2],member}` | `PRICE_RETIRED`,`PACKAGE_INVALID`,`COUPLE_REQUIRED`,`VERSION_CONFLICT`,`MEMBER_ALREADY_LINKED`,`COUPLE_MEMBER_INACTIVE`,`COUPLE_TRAINER_MISMATCH` |
| POST | `/branches/{branch_id}/members/{id}/free-workouts` | `credits.grant_free_workout` | `{kind:personal\|couples,reason,expires_on?,expected_member_version}` → 201, a package entry | `PACKAGE_INVALID`,`COUPLE_REQUIRED`,`VERSION_CONFLICT`,`FORBIDDEN` |
| GET | `/branches/{branch_id}/members/{id}/purchases` | `history.read_counts` | → `{sales: PurchaseRow[], totals}`, newest first, unpaginated | `FORBIDDEN`,`NOT_FOUND` |
| GET | `/branches/{branch_id}/reports/monthly?from=YYYY-MM-DD&to=YYYY-MM-DD` (each also a month, `YYYY-MM`) | `reports.branch_totals` | → `{months: MonthTotals[]}` | `INVALID_REQUEST`,`FORBIDDEN` |

Notes. A personal or couples sale names a `price_id` and sends no `count` or price: the sale is at the entry's current list price and the body has no price field. The entry's kind decides personal or couples (a `kind` that disagrees is `PACKAGE_INVALID`); a couples sale credits both partners of the member's live couple. The entry is read under `FOR SHARE`, so a retire or price edit cannot interleave: a retired entry is `PRICE_RETIRED`, an unknown or other-branch id is `PACKAGE_INVALID`. A free workout needs no trainer (D308) and an optional expiry (D309); an expiry before today in Asia/Jerusalem is `PACKAGE_INVALID`; a couples free workout checks the couple link (`COUPLE_REQUIRED`) before the member version; it does not change the member's workout history state. `price_minor` and `total_minor` appear only with `history.read_amounts`; a trainer reads purchases of current trainees only (`FORBIDDEN` otherwise, an unknown id included) and gets no NIS key. `partner` is null for a personal sale and for a reader who may not see the partner. Legacy packages without a sale are not listed. Monthly reports (S10, D518): `from` and `to` each take a day (`YYYY-MM-DD`, a real calendar day, years 1900-2099) or a month (`YYYY-MM`; as `from` its first day, as `to` its last day). The first and last month count only the days inside the range; one row per calendar month the range touches, at most 24 months (the month of `from` through the month of `to`), months without sales included. `to` before `from`, a day that does not exist or more than 24 months is `INVALID_REQUEST`; two months answer as before. Price edits by the operator are database calls, not routes (see `docs/DATABASE.md`).

New error codes: `PRICE_TAKEN` (409), `PRICE_RETIRED` (409).

## Credit requests and the no-charge cancel (plan 32, D291, D292, D301, D303, D311-D314)

Implemented in `apps/api/src/routes/credit-requests.ts`, `apps/api/src/credit-requests/*`, `booking/cancel.ts` and `standing/series.ts`; contract in `packages/api-contract/src/credit-requests.ts` and `appointments.ts`. Paths are under `/api/v1`. Bodies are strict JSON. Writes need an `Idempotency-Key` and the `X-Acting-Role` of a role holding the permission. Staff only (a member session gets `STAFF_GRANT_REQUIRED`). Full behaviour: `docs/pilot/DATA_MODEL_AND_API.md` sections 2.2c and 5.6c.

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| POST | `/branches/{branch_id}/members/{id}/free-workout-requests` | `credits.request_free_workout` (trainer, consultant, receptionist) | `{kind:personal\|couples,reason}` → 201 `CreditRequest` | `FORBIDDEN`,`INVALID_REQUEST` |
| POST | `/branches/{branch_id}/appointments/{id}/cancel` | `credits.request_no_charge` when `no_charge_request` is sent | adds `no_charge_request?:{reason}` (needs `return_credit:false`; trainer and couples sessions only) → `Appointment`, request filed in the same transaction | `INVALID_REQUEST`,`FORBIDDEN` |
| GET | `/branches/{branch_id}/credit-requests?state=` | a `requests.decide_*` role, or the requester for their own | → `{requests: CreditRequest[]}`, default `open`, newest first, at most 100 | `STAFF_GRANT_REQUIRED` |
| GET | `/branches/{branch_id}/credit-requests/{id}` | staff | → `CreditRequest` (row-policy read) | `STAFF_GRANT_REQUIRED`,`NOT_FOUND` (hidden from the acting role, another branch or malformed id) |
| POST | `/branches/{branch_id}/credit-requests/{id}/approve` | `requests.decide_free_workout` (manager family) or `requests.decide_no_charge` (manager, area manager, chain admin) | `{note?,expected_version,expires_on?}` → `CreditRequest` | `REQUEST_OWN`,`REQUEST_CLOSED`,`VERSION_CONFLICT`,`COUPLE_REQUIRED`,`NOT_FOUND`,`FORBIDDEN` |
| POST | `/branches/{branch_id}/credit-requests/{id}/reject` | same | `{note?,expected_version}` → `CreditRequest` | `REQUEST_OWN`,`REQUEST_CLOSED`,`VERSION_CONFLICT`,`NOT_FOUND`,`FORBIDDEN` |
| POST | `/branches/{branch_id}/credit-requests/{id}/withdraw` | the requester, in the role they filed in | `{expected_version}` → `CreditRequest` | `REQUEST_CLOSED`,`VERSION_CONFLICT`,`FORBIDDEN` (also for a read-only grant),`NOT_FOUND` |

`CreditRequest` has `requested_role`, the acting role the request was filed in (plan 34).

Notes. A requester's workout cancel keeps the workout used and `return_credit:true` is `FORBIDDEN`; counselling and consultant meetings keep today's `return_credit` rule (D312). A requester's standing series stop or save with `booked_future:'cancel'` opens one request per cancelled occurrence with the stop's `reason` (required then); an approver's returns the workouts directly. `BookBody.credit_override` is removed (D303; a client that still sends it gets `INVALID_REQUEST`). `CreditRequest` is documented in the OpenAPI document (`packages/api-contract/openapi.json`), which is the source for the shapes. (D500) Approving a no-charge cancel for a hidden card's session returns the workout to the frozen package, the card stays hidden and nobody is notified; approving a free workout for a hidden card is refused.

New error codes: `REQUEST_OWN` (403), `REQUEST_CLOSED` (409).

## Couples: direct link (plan 33, D315, D316, D318, D320-D324)

Implemented in `apps/api/src/couples/link.ts`, `routes/couples.ts` and `members/packages.ts`; contract in `packages/api-contract/src/couples.ts` and `members.ts`. Staff link couples directly again; the request flow of plan 21 is gone (D321).

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| POST | `/branches/{branch_id}/couples` | `members.couples` (consultant and the manager family, D323); other roles `FORBIDDEN` before the body is read | `{member_ids:[uuid,uuid], expected_member_versions:[int,int]}` (versions follow `member_ids`) → 201 `{couple, members}` | `NOT_FOUND`,`MEMBER_ALREADY_LINKED`,`VERSION_CONFLICT`,`COUPLE_MEMBER_INACTIVE`,`COUPLE_TRAINER_MISMATCH`,`INVALID_REQUEST`,`FORBIDDEN` |
| POST | `/branches/{branch_id}/couples/{id}/unlink` | `members.couples` | `{reason,expected_version}` → `CoupleResult` (unchanged) | `COUPLE_HAS_FUTURE_SESSIONS`,`VERSION_CONFLICT`,`NOT_FOUND` |

Notes. Refusal order for a link, after both member rows are locked in ascending id order: the same member twice or an unregistered member (`INVALID_REQUEST`), `NOT_FOUND`, `MEMBER_ALREADY_LINKED`, `VERSION_CONFLICT`, `COUPLE_MEMBER_INACTIVE` (422, D324: the active switch is off or the membership expired on the Asia/Jerusalem date, expiry inclusive), `COUPLE_TRAINER_MISMATCH` (D322; a member with no trainer counts). Linking never changes a trainer. A couples package sale to a member with no partner yet may carry `partner_member_id` and `expected_partner_version` (together, couples entry only) and links the pair in the same transaction with the same refusals; `expected_member_version` is then the member's own side of the link; misuse of the two fields is `PACKAGE_INVALID`. Both members get a `couple_linked` push and inbox notice and answer nothing (D320). Removed: `POST /couple-requests`, `/couple-requests/{id}/withdraw`, `/couple-requests/{id}/desk-answer`, `GET /me/couple-requests`, `/me/couple-requests/{id}/confirm` and `/decline`, and `Member.open_couple_request`. `app.couple_link_requests` stays as history only (migration `20261103000200`, D318, D321). New error code: `COUPLE_MEMBER_INACTIVE` (422). The clients gate the link, unlink and couples chip on `members.couples` and the add-package entry on `packages.sell` from `/me`.

## Receptionist tours (D382, D396-D404)

Implemented in `apps/api/src/routes/tours.ts` and `apps/api/src/tours/*`; contract in `packages/api-contract/src/tours.ts`; domain rules in `packages/booking-domain/src/tours.ts`. Paths are under `/api/v1`. Bodies are strict JSON. Writes need an `Idempotency-Key` and the `X-Acting-Role` of a role holding `tours.read` (receptionist, manager family, area manager, chain admin; trainers, consultants and members get `FORBIDDEN` before anything else is read, D380). A tour is 10 minutes; `Tour` carries `giver_name`, `guest` (null once erased), `guest_erased`, `attended`, `joined`, `joined_source`, `cancel_reason`, `cancel_note`, `outside_branch_hours`, `allowed_actions` and `colour` (`violet`).

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| GET | `/branches/{branch_id}/tours?from&to&giver_staff_id&limit&cursor` | `tours.read` | → list of confirmed `Tour` overlapping the range, with `next_cursor`, `has_more`, `as_of` | `FORBIDDEN`, `INVALID_REQUEST` |
| GET | `/branches/{branch_id}/tours/{id}` | `tours.read` | → `Tour` | `FORBIDDEN`, `NOT_FOUND` |
| GET | `/branches/{branch_id}/tour-givers?starts_at&tour_id` | `tours.read` | → `[{staff_id, display_name, free?}]`, the active receptionists of the branch; `free` only when `starts_at` is sent; `tour_id` (the tour being moved) leaves that tour's own time out of its own giver's busy time | `FORBIDDEN`, `INVALID_REQUEST`, `NOT_FOUND` |
| GET | `/branches/{branch_id}/tours/{id}/prepared-whatsapp?language=he\|en` | `tours.read` | → `{whatsapp_url, prepared_text, delivery_status:'not_tracked'}`; nothing is sent (D399); no call button (D403) | `CONTACT_UNAVAILABLE` (guest erased), `FORBIDDEN`, `APPOINTMENT_CANCELLED`, `NOT_FOUND` |
| POST | `/branches/{branch_id}/tours` | `tours.manage`, or `tours.manage_own` for oneself | `{giver_staff_id?, starts_at, guest_name, guest_phone_e164}` → 201 `Tour`; the giver defaults to the actor and only a manager-family role may name another | `TOUR_GIVER_INVALID`, `SLOT_UNAVAILABLE`, `OUTSIDE_BRANCH_HOURS`, `APPOINTMENT_IN_PAST` (before the current 5-minute mark; the previous mark is still accepted for 60 seconds), `INVALID_REQUEST`, `FORBIDDEN` |
| POST | `/branches/{branch_id}/tours/{id}/move` | same | `{starts_at, giver_staff_id?, expected_version}` → `Tour`; only a manager-family role may change the giver; after the start only `tours.manage` may move, audited (D141) | `TOUR_GIVER_INVALID`, `SLOT_UNAVAILABLE`, `OUTSIDE_BRANCH_HOURS`, `APPOINTMENT_IN_PAST`, `APPOINTMENT_CANCELLED`, `VERSION_CONFLICT`, `NOT_FOUND`, `FORBIDDEN` |
| POST | `/branches/{branch_id}/tours/{id}/cancel` | same | `{expected_version, reason:'guest_cancelled'\|'guest_no_answer'\|'other', note?}` → `Tour`; a note only with `other` (D402); a cancelled tour is final | `APPOINTMENT_IN_PAST`, `APPOINTMENT_CANCELLED`, `VERSION_CONFLICT`, `NOT_FOUND`, `FORBIDDEN` |
| POST | `/branches/{branch_id}/tours/{id}/guest` | same | `{guest_name, guest_phone_e164, expected_version}` → `Tour`; allowed before and after the start until the erase | `APPOINTMENT_CANCELLED`, `CONTACT_UNAVAILABLE`, `VERSION_CONFLICT`, `NOT_FOUND`, `FORBIDDEN` |
| POST | `/branches/{branch_id}/tours/{id}/marks` | same | `{attended?:bool\|null, joined?:bool, expected_version}`, at least one of the two; `attended:null` clears the mark; `joined:true` records source `staff` (D401) | `TOUR_NOT_STARTED`, `APPOINTMENT_CANCELLED`, `VERSION_CONFLICT`, `NOT_FOUND`, `FORBIDDEN` |

Notes. Refusal order for a tour action: `FORBIDDEN`, `APPOINTMENT_CANCELLED`, `APPOINTMENT_IN_PAST` (a giver may not edit after the start; a `tours.manage` holder may), `TOUR_NOT_STARTED` (marks only after the start), `CONTACT_UNAVAILABLE`. `SLOT_UNAVAILABLE` (409) carries `details.next_free_starts_at`, the giver's next free 5-minute mark; it is a hint read through `app.provider_busy`, which sees the giver's tours in the context branch only, and the database refusal is authoritative. The giver must be an active staff member with a live, writable receptionist grant at the branch (`TOUR_GIVER_INVALID`, 422). Idempotency kinds: `tour.create`, `tour.move`, `tour.cancel`, `tour.edit_guest`, `tour.mark`; the stored result is `{tour_id}` and the guest's name and phone are keyed-digested in the request hash, so the response is read back after commit and a replay of an erased tour reads as erased. Outbox kinds: `tour.created`, `tour.moved`, `tour.cancelled` (aggregate kind `tour`); they notify the giver of a change somebody else made and the previous giver when a tour was taken, never for one's own changes and never naming the guest (D400). The worker's sweep erases guest name, phone and cancel note 90 days after the tour ends (D398).

New error codes: `TOUR_GIVER_INVALID` (422), `TOUR_NOT_STARTED` (409). `CONTACT_UNAVAILABLE` (422) is the existing contact-link code, here also returned once the guest's name and phone are erased.

## Phone sign-in (P1, plan R)

Implemented in `apps/api/src/routes/sign-in.ts`, `desk-sign-in.ts`, `desktop-auth.ts`, `recoveries.ts`, `desk-verification.ts`, `staff-admin.ts` and `members.ts`; contract in `packages/api-contract/src/requests.ts`, `responses.ts` and `desktop.ts`. Sign-in is a phone number plus a WhatsApp code, or a desk approval (D376-D379, D383-D386). Plan R removed the email, Google, Apple, password, phone-attach and member desk-request routes (`/auth/phone-challenges*`, `/auth/desk-verification` and its withdraw), and Supabase Auth takes no sign-up (`enable_signup = false`): only the API's admin minter yields a session. `GET /auth/configuration` answers `{passkey_supported, phone_code_digits}` (no `signup_methods`), and `/me` has no `phone_verification_required`, `desk_verification` or per-branch `staff_step_up_required`. The implementation notes in `docs/DECISIONS.md` ("Phone sign-in server rulings") hold the plan-time rulings.

Public routes (no `Authorization`, no `X-Acting-Role`; none is recorded for idempotency except that the code request needs its key as the replay key of the challenge):

| Method | Path | Body → response data | Errors |
|---|---|---|---|
| POST | `/auth/sign-in/codes` | header `Idempotency-Key` (required) and `{phone_e164, install_id, locale, client}` → 201 `{challenge_id, expires_at, resend_after}`; the same keys and status for every well-formed number (D181) | `PHONE_INVALID`, `IDEMPOTENCY_KEY_REQUIRED`, `RATE_LIMITED` (429, `Retry-After`), `TEMPORARILY_UNAVAILABLE` |
| POST | `/auth/sign-in/codes/{id}/verify` | `{code, install_id}` → `{session:{access_token, refresh_token, expires_in}, account_id, device?}`; the session comes once, never on a replay; `device` is the remembered-PC token of a Windows sign-in | `CHALLENGE_INVALID`, `CHALLENGE_EXPIRED`, `RATE_LIMITED`, `ACCOUNT_DISABLED`, `RECOVERY_IN_PROGRESS`, `DESK_SIGN_IN_REQUIRED` (an account unused for 12 months, D386), `TEMPORARILY_UNAVAILABLE` |
| POST | `/auth/desk-sign-in` | `{branch_id, phone_e164, install_id, client}` → 201 `{reference, pickup_token, expires_at}`; the pickup token is shown once (only its digest is stored); the reference is 6 upper-case hex characters from 3 random bytes, made by the API and shown only to the person (the database keeps `HMAC-SHA256(key derived from REQUEST_DIGEST_KEY with the label 'desk-reference', reference)`, never the reference); the same answer for a registered and an unlisted number | `PHONE_INVALID`, `RATE_LIMITED`, `TEMPORARILY_UNAVAILABLE` |
| POST | `/auth/desk-sign-in/status` | `{pickup_token}` → `{state, session?, account_id?, device?}`; `state` is `open`, `approved`, `declined`, `withdrawn`, `expired` or `claimed`; `approved` carries the session exactly once and every later poll reads `claimed` | `RATE_LIMITED` (one poll per 3 seconds), `TEMPORARILY_UNAVAILABLE` |
| POST | `/auth/desk-sign-in/withdraw` | `{pickup_token}` → `{state:'withdrawn'}` | `RATE_LIMITED`, `TEMPORARILY_UNAVAILABLE` |
| POST | `/auth/desktop/pin-sessions` | desktop only, not in the OpenAPI document: `{device_token, pin}` → `{access_token, refresh_token, expires_at, device_token, device_expires_at}` (the device token rotates) | `PIN_INVALID` (401, with the tries left before the lock), `PIN_NOT_SET`, `DESKTOP_DEVICE_UNKNOWN`, `DESKTOP_CODE_REQUIRED` (the PIN is locked; a code unlocks it), `RATE_LIMITED` |

Signed-in routes:

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| PUT | `/auth/desktop/pin` | the session must have proved a WhatsApp or desk code in the last 10 minutes, and hold a staff grant; desktop only, not in the OpenAPI document | `{pin}` (four digits) with `Idempotency-Key` → 204, no body | `PIN_TOO_SIMPLE` (repeated or straight-run digits), `DESKTOP_CODE_REQUIRED`, `STAFF_GRANT_REQUIRED` |
| POST | `/auth/desktop/pin/change` | any live staff session, a PIN session included, with a staff grant; no code (D391); desktop only, not in the OpenAPI document | `{current_pin, pin}` (four digits each) with `Idempotency-Key` → 204, no body; wrong current PINs count toward the same 5-try lock as `/auth/desktop/pin-sessions`, a replay with the same key counts once, and a too-simple new PIN is refused before a try is counted | `PIN_INVALID` (401, with the tries left before the lock), `UNAUTHENTICATED` (401), `PIN_TOO_SIMPLE` (422), `DESKTOP_CODE_REQUIRED` (403, the PIN is locked), `STAFF_GRANT_REQUIRED` (403), `PIN_NOT_SET` (409), `VERSION_CONFLICT` (409, the PIN was replaced meanwhile), `RATE_LIMITED` (429) |
| POST | `/branches/{branch_id}/staff/{staff_id}/sessions/revoke` | `staff.sessions_revoke` (manager, vice manager, area manager and chain admin; not the fitness manager) | `{reason}` → `{revoked_sessions, revoked_devices}` | `STAFF_GRANT_REQUIRED`, `NOT_FOUND` |
| POST | `/branches/{branch_id}/members/{member_id}/sessions/revoke` | `members.sessions_revoke` (same roles) | `{reason}` → `{revoked_sessions, revoked_devices}` | `STAFF_GRANT_REQUIRED`, `NOT_FOUND` |
| POST | `/branches/{branch_id}/recoveries` | `accounts.recover` (same roles) | `{member_id, staff_id, new_phone_e164, id_checked, reason}` with exactly one of `member_id` and `staff_id`; `id_checked` is a boolean (S07, D513): a member always needs `true` (`false` is `INVALID_REQUEST`), and for a staff member `false` is accepted only when no account is involved (the person has never signed in), otherwise 409 `ID_CHECK_REQUIRED` with nothing changed; the staff card sends the fixed reason `staff_card` and the manager types none; the person's other record in the organization (the staff record of a member, the member record of a staff member) moves to the new number too, in the same change, and the request is refused with neither record changing when that record is in a branch the manager does not manage, sits on another account, or outranks the manager (D389) → 201 `{recovery_id, state, revoked_sessions, revoked_devices}`; `state` is `awaiting_verification`, or `completed` when no account holds the person | `PHONE_INVALID`, `INVALID_REQUEST`, `STAFF_GRANT_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `PHONE_ALREADY_BOUND`, `PHONE_ALREADY_REGISTERED`, `IDENTITY_BINDING_CONFLICT`, `RECOVERY_IN_PROGRESS`, `VERSION_CONFLICT`, `ID_CHECK_REQUIRED` |
| GET | `/branches/{branch_id}/desk-verifications` | `members.desk_verify` | → `{items}`; each item has `kind` (always `sign_in`) and `client`, and no reference | `STAFF_GRANT_REQUIRED` |
| POST | `/branches/{branch_id}/desk-verifications/{id}/approve` | `members.desk_verify` | `{member_id, staff_id, reference}` → `{state, member_id?, staff_id?}`; the approver types the six characters the person's screen shows (`/^[0-9A-Fa-f]{6}$/`, case-insensitive); a missing or malformed one is 400 `INVALID_REQUEST`, a wrong one 422 `DESK_REFERENCE_MISMATCH`, and the third wrong one closes the request as declined (409 `DESK_REQUEST_CLOSED`, decided by that staff member; the person's poll reads `declined` and they start a new request, D393); a retry with the same `Idempotency-Key` replays the answer and counts once | `INVALID_REQUEST`, `DESK_REQUEST_CLOSED` (409), `DESK_REFERENCE_MISMATCH` (422), `PHONE_NOT_REGISTERED`, `FORBIDDEN` (the approver's own phone), `STAFF_GRANT_REQUIRED`, `ROLE_GRANT_FORBIDDEN` (the person outranks the approver) |
| POST | `/branches/{branch_id}/desk-verifications/{id}/decline` | `members.desk_verify` | none → `{state}` | `DESK_REQUEST_CLOSED` |

**Per-branch sign-out (D502, S03 part 1).** When a manager signs a person out and the person has another usable branch, only the manager's branch is ended: `POST /branches/{branch_id}/staff/{staff_id}/sessions/revoke` and `POST /branches/{branch_id}/members/{member_id}/sessions/revoke` write a branch marker, leave the sessions, Windows devices and push tokens alone, and answer `{revoked_sessions, revoked_devices}` with `revoked_sessions` the person's valid sessions and `revoked_devices` 0. With no other usable branch they revoke everything as before (`revoked_devices` counts the Windows devices); another branch that is itself still signed out for every session of the person, or that refuses the person for their staff phone (`STAFF_PHONE_MISMATCH`, `PHONE_NOT_VERIFIED`), does not count as usable. The audit row records `scope` `branch` or `account`. A branch-scoped request of a signed-out session is refused with `BRANCH_SIGNED_OUT` (403), whose text is "You were signed out of this branch. Signing in to it again takes a new WhatsApp code." A new WhatsApp code sign-in, or a reception approval given for that branch, opens the branch again; a Windows PIN sign-in does not until a code was proved on that PC. In the apps (D509): when a manager signs a person out of the branch in use and another usable branch is left, the apps return to the branch chooser. The signed-out branch shows the `BRANCH_SIGNED_OUT` line and Send code by WhatsApp, which proves a new code and enters it (on Windows, the PC's quick code). Windows' code-required mark is per person and branch.
Refusal order for a role in a branch. Staff: `STAFF_ACCESS_OFF`, `PHONE_NOT_VERIFIED`, `STAFF_PHONE_MISMATCH`, then `BRANCH_SIGNED_OUT` (a live grant, access on, the right phone, and the marker the only reason left), else `STAFF_GRANT_REQUIRED`. Member: `MEMBER_NOW_STAFF` (a hidden card), then `BRANCH_SIGNED_OUT` (a live binding to a visible card), else `ADMISSION_REQUIRED`. Account routes (`/me`, `GET /branches`) are not refused: they still list a signed-out branch, and each `/me` branch entry gains `branch_name_he`, `branch_name_en` (left out when the branch has none) and `signed_out` (true while this session is signed out of that branch; all optional in the contract so an older server still parses).
Push is per device (S03 part 2, #186). Each push token records the session that registered it: `PUT /me/devices/{installation_id}/push-token` sets `session_id` on both the first registration and a re-registration, and `GET /me/devices` never lists it. A notice of a branch the account is signed out of is pushed only to the devices whose own session is signed in to that branch when the notice is planned, so a sign-out of one phone no longer stops the pushes of another phone of the same account, and a fresh code on one session does not open the branch for the tokens of another session. A token with no session (registered before this change) counts as signed out at a branch with a sign-out marker until the app registers again, which it does at every start and sign-in; with no marker nothing changes. A notice that no device may receive is not planned and takes no place in the planner's limit; the row stays in the in-app inbox. A device that signs in to the branch later does not get that notice as a push. If the sign-out comes after planning, the send is suppressed with the reason `branch_signed_out`, and a suppressed push is final like every other suppression: it is not sent after the next sign-in. Notices of the person's other branches are pushed as before.
Branch name in push titles (S03 part 2). A person with another usable branch (the same test as the per-branch sign-out above: a live staff role there, or a member card there, an inactive member included) gets push titles in the form `{branch}: {title}`, with the branch name in the recipient's language (the Hebrew name when the branch has no English one). A person with one usable branch gets the title as before. The format is fixed in the worker, not a text of the strings package; the body, the `data` and the in-app inbox titles do not change.
Staff phone check per branch (S03 part 2). A `/me` branch entry that has a `staff_id` also carries `staff_phone_ok`, true while that staff row's phone is the account's verified phone (optional in the contract so an older server still parses; absent reads as ok).
Client branches of staff at the admission check (S03 part 2). Once its answer is settled, `POST /me/admission-checks` runs a lookup in a savepoint, only for a person with a usable staff role (an active staff row whose phone is the verified phone, a live read grant, access on) and only inside the organizations where they hold one: in each branch of those organizations where they have neither a staff grant nor a binding, it binds the account to their registered, visible, unbound client card of the same phone, writing `bind` events only. The check's answer keeps its shape and does not depend on the lookup, and a failure of the lookup does not fail the check; the branch then shows in `/me` as `admitted`.

Notes. A refused sign-in never creates an Auth user: the API checks the code first and mints the session only after the account is found or created. A member is still bound to a branch by `POST /me/admission-checks` after the sign-in. The API client has a call for each of these routes (`signInStartCode`, `signInVerify`, `deskSignInOpen`, `deskSignInStatus`, `deskSignInWithdraw`, `desktopPinSession`, `desktopSetPin`, `revokeStaffSessions`, `revokeMemberSessions`, `recoverAccount`), and the Kotlin models are generated from `packages/api-contract/openapi.json`.

## Names in Hebrew and English (L16, D441-D443; first and last parts, Q1, D542-D543)

Implemented in `apps/api/src/members/names.ts`, `routes/members.ts`, `routes/staff-admin.ts` and `staff/admin.ts`; contract in `packages/api-contract/src/names.ts`, `members.ts` and `staff.ts`. Every person has `name_he` and `name_en`, at least one. Each wire field named `display_name` (and every other person name the API returns) is the name in the caller's saved language, the other one when that is missing. `Member` and `StaffRow` also carry `name_he` and `name_en` for staff callers, left out when empty; a member's own app never receives them. Lists sort by the shown name and the member search matches either name.

**First and last parts (Q1, D542, D543).** Each language's name is a first name and a last name: the keys `first_name_he`, `last_name_he`, `first_name_en` and `last_name_en` (each trimmed, 1 to 50 characters, a string or null where a body clears), added after the existing fields of `POST /branches/{branch_id}/members`, `POST /branches/{branch_id}/staff`, `PATCH .../members/{id}/names`, `PATCH .../staff/{id}/names` and `PUT /me/details`. A language that has any part needs both, so a one-word name is `NAME_INVALID`; staff callers read the four parts on `Member`, `StaffRow` and `Me.details` (left out when empty). `name_he` and `name_en` stay the composed full name ("first last") and, with `display_name`, remain accepted as legacy input: they count for a language only when none of its four parts is sent, and a two-word value lands as first and last (split at the first space). A legacy full name equal to the stored composed name keeps the stored parts, and a part key missing beside a sent part counts as empty. A part equal to its stored value is not checked again, so a stored one-word name passes while its language is untouched and editing it asks for the last name. `Me.details.missing` and `locked` stay per language. The wire also carries `first_name`: `MeBranch.member_first_name` and `MeBranch.staff_first_name` (the Home greeting) and `Appointment.member.first_name` (the staff month; the second member of a couples session has none), each in the viewer's language with no fallback to the full name. Sort and search still use the full name. Contract: `packages/api-contract/src/name-parts.ts`, shared cases in `packages/api-contract/test/name-part-vectors.json`.

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| POST | `/branches/{branch_id}/members` | (existing) | now takes `name_he?` and `name_en?`, both optional since D466; `display_name` is still read from older apps and placed by its letters | `NAME_INVALID` |
| POST | `/branches/{branch_id}/staff` | (existing) | the same two fields in place of `display_name` | `NAME_INVALID` |
| PATCH | `/branches/{branch_id}/members/{id}/names` | `members.edit_names`; a trainer only for their own trainee | `{name_he,name_en,expected_member_version}`, each name a string or null (null clears it; one must stay) → `Member` (200). A name equal to the stored one is not checked again. Writes the audit row `member.names` unless nothing changed. | `NAME_INVALID`,`VERSION_CONFLICT`,`NOT_FOUND`,`STAFF_GRANT_REQUIRED`,`FORBIDDEN` |
| PATCH | `/branches/{branch_id}/staff/{id}/names` | `staff.admin`, within reach | `{name_he,name_en,expected_version}` → `StaffRow` (200); audit row `staff.names` | `NAME_INVALID`,`VERSION_CONFLICT`,`NOT_FOUND`,`ROLE_GRANT_FORBIDDEN`,`FORBIDDEN` |

`NAME_INVALID` (400): a name that is empty after trimming, longer than 120 characters, a Hebrew name without a Hebrew letter or with a Latin one, an English name without a Latin letter or with a Hebrew one, or both names missing on a names edit (D443; registration needs no name since D466). Both PATCH routes need an `Idempotency-Key` and the `X-Acting-Role` of a role holding the permission.

## First-sign-in details (L25, L27, L29; D464-D468, D471, D473)

Implemented in `apps/api/src/routes/me.ts`, `members.ts`, `staff-admin.ts` and `media.ts`, `members/register.ts`, `members/names.ts`, `members/photo.ts` and `staff/admin.ts`; contract in `packages/api-contract/src/details.ts`, `requests.ts`, `responses.ts`, `members.ts` and `staff.ts`; plan [first-sign-in details](superpowers/plans/2026-11-19-first-sign-in-details.md). Paths are under `/api/v1`. Bodies are strict JSON and every write needs an `Idempotency-Key`.

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| PUT | `/me/details` | the signed-in account's own details form (D464) | `{name_he,name_en,gender,birth_date,email,home_address,expected_version}`, every key sent (null for an empty field; a blank string counts as empty; `home_address` is null or `{city_code?,street?,house_number?}`, each nullable, D507, and optional for staff, D505). `expected_version` is the account's version. It writes every live customer and active staff row of the account (a home address to staff rows only) and sets `details_confirmed_at`. A staff account that has not finished the form, can act as staff at some branch and has no photo on any of its cards is refused with `DETAILS_INCOMPLETE` (D505). A reopened form only fills empty fields: a held name, gender or birth date is locked and must come back unchanged (`Me.details.locked`) | `DETAILS_INCOMPLETE`,`DETAILS_INVALID`,`NAME_INVALID`,`FORBIDDEN` (the form is already confirmed and complete, or a locked field came back changed),`NOT_FOUND`,`VERSION_CONFLICT` |
| PATCH | `/me/details` | the signed-in account, any time (D467) | `{email?,home_address?,expected_version}`, at least one of the two (a null email clears it; a home address only for staff, as `{city_code?,street?,house_number?}`, and `null`, `{}` or all fields blank clears the whole address, D505, D507) → `{account_version,details}`. The only way a person changes their own email after registration; a manager changes a staff member's through `PATCH /branches/{branch_id}/staff/{id}/details` (D512d) | `DETAILS_INVALID`,`DETAILS_INCOMPLETE` (a staff member clearing the email, or an address whose tree is broken),`VERSION_CONFLICT` |
| GET | `/localities` | any signed-in account (D507) | none → `{localities:[{code,name_he,name_en\|null}]}`, the whole government list (1,316 localities) for the city picker; 27 have no English name | none |
| PATCH | `/branches/{branch_id}/members/{id}/details` | `members.edit_names` reach; a trainer only for their own trainees (D467) | `{gender,birth_date,expected_version}`, both sent (null clears one), `expected_version` is the member's `version`; there is no `email` and the strict body refuses the key → `Member`. Writes the audit row `member.details` unless nothing changed | `DETAILS_INVALID`,`INVALID_REQUEST`,`VERSION_CONFLICT`,`NOT_FOUND`,`STAFF_GRANT_REQUIRED`,`FORBIDDEN` |
| PATCH | `/branches/{branch_id}/staff/{id}/details` | `staff.admin`, within reach and rank (D467) | `{gender,birth_date,expected_version}`, both sent (null clears one), `expected_version` is the staff row's `version`; optional `started_on`, `email` and `home_address` (see the `StaffRow` note below) → `StaffRow`. Writes the audit row `staff.details` unless nothing changed | `DETAILS_INVALID`,`DETAILS_INCOMPLETE`,`INVALID_REQUEST`,`VERSION_CONFLICT`,`NOT_FOUND`,`ROLE_GRANT_FORBIDDEN`,`FORBIDDEN` |
| PUT | `/branches/{branch_id}/members/me/photo` | acting role `member` (D464) | `{photo_media_id,expected_version}`: a pending upload of purpose `member_photo` made by this member, or null to remove the photo → `Member` with the signed `photo`. The small version (D429) is read from the database, never named | `MEDIA_INVALID`,`FORBIDDEN`,`VERSION_CONFLICT` |
| GET | `/branches/{branch_id}/members/photos?ids=` | staff for the members they can see; a member gets only their own row | 1 to 50 member ids, comma separated (repeats count towards the 50) → a list of `{member_id,url,small_url,expires_at}`; a member without a photo has no entry | `INVALID_REQUEST` |
| POST | `/branches/{branch_id}/members` | `members.register` (D466) | now also takes `gender?`, `birth_date?` and `email?`; names are optional; `form_of_address` is refused | `DETAILS_INVALID`,`PHONE_IS_STAFF`,`STAFF_GRANT_REQUIRED` |

- **`GET /me`.** `details` is null for an account linked to no person (still waiting for admission); otherwise it carries `kind` (member or staff), the six detail fields, `missing` (what the form still needs; `names` for a client with neither name) and `locked`. `missing` also lists `photo` for an unfinished staff account that can act as staff at some branch and has no card photo; the apps star the photo and save it to the card first (D505). `profile_completion_required` now means the details form is needed. A staff account holding a client record in another organization gets the staff form, which asks for everything the client form asks for.
- **`Member` and `StaffRow`.** `Member` gains `gender` and `age` for every viewer who can read the member, `birth_date` and `email` only for staff with `members.edit_names` reach and for the member themself (the keys are left out elsewhere, not null), and `photo` only when the member reads themself; `credit` and `couples_credit` gain `bought` (D471). `StaffRow` carries `gender`, `birth_date`, `email` and `home_address` only in the `staff.admin` list (since S07, D516: for a person one of whose live roles in the branch of the path ranks above the viewer's acting role, by `app.role_rank`, the row carries `details_hidden: true` and has no `birth_date`, `email` or `home_address` key; a row that is not hidden has no `details_hidden` key, and the viewer's own row is never hidden). Every row, in the list and in the answers of the staff writes, also carries `phone_verified` (S07, D513): true when the person's account holds this same number as its verified phone, false for a person who has never signed in and for a changed number until the next sign-in. Since D510 it also carries `started_on` there (`YYYY-MM-DD` or null), the date the person started working in the chain. `POST /branches/{branch_id}/staff` takes an optional `started_on` (the apps require it; for a phone that already is staff the date sent replaces the stored one, D515, with a `staff.details` audit row holding both, and a call without it leaves the stored date), and `PATCH /branches/{branch_id}/staff/{id}/details` takes `started_on` too: absent leaves it, null clears it. A date that is not real, is before 1980-01-01 or is more than one year after today in Asia/Jerusalem answers `DETAILS_INVALID`. `home_address` (in `StaffRow` and in `Me.details`) is `{country,city_code,city_he,city_en,street,house_number}` or null (D507); an address saved before the city existed reads with a street and a null city. Since S05 (D511) each row of the staff list answer (`GET /branches/{branch_id}/staff`) also carries `photo`: the picture of the person's staff card in the branch of the path as a signed `MediaRef`, or null when there is none. A reader holding `cards.manage`, and the person themselves, get a hidden picture together with `photo_hidden: true` (a hidden card counts as a hidden picture); `photo_hidden` is absent for a person with no card in the branch. The answers of the staff writes carry neither key.
- **Staff email and home address by a manager (D512d).** `PATCH /branches/{branch_id}/staff/{id}/details` accepts optional `email` and `home_address` besides `gender`, `birth_date` and `started_on`. An absent key leaves the value; `home_address: null` (or blanks) clears the address; a value equal to the stored one writes nothing. A stored email cannot be cleared: `email` null or blank is 400 `DETAILS_INCOMPLETE` (with none stored it changes nothing), as in `PATCH /me/details`. An email that is not an address, or an unknown city, is 400 `DETAILS_INVALID`; a street without a city is 400 `DETAILS_INCOMPLETE`. Either key on the caller's own record is 403 `FORBIDDEN`, answered before anything is written (a person changes their own in Settings). A person who outranks the caller is 403 `ROLE_GRANT_FORBIDDEN`, a person outside the branch 404 `NOT_FOUND`, a stale `expected_version` 409 `VERSION_CONFLICT`. The values are written through `app.set_staff_contact`. A change adds `email` and `home_address` to the `staff.details` audit images, only for the value that changed, and writes one `staff.contact_changed` outbox event (payload: the staff id only); the person gets one inbox notice that names no value (template `staff_contact_changed`).
- **`StaffRow.branches` (D512b).** Each row of `GET /branches/{branch_id}/staff` carries `branches`: a list of `{ id, name_he, name_en }` (`name_en` may be null), the person's live branches among those the viewer manages (D408). The branch of the path comes first, then the rest by Hebrew name; a person with none has an empty list. A branch manager sees only their own branch even for a person who works in two.
- **Values.** Gender is `male`, `female`, `other` or `prefer_not_to_say` (D465). A birth date is `YYYY-MM-DD`, a real date from 1900-01-01 to today in Asia/Jerusalem. An email is trimmed, at most 254 characters and matches `^[^\s@]+@[^\s@]+\.[^\s@]+$`. A home address (staff only, D507) is four fields: the country is `IL`, stored exactly when a city is set and never sent; the city is a `code` from `GET /localities`; the street is 2 to 200 characters after trimming; the house number is 1 to 10 characters of digits, Latin letters, Hebrew letters and `/`. The tree rule: a street needs a city and a house number needs a street and a city, while a city alone is allowed; an address saved before the change (a street with no city) stays valid and can be sent back unchanged, but a changed street needs a city. The age is whole years in Asia/Jerusalem (a 29 February birthday counts on 1 March in a non-leap year) and is never stored.
- **Removed.** `PUT /me/signup-profile` is gone (404). `PATCH /me/preferences` takes only `language`, and `form_of_address` in the register-member and create-staff bodies is `INVALID_REQUEST`; the form of address is derived from gender by a trigger, and `Me` and `Member` still carry it. An older app that sends them fails, which is acceptable before release.
- **New codes.** `DETAILS_INVALID` (400): a birth date or email outside the rules above, a street or house number outside them, an unknown city code, or a home address sent for a client. `DETAILS_INCOMPLETE` (400): a required detail is missing (a client needs a name in one language, gender and birth date; staff also both names and email; the home address is optional, D505) or an address breaks the tree rule (D507). `NAME_REQUIRED` (409): the database's backstop when an update would clear both names of a row that had one. `PHONE_IS_STAFF` and `PHONE_IS_CLIENT` (409, D473): a phone is a client's or a staff member's within an organization, never both; a live record of the other kind holds the number.

## Request timing (L28, D470)

Implemented in `apps/api/src/obs/timing.ts`. `API_TIMING=1` turns it on; unset or `0`, nothing is timed or logged. Staging and production leave it unset except during a measurement.

- **The log line:** with timing on, every request logs one JSON line: `{"t":"timing","rid","route","status","ms","stmts","phases"}`.
  - `route` is the route pattern (for example `/api/v1/branches/:branch_id/members`), never the path's values or the query string.
  - `stmts` counts the SQL statements the request ran, BEGIN and COMMIT included. The first query on a new pooled connection adds postgres-js's type fetch, so measurements need warm-up requests.
- **The header:** a request that passed authentication and the role check also gets a `Server-Timing` header: one `name;dur=ms` per phase, then `stmts;desc="n"` and `total;dur=ms`.
  - Public requests, and requests refused before the route (authentication, session, branch or role), get no header: their times and statement counts could tell a registered phone from an unknown one (D181). A refusal from the route itself, after those checks (for example a member page's NOT_FOUND), still carries it. The log line covers every request.
- **Phases:** `verify` (the JWT) and `pre` (the one transaction before the route: session, branch and role), then the route's own. The member list has `main`, `credit` and `partners`; `/me/card` has `card` and `sign`.
- **What it never holds:** timing output has phase names and numbers only, never tokens, codes, phone numbers, names or search text.
- **Measuring:** `npx tsx scripts/perf/member-list.mts` times a trainer's member list against a local API host that runs with `VERIFY_MODE=dev` and `API_TIMING=1`. It reports medians and p95 of the phases; `--explain` adds the plans as `app_api` and as the owner. `pnpm seed:local -- --members N` seeds a larger branch. The numbers before and after L28 are in `docs/superpowers/plans/2026-11-19-trainee-list-speed.md`.

## Appointment search (S31, D538, D539)

Implemented in `apps/api/src/routes/search.ts` and `apps/api/src/search/appointments.ts`; contract in `packages/api-contract/src/search.ts`. The path is under `/api/v1`. Every acting role may search: the rows are read through the same row security as the appointments and tours lists (D380, D408), so a hit is always one the role can open.

| Method | Path | Permission | Body → response data | Errors |
|---|---|---|---|---|
| GET | `/branches/{branch_id}/appointment-search?search&limit&cursor` | any acting role | → list of `{kind:'appointment'\|'tour', upcoming, appointment?, tour?}` (exactly one body, the one `kind` names; a client skips a kind it does not know), with `next_cursor`, `has_more`, `as_of` | `INVALID_REQUEST` (field `search`), `INVALID_CURSOR` |

- **The term:** `search` is trimmed and loses its invisible marks; it must then be 2 to 100 characters. It matches as a plain substring in any case; `%` and `_` are literal.
- **What matches:** for every role, the provider's names and the type's names as booked. For staff also the member's and a partner's names, their phone by prefix (also as people type a phone, D480, D490) and, for an all-digit term, the gym number by prefix (D539); a member's search never matches a gym number or a staff serial (D286, D287). A tour matches its guest's name and phone and its giver's names, never once the guest is erased (D398); tours are searched only for roles holding `tours.read`. A member matches a provider by the one display name the member directory gives them.
- **Confirmed only:** cancelled appointments and tours never appear (D539).
- **Order and paging:** the upcoming part (ends after `as_of`) soonest first, then the past part most recent first, each by `(starts_at, id)` and merged across appointments and tours. The cursor carries the part and the first page's `as_of`, so every page judges the parts at the same instant (C10).
