# Project

Source: original conversation M001–M029, especially explicit user requirements M011, M013, M015, M019, and M021. See `history/INDEX.md`. This document is a maintained synthesis; the historical transcript remains unchanged.

## Product and rollout

Build an omnichannel management platform for gyms, small fitness studios, spas, and potentially other service businesses. The initial market is Israel. Start in a specific branch of an existing gym chain, expand to that chain, then support multiple independent chains. Share customer information inside an authorized chain while enforcing different viewing and editing scopes for each user. Keep independent chains isolated.

The public brand is undecided. The assistant recommended the neutral working name `omnichannel-platform`, one project, and one private Git repository organized as a monorepo (M024). This is a recommendation, not evidence that a repository already exists or the user accepted a final name.

The early expected size was **500–1,000 users** (M005). Whether this means registered customers, monthly visitors, or businesses was left unanswered. The later single-branch pilot clarifies rollout, but not that usage metric.

## Immediate booking MVP

The user originally requested a phone app and website (M019); the website direction is revised by D146 for the pilot: members use iOS/Android store apps only, all four staff roles additionally use Windows-only Electron (D145), and the API host remains without member UI. The MVP must support **personal trainers and other appointment-based services** (M021), including the assistant's examples of massage, spa treatments, and consultations. Those examples are illustrative, not a fixed service catalog.

The latest proposed specification (M022) includes:

- Customer registration/login, organization-wide customer identity, branch and service selection.
- Eligible provider selection, availability, creation, cancellation, rescheduling, and booking history.
- Reception staff booking on a customer's behalf and a staff calendar.
- Provider eligibility, regular hours, exceptions, variable durations, preparation/cleanup buffers, and branch booking policies.
- Branch administration and backend authorization for customers, reception, branch managers, area managers, and chain administrators.
- One-to-one appointments with exactly one provider resource initially; a provider may work at multiple branches but cannot overlap across branches (revised by D408: work stays within one branch; the overlap guard still holds across branches).
- Shared stable API contracts for mobile and staff Windows Electron (D145; earlier web client revised by D146), booking audit history, API idempotency, and transactional outbox events.

M022 excludes group classes, membership billing, EMV, POS, inventory, product catalog, recurring payments, packages, and advanced reporting from the first MVP. Earlier answers mentioned classes; retain that history, but use the latest one-to-one scope. The assistant labeled class exclusion confirmed, although no separate explicit user rejection of classes was captured; record that provenance rather than inventing an approval.

## Larger platform, retained for later

Member/customer profiles and private profile photographs; membership plans, validity, entitlements, billing state, and cross-branch access; customer cards/CRM; reception POS and barcode scanning; shared products, prices, barcodes, vendors; branch-specific prices and stock; transactional inventory movements, returns, transfers, and adjustments; external EMV terminal payments, refunds, authorized recurring billing, receipt/invoice integration, reconciliation; staff management, reporting, and audit trails.

Payment design is retained even though payments are deferred. The user explicitly chose **POS control of an external EMV terminal**, not implementing a terminal EMV kernel (M015).

## Roadmap proposed in M022

1. Foundation: monorepo, development environment, migrations, authentication, organization/branch schema, access policies.
2. Booking engine: offerings, providers, schedules, availability, transactional creation/cancellation/rescheduling, audit events.
3. Earlier website customer flows/login/history/staff calendars: revised by D146; store apps cover members, Windows Electron covers all staff roles (D145).
4. Mobile: native Android (Kotlin) now and native iOS (SwiftUI) later (D253 as revised by D296; the Expo app was retired), on the same API.
5. Branch pilot: real schedules, edge cases, permission checks, notifications, operational reliability, support workflows.
6. Later: central omnichannel backend, memberships, payments, POS, catalog, inventory, CRM, reporting; subsequent chain and multi-chain rollout.

Notification delivery channels, paid integrations, and exact pilot acceptance targets were not chosen. They must not silently become implementation commitments.

## Acceptance baseline

Preserve the ten scenarios from M022: exactly one overlapping simultaneous booking succeeds; different providers may book simultaneously; a provider cannot overlap across branches; reception may read authorized cross-branch cards but cannot edit outside scope; area managers may mutate only assigned branches; customers cannot access others' private bookings; organizations cannot cross tenant boundaries; failed rescheduling leaves the original booking intact; repeated idempotent requests create no duplicates; daylight-saving transitions, exceptions, buffers, and cancellation cutoffs behave correctly.

Full test details and payment test scenarios are in `PERMISSIONS.md`, `DATABASE.md`, and `PAYMENTS_AND_COMPLIANCE.md`.


## Latest customer-channel clarification — October 11, 2026

Source: current user messages and submitted answers, recorded in history/2026-10-11-planning-session.md. These supersede the earlier booking-only assistant proposal where they differ.

