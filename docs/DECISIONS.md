# Decisions and unresolved choices

This ledger distinguishes explicit user statements from assistant proposals and assistant-labeled confirmations. Message references link through `history/INDEX.md`. Newer scope supersedes earlier scope without deleting the transcript.

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D001 | Market and rollout | Explicit user M013: Israel, one branch → one chain → different chains | Prepare tenant/branch structure from the outset |
| D002 | Cross-branch customer sharing | Explicit user M013 | Reception cross-branch read; editing limited by branch/managed area |
| D003 | External EMV terminal | Explicit user M015 | POS controls terminal; no custom EMV kernel is requested |
| D004 | Booking first, phone + web | Explicit user M019 | Begin a booking channel that later joins the central platform |
| D005 | Personal trainers and other services | Explicit user M021 | One-to-one appointment domain is the latest proposed implementation |
| D006 | Preserve detailed history and downloadable handoff | Explicit user M013, M027, M029 and current request | Preserve wording and design evolution, no account export required |
| D007 | Group classes excluded initially | M022 assistant-labeled confirmed; no separate explicit rejection captured | M020 class mention is superseded by the latest narrow MVP; clarify if scope changes |
| D008 | No per-branch server / no initial Kubernetes | Assistant direction M012, M016, M022; M022 calls it confirmed direction | Shared managed infrastructure; no branch-count threshold mandates Kubernetes |
| D009 | Modular monolith | Assistant proposal M012/M022 | Stable modules; defer independent services until justified |
| D010 | Proposed stack | Assistant M022 | Expo, Next.js routes, Supabase Postgres/Auth, Drizzle, Zod, OpenAPI 3.1, Vitest, pnpm, Vercel |
| D011 | NestJS/Prisma evolution | Earlier assistant M012: NestJS and Prisma or Drizzle; later M020/M022: Next.js API initially, Drizzle | Do not scaffold two backends merely to satisfy old alternatives |
| D012 | Organization tenant, branches as scope | User sharing/rollout requirement with assistant model M012–M022 | Organization-wide customers and services; tenant consistency and branch authorization |
| D013 | Reservation exclusion constraint | Assistant proposal M022 | Transactional final protection against overlapping provider bookings across branches |
| D014 | Versioned shared API/domain separation | Assistant proposal M020/M022 | Reuse mobile/web contracts when central backend changes |
| D015 | No raw card data | Assistant design principle M014/M016/M018, carried forward | Terminal/provider handles sensitive card interaction; tokens for permitted recurring billing |
| D016 | Payment adapter/orchestrator | Assistant proposal M014/M016 | Provider independence, auditing, retries, reconciliation |
| D017 | Booking-only initial implementation | User M019 with assistant scoped MVP M020/M022 | Defer POS/payments/memberships/inventory/catalog/packages/advanced reporting |
| D018 | One monorepo, neutral working name | Assistant recommendation M024 | `omnichannel-platform`; final brand and actual repository creation not confirmed |
| D019 | 15-minute interval, 30-day window, 2-hour notice, 24-hour cancellation | Assistant proposed widget defaults M022 | Configurable proposals; never interpret preselected options as user approval |
| D020 | Development/staging/production separation | Assistant recommendation M024 | Separate environments before real customer operation |
| D021 | Foundation before UI | Assistant roadmap and Task 001 M022 | Verify database/authorization/booking engine before web/mobile pilot |

## Still unresolved

- Meaning of the early 500–1,000-user estimate; concurrency, expected booking volume, availability objectives, production budget, and traffic profile.
- Final product brand, repository existence/name, stack approval, runtime versions, deployment region, production tier, backups, recovery and data retention.
- Real branch/service catalog, providers, duration/buffers, calendar policy, exception kinds, overnight hours, holidays, ambiguous/nonexistent DST times, and travel time between branches.
- Automatic provider assignment creation contract; appointment lifecycle beyond confirmed/cancelled examples; completion/no-show flow; allowed overrides and price behavior on reschedule.
- Exact customer edit-scope predicate, sensitive-field grants, customer self-edit fields, trainer access, role administration, and prompt revocation strategy.
- Customer onboarding/login method, anonymous browsing boundaries, duplicate customer identity handling, notifications and delivery channels.
- List schemas/pagination, idempotency namespace/retention/concurrency, version semantics, transaction implementation, error body schema, and outbox delivery behavior.
- Selected Israeli acquirer/provider, merchant configuration and existing terminal model; cloud API versus local connector. A preselected “existing terminals” widget is not a submitted user answer.
- Provider sandbox/SDK, lookup when a transaction reference is missing, refund/cancel semantics, partial refunds, tokenization from terminal charges, recurring billing consent and cancellation terms.
- Invoicing provider, actual accounting obligations, PCI scope, acquirer integration approvals, privacy obligations/security classification, and contracts.
- Offline operation and synchronization, later class/capacity model, membership entitlements, inventory costing and cross-branch transfers.

## Historical changes retained

