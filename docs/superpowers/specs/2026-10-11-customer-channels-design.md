# Customer channels and pilot infrastructure — design draft

> Pilot client scope update: earlier public/member website and web app proposals in this document are revised by D146. D145 specifies iOS/Android for every role and pilot-only Windows Electron for all four staff roles; the API host remains without member UI. Historical proposal/source wording below is preserved.

**Superseded by the later appointment/class/notification clarification.** Current draft: [appointments, classes, and notifications](2026-10-11-appointments-classes-notifications-design.md). QR entry and gym promotions remain future requirements; the current scope includes member group-class signup. The text below preserves the earlier planning state.

Date: October 11, 2026, Asia/Jerusalem. **Status: draft for human review; not an approved implementation plan.**

## Intent and confirmed requirements

Start at one Israeli gym-chain branch, expand to the chain, then independent chains. Build simple customer channels that can later join the central omnichannel platform. The user has explicitly required shared readable project notes for Claude and Codex and requested planning with Superpowers.

| Capability | Customer phone app | Customer website | Provenance |
|---|---|---|---|
| View schedules | Yes | Yes | Current user clarification; exact schedule content is open |
| Set appointments | Yes | Yes | Current clarification and historical booking-first requirement |
| Gym promotions/commercials | Yes | Yes | Current user clarification |
| Gym entry QR | Phone displays QR; gate reader scans it | No gate-opening flow | Current clarification and submitted answer |
| Exit | No app action; gate opens automatically | No gate flow | Current explicit user clarification |

Keep personal trainers and other appointment-based services as the booking domain. Earlier booking-only scope is now extended by **entry access and gym promotions**. This does not authorize implementing POS, payment processing, recurring billing, inventory, or a full membership-management product. Group classes remain outside the existing narrow proposal unless "schedule" is clarified to include them.

Reliability takes priority over minimizing the hosting bill; budget is flexible. Gate supplier details will follow. No assumption is made about the reader protocol, network connection, gate-controller API, or integration rights.

## Proposed product sketches

These are rough screen sketches to review, not approved UI designs or functioning code. Names, languages, content, and navigation can change.

```text
CUSTOMER PHONE
Home: gym/branch identity | gym announcements and promotion cards
Book: branch -> service -> eligible provider -> available time -> confirm
My schedule: upcoming appointments -> detail -> cancel/reschedule
Entry: signed-in customer with entry eligibility -> QR + validity -> refresh
Profile/account: identity, sign-in/out, basic permitted preferences

CUSTOMER WEB
Home: gym/branch identity | announcements and promotion cards
Book: same booking steps and API contracts as the phone
My schedule: upcoming appointments and booking management
Profile/account: same permitted customer identity operations

STAFF WEB WORKSPACE (existing booking proposal)
Branch calendar | find authorized customer | book on behalf of customer
Provider hours/exceptions | service offerings | branch booking policies
Promotion publishing: a possible small staff capability, scope still open
```

Suggested phone navigation is Home / Book / My schedule / Entry, with account controls in a menu. Customer mobile does not need staff management screens. Staff tools are a distinct web workspace, not a reason to complicate the customer application.

"Schedule" may mean the customer's appointments, available provider times, gym hours, or a class timetable. The sketch assumes personal appointment history plus booking availability, pending confirmation. If group classes are intended, they require a separate capacity/class design rather than treating seats as one-provider appointments.

Promotions are assumed to be gym-owned content (image/text/link), with basic branch targeting and active dates. Publishing permissions, media formats, frequency, and whether content is visible before login remain open. Third-party advertising, tracking, personalized campaigns, and push delivery have not been requested.

## Architecture and boundaries

Recommended infrastructure approach: managed Next.js + Expo + Supabase (Expo retired by D296; phones are native). Compare alternatives and current costs in [INFRASTRUCTURE.md](../../INFRASTRUCTURE.md).

```mermaid
flowchart LR
  Phone[Customer phone: booking, promotions, entry QR] --> API[Versioned API]
  Web[Customer website: booking and promotions] --> API
  Staff[Staff web workspace] --> API
  API --> Booking[Booking domain]
  API --> Access[Entry-access module]
  API --> Content[Gym content module]
  Booking --> DB[(Tenant-scoped PostgreSQL)]
  Content --> DB
  Access --> Eligibility[Existing gym eligibility source: to identify]
  Reader[Gate reader scans phone QR] --> Adapter[Vendor validation/controller integration: to identify]
  Adapter --> Access
```

The gate path is a **logical boundary**, not an assertion that the real reader can call our API. Supplier discovery determines whether the backend issues supplier credentials, the supplier validates our credentials, or a supported connector bridges the systems. Do not implement a speculative gate endpoint.