- The phone app is for customers: view/set appointments, see schedules, view gym promotions/commercials, and use a QR for gym entry.
- The phone displays a QR code for the gate reader to scan. This is entry only; exit opens automatically. Supplier details will follow.
- Historical customer website and staff web workspace proposals are revised by D146 for the pilot; mobile serves all roles and Windows Electron all four staff roles (D145). Class/promotion/gate features remain broader/later scope.
- Access eligibility and gate integration now need design, but POS, payment processing, membership billing, inventory, and advanced reporting remain deferred. Identify the existing gym's source of entry rights; do not infer it from appointments.
- The precise meaning of schedule, promotion formats/publishing, login/onboarding, and the gate protocol remain open. No group-class booking requirement has been established by this clarification.
- Reliability is the priority; infrastructure budget is flexible. Claude and Codex must both maintain shared readable notes. Current work is planning with Superpowers, with one assisting subagent requested.

This earlier customer-channel block is superseded where it differs from later scope. Current design: superpowers/specs/2026-10-11-appointments-classes-notifications-design.md and FRONTEND_PLAN.md; see INFRASTRUCTURE.md for compared approaches and COLLABORATION.md for shared workflow. Stack and operational targets remain proposals pending review.

## Latest current scope and pilot login — October 11, 2026

This later user clarification supersedes the earlier same-day customer/gate/content draft and the original group-class exclusion proposal. For now, build only the appointment system for personal trainers, consultants, other services/classes, and salespeople. Gym members can freely sign up for gym classes that follow an occasionally changing weekly schedule. Phone notifications must support time-based and action-based triggers. Build the platform for Israel first throughout the process.

Current pilot: Google or email/password signup (verification/reset email), Apple after SDK setup, then one-time six-digit SMS for every user and admission by staff-pre-registered verified phone (D091–D095); magic links are dropped. International SMS delivery/cost/native fit remain current research dependencies; authoritative future membership/class eligibility remains separate.

Numerical group-class capacities, editing/cancellation behavior, pilot class eligibility, later class notification timing/channel/preferences and class staff powers remain open; pilot notification policy follows D108–D112. Hebrew default and English secondary are confirmed; class capacity display is required. QR gate entry and gym promotions are preserved for the later roadmap under the latest appointment-only scope. Automatic exit and no website gate controls remain the recorded future gate direction.

Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized. Current design: superpowers/specs/2026-10-11-appointments-classes-notifications-design.md. Supporting notes: CLASSES_AND_NOTIFICATIONS.md and AUTH_AND_PILOT.md.

## Later staff/member flows, language and named pilot — October 11, 2026

D102 supersedes staff-only creation for assigned-trainer member self-booking; other creation follows D100/D103 for specific members under appointment type/title. Company users have a calendar; members see their scheduled appointment/exercise list. Appointment types have distinct colors. Staff creation, moving and deletion notify the affected member in the app; logical cancellation with retained history is the proposed deletion behavior. Members cannot move/cancel appointments (D104).

Classes work through member self-enrollment: weekly schedule cards show class name, teacher, day/time and enrolled/total capacity. Teachers see upcoming assigned classes soonest first with full-name participant rosters and per-person WhatsApp reminder icons. WhatsApp Business API delivery is requested; prepared-message manual sending is acceptable for testing. Provider/configuration and messaging rules remain to be researched, with no integration created.

Frontend language is **Hebrew first/default, English secondary**, superseding earlier language uncertainty. The pilot is **Gold's Gym Landmark TLV, Israel, near Sarona Market**, identified by the user. The supplied Gold's Gym logo is a preserved planning asset. See [current flows, sketches and logo](STAFF_MEMBER_FLOWS.md). Branch operational details and numerical class capacities remain open. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


## Employee weekly scheduling added — October 11, 2026

The user added employee-only work scheduling to the planned app. Employees submit availability for the upcoming week until a manager-set deadline. The manager drafts and publishes the week; employees with at least one shift in that published week receive an app notification. Department views separate salespeople, trainers, consultants and other teams: employees see colleagues' schedules within their department; managers see all departments within their authorized scope. Members have no access. This later addition expands the earlier appointment-only feature list without authorizing implementation.

The user reaffirmed that trainers/consultants set appointments for members; members do not create individual appointments. **Superseded for trainer sessions by D102/D114:** members with eligible credit may self-book their assigned trainer's published open slots with that trainer's 6–36 h minimum notice; only the trainer changes that setting. Members still cannot move/cancel (D104). Employee shifts are proposed as a separate staffing schedule; no shift-based appointment restriction has been approved. See [employee scheduling design](EMPLOYEE_SCHEDULING.md) for draft/publication, privacy and notification boundaries and remaining choices. Gate entry remains later under the existing roadmap.


## Opening hours, holidays and manager broadcasts — October 11, 2026

The user added member-visible gym opening hours, Israeli holiday/other-date awareness with manager manual overrides, holiday-hours in-app broadcasts and general manager-written in-app announcements. The user's presentation idea is a popup showing current-week hours with next-week hours fading in. Existing appointments/classes outside changed hours must be flagged for staff review (explicit answer); do not automatically cancel them. See [hours and announcements draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md).

This expands the current planned scope. It does not activate the deferred advertising/promotions system, imply push/WhatsApp delivery for arbitrary broadcasts, or authorize implementation. Exact pilot hours, calendar source, popup behavior, announcement scope and new-booking restrictions remain open.