Early conversation explored single-business cost and competing databases. M011 expanded to omnichannel operations; M013 fixed the staged rollout and permission example; M015 chose external-terminal control; M019 narrowed immediate delivery to appointment mobile/web; M021 selected personal trainers and other services; M022 supplied the detailed booking design; M024 recommended one monorepo and a temporary name. M025–M029 focused on preserving the history. The current handoff request supersedes the old suggestion to wait for an account export.

Legal statements and prices are archived, not recertified. Update this file when a real decision changes; retain old reasoning and point to the superseding decision.


## Current-session decisions — October 11, 2026

Source for explicit requirements: history/2026-10-11-planning-session.md. Older rows retain their original provenance; superseding rows below define the current scope.

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D022 | Claude + Codex shared readable notes | Explicit current user instruction | Shared root AGENTS.md, Claude entry point, decisions, status, ownership, and append-only work log; no automatic chat sync |
| D023 | GitHub repository | User requested creation; private Doofess/omnichannel-platform actually created | Resolves repository-existence question in D018; technical working name remains provisional, final brand undecided |
| D024 | Infrastructure priority | Explicit submitted answer: reliability first; budget flexible | Prefer operational recovery and monitoring over cheapest free tier; no purchases approved by this priority alone |
| D025 | Customer channels | Explicit current user clarification | Phone and website support appointment/schedule viewing and booking plus gym promotions; phone also provides QR entry |
| D026 | QR direction | Explicit submitted answer | Phone displays QR, gate reader scans it; supplier details to follow |
| D027 | Entry only, automatic exit | Explicit current user instruction | No app exit command or website gate flow; no requested occupancy or anti-passback feature |
| D028 | Planning phase | Explicit user invocation of Superpowers and request for planning | Written draft review before implementation; no product code or cloud provisioning in this session |
| D029 | One assisting subagent | Explicit user instruction; one read-only reviewer dispatched | Planning assistance only; not authority to contact Claude or delegate additional agents |
| D030 | Updated pilot scope | D025–D027 supersede booking-only part of D017 | Add entry-access integration and gym content; retain payment/POS/membership billing/inventory deferral. Entry eligibility must come from an identified source |
| D031 | Managed infrastructure baseline | Codex/subagent recommendation; NOT human-approved | Next.js + Expo + paid Supabase, one region pair, separate staging, modular backend; compare container and multi-AZ alternatives in INFRASTRUCTURE.md |
| D032 | PITR and measured recovery | Codex/subagent recommendation; NOT human-approved | Production Small compute + seven-day PITR, object recovery, monitoring, restore drill; about $160 base monthly plus unselected costs |

### Remaining choices after these clarifications

The remote repository exists, QR direction and entry-only scope are resolved, and reliability priority is explicit. Still resolve: gate supplier/model/protocol and permitted integration; existing entry-eligibility source and cross-branch rights; outage fallback and acceptable revocation delay; exact schedule content; gym-promotion publishing/format; customer login/account linking; pilot booking policies and sensitive-field grants; languages/RTL; stack/region; recovery and availability targets; account/incident ownership; actual traffic profile; paid SMTP/monitoring/media recovery suppliers and costs.

The new entry-access module is not approval to implement the deferred billing or payment systems. The user has not approved D031 or D032 merely by prioritizing reliability. Current sketches and targets are a reviewable draft, not implemented functionality.

## Later same-session clarifications — current scope

Later explicit user messages supersede earlier rows without erasing their provenance. See history/2026-10-11-planning-session.md.

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D033 | Appointment system only for now | Explicit later user instruction; supersedes immediate gate/content part of D030 | Current product is individual appointments, gym class signup, and phone notifications; retain QR/promotions as later requirements |
| D034 | Timed and action-based phone notifications | Explicit user instruction | Design reminders and committed booking/class events; timings/channels/preferences still open |
| D035 | Trainers, consultants, salespeople, other services | Explicit user instruction | Bookable provider category is separate from staff role/capabilities |
| D036 | Member gym classes, changing weekly schedule | Explicit user clarification; supersedes D007 class exclusion | Model series, dated sessions, enrollment, and membership eligibility; capacity and change/cancellation policy unconfirmed |
| D037 | Israel first throughout | Explicit reiterated user instruction; reaffirms D001 | Asia/Jerusalem, Israel-local operating context and ILS; Hebrew/RTL proposed, language list unconfirmed |
| D038 | Future gym-member SMS login | Explicit user instruction | Six-digit OTP only for member-linked phones; future Israeli SMS cost/integration research |
| D039 | Pilot manual EMAIL approval | Explicit later user correction to manual-user pilot scope | Approved emails for appointment-only pilot; not a pilot phone allowlist and not automatic gym membership |
| D040 | Email MAGIC LINK pilot login | Explicit submitted answer | Select magic-link sign-in for manually approved pilot emails; provider/SMTP/account controls remain planning |
| D041 | No building until user feels ready | Explicit user instruction | Remain in planning; no application scaffold/code/cloud resources/integrations until user explicitly changes phase |
| D042 | Avoid repeated permission requests | Explicit user workflow preference | Proceed with authorized repository/docs work; missing business questions and enforced platform boundaries remain distinct |

