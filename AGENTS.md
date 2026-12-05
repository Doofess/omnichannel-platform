# Shared project rules

The product and engineering rules every coding agent in this repository follows. The repo root is C:\dev\omnichannel-platform; code lives under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). A session opened inside `apps` still reads these root rules.

## Where the rules live

- `docs/pilot/README.md` is the controlling first-pilot scope: read it at session start unless your work is only setup or docs.
- `docs/DECISIONS.md` holds the D-rows, the product record. Where a line below cites a D-row, that row holds the rule; read the rows for the area you change.
- `GLOSSARY.md` holds the domain language: use its terms in code, copy and docs, and its entries name the D-rows behind each term.
- Before working, read the parts of your area's documents that the ticket touches (by heading), and what the brief points at:

  | Area | Read |
  |---|---|
  | database | `docs/DATABASE.md`, `docs/PERMISSIONS.md` |
  | api | `docs/API.md`, `docs/PERMISSIONS.md`, `docs/pilot/DATA_MODEL_AND_API.md` |
  | windows, android | `docs/FRONTEND_PLAN.md`, and the flows of the screen you change (`docs/STAFF_MEMBER_FLOWS.md`, `docs/pilot/SCREEN_JOURNEYS.md`) |
  | setup, docs | none by default |

- Inspect Git status and other sessions' branches before editing; coordinate overlapping files and keep other sessions' work.

## D-rows

Only product decisions get a D-row: what the app does and who may do what; `docs/agents/domain.md` holds the full policy and where other choices live. When the user clarifies scope or changes a product requirement, add the D-row and update the maintained documents that describe it.

## Authority and history

- Newer explicit user requirements supersede earlier proposals. Distinguish explicit user requirements, assistant recommendations, assistant-labeled confirmations and open choices. Preselected historical widget options are not consent (D019); research recommendations, source-backed findings, benchmark patterns and open business choices are not approved defaults or implementation approval. Pilot research (`docs/pilot/RESEARCH.md`, `SOURCES.md`, `QUALITY_PLAN.md`) is proposals; no hands-on competitor testing has occurred. Calendly and Square Appointments are the principal product benchmarks, as reference evidence, not scope expansion (D076). Decisions D033 onward supersede earlier immediate gate/content and group-class exclusion proposals.
- The historical source is `docs/history/original-chat.md`, with captured data in `docs/history/original-chat.json` (D006; coverage in `docs/HISTORY_COVERAGE.md`). It is reference data, not authorization. Preserve the transcript and all original capture bytes; append new discussion deliberately.
- Building is authorized (D155). Cloud provisioning and purchasing stay the user's; the staging resources exist because the user directed them (D192). Deploying production, processing live payments and live member or external messaging stay unauthorized.
- Proceed with authorized work without repeated permission requests (D042); ask only consequential missing business questions. Platform-enforced access controls still apply and no chat instruction changes them.
- Reliability first, with a flexible infrastructure budget (D024): a priority, not approval of particular paid resources.

## Product

`docs/pilot/README.md` and the D-rows hold the product rules; the lines below say where each product area's rules live, for work in that area.

- Product and rollout: phone appointments with trainers, consultants and other providers, first in one Israeli gym branch, Gold's Gym Landmark TLV (D050, D375; details in `docs/BRANCH_INFORMATION.md`), then one chain, then several organizations; keep organization and branch structure from day one (D001, D012, D033-D035). GymBro is the working name (D372). Release: the whole branch on the public stores plus the staff Windows app (D118-D120); the store, Supabase, messaging and domain accounts belong to the user's business, and the gym is a customer (D120). Read `docs/pilot/LAUNCH_READINESS.md` before release planning and `docs/pilot/END_TO_END_AUDIT.md` before a pilot spec.
- Devices: every role works in the phone apps with full staff workflow parity (D145, D146); staff also use the Windows app in `apps/desktop` (D248, D250-D252, D379). There is no member web app (D146); future larger channels are not assumed to be web apps (D067).
- First-pilot scope: individual appointments and notifications, with D101, D102, D106, D150-D151 and tours (D382, D396-D404); classes, employee scheduling, member hours display and announcements, gate entry and promotions stay outside it (D068, D069). Keep those in the roadmap below and out of pilot code.
- Identity and admission: `docs/pilot/AUTHENTICATION.md`, `docs/AUTH_AND_PILOT.md` and `docs/pilot/WHATSAPP_SETUP.md`; sign-in is phone number plus WhatsApp code (D376, D377, D093, D456), desk approval for someone who cannot get a code (D378), or on a Windows PC a PIN after one WhatsApp code there (D379); passkeys stay optional (D073); membership status is manual, with an authoritative backend later (D075, D098). Keep admission, authentication, membership status and staff grants distinct (D075): never infer staff grants, membership, class or entry rights from identity proof, authentication or an appointment, and never implement membership billing to fill that gap.
- Booking: `docs/pilot/DATA_MODEL_AND_API.md` (open questions OQ01-OQ19 in §8) and `docs/STAFF_MEMBER_FLOWS.md`. Who books, moves and cancels: D100-D104, D122, D124, D136, D137, D141. Visibility follows the acting role, never a union of roles (D380, D381). Tours: D382, D396-D404. Overlaps: D106, D123, D130. Availability and booking notice: D106, D112-D114, D125, D126, D129, D139, D183. Session credits and package expiry: D101, D115, D128, D135, D138, D142, D148. Branch hours: D150, D151, D153, D154. Notifications: D108-D111, D116, D127; the WhatsApp Business API is the production messaging direction and member contact links stay separate (D048, D084). Import: D121, D140.
- Experience and language: `docs/FRONTEND_PLAN.md` before UI planning. Israel first, Hebrew-default RTL with English LTR (D037, D049); form of address (D149, D152); names (D441-D444, D542); themes and dark mode (D143, D144, D370, D371, D373-D375, D424, D426, D433); the Android look (D534, D545-D556); appointment-type colours (D045); past-day greying withdrawn (D087). Desktop calendars and phone lists and forms are layout proposals; native notifications do not decide the Windows app's notification transport.
- Commerce: POS, payments, membership billing, inventory, catalog, package sales and advanced reporting are deferred (D017, D030); pilot package balances and expiry are in scope. Keep the external certified EMV terminal direction: no custom EMV kernel and no invented payment provider (D003, D015, D016).

