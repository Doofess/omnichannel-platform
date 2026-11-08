# Architecture

> Current first pilot: individual appointments and notifications on Android/iOS plus staff-only Windows Electron (D145; web target revised by D146), role-specific creation including assigned-trainer member self-booking (D100–D103), Google/email-password signup with verified staff-pre-registered-phone admission (D091–D095; magic links dropped), optional passkeys and manual membership activity. Read [pilot scope](pilot/README.md), [authentication](pilot/AUTHENTICATION.md), and [audit](pilot/END_TO_END_AUDIT.md). Classes/shifts/hours/broadcast UI/gates/CRM/workout management are broader or future scope. D145 selects Windows Electron for pilot staff; D157–D159 select the transaction mechanism, hosting and local stack; auth/runtime fit still needs validation.

Source: M012, M014, M016, M018, M020, M022, M024. All stack choices below remain assistant recommendations unless `DECISIONS.md` identifies an explicit user requirement.

## Current booking stack

| Layer | Current baseline (M022 proposals, D145/D157–D159 decisions) |
|---|---|
| Repository | TypeScript monorepo, pnpm workspaces |
| Mobile | Native Android (Kotlin, Jetpack Compose); native iOS (SwiftUI) later; the Expo app was retired (D296) |
| Desktop staff client (D145) | Windows-only Electron, pilot-only `apps/desktop`; trainer, consultant, receptionist and manager workflows |
| Initial shared HTTP API | Next.js Route Handlers, `/api/v1` |
| Database and auth | Selected Supabase PostgreSQL/Auth, Frankfurt eu-central-1; production Pro with seven-day PITR, staging Free (D158) |
| Data access | Drizzle ORM and SQL migrations; server-managed API transactions run domain rules (D157) |
| Validation | Zod |
| API specification | OpenAPI 3.1 |
| API hosting | Selected Vercel Frankfurt fra1; production Pro, staging preview (D158); no member web UI (D146) |
| Private images | Supabase Storage; S3 was an earlier alternative |
| Local database/tests | Supabase CLI local stack in Docker for development and automated database tests; no cloud resources (D159) |
| Tests | Vitest, API/database integration tests, end-to-end flows |
| Later central API | NestJS or another Node.js backend if justified |

The mobile and Electron clients share the booking domain, API client and Hebrew strings (D145), and consume the same HTTP API. The historical public web client is revised by D146; the API host remains without a member UI. The database is not an unofficial mobile API. The first version still needs a backend to safely authorize and commit bookings.

```text
omnichannel-platform/
  apps/
    api-host/            # proposed Next.js API host; member web UI revised by D146
    android/             # native Android app (Kotlin), every role; native iOS (SwiftUI) comes later (D296)
    android/             # native Kotlin Android app (plan 26, D253, D267): Gradle project, no package.json; scripts/android-gate.sh
    desktop/             # pilot-only Windows Electron, all four staff roles
    api/                 # the Hono /api/v1 API and push worker (D195); a NestJS backend stays a future option
  packages/
    booking-domain/      # framework-independent business rules
    api-contract/        # shared Zod request/response schemas (D195): responses forward-compatible with open enums, requests strict; used by apps/api routes and packages/api-client
    api-client/          # typed fetch client over api-contract, shared mobile/Electron
    strings/             # he/en message catalogs (Hebrew default, English secondary); used by the desktop app, and generated into the native Android app
    client-core/         # framework-free client logic shared by mobile and Electron
    shared-types/
  supabase/
    migrations/
    tests/
  tests/
    integration/
    e2e/
  docs/
    history/
  AGENTS.md
```

Code lives in this repository beside docs/ (D156). Building follows one plan per subsystem, starting with the monorepo scaffold, booking-domain package and PostgreSQL schema/invariants tested locally (D155); API, mobile, desktop, notifications and import follow separately. Cloud provisioning/purchasing remain unauthorized.

The earlier layout used `shared`, `booking-sdk`, and `ui`; the later booking specification refined those into the packages above. Preserve domain boundaries rather than treating both layouts as required duplicate packages.

## Tenant and module boundaries

Organization = chain/tenant. Branch = location represented as data, not a physical server. Customers and services can be organization-wide; offerings, schedules, stock, terminal assignments, and permissions carry branch scope. Customer home branch, staff home/assigned branch, and manager branch assignments are distinct concepts.

Start with a modular monolith and shared managed cloud infrastructure. No dedicated server per branch or Kubernetes is needed for the first release. Future modules are booking, memberships, catalog/vendors/pricing, inventory/POS, payments, CRM/identity, and reporting. Extract services only for actual load, separate teams/deployment needs, or security boundaries.

Earlier M012 recommendations used NestJS immediately and Prisma or Drizzle. M020/M022 narrowed the appointment MVP to Next.js API routes and Drizzle, with NestJS a later option. This is an evolution of the assistant proposal, not two simultaneous backend requirements.

## Transaction boundary

Appointment mutation, resource reservation mutation, appointment event, idempotency result, and outbox record must commit together. Database exclusion constraints provide final overlap protection. Shared domain logic has no React or framework dependency. Multi-step writes (book, move, cancel with credit return) run TypeScript domain rules inside one server-managed Drizzle transaction in the API (D157). PostgreSQL constraints, including provider-overlap exclusion, ledger checks and branch-hours containment, are the final guard. Postgres functions are not the primary mechanism. Prove rollback, concurrent writes and tenant authorization locally using the Supabase CLI Docker stack (D159).

Use UUIDs, integer minor units for money, `timestamptz` for actual instants, and each branch's IANA timezone for recurring local schedules and display. Initially that timezone is `Asia/Jerusalem`. An appointment's booked price is a snapshot.