## Consolidated desktop/phone frontend plan — October 11, 2026

The user requested a review of both frontends and explicitly selected **all staff/manager workflows on Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146)** for appointments. The earlier desktop web parity for weekly rosters, hours and announcements is broader roadmap context, revised by D146 for the pilot; D145 does not extend the pilot Electron app to these features. [FRONTEND_PLAN.md](FRONTEND_PLAN.md) is the current role/channel screen map, navigation proposal and journey/state checklist. Member appointment creation remains prohibited. **Superseded for trainer sessions by D102/D114:** members with eligible credit may self-book their assigned trainer's published open slots with that trainer's 6–36 h minimum notice; only the trainer changes that setting. Members still cannot move/cancel (D104). Desktop calendars/grids and phone day/list/form layouts perform the same authorized operations. One role-aware native app is proposed; responsive mobile-browser parity and member-web hours/announcements are revised by D146. Electron delivery transport remains open. Future gate entry remains native-phone only, later scope.

The user withdrew the earlier **past days greyed out** requirement (D087). No replacement date-based styling is selected. Continue using Asia/Jerusalem dates and readable history; editing permissions remain separate from styling. D141 now resolves move/cancel after appointment start as manager-only within scope, audited.


## Latest first-pilot scope and platform boundary — October 11, 2026

The user explicitly reaffirms an **appointment-only pilot**, selecting individual appointments and notifications only, and separately excluding gate entry. Preserve previously requested classes, employee schedules, member hours/broadcasts and QR direction as later/broader requirements; do not treat them as first-pilot deliverables. Current product targets Android/iOS for every role and Windows Electron for all staff roles (D145; earlier web target revised by D146). The **future larger channels are not planned as web apps by default**; their platform/technology is deferred to a future decision.

Use [docs/pilot](pilot/README.md) as the first-pilot index and [research](pilot/RESEARCH.md)/[quality plan](pilot/QUALITY_PLAN.md) for evidence-informed recommendations. Pilot documentation stays on shared main; short-lived feature branches support authorized building (D155), not a long-lived divergent pilot branch now. Research does not approve frameworks, paid infrastructure, feature additions or implementation. The broad frontend map remains valuable but must be filtered by the pilot boundary.

## Latest authentication update — October 11, 2026

D091–D095 supersede the earlier dual-route proposal: Google or email/password signup (verification/reset email), Apple after SDK setup, then one-time six-digit SMS for every user and admission by staff-pre-registered verified phone (D091–D095); magic links are dropped. Offer optional passkey setup after successful sign-in. Known inactive members can log in with most member features restricted and a rejoin prompt. Pilot activity is managed manually; future activity comes from the authoritative membership backend. Identity, pilot admission, activity and staff permissions remain distinct.

Read [the controlling pilot authentication draft](pilot/AUTHENTICATION.md). Earlier email-only/future-only-SMS statements are superseded for this added pilot flow. D092/D097–D098 settle verified-phone linkage, manager in-person recovery and inactive access (existing records/notices, no new bookings by anyone). Safe method-linking mechanics and SMS supplier/costs remain unresolved. Current Supabase passkey support is experimental; provider/native fit is a research finding, not a selection or production approval. No authentication integration or SMS resource created.


## Latest research and common branch information

The appointment-only pilot remains individual appointments and notifications. Research future gym CRM/POS, workout management and sports-science/biomechanics separately in [research](research/README.md). The user requests weekly training layout suggestions based on desired frequency, explicitly not full programs. Their workbook is one example. Existing free assets/open-source libraries are preferred, subject to precise commercial-use licensing and Hebrew/native/web fit.

[Branch information](BRANCH_INFORMATION.md): Gold's Gym Landmark, HaArba'a St 13, Tel Aviv-Yafo; menu map preview with Google Maps/Apple Maps/Waze buttons and member contact WhatsApp +972 54-710-9495. Current number uses regular WhatsApp, not Business API. This contact action is separate from employee reminders; first-pilot placement remains open. All work remains planning.


## Pilot audit reconciliation

[End-to-end pilot audit](pilot/END_TO_END_AUDIT.md) distinguishes confirmed scope, corrected stale instructions and open decisions. Current pilot follows role-specific creation including assigned-trainer member self-booking (D100–D103) and Google/email-password signup with verified-phone admission (D091–D095), optional user passkey setup; magic links are dropped. Historical examples do not authorize implementation. Remaining field grants, linking mechanics, branch policies, notification operations and launch ownership need definition; see the updated audit. D155 separately authorizes pilot building under subsystem plans.


## Future main application — October 13, 2026

The user clarified the main application combines POS, CRM, all appointment-application capabilities and CTI telephony. The gym uses Voicenter; staff must be able to initiate calls from inside the main POS/CRM app. [MAIN_APPLICATION.md](MAIN_APPLICATION.md) separates confirmed scope from unchosen inbound/calling workflows and integration proposals. Main-app technology remains undecided; the appointment-only pilot is unchanged. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.
