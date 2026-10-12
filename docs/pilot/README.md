# Appointment-only pilot — start here

Updated October 11, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.** The latest user answer limits the first pilot to individual appointments and their notifications; gate entry is explicitly excluded too.

## Scope and platforms

Target **Android app, iOS app and web app** for the current gym product. Pilot branch: Gold's Gym Landmark TLV near Sarona Market, Israel, as identified by the user. Hebrew default/RTL, English secondary/LTR. Use the supplied logo and Asia/Jerusalem scheduling; exact operational data still needs branch input.

In the pilot:

- Both approved-email magic links and Google sign-in followed by SMS verification, with optional passkey setup after sign-in. Pilot approval and a manually managed active-member flag are separate; inactive known members can log in with restricted features and a rejoin prompt. Staff grants remain separate. See the [latest authentication plan](AUTHENTICATION.md).
- Authorized staff/provider calendar and appointment creation for a specific member, service type/title, provider and time. Staff create, move and cancel appointments on desktop web and phone app; member creation is prohibited.
- Member's own upcoming appointment list and details; readable history is proposed. No class booking or gate action in pilot navigation.
- Distinct appointment-type colors with labels and readable history. The past-day greying requirement was withdrawn (D087); no replacement styling selected.
- Member app notices for committed appointment creation/moving/cancellation, plus time-based reminders. Notification permission or delivery failure cannot hide current appointments.
- Manual WhatsApp prepared-message testing remains an allowed reminder direction; whether it is required for the first pilot acceptance remains open. Production WhatsApp Business API integration is not selected or provisioned.
- Shared authorization, tenant/branch structure, atomic provider conflict prevention, failed-reschedule preservation, audit/outbox, idempotency and current-version handling.

Outside the first pilot, but preserved as broader planned gym-product requirements: member class signup/teacher rosters, employee availability/shifts, member opening-hours UI, holiday-hours popup and manager broadcasts. QR gate entry, commercial promotions, billing/payments/POS/inventory/reporting remain later as already recorded. Reading relevant branch operating constraints does not add an opening-hours publishing feature to the pilot. Future larger channels are **not assumed to be web apps**; their platform is undecided until a future discussion.

## Organization and shared-agent workflow

Keep this scope and research in **docs/pilot/** on shared main. Keep the existing broader docs linked and preserve history; do not move or duplicate original captures. This is a documentation boundary, not a separate application/database/tenant. Use short-lived task branches when future implementation is authorized; do not create a permanent divergent pilot branch merely to group notes. A releases/tags policy can be chosen later. No Git branch or product scaffold was created for this planning organization.

Both Claude and Codex start with root AGENTS.md and docs/STATUS.md, COLLABORATION.md, DECISIONS.md and recent WORKLOG.md, then this pilot index. Future tasks must name their pilot or later-phase scope explicitly. A recommendation in research is not user approval of a feature, supplier, library or deployment.

## Reviewable artifacts

- [Future gym CRM/POS research](../research/README.md): separate later-phase comparisons, not pilot scope.

- [Calendly and Square Appointments reference notes](BENCHMARKS.md): principal comparisons requested by the user.

- [Latest authentication plan](AUTHENTICATION.md): both login options, optional passkeys, manual pilot activity and future membership checks; unresolved access and recovery policies.

- [Product-quality research](RESEARCH.md): competitor patterns, primary platform constraints, recommendations and tradeoffs.
- [Source ledger](SOURCES.md): URLs, evidence type and limitations; research access date October 11, 2026.
- [Pilot quality and validation plan](QUALITY_PLAN.md): proposed release gates, user-study scenarios and metrics.
- [Broader frontend plan](../FRONTEND_PLAN.md): future role/channel coverage; filter against this pilot scope before implementing.
- [Authentication](../AUTH_AND_PILOT.md), [architecture](../ARCHITECTURE.md), [permissions](../PERMISSIONS.md), [infrastructure options](../INFRASTRUCTURE.md).

## Proposed pilot navigation

| Role | Desktop web | Native phone app / responsive phone web |
|---|---|---|
| Member | My appointments, appointment detail, account/language | Upcoming appointments first; detail, account and notification settings |
| Staff/provider | Day/week calendar, Today, scoped member search, create/edit detail, account | Day agenda/date selector, Today, explicit Create/Move/Cancel forms, scoped member search, account |
| Manager | Authorized staff appointment tools and pilot admission/role administration if granted | Same authorized pilot workflows; no shift/hours/announcement management in this pilot |

Do not add empty Classes, Gate, Work schedule or Store tabs as future placeholders. One role-aware app versus separate app distributions is proposed, not selected. No native/web push parity is inferred; member current appointment data is shared across clients.

## Consequential rules still open

Staff admission and exact booking/edit/contact grants; actual service durations/buffers/type catalog; member cancellation or change-request rights; reminder offsets/quiet-hours/content; whether manual WhatsApp is required for pilot; exact provider availability and gym operational constraints; approved member identity linking; recovery objectives, sender/push supplier and framework/library approval. Resolve these with branch scenarios before implementation.


## End-to-end completeness review

[Pilot audit](END_TO_END_AUDIT.md) is the latest cross-document review: corrected stale self-booking/auth/scope wording, catalogued unresolved business rules and 28 journey stages. It qualifies readiness without changing the confirmed pilot. Read it before writing any implementation plan; user readiness still required.


Future main application now explicitly includes POS/CRM, all appointment-app capabilities and Voicenter CTI calling; see [MAIN_APPLICATION.md](../MAIN_APPLICATION.md). This does not add CTI/POS/CRM to this pilot.