## Growth, infrastructure, and environments

M012 discussed managed workers, queues, caching, monitoring, autoscaling, and potentially ECS/Fargate, Cloud Run, or Azure Container Apps. Branch-count bands were illustrative, not scaling thresholds. Load depends on concurrency, transaction rates, queries, integrations, and uptime. Avoid unnecessary multi-provider complexity. Split development, staging, and production before real customers; those environments are not separate product repositories.

Private object storage with authorized access or short-lived signed URLs was proposed for photos. Monitor actual usage and maintain backup/recovery procedures; D158 selects Supabase/Vercel Frankfurt and production Pro plans with seven-day PITR; exact SLOs, other retention and disaster-recovery procedures still need validation.

## Offline and payments

Offline check-ins/POS could require a local database and synchronization, not necessarily a dedicated branch server. Offline operation was raised as a conditional future exception and never chosen as an MVP requirement. LAN/USB EMV terminals may need a lightweight connector on the reception computer; cloud-connected terminals may use provider APIs. Neither architecture permits assuming offline card authorization.

Future payments use centralized orchestration behind a provider adapter. Terminal/acquirer handles card reading, PIN, cryptography, and EMV processing. See `PAYMENTS_AND_COMPLIANCE.md` and the historical interface in `API.md`.


## Earlier customer-channel extension — superseded scope

The earlier customer scope (now superseded for the pilot) extended the booking-only proposal: both customer channels show schedules, appointments, and gym promotions; mobile displays a QR for gate entry only, while exit opens automatically. Keep a separate access-eligibility adapter and gate-vendor adapter, plus a small gym-content module. Gate supplier and existing entry-rights source are unresolved; do not invent hardware endpoints or equate a booking with membership eligibility. Membership billing and POS remain deferred.

The current customer/staff screen sketches, logical gate flow, failure cases, and review questions are in superpowers/specs/2026-10-11-customer-channels-design.md. INFRASTRUCTURE.md compares managed hosting, a separate integration API/worker, and a multi-AZ database approach. All new technical choices and recovery targets are proposals. Current user priority is reliability first with a flexible budget; no paid cloud resources have been provisioned.

Both Claude and Codex follow root AGENTS.md and COLLABORATION.md. Keep one shared decision ledger and append-only WORKLOG.md. The private remote is https://github.com/Doofess/omnichannel-platform; the historical transcript remains unchanged.

## Broader appointment/class/notification planning — classes outside first pilot

Current scope is the appointment system, member class signup from editable weekly schedules, and time/action phone notifications. QR entry and promotions move to the later roadmap. Israel-first is explicit. Extend the old one-to-one reservation/schema/API proposal to dated class sessions and enrollment deliberately; a group instructor is reserved once, not once per member. Share conflicts across individual appointments/classes, enforce capacity if configured, and keep membership eligibility separate from authentication and billing.

Pilot auth follows D376–D379: sign-in is the phone number plus a one-time six-digit WhatsApp code (or desk approval) only; plan R removed the email, password and provider sign-in and closed Supabase Auth sign-up, so only the API's admin minter yields a session. Admission still needs a verified staff-pre-registered phone (D092–D095), with optional passkeys and manually maintained activity; pilot/AUTHENTICATION.md supersedes earlier email-only/future-only-SMS wording. Real gym membership linking remains a later source integration, but pilot WhatsApp delivery/provider/cost fit needs current planning. Do not claim a selected provider/hook can enforce these rules without validation. See AUTH_AND_PILOT.md and CLASSES_AND_NOTIFICATIONS.md. The current written draft is superpowers/specs/2026-10-11-appointments-classes-notifications-design.md. Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized.

## Employee scheduling planning addition

Add a staff-only scheduling domain to the proposed modular backend: department affiliations, dated-week availability/deadlines, manager drafts, shifts and published revisions. Reuse account/staff scope, tenant/branch boundaries and the transactional outbox; publication notices target distinct employees with at least one shift in the published week. Working shifts represent coverage, not exclusive provider reservations. Appointment/class resource reservations remain separate; no new service or infrastructure provider is required by this design. Contracts/schema names remain conceptual; no migration or integration was created. See [employee scheduling](EMPLOYEE_SCHEDULING.md).


## Opening hours and in-app announcements — planned addition

Keep regular branch-hours templates, published dated exceptions, calendar annotations and manager-authored announcement content distinct. Resolve member current/next-week hours from one authoritative published schedule. Versioned hours publication and change events reuse the existing audit/outbox direction; changing hours identifies affected bookings/classes for staff review without silently modifying them. Staff shifts remain separate. For pilot appointments, D153 blocks create/move/hand-off outside effective branch hours for every role, including managers; a manager first changes that date's hours. D154 retains affected existing appointments and flags them for providers/managers to move or cancel without automatic cancellation/refund. Current hours also cap locked/published availability and explicit replacements. Calendar source, exact schemas, future class rules and publication/announcement lifecycle remain unchosen. See [current draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md); no integration or provider has been created/selected.


## Future unified main-app and telephony direction — October 13, 2026

[Main-app scope](MAIN_APPLICATION.md): POS, CRM, all appointment-app capabilities and CTI; existing gym provider Voicenter; calling from within POS/CRM confirmed. Reuse authoritative customer/appointment contracts and scoped staff identity is the proposed direction. Telephony adapter/media/client design and actual provider API/account capabilities need research. No WebRTC/SIP/softphone/desktop framework selected. Future main-app platform remains undecided; no pilot CTI module or infrastructure created.