The current draft is superpowers/specs/2026-10-11-appointments-classes-notifications-design.md; the earlier customer-channels draft is marked superseded. D031/D032 infrastructure recommendations remain unapproved. The $160 core estimate excludes delivery/monitoring/domain costs; SMS is future work, not a current pilot login dependency. Pilot email delivery still needs a production-capable sender if/when built.

## Latest experience and pilot decisions — October 11, 2026

Explicit sources: later user messages and submitted staff-only answer recorded in history/2026-10-11-planning-session.md. Proposed technical interpretations are labeled separately in STAFF_MEMBER_FLOWS.md.

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D043 | Company calendar, member appointment lists | Explicit user requirement | Company users use calendar; members view scheduled appointments/exercises as a list |
| D044 | Staff-created individual appointments only | Explicit submitted answer; supersedes customer self-booking proposals | Staff choose specific member and title/type; member class self-enrollment remains |
| D045 | Appointment-type colors | Explicit user requirement | Distinct color per type; label/legend and accessible presentation are design recommendations |
| D046 | Appointment action notifications | Explicit user requirement | Successful create/move/delete notifies member; retaining cancelled history/outbox is proposed technical interpretation |
| D047 | Weekly class cards and teacher roster | Explicit user requirement | Class/teacher/time and enrolled/capacity; teacher upcoming classes soonest first, names and individual WhatsApp actions |
| D048 | WhatsApp reminder modes | Explicit user requirement | Business API direction, prepared-message manual testing allowed; provider/account/rules/prices unselected, no sending/integration |
| D049 | Hebrew default, English secondary | Explicit user requirement; supersedes language uncertainty in D037 | Hebrew RTL first across frontend; English secondary LTR |
| D050 | Named pilot branch | Explicit user statement | Gold's Gym Landmark TLV, Israel, near Sarona Market; exact operational details unverified/unsupplied |
| D051 | Supplied Gold's Gym logo | Explicit user attachment and use request | Preserve original asset and reference in planning; black/yellow visual direction is proposed |

Current open choices are refined in STAFF_MEMBER_FLOWS.md. Numerical capacities, member cancellation/change rights and staff grants remain open; existence of capacity display, frontend language priority and individual-appointment creator are now resolved. Historical unresolved lists above retain their historical context.


## Employee scheduling addition — October 11, 2026

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D052 | Employee weekly scheduling | Explicit user addition; expands D033 current feature scope | Employee-only availability submission, manager weekly roster creation/publishing; members excluded |
| D053 | Availability deadline | Explicit user requirement | Scheduling manager sets the upcoming-week submission cutoff; late/reopen/override policy open |
| D054 | Publish notifications | Explicit user requirement | Notify each employee with at least one shift in the published week; later edit/removal notices unresolved |
| D055 | Department schedule visibility | Explicit user requirement | Sales see sales schedules, trainers see trainers, consultants see consultants; managers see all departments within authorized scope |
| D056 | Appointment creator reaffirmed | Explicit answer to shift/bookability question | Trainers/consultants set appointments; members do not create appointments. No explicit selection of a shift constraint; separate schedules remain a proposal |

Interpretation: user “sub branch” means internal department/team, not another tenant/physical branch. Draft privacy, revision/idempotency/outbox publication and scoped manager authority are design recommendations in EMPLOYEE_SCHEDULING.md, not additional user-selected business policies.


## Member hours and manager announcements — October 11, 2026

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D057 | Israeli holidays and special dates | Explicit user requirement | Consider calendar context; actual gym opening policy and verified date source still needed |
| D058 | Manager-editable member opening hours | Explicit user requirement | Managers manually change hours; members see them in app; regular plus dated-override model is proposed |
| D059 | Weekly hours popup/fade | Explicit user design idea, interaction details open | Show current week and fade in next week; exact frequency/navigation/animation not finalized |
| D060 | Manager in-app broadcasts | Explicit user requirement | Holiday-hours notices and manually written topics; audience/lifecycle and push parity unchosen |
| D061 | Hours-change booking/class conflicts | Explicit submitted answer | Flag affected appointments/classes for staff review; no automatic cancellation policy chosen |

Source: selected user messages in history/2026-10-11-planning-session.md. OPENING_HOURS_AND_ANNOUNCEMENTS.md distinguishes requirements from proposed precedence, publication/permissions and accessible popup behavior. These additions expand current scope without changing planning-only readiness or automatically activating deferred commercial promotions.


## Frontend planning consolidation — October 11, 2026

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D062 | Desktop and phone frontend review | Explicit user request | Consolidate role/channel navigation, complete journeys, responsive layouts and permission/state coverage |
| D063 | Full staff/manager workflow parity | Explicit submitted answer: Yes—all workflows on both | Appointment creation, shift creation/publish and hours/announcement edits available on desktop web and native phone app; supersedes web-only sketches |
| D064 | Past-day styling | Explicit user requirement | Past days greyed out; branch-local day comparison/readable history and separate permission handling are design interpretations |

FRONTEND_PLAN.md records proposed navigation, role-aware app strategy and responsive web behavior. These layouts are not approved final visual designs. Staff authentication, member change powers and remaining domain policies are still open. Member web hours/announcements parity is proposed, not silently confirmed by the staff/manager parity answer.
