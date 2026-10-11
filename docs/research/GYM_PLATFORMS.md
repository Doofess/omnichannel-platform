# Future gym CRM, membership and POS platform research

October 11, 2026, Asia/Jerusalem. Requested by the user for **future planning**. The current pilot remains individual staff-created appointments and notifications on Android/iOS/web. Classes, gate, shifts, hours/broadcast UI and commerce remain outside its first release. Future larger channels' technology is undecided. No supplier selection, product implementation, live integration, purchase or vendor contact.

## Findings that change how we should plan

A broad suite is valuable when it gives staff a coherent member history and avoids repeated entry. That does not mean every module should be built together. Our proposed approach is one organization-wide member record with distinct appointment, membership eligibility, staff permission, sales, billing and access histories. Define which system owns each fact before connecting another system. Preserve branch boundaries even when a chain can share members.

The strongest evidence comes from operational and API documentation: what happens after a failed payment, delayed webhook, lost connection, revoked staff account or migration? Feature headings and integration logos are only starting points. A vendor's public feature claim is not a contractual SLA or a tested Hebrew experience. No ranking of “best” or independent market leadership is established here.

## Named references and evidence

| Platform | Relevant documented/vendor-described scope | Lesson and boundary for our planning |
|---|---|---|
| VERVE Pulse | Identified as VERVE Fitness's Australian platform. Memberships, CRM, bookings, billing, member app, equipment and POS are vendor-described modules. | Useful example of connected lead/member history and visible integration status. Young-product/market-leading claims are not independently established. Country fit needs explicit verification. |
| GymMaster | Membership operations, scheduling, POS and integrated access are described; member and Gatekeeper APIs document concrete data/functions. | Strong reference for separating membership benefits, door decisions and attendance logs; offline access needs its own revocation/reconciliation policy. |
| Mindbody | Fitness/wellness suite; multi-location page describes corporate/local permissions, reporting and cross-location membership operations. | Keep central defaults and branch overrides distinct. A chain administrator must not become administrator of unrelated organizations. |
| Booker by Mindbody | The likely intended “Booke” reference; official product targets salons/spas and appointment-based wellness. Includes rooms/equipment, staff scheduling and retail POS. | Relevant to consultant/service resource scheduling. Do not treat it as identical to Mindbody fitness or assume the user meant an unrelated product. |
| Virtuagym | Coaching/member experience alongside membership administration, payment and access capabilities. | Separate coaching content and club operations; a displayed QR code and a controller authorization decision are different functions. |
| Arbox, Israel | Hebrew vendor page describes CRM, subscriptions, scheduling, push, invoicing/payments, staff and access. | Local terminology and branch workflows are useful references. Vendor claims do not prove accessible RTL, certified payment support or an API contract. |
| Fizikal, Israel | Hebrew solutions page describes member app, CRM communications, POS/inventory, digital forms, entry and chain management. | Compare local reception and sales workflows. Some public page sections contain placeholder text, so testimonials/marketing detail there are weak evidence. |
| ABC Glofox | Plan page separates mobile staff/member tools, retail, lead tools, localization and multi-location add-ons. Developer portal describes member/booking/payment APIs and webhooks. | Plan entitlement and verified API access must be checked independently of product availability. Global language/payment claims do not prove Israel support. |
| PerfectGym | Official API guidance ties API clients to employee permissions and keeps client secrets off phones/browser code. | Integration credentials have authority and lifecycle; staff changes can affect integrations. Test role changes and revocation. |
| PushPress | Official migration FAQ separates member import from processor-coordinated payment migration; leads/ex-members can follow another module. | A CSV member move does not move payment mandates/tokens, workout data or all history. Require a complete export/migration map. |

## Concrete limits discovered