- **Identity/authorization:** Supabase authentication is the current proposal; server resolves organization, branch, customer/staff identity, role, ownership, and field permissions from trusted state. A person may be both customer and staff.
- **Booking:** a framework-independent domain, versioned contracts, PostgreSQL transactions, exclusion constraints, idempotency, optimistic versions, audit events, and outbox. Read `DATABASE.md`, `API.md`, and `PERMISSIONS.md` for the detailed existing design.
- **Entry access:** requests an entry credential after checking identity, branch access, and current eligibility. It does not infer gym membership from a booking. Existing gym software may supply eligibility; the source, supported access, and revocation freshness need agreement.
- **Gym content:** small content read/publish surface with tenant/branch scoping. Prefer common API/data over duplicating promotions independently on web and mobile.

One modular backend initially. A gate integration can be isolated behind an adapter without forcing the booking domain to depend on a hardware vendor. Preserve shared web/mobile contracts so a later central API can absorb these modules.

## QR entry proposal and vendor capability checks

Recommended default to evaluate: a short-lived, opaque or signed entry credential bound to a customer, organization, allowed branch, and entry purpose. Avoid a permanent customer-ID QR. Do not expose raw personal data or a generic gate-control secret in the code.

The gate integration must define expiry, replay prevention, clock tolerance, signature/token validation, reader authentication, and authoritative eligibility checks. Online single-use consumption can reject repeated scans atomically. If the supplier supports only offline validation, a signature and short expiry alone cannot guarantee prevention of replay across disconnected readers. That limitation must be explicit before selecting a protocol.

Prefer storing hashes of opaque credentials rather than their raw QR values. Apply request/scan rate limits and log sanitized decisions. One-use redemption and expiry reduce replay but do not completely prevent sharing a live QR; any stronger anti-sharing requirement needs explicit review and vendor support.

Do not mark a pass used merely because it is displayed. Distinguish credential generation, validation, gate-open acknowledgement, and any actual entry sensor event the hardware exposes. Deduplicate retrying reader events. No exit event, exit QR, occupancy count, or anti-passback requirement has been requested.

Suggested failure behavior for discussion: reject expired/revoked/invalid credentials, show a readable customer state, and direct the customer to reception when connectivity or eligibility cannot be checked. Staff fallback must use the gym's approved procedure and permissions; do not add an unauthenticated remote-open command. The vendor determines whether it can continue safe entry validation offline. Do not assume it.

The website has no entry screen or gate-opening controls. Any requirement to cryptographically restrict credential issuance to a particular mobile application, prevent screenshots, or attest devices needs separate design; an HTTP client-name header is not proof of a genuine app.

## Booking behavior and error handling

Web and phone call the same `/api/v1` contracts. Availability is indicative; create/cancel/reschedule operations recheck permissions and applicable policies. Overlap is enforced against resource identity across branches, including buffers. Failed rescheduling preserves the original appointment and reservation.

Store actual instants as `timestamptz`, regular hours in IANA local time, prices in integer minor units, and booked-price snapshots. Do not silently adopt historical preselected values for intervals, booking notice, cancellation cutoffs, or booking window.

Retry a mutation using its idempotency key after ambiguous network failure; show the confirmed server result rather than assuming failure. Return stable errors for unavailable slots, stale versions, policy denial, and inaccessible records. Authorization and tenant constraints apply to reads, lists, mutations, content, and entry credentials.

## Operational proposal and verification

Separate staging and production before real customer use, synthetic development fixtures, no production secrets in previews, proposed co-located API/database, PITR plus a measured restore drill, monitoring, selected SMTP, and defined incident ownership. Recovery targets and suppliers require review; the approximate $160 core monthly estimate is not a provider quote or purchase approval.

The recommended pilot baseline does not establish automatic database failover or uninterrupted online gate validation. Review the alternate multi-AZ approach if outage tolerance requires it. Promotion media, as well as future profile photos, needs separate object recovery.

Before a pilot, verify the existing ten booking scenarios against real PostgreSQL: same-provider concurrent conflict, different-provider concurrency, cross-branch conflict, reception/area-manager scopes, customer privacy, tenant isolation, failed-reschedule rollback, idempotency, and DST/policy behavior. Extend them to credential expiry/replay/revocation, wrong-branch credentials, reader authentication and duplicate callbacks, and documented vendor/network failures. Verify promotion isolation and matching customer capabilities on phone/web.

Mobile/web flows and staff workflows need end-to-end verification. Gate acceptance needs the selected supplier's sandbox or real test reader; a QR image or mocked command is not proof of opening the real gate. Automatic physical exit remains the existing gym mechanism.

## Planning sequence and open choices

1. Review this written draft, infrastructure options, and module boundaries with the user. Record approvals or revisions with their actual scope.
2. Obtain gate supplier/model/protocol and existing eligibility-source details; validate integration feasibility and hardware failure behavior.
3. Set pilot booking rules, customer login, schedule meaning, languages/RTL, staff permissions, and promotion content ownership.
4. Prepare a written implementation plan after design review, splitting booking foundation, customer channels, content, and gate integration into reviewable tasks. Select execution method then.
5. Implement and verify only after that planning handoff; provision paid infrastructure when specifically authorized.

The historical `CODEX_TASK_001.md` remains a proposal. It does not include the newly requested gate/content scope and is not an instruction to start coding in this planning session.