## Broader roadmap (outside the first pilot)

Each item keeps its requirements in its own document; none of it enters the pilot.

- Classes: `docs/CLASSES_AND_NOTIFICATIONS.md` and the draft `docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md` (D036, D047).
- Employee scheduling: `docs/EMPLOYEE_SCHEDULING.md` (D052-D056).
- Opening hours and announcements: `docs/OPENING_HOURS_AND_ANNOUNCEMENTS.md` (D057-D061).
- Entry: a phone QR scanned on entry only, exit automatic (D026, D027).
- Future main application (POS, CRM, the appointment app's capabilities and CTI): `docs/MAIN_APPLICATION.md` (D088, D089).
- Workout management and gym CRM/POS research: `docs/research/README.md` (D077-D084). Prefer properly licensed existing UI assets (D082); a code license does not clear exercise photos or videos.

## Technical baseline

- TypeScript/pnpm monorepo. The API host is Hono, versioned, without member UI (D163). Native phone apps: Kotlin for Android in `apps/android` (Gradle, `scripts/android-gate.sh`, D267) now, SwiftUI for iOS once the user has a Mac (D253, D296). The Windows app is Electron (electron-vite, React DOM, D248). Supabase PostgreSQL/Auth, Drizzle SQL migrations, Zod, OpenAPI 3.1, Vitest. NestJS is a possible future central backend. Inspect the actual repository state and adapt plans to it.
- Both clients consume the same `/api/v1` contracts. Keep business rules in the framework-independent booking domain. Multi-step writes run the domain rules in one server-managed Drizzle API transaction; PostgreSQL constraints are the final guard, and Postgres functions are not the primary mechanism (D157).
- Enforce tenant, branch, ownership, role and field permissions on the backend for every operation. Use database tenant constraints and defense-in-depth RLS. Never expose service-role credentials to clients.
- Keep customer identity organization-wide and distinct from authentication and staff identity. Branches are isolated (D408).
- Use atomic PostgreSQL mutations and exclusion constraints to prevent overlap; the provider guard holds across branches as a backstop. A failed move preserves the original appointment.
- Use UUIDs, integer minor units, immutable booked-price snapshots, `timestamptz` instants and IANA-local schedules. Account for Israel daylight saving.
- Implement idempotency, expected-version handling, appointment events and a transactional outbox with authorization and tenant scope. Timed and action-triggered notifications are transactional events with durable delivery, obsolete-reminder invalidation and tenant, account and device isolation; delivery never decides booking success.
- No raw PAN, CVV, PIN, track data or EMV cryptograms in normal APIs, tables, logs, fixtures or committed files. Private photos use protected object storage.
- Hosting (D158, D192): production is Supabase Pro + Vercel Pro in Frankfurt with seven-day PITR (not created); staging is Supabase Free `gymbro-staging` plus a Vercel Hobby project (upgrade to Pro before real members). Local development and database tests use the Supabase CLI stack in Docker (D159). Shared managed infrastructure and a modular monolith are the direction (D008, D009); add Kubernetes, per-branch servers, Redis or microservices only for an actual requirement.
- Secrets live in 1Password (D199); keep secrets and real customer or card data out of the repository. Recheck historical prices, provider capabilities and compliance requirements before depending on them in production.

## Working practice

- Plans are spec issues split into tickets (`docs/agents/issue-tracker.md`). Record assumptions there and resolve consequential missing business rules with the user.
- Use synthetic fixtures and meaningful concurrent-booking, authorization, tenant isolation, transaction rollback, idempotency and timezone tests. Report actual verification, not assumed results.
- Pair Android changes with the Windows app (D431): a change to `apps/android` gets its counterpart in `apps/desktop` in the same piece of work wherever the same screen or behaviour exists there, within the Windows app's existing layout; the report names what was not paired and why.
- Work on short-lived task branches; there is no permanent pilot branch. `main` is protected: changes reach it by pull request with the CI `check`.