**VERVE Pulse integration scope.** Its detailed integration page identifies Kisi as the current direct door connector, HybridAF awaiting partner registration, and other controllers without a connector. Google Calendar and Xero are one-way pushes. API/webhook-based automation is not a dedicated Zapier app. The page describes scoped API keys, incremental reads and seven signed webhook events; REST API availability is plan-dependent. “Integrated” must therefore record direction, event coverage, plan, hardware and current operational status. [Official integrations](https://vervepulse.io/integrations).

Its security page describes owner-only exports of supported datasets, excluding some sensitive/file content; an export is not a full backup. It states a Sydney production database and daily database backups, separate file content, with no current point-in-time recovery. These are vendor statements, not an independently tested recovery guarantee. Our reliability-first plan should explicitly cover database, attachments, configuration and restore exercises. [Security and data](https://vervepulse.io/security).

Its pricing page requires confirming non-Australian availability, operating currency, payment methods and SMS rates. Included active-member capacity and additional capacity, own-name app listing, access/multi-site options, processing fees and taxes affect total cost. Broad “all features” or “no per-member fees” language should not override the detailed plan/capacity schedule. Pricing is not an Israeli quote. [Pricing](https://vervepulse.io/pricing).

**Mindbody integration reliability.** Webhook documentation says events may duplicate or arrive out of order; failed delivery retries eventually stop. Inactive subscriptions do not receive historical events. It recommends periodic API reconciliation, signature verification and idempotent handling; API keys stay on servers. Therefore a membership app must combine event processing with repair/snapshot reconciliation and observable source freshness, not assume a webhook stream is a complete permanent ledger. [Webhook documentation](https://developers.mindbodyonline.com/WebhooksDocumentation).

**Booker regional limitations.** The subscription help explicitly restricts international SMS appointment notifications and identifies regional availability for two-way SMS; client forms have an English-primary-language condition. This is direct evidence that an international feature checklist cannot stand in for Hebrew/Israel verification. [Booker feature breakdown](https://support.mindbodyonline.com/s/article/2020-Packages-and-Pricing), [product positioning](https://www.mindbodyonline.com/business/booker).

**API ownership and payment migration.** PerfectGym credentials act under the creating employee's authority and its documentation warns against embedding secrets in apps. PushPress documents coordinated processor migration as distinct from member imports. Our future payment direction remains an external certified terminal/provider integration; no raw card data enters our normal application or repository. [PerfectGym API authentication](https://help.perfectgym.com/hc/en-001/articles/39318920259729-API-Authentication), [PushPress migration](https://help.pushpress.com/en/articles/9865431-core-migration-faqs).

## Proposed domain boundaries — our synthesis, not copied features

Additional operational evidence: GymMaster distinguishes holds on separate memberships and configurable billing/booking consequences; its Gatekeeper API separates access decisions from logged entry. Offline controllers continue with cached information and cannot receive updates/report check-ins until online. Full-database exports require administrative scope across facilities. Virtuagym documents contract termination separately from app access and invoice crediting; its offline rotating QR display does not establish offline gate authorization. These reinforce distinct lifecycles and explicit repair policies. See the source ledger for operational URLs and limitations.

| Concern | Separate facts to model when this phase is authorized | Why it matters |
|---|---|---|
| Identity and CRM | Auth identity; member identity; lead stage; contact preferences; communication permissions | A prospect, active member and staff account are not interchangeable. Sales contact permission is not permission to read fitness/health notes. |
| Membership | Plan definition; dated agreement; pause/cancellation; entitlement; status source/version/freshness | “Active” alone cannot describe future-start, frozen, restricted, expired, grace-period or branch-specific rights. |
| Appointments/classes | Service/provider/resource; dated booking; recurring template; participant enrollment | Shared resources must be reserved once; weekly edits must not mutate history. Class policies remain later-phase choices. |
| Billing and POS | Invoice; payment attempt; settlement; refund; credit; receipt; retail stock movement | Payment success, active membership, stock reduction and settled funds are different facts. Failed retries must not duplicate charges. |
| Door access | Eligible entitlement; short-lived credential; access decision; physical gate action; attendance event | A valid QR scan is not proof the gate opened or the person entered. Exit behavior remains automatic as the user specified. |
| Staff operations | Employment/department; role scope; availability; published shifts; booking provider | Member restrictions do not revoke legitimate staff roles; shift scheduling does not automatically constrain trainers' appointments. |
| Communications | Operational appointment notice; security OTP; marketing consent; manager broadcast | OTP messages, appointment reminders and advertisements require different policies and measurement. |
| Reporting | Metric definition; branch/organization scope; source freshness; reversals | Collected cash, invoiced revenue, attendance and active-member count must not be conflated. |

Suggested future membership state examples are discussion inputs, not approved rules. Eligibility can depend on dates, allowed branches, allowed services, concessions, pauses and manual overrides. Keep a reason code and effective interval so staff can explain restrictions without revealing private billing details to unrelated employees. Unknown/stale backend state needs a separate recovery state; do not label an outage as cancelled membership.

## Future architecture lessons without premature infrastructure

Keep the proposed modular monolith and shared managed infrastructure. Add explicit adapter contracts when an actual membership, payment or gate provider is selected. Do not create microservices, Redis, Kubernetes or per-branch servers because competitors advertise many modules.

For each external system, document source ownership, stable external IDs scoped by organization, field mapping, event coverage, signature verification, duplicates/order, retries, reconciliation, rate limits, supported versions and staff permissions. A mapping must survive email/phone changes. Do not merge different people merely because a family shares a phone. Log operational metadata and redacted failure reasons, not credentials or raw card details.

Propose durable inbox/outbox processing, an integration status screen and repair tools. An integration can be configured, verified, stale, degraded or disconnected; a green “connected” badge requires a meaningful check. Committed bookings remain valid even when communication fails. Future membership changes should revoke only applicable entitlements and trigger a defined review of existing bookings; automatic cancellation is not yet approved.

For offline access, define the device's trusted cache lifetime, stale/revoked rights behavior, event buffering, reconnect reconciliation, clock handling and manual staff procedure with the actual gate supplier. Our future phone-displayed QR entry does not imply installing a competitor's Bluetooth or remote-unlock flow. Physical security/egress behavior belongs to the supplier arrangement, not a speculative app design.

## Israel-first evidence still required

Require demonstrations with Hebrew RTL names, mixed phone/email/amounts, +972/local phone normalization, Asia/Jerusalem daylight-saving boundaries, Friday/Saturday and holiday overrides, ILS reporting, branch-local staff grants and actual member status changes. English availability is secondary. Preserve readable records; past-date greying was withdrawn (D087).

Ask the actual payment/terminal and accounting vendors about supported Israeli operations and required receipt/invoice integrations before choosing a commerce design. No tax/legal compliance certification, Israeli payment provider, VAT rate, SMS tariff or foreign direct-debit substitution is established by this research. These need current primary verification when that phase is requested.

Evaluate recovery and support against branch operating hours: measured restore results, incident ownership, human escalation, data/file backups, maintenance windows and network outages. Australian/US office hours are not necessarily useful for a Saturday morning in Tel Aviv. Seek contractual commitments rather than relying on uptime or migration-speed marketing percentages.

## Build, integrate or buy — keep the options open

1. Own the appointment pilot and integrate a read-only membership source later: smallest early operational dependency, but requires reconciliation and authoritative linking.
2. Own the member/staff experience while retaining a mature membership/POS system: can avoid rebuilding billing, but needs adequate APIs/export rights and clear source ownership.
3. Expand our own domain modules gradually: greater control, greater migration/support/compliance responsibilities; authorize each phase separately.

These are proposed options, not supplier or technology choices. A successful pilot does not itself authorize replacing the gym's CRM/POS. The immediate design benefits are clearer member identity, provider permissions, change history, notification policy and an honest future integration boundary.

Use [demonstration and evaluation scenarios](GYM_PLATFORM_EVALUATION.md) for later evidence gathering, and [source ledger](GYM_PLATFORM_SOURCES.md) for provenance. Broader features remain preserved for future decisions; no empty commerce/gate/class tabs enter the pilot.
