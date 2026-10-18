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
