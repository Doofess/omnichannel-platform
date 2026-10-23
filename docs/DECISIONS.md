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
| D064 | Past-day styling | Former explicit user requirement; withdrawn by D087 | Historical: past days greyed out; no longer an active requirement |

FRONTEND_PLAN.md records proposed navigation, role-aware app strategy and responsive web behavior. These layouts are not approved final visual designs. Staff authentication, member change powers and remaining domain policies are still open. Member web hours/announcements parity is proposed, not silently confirmed by the staff/manager parity answer.


## Deep research and explicit pilot boundary — October 11, 2026

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D065 | Serious multi-angle product research | Explicit user request | Research calendars, appointment tools, member hubs and quality for Android/iOS/web; primary evidence and limitations recorded |
| D066 | Current product platforms | Explicit user requirement | Android app, iOS app and web app for current gym product; does not select final frameworks/distribution strategy |
| D067 | Larger future channel technology | Explicit user correction | Future larger channels are not assumed web apps; decide platform later |
| D068 | First pilot appointments/notifications only | Explicit user reaffirmation and submitted answer | Excludes class signup, employee scheduling and hours/broadcast UI from first pilot; retain broader requirements |
| D069 | Gate excluded from pilot | Explicit user instruction | Reaffirms deferred gate direction; no pilot QR navigation or hardware dependency |
| D070 | Pilot project organization | User asks whether a separate branch is useful; Codex recommendation | Dedicated docs/pilot on shared main, short-lived implementation branches later; no new Git branch/app scaffold created |

The research's UX, notification, quality-target and component recommendations are **proposals**, not selected suppliers/features or readiness to build. D068 controls first-pilot scope while preserving later requirements D036/D047/D052/D058/D060. D066 does not make future central omnichannel channels web applications. Source: selected messages in history/2026-10-11-planning-session.md.

## Latest authentication and reference products — October 11, 2026

| ID | Topic | Status and provenance | Effect |
|---|---|---|---|
| D071 | Google then SMS | Explicit user requirement | Add bound Google/phone verification to pilot; earlier future-only SMS deferral superseded for this path |
| D072 | Both pilot sign-in options | Explicit submitted answer: Offer both sign-in options | Retain approved-email magic link alongside Google/SMS |
| D073 | Passkey suggestion | Explicit user requirement | Optional setup after sign-in for future logins; fresh access checks still required |
| D074 | Inactive members | Explicit user requirement | Allow login, restrict most member features and prompt rejoin; exact feature matrix unresolved |
| D075 | Membership activity source | Explicit user requirement | Manual pilot status, authoritative backend later; separate from admission and identity |
| D076 | Principal benchmarks | Explicit user steering | Take notes from large similar projects, particularly Calendly and Square Appointments; do not import their full scope |

AUTHENTICATION.md documents provider-fit research and unresolved recovery/linking policies. Experimental Supabase passkeys are a current primary-source finding, not a provider decision. All work remains planning.


## Future research, assets and branch information — October 11, 2026

| ID | Topic | Status and source | Effect |
|---|---|---|---|
| D077 | Gym CRM/POS benchmarks | Explicit user request | Research VERVE Pulse, GymMaster, Mindbody/Booker, Virtuagym and others for future planning; no pilot commerce expansion |
| D078 | Workout planner/program manager | Explicit user request | Future feature research using Coach, RP and other products; outside appointment-only pilot |
| D079 | Personal workbook is one example | Explicit user clarification | Study its structure alongside wider evidence; not a universal training prescription |
| D080 | Weekly workout layout | Explicit user request | Ask desired weekly training frequency and suggest a layout, not an entire program |
| D081 | Sports science/biomechanics | Explicit user requirement | Ground training planning in evidence; distinguish measured outcomes, models and uncertain extrapolations |
| D082 | Existing free/open-source UI assets | Explicit user preference | Prefer licensed existing assets over generated items; exact library selection remains proposed |
| D083 | Branch map/menu | Explicit user request and address | Small map preview and Google Maps, Apple Maps, Waze buttons; Gold's Gym Landmark, HaArba'a St 13, Tel Aviv-Yafo; exact pin unverified |
| D084 | Member WhatsApp contact | Explicit user request and number | Branch regular WhatsApp +972 54-710-9495; user-initiated contact link, separate from staff reminders/Business API |

See research/README.md and BRANCH_INFORMATION.md. No implementation, resource purchase or integration authorized by these planning additions. Common branch-information placement in the first pilot remains open. Source: selected user messages recorded separately in history/2026-10-11-planning-session.md. Libraries, training layouts and provider evaluations are recommendations, not approved final choices.


## Pilot completeness/contradiction review — October 11, 2026

| ID | Topic | Source/status | Effect |
|---|---|---|---|
| D085 | End-to-end pilot review | Explicit user request; document audit performed | Review full pilot journey and conflicting decisions; correct stale maintained wording using existing newer requirements; missing business choices stay open |
| D086 | Domain/passkey planning clarification | Codex explanation, not a user supplier/purchase choice | WhatsApp link needs no owned domain; web/API needs public HTTPS address. Stable passkey RP/domain/native association needs design before enrollment; no custom domain purchase selected |

See pilot/END_TO_END_AUDIT.md for C01–C11 and 28-stage coverage. Staff-only creation supersedes the older customer Own permission/API identity derivation. Google/SMS is a current pilot dependency; older future-only SMS wording and cost assumptions are superseded. Member cancel/reschedule rights remain unresolved. Safe overlapping reschedule SQL sequencing still requires a transactional proof. No new role grant, numerical policy, implementation or launch approval adopted.


## Past-day styling withdrawn — October 11, 2026

| ID | Topic | Source/status | Effect |
|---|---|---|---|
| D087 | Remove mandatory past-day greying | Explicit user: “scratch my greyed out older days decision” | Supersedes D064. Remove date-based greying from active plans/acceptance; no replacement styling selected. Readable history and Asia/Jerusalem scheduling remain |

D064 records the former requirement historically, not an active instruction. Earlier worklog/history references remain unchanged.


## Main application and telephony — October 13, 2026

| ID | Topic | Source/status | Effect |
|---|---|---|---|
| D088 | Future unified main application | Explicit user clarification | POS + CRM + all appointment-app capabilities + CTI telephony; remains future main-product scope, not expansion of appointment-only pilot |
| D089 | Existing Voicenter and outbound calls | Explicit user answer | Gym uses Voicenter; staff can call from inside POS/CRM app. Provider/account/API/media capabilities unverified; exact calling mode and inbound workflows remain open |

See MAIN_APPLICATION.md. Larger main-app platform is still undecided (D067). No supplier replacement, softphone technology, recording/transcription feature, provisioning, live call or build authorized. Main-app CTI is distinct from member WhatsApp contact and staff WhatsApp reminders.


## Pilot access, identity and appointment rules — October 18, 2026

Claude session with the user resolving audit groups 1–3 (END_TO_END_AUDIT.md "Highest-priority choices"). All entries are explicit user answers unless marked otherwise.

| ID | Topic | Status and source | Effect |
|---|---|---|---|
| D090 | Pilot roles | Explicit user answers | Pilot staff roles are **trainer**, **consultant**, **receptionist** and **manager**; "provider" in older docs means a trainer or consultant |
| D091 | Self sign-up | Explicit user answer; supersedes D040 and D072's magic link | Anyone may create an account with Google, email + password (with verification and reset email), or Apple once its SDK is set up. Magic-link login is dropped from the pilot |
| D092 | Phone-based admission | Explicit user answer; refines D071 | After sign-up every user verifies a phone once by six-digit SMS. The account is admitted only if staff already registered that phone; the login links to that member record by verified phone, never by matching names or emails |
| D093 | Unlisted phone | Explicit user answer | Signed-up users whose phone is not registered see a pending screen with the branch WhatsApp link and a re-check action; the account is kept |
| D094 | Who registers phones | Explicit user answer | Any staff member may register member phone numbers. Managers revoke admission and set active/inactive status in the app; first manager is seeded directly. All changes audited |
| D095 | One member per phone | Explicit user answer, conditional | No shared phones/profile switching. Rationale: members are 16/18+, and non-Israeli numbers are supported. Requires an SMS supplier that delivers internationally; phones stored in E.164 |
| D096 | Staff login | Explicit user answer | Staff complete the SMS step on every sign-in; a registered passkey may replace it |
| D097 | Recovery | Explicit user answer | Lost phone/all credentials: manager verifies ID in person and updates the record in the app; old sessions and passkeys revoked; audited. No self-service recovery in pilot |
| D098 | Inactive members | Explicit user answer; resolves D074 matrix | Inactive members see existing appointments/history and keep receiving notices, with a rejoin prompt. No new bookings for them (by anyone) until reactivated; existing ones are not auto-cancelled |
| D099 | Appointment type catalog | Explicit user answer | Managers maintain types in the app: Hebrew/English name, color, default duration. Staff may change one appointment's duration |
| D100 | Consultant meetings | Explicit user answer | Only receptionists (and managers) book consultant meetings, into consultants' open availability |
| D101 | Packages and trainer assignment | Explicit user answer | Consultant enters the purchased workout count on the member's record; on a member's first package or single workout ever, the consultant assigns a trainer. Each trainer session uses one workout; booking stops at zero; a manager can override |
| D102 | Member self-booking of trainer sessions | Explicit user answer; **supersedes D044** for trainer sessions | Members with workouts left book their assigned trainer's open slots themselves. Only within already-published periods and at least a manager-set number of hours ahead; staff are not bound by that minimum |
| D103 | Staff booking of trainer sessions | Explicit user answer | Trainers book, move and delete their own trainees' sessions (delete needs confirmation). Consultants may also book trainer sessions for a member. Receptionists do not handle trainer sessions; managers can do everything |
| D104 | Member changes | Explicit user answer | Members cannot move or cancel appointments; the appointment detail offers "Message your trainer" via WhatsApp (trainer's number if the trainer opts in, else branch WhatsApp). Consultant meetings use branch WhatsApp |
| D105 | Workout credit on delete | Explicit user answer | Trainer's delete confirmation asks whether to return the workout, defaulting to yes; choice audited |
| D106 | Provider availability | Explicit user answer | Trainers and consultants set default availability and may adjust it per period: weekly for trainers, two-weekly for consultants. Changes to a period lock 2 days before it starts. Only open availability slots are bookable; no provider double-booking |
| D107 | After an appointment | Explicit user answer | Past appointments simply move to history; no attendance/no-show tracking in pilot. Cancelled appointments stay visible as cancelled |

Notes: Sign in with Apple is effectively required for the iOS release once Google sign-in is offered (App Store guideline 4.8) — a Claude finding, not yet re-verified against the current guideline text. Booking availability (D106) is distinct from the deferred employee shift feature (EMPLOYEE_SCHEDULING.md). Package counts are a pilot record, not billing/POS. Still open: package expiry, trainer reassignment authority beyond managers, exact minimum-notice hours, period start day.


## Pilot notifications — October 18, 2026

Claude session with the user resolving audit group 4. All entries are explicit user answers.

| ID | Topic | Status and source | Effect |
|---|---|---|---|
| D108 | Reminder offsets | Explicit user answer | Members get reminders 24 h and 2 h before an appointment; a reminder whose time has already passed at booking is skipped |
| D109 | Quiet hours | Explicit user answer | Reminders due 22:00–07:00 Asia/Jerusalem are held until 07:00; change notices caused by staff are sent immediately |
| D110 | Delivery channel | Explicit user answer | Push notifications plus an in-app notification inbox; SMS is used only for sign-in codes |
| D111 | Change and package notices | Explicit user answer | Member: notified when staff book, move or delete their appointment; notified at 1 workout left and at 0. Trainer: notified when a trainee self-books. Trainers/consultants: reminded before their period's availability lock |
| D112 | Availability publication | Explicit user answer; refines D106 | Staff may enter availability ahead of time; a period's availability **publishes automatically** at its lock (2 days before start). On publish, a trainer's assigned trainees are notified that new slots are open, and receptionists are notified when a consultant's availability publishes |
| D113 | Period start day | Explicit user answer; refines D106 | Weekly and two-weekly periods start Sunday (Asia/Jerusalem); availability locks and auto-publishes on the Friday before |
| D114 | Member minimum booking notice | Explicit user answer; refines D102 | Each trainer sets their own minimum notice for trainee self-booking, between 6 and 36 hours; only the trainer can change it |
| D115 | Package expiry | Explicit user answer; refines D101 | Consultant may set an optional expiry date per package; expired workouts cannot be booked; a manager can extend |
| D116 | Manual WhatsApp reminders | Explicit user answer; resolves the open pilot question | In pilot: trainers get a per-appointment action that opens WhatsApp with a prepared reminder to the trainee. Opening WhatsApp is not delivery; no Business API |


## Pilot release direction — October 19, 2026

Claude session with the user resolving audit groups 5–6 (partial). All entries are explicit user answers.

| ID | Topic | Status and source | Effect |
|---|---|---|---|
| D117 | SMS supplier route | Explicit user answer; based on pilot/SMS_AND_SIGNIN_RESEARCH.md | Plan around Twilio Verify via Supabase's native adapter; request Israeli quotes (019, Inforu) in parallel; the Send SMS hook remains the switch path. No account created |
| D118 | Pilot size | Explicit user answer | Whole Landmark TLV branch from day one: all staff and all members with packages |
| D119 | Distribution | Explicit user answer | Public App Store and Google Play release, plus public web app; requires store listings, privacy labels/data-safety forms and full review |
| D120 | Account ownership | Explicit user answer | Apple Developer, Google Play, Supabase, SMS supplier and domain are registered to the user's own business; the gym is a customer |

Consequences (Claude analysis, not user decisions): D118 + D119 put real member personal data in a public release from day one, so the privacy review (Israeli Privacy Protection Law and its 2024 Amendment 13), accessibility review (Israeli service-accessibility regulations / IS 5568 for the web app), store privacy disclosures, account deletion in-app (an App Store requirement for apps with sign-up), support/incident owner, backup/restore drill and onboarding plan for the whole branch become launch blockers rather than later items. A business-owned D-U-N-S number is needed for an organization Apple Developer account. These need verification against current primary sources before launch.
| D121 | Day-one data | Explicit user answer; follows D118 | Existing members, phones (E.164), remaining workouts, package expiry and assigned trainers are exported from the gym's current system into a template, imported and validated before launch; leftovers fixed by staff by hand |
| D122 | Consultant meeting changes | Explicit user answer | Receptionists, managers and the meeting's consultant may move or cancel consultant meetings, with confirmation; the member is notified (D111) |
| D123 | Member double-booking | Explicit user answer | A member may have overlapping appointments with different providers; the booker gets a warning and must confirm. Provider double-booking stays blocked (D106). Applying the same warn-and-confirm to member self-booking is a Claude assumption pending confirmation |
| D124 | Trainer reassignment | Explicit user answer | Consultants and managers can change a member's assigned trainer; future sessions with the old trainer remain until changed; both trainers are notified |
| D125 | Lock and publication time | Explicit user answer; refines D112–D113 | Availability locks and auto-publishes Friday 12:00 Asia/Jerusalem before the period's Sunday start. Consultants' two-week cycle is anchored on the pilot launch Sunday (Claude assumption pending confirmation) |
| D126 | Lock reminder time | Explicit user answer; refines D111 | Trainers and consultants are reminded Wednesday 18:00 before each lock |
| D127 | Late held reminders | Explicit user answer; refines D109 | A quiet-hours-held reminder that would arrive at or after the appointment start is dropped |
| D128 | Package expiry and booked sessions | Explicit user answer; refines D115 | Expiry only blocks new bookings; sessions already booked after the expiry date stay, and the trainer sees the package is expired |
| D129 | Booking before publication | Explicit user answer; resolves DATA_MODEL_AND_API Q09; refines D112 | Staff allowed to book (D100, D103) may book into a provider's draft availability for an upcoming period before it auto-publishes; members can self-book only after publication. Editing draft availability cannot remove time that already holds a booking |
| D130 | Member self-booking overlap | Explicit user answer; resolves Q13; replaces the D123 assumption | A member cannot self-book a time that overlaps another of their appointments; the slot is rejected with an explanation. Staff bookings keep D123's warn-and-confirm |
| D131 | Manager cancel credit | Explicit user answer; part of Q12; extends D105 | When a manager cancels a trainer session, the confirmation asks whether to return the workout credit, default yes, and the choice is audited, the same as the trainer's delete |
| D132 | Package funding order | Explicit user answer; resolves Q11 | When a member has several active packages, a booking draws credit from the one expiring soonest; packages without an expiry are used last; ties go to the oldest package and a returned credit goes back to the package it came from (both Claude assumptions pending confirmation) |
| D133 | Old trainer's access after reassignment | Explicit user answer; resolves Q05; refines D124 | After reassignment the old trainer sees only the sessions still booked with them and their own history with that member; new bookings and package details belong to the new trainer |
| D134 | First availability notice | Explicit user answer; resolves Q06 | A provider who joins mid-pilot gets no special notice; members and reception are notified at the provider's first regular Friday 12:00 publication (D112, D125) |
| D135 | Expiry day | Explicit user answer; resolves Q10; refines D115 | The expiry date is inclusive: a session starting on the expiry date (Asia/Jerusalem) can still use the package |
| D136 | Trainer hand-off | Explicit user answer; part of Q14; extends D103 | A trainer may move one of their sessions to another trainer's open published slot (for example when sick), with confirmation; the member and both trainers are notified. The member's assigned trainer does not change (that stays D124) |
| D137 | Staff administration | Explicit user answer; resolves Q04; refines D094 | Managers add staff, assign and remove roles (trainer, consultant, receptionist, manager) and deactivate staff; one person may hold several roles |
| D138 | Moving inactive or expired-funded sessions | Explicit user answer; part of Q12; refines D098, D128 | Moving an existing session is not a new booking: it is allowed for an inactive member or a session funded by a since-expired package and keeps its original credit. Cancelling it returns the credit to its original package even if expired, where it cannot be reused |
| D139 | Default availability starting point | Explicit user answer; resolves Q07 in part; refines D106 | Every provider's default availability starts as the maximum possible slots (the branch's opening hours, Claude assumption on what "maximum" means); providers trim the default and can still change any upcoming period by hand before lock. So no period publishes empty unless the provider cleared it. Consultant two-week cycle anchor on launch Sunday (D125) stays an assumption |
| D140 | Day-one import operator | Explicit user answer; resolves Q19 in part; refines D121 | Claude/the developer runs the import as one all-or-nothing batch from a template; a manager reviews the validation report and approves before go-live. No in-app import screen in the pilot; post-launch fixes are made by hand in the app |
| D141 | Past appointments | Explicit user answer; part of Q14 | Once an appointment's start time has passed it cannot be moved or cancelled by anyone except a manager, whose correction is audited |
| D142 | Cancelling an override-funded session | Explicit user answer; part of Q12; refines D101 | Cancelling a session a manager booked with zero credit reverses the override; no workout is added to any package |
| D143 | Visual direction | Explicit user answer; replaces the proposed black/yellow direction | The apps are mostly white with black and yellow accents. Yellow is never used as text on white; exact tokens remain a design proposal pending contrast checks |
| D144 | Dark mode | Explicit user answer | Dark mode swaps white and black and keeps yellow as the accent. It follows the device setting, with a manual light/dark/system switch in Account |
| D145 | Devices | Explicit user answer; refines D119 | Every role (members and all four staff roles) can do everything in the iOS/Android app. Staff in any role can also use a Windows-only Electron desktop app, a pilot-only app in its own folder of the pilot monorepo that shares the booking domain, API client and Hebrew strings |
| D146 | No public web app | Explicit user answer; revises D119 | The pilot ships no public web app; members use the store apps only. The API host stays, without a member-facing web UI |
| D147 | Consultant cycle anchor | Explicit user answer; confirms the D125 assumption | Consultants' two-week periods are anchored on the pilot launch Sunday; every consultant shares the same cycle |
| D148 | Package tie-break and returns | Explicit user answer; confirms the D132 assumptions | When packages expire on the same day (or both have no expiry), the older purchase is used first; a returned workout always goes back to the package it was taken from |
| D149 | Hebrew form of address | Explicit user answer | Hebrew copy is gendered by the user's profile: sign-up asks how the user wants to be addressed, and the UI uses masculine or feminine forms accordingly. Offering a "prefer not to say" choice that falls back to slash forms (פנה/י), and making the setting editable in Account, are Claude assumptions pending confirmation. Staff-facing text about a member uses the member's setting |
| D150 | Branch opening hours (maximum slots) | Explicit user answer; resolves the D139 assumption | "Maximum slots" means the branch's opening hours. Landmark TLV regular hours (Asia/Jerusalem): Sunday–Thursday 06:00–23:00; Friday 07:00–17:00; Saturday 08:00–13:00 and 17:00–22:00. Managers maintain these hours in the app; provider defaults start from them |
| D151 | Holiday and special-date hours | Explicit user answer; refines D150 | Hours differ on Israeli holidays and other dates. Managers set special hours or a closure per date; on those dates provider defaults shrink to the special hours. Warning staff (rather than blocking them) when they book outside the branch hours is a Claude assumption pending confirmation |
| D152 | Form-of-address fallback and editing | Explicit user answer; confirms D149 assumptions | Sign-up offers "prefer not to say" alongside masculine and feminine; that choice uses slash forms (פנה/י). Members and staff can change the setting themselves at any time in Account |
| D153 | No booking outside branch hours | Explicit user answer; replaces the D151 warn assumption | When the branch is closed nobody can train, so no role (managers included) can book, move or hand off an appointment outside the branch hours or on a closed date. To use such a time, a manager first changes that date's hours (D151) |
| D154 | Shrinking hours with existing bookings | Explicit user answer | When a manager shrinks regular or special-date hours and appointments are already booked in the removed time, the appointments stay and are flagged for the provider and managers to move or cancel. Nothing is cancelled or refunded automatically |
| D155 | Build readiness and first plan | Explicit user answer ("ready", October 19, 2026) | The user authorized building. Implementation is split into one plan per subsystem; the first covers the monorepo scaffold, the framework-independent booking domain package and the PostgreSQL schema with its invariants, tested locally. API, mobile, desktop, notifications and import follow as separate plans |
| D156 | Code location | Explicit user answer | Code lives in this repository (`apps/`, `packages/`, `supabase/` beside `docs/`), following the ARCHITECTURE.md layout |
| D157 | Atomic booking writes | Explicit user answer; settles the ARCHITECTURE/INFRASTRUCTURE transaction-mechanism question | Multi-step writes (book, move, cancel with credit return) run the TypeScript domain rules inside one server-managed Drizzle transaction in the API; PostgreSQL constraints (provider overlap exclusion, ledger checks, branch-hours containment) are the final guard. Postgres functions are not the primary mechanism |
| D158 | Pilot hosting | Explicit user answer after the October 19, 2026 AWS comparison | Staging and the production pilot run on Supabase (PostgreSQL/Auth) and Vercel (API host) in Frankfurt (`eu-central-1`/`fra1`): Supabase Pro + Vercel Pro for production with seven-day PITR, a Supabase Free project plus Vercel preview for staging. AWS il-central-1 (plain RDS PostgreSQL, not Aurora) is the fallback if Israeli counsel requires in-country data residency. Nothing is provisioned or purchased by this decision |
| D159 | Local database | Explicit user answer | Local development and automated database tests use the Supabase CLI local stack (Docker), so roles, Auth schema and migrations match production. No cloud resources are used for local tests |
| D160 | Staff SMS cost | Explicit user answer; keeps D096 | D096 stays: staff complete SMS at every sign-in unless a registered passkey replaces it. Staff are prompted to register a passkey at their first sign-in so SMS becomes the fallback and its cost falls (about $0.22–0.26 per Israeli SMS, October 2026 list prices) |
| D161 | Default package expiry | Explicit user answer; refines D115 | A package entered by a consultant is prefilled to expire one year after the entry date (Asia/Jerusalem, same calendar date next year; 29 February becomes 28 February), inclusive per D135. The consultant can change the date or clear it to save a package with no expiry (D115 stays optional; D132 still uses no-expiry packages last). Imported rows keep the expiry in the import template; a row with no date stays without expiry. A manager can still extend (D115) |
| D162 | Plan 2 scope | Explicit user answer, October 19, 2026 | The second implementation plan covers API core and auth/actor context only: `apps/api` on Vercel, Drizzle connection as `app_api`, verified actor context, per-actor RLS predicates (§3.1), idempotency/operations, error mapping, sign-in, SMS step and phone admission. Booking endpoints (member and staff) follow in later plans |
| D163 | API framework | Explicit user answer | The API uses Hono, tested with plain `Request` objects, deployed to Vercel Node functions in `fra1` |
| D164 | Authentication split | Explicit user answer; keeps D091–D096 | Supabase Auth provides Google, Apple and email sessions; the API verifies the Supabase JWT and itself runs the SMS step (code sent and checked by Supabase Auth, D165), phone admission, staff step-up and passkey registration. Browser/mobile clients never hold a database credential |
| D165 | SMS challenge ownership | Explicit user answer, 2026-10-19; refines D164, keeps D091–D096 and D160 | Supabase Auth phone verification with the Twilio Verify provider (D117) generates, sends and checks the one-time code. The API requests the send, checks the result, and owns challenge state, attempt and rate limits, phone admission and the staff step-up flag. The API never generates or stores codes |
| D166 | Plan 3 scope | Explicit user answer, 2026-10-19 | The third implementation plan covers the booking core of DATA_MODEL_AND_API §5.4: appointment types, provider picker, availability, book/move/cancel/duration, lists, calendar, detail and WhatsApp contact links. Members/packages administration, provider setup, catalog/staff administration and notifications follow in later plans; tests seed packages directly |
| D167 | Staff step-up phone | Explicit user answer; refines D096/D137, closes LAUNCH_READINESS O10 decision | A manager records each staff member's phone when adding staff (D137). Staff step-up works only when the account's verified phone equals that recorded staff phone; staff phones are never self-chosen for step-up |
| D168 | Duration edits | Explicit user answer; resolves the Q14 duration grant | The appointment's own provider (trainer or consultant) and scoped managers may change its duration, with the same overlap, branch-hours and availability checks as a move; after the start time only a manager (D141) |
| D169 | Slot start grid | Explicit user answer; partly resolves Q08 | Offered start times fall on a 30-minute grid (:00 and :30, Asia/Jerusalem local time) inside effective availability |
| D170 | Staff start times | Explicit user answer, 2026-10-19; extends D169 | The 30-minute start grid applies to every actor: staff bookings, moves and duration-shifted starts are rejected off the grid |
| D171 | Retained sessions | Explicit user answer; confirms §4.2 step 2 for D133 | A trainer who is no longer assigned keeps read access to sessions still with them but cannot move, change the duration of or cancel them |
| D172 | Push content privacy | Explicit user answer, 2026-10-20; partly resolves Q15 | Locked screens show the time without names (Android public version); once unlocked the notification shows full details: names, times and the workouts-left count. iPhone pushes carry the full text and rely on the system's default 'show previews when unlocked' setting |
| D173 | Notification language | Explicit user answer, 2026-10-20; partly resolves Q15 | Push and inbox text follow each recipient's app language (Hebrew default, English secondary, D049) and their Hebrew form of address (D149) |
| D174 | Quiet hours and the inbox | Explicit user answer, 2026-10-20; partly resolves Q15; refines D109 | A reminder held by quiet hours enters the inbox and is pushed together at 07:00; nothing appears earlier |
| D175 | Repeated credit alerts | Explicit user answer, 2026-10-20; partly resolves Q15; refines D111 | Every booking that brings usable workouts to 1 or to 0 notifies the member, at most once per booking, even if the count went back up in between |
| D176 | Push service | Explicit user answer, 2026-10-20 | Phone push goes through the Expo Push service for iPhone and Android; no Firebase project |
| D177 | Desktop notifications | Explicit user answer, 2026-10-20; resolves the open desktop delivery transport | While the Windows Electron app is running, new inbox items also appear as Windows notifications; nothing is delivered to a closed desktop app (phone push still applies) |
| D178 | Staff reminders | Explicit user answer, 2026-10-20; extends D108 | Trainers and consultants also receive the 24 h and 2 h reminders for their own sessions, with the same quiet-hours hold (D109) and late-hold drop (D127) |
| D179 | Android lock screen | Explicit user answer, 2026-10-20; amends D172 | Android, like iPhone, hides notification content on the locked screen and shows the full details after unlock; no native module for a time-only public version |
| D180 | One phone, one account | Explicit user answer, 2026-10-20; settles the plan 4 X6 tradeoff | A phone's push registration serves one account at a time. Another account signing in on that phone gets `DEVICE_BINDING_CONFLICT` until the first account signs out there (sign-out revokes the device) or is deleted; nobody can take over another account's push token. Clients revoke the device on sign-out |
| D181 | Sign-up code only to registered numbers | Explicit user answer, 2026-10-20; refines D092/D093 against SMS-pumping fraud | The phone step sends a code only to a number staff already registered for a member or recorded for staff. The response is the same for every number ("if the gym registered this number, a code is on its way"), so it never reveals who is a member. An unregistered number gets no SMS; the screen offers the branch WhatsApp link and a resend once staff have registered it |
| D182 | SMS countries | Explicit user answer, 2026-10-20; refines D095/D117 | At launch Twilio sends to Israel, the United States and the EU member states. Other countries are switched on in Twilio when a manager asks for a member who needs one |
| D183 | Consultant availability cadence | Explicit user answer, 2026-10-20; replaces the two-week cycle in D106, D125 and D147 | Consultants, like trainers, set availability one week (Sunday to Saturday) at a time, but two weeks ahead: a consultant week locks and auto-publishes on the Friday 12:00 nine days before it starts, and the lock reminder is the Wednesday 18:00 before that lock. Members therefore see about two weeks of consultant times. There is no cycle anchor and no launch-date dependency; `consultant_anchor_sunday` and launch blocker O17 are retired once this is built |
| D184 | Worker hosting for the pilot | Explicit user answer, 2026-10-20; narrows O16 | For the pilot the worker runs as an always-on service on the user's own Linux machine at home, with outbound connections only. Cloud hosting is revisited after the pilot |
| D185 | Manager edits to provider availability | Explicit user answer, 2026-10-20; settles the schedule part of Q04 that D137 left open | A branch manager may edit any provider's default week and unlocked draft weeks in the managed branch, with a required reason recorded in the audit log. Nobody, managers included, edits a week after its Friday 12:00 lock. The provider is not notified; they see the change next time they open the screen. Trainer notice hours and WhatsApp contact stay the trainer's own (D114, D104) |
| D186 | Who creates availability weeks | Explicit user answer, 2026-10-20 | Only the worker creates draft weeks, 28 days ahead (plan 5). Providers and managers edit those drafts and cannot create weeks further out, so the `POST availability-periods` route is dropped |
| D187 | Availability window steps | Explicit user answer, 2026-10-20; complements D169 | Availability windows (default and per week) start and end on 15-minute steps (:00, :15, :30, :45 local time), so a window can end at e.g. 07:15. Offered booking starts stay on the 30-minute grid (D169) |
| D188 | Standing appointments | Explicit user answer, 2026-10-21; adds a recurrence the API notes in DATA_MODEL_AND_API §5 excluded | A trainer may give one of their own current trainees standing weekly times (for example Monday 19:00 and Thursday 17:00), each a trainer session on the 30-minute grid (D169) with a fixed duration. A branch manager may set, change or stop them on the trainer's behalf with a required reason recorded in the audit log, as in D185. Each time must sit inside the trainer's default week when it is saved. A series runs until it is stopped and stops by itself when the trainee is no longer assigned to that trainer (D124) |
| D189 | When standing occurrences are booked | Explicit user answer, 2026-10-21; refines D188 | The worker books each occurrence as an ordinary trainer session when it creates that week's draft (D186), about 28 days ahead, so the time is taken before members can see the week. Saving a series also books it into the weeks that already exist from its start date, drafts and published weeks alike. A credit is used when the occurrence is booked, as for any trainer booking (D101), and the trainee gets the usual booking notice |
| D190 | Standing occurrences that cannot be booked | Explicit user answer, 2026-10-21; applies D153 and D154 to D189 | An occurrence that cannot be booked is skipped and the trainer is notified by push and inbox, whatever the reason: a closure or holiday, the trainer's week not covering the time, no credit or an expired package, the trainee already booked then, or the time already taken. The series continues with later weeks, and the trainer resolves the skipped week by hand through availability and booking. When closed or shortened hours are saved after an occurrence was booked, the booking stays and is flagged (D154), and its trainer is notified the same way. The trainee hears nothing about a skip |
| D191 | Changing or stopping standing times | Explicit user answer, 2026-10-21; refines D188 | Changing or stopping a series affects weeks not yet booked. For occurrences already booked in future weeks, whoever saves the change chooses to keep them (the default) or cancel them with their credits returned (D148) |
| D192 | Staging environment setup | Explicit user answers, 2026-10-21; departs from D158 for staging only | Staging is Supabase Free project `gymbro-staging` in Frankfurt (a first project created in Tokyo was deleted) and the API on Vercel **Hobby for now**, in a separate Vercel project whose production URL is public, rather than a protected preview. Upgrade to Vercel Pro before real members use it (Hobby is non-commercial). Production stays as D158 and is not created. Details in INFRASTRUCTURE.md |
| D193 | First client plan scope | Explicit user answer, 2026-10-22 | Plan 9 builds the Expo iOS/Android app foundation: shell (Hebrew RTL default, English LTR, light/dark/system, role-aware tabs), the shared screens S-01 to S-08 (sign-in, phone code, pending admission, staff SMS step-up, form of address, Account, inbox) and the shared API client and strings. Role screens (member booking, trainer, consultant, receptionist, manager) follow in later plans; the Electron desktop app has its own plan |
| D194 | Mobile UI layer | Explicit user answer, 2026-10-22; settles the FRONTEND_PLAN component-stack question for the phone app | An in-house component set on React Native primitives with the D143/D144 tokens, and Expo Router for navigation. React Native Paper and Tamagui are not used. The components may later run inside Electron through react-native-web if the desktop plan chooses to share screens |
| D195 | Shared API contract | Explicit user answer, 2026-10-22 | Request and response Zod schemas move to `packages/api-contract`; the API validates requests with them and its tests parse responses with them, and a typed fetch client in `packages/api-client` uses the same schemas, so a contract change fails the typecheck or tests on both sides. OpenAPI 3.1 may be generated from it later |
| D196 | Mobile development device | Explicit user answer, 2026-10-22 | Development runs on an Android emulator on the Windows PC with a local development build (Android Studio, no Expo/EAS account, no cloud). iPhone checks wait for a Mac or for an authorized EAS account |
| D197 | SMS route through the API | Explicit user answer, 2026-10-22; revises D165 and the D117 adapter route, keeps D091–D096, D160, D167, D181, D182 | The API calls Twilio Verify directly: Twilio Verify generates, sends and checks every code, and the API never generates or stores one. Supabase Auth sends no SMS: its phone provider and phone MFA stay off, so a signed-in user cannot trigger a send or a phone change outside the API. The account's verified phone is recorded by the API from an approved check of a challenge tied to that account and session; `auth.users.phone` is not used. Closes the plan 9 findings (direct `PUT /user` sends bypassing D181; `phone_change` verification not bound to the caller). Another supplier later is another implementation of the same provider port; the Send SMS hook path no longer applies |

| D198 | SMS check cap and timeout | Explicit user answers, 2026-10-23 ("Cap failed checks per number", "Ask for a new code"); builds on D181, D197 | Phone attach allows at most 10 failed code checks per phone number in a rolling 24 hours, summed over every account and session (`MAX_FAILED_CHECKS_PER_DAY`, a pilot placeholder under Q02/Q17). A registered and an unregistered number count and answer alike (D181). A challenge that ended `verified` is not counted, so a user who mistypes and then enters the right code is not charged. Past the cap a check answers `RATE_LIMITED` with `Retry-After` (the time until enough old checks age out, rounded up to a whole hour so it does not reveal another account's exact challenge time), and a new phone-attach send for that number is refused the same way, so no useless paid codes go out; it is a rate limit, not a verdict, so the same key can run after the wait and the challenge stays open. Staff step-up is not capped: it goes to a recorded staff phone and needs the staff account's own session, so counting it would let anyone lock a staff member out of sign-in by guessing against that number. Accepted cost: anyone can pause phone attach for a number for up to 24 hours by guessing against it. A check whose outcome is unknown (`SMS_UNAVAILABLE`, a timeout) is pinned to its idempotency key and ends the challenge, because the provider may have approved the code; the user requests a new code (one extra send) and nothing is bound from the old one |
| D199 | Secrets in 1Password | Explicit user instruction, 2026-10-23 ("use 1password cli to manage all passwords, keys, secrets and etc there so we never lose anything") | Every password, API key, token and other secret for this project lives in 1Password, Projects vault, in items named `GymBro - <service>` or `GymBro <env> - <what>`, and is written there in the same step it is created (`op item create`/`op item edit`, or generated by `op`). 1Password is the source of truth; Vercel, Supabase and GitHub hold copies. Local runs read secrets through committed `op://` reference files with `op run --env-file=...`, never plaintext `.env` copies. Secrets only the user holds (for example Twilio credentials) are filled in by the user in the 1Password app into an item the agent created with empty fields. Agents read field labels, never print values in chat, logs or Git |
| D200 | Verification code channel | Explicit user answers, 2026-10-23, after [phone verification options research](pilot/PHONE_VERIFICATION_OPTIONS.md) ("whatsapp only"; "Yes, codes only"); revises D092-D095 and D197 channel; keeps D110, D116 | One-time six-digit verification codes go by WhatsApp only, as a Meta WhatsApp Cloud API authentication template sent from a dedicated business number that is not registered on WhatsApp elsewhere (the user will obtain one). The API generates and checks the code itself (Meta does not check codes); challenge rows, attempt limits, idempotency, D181 neutrality and the D198 per-number cap stay. No SMS supplier is used; Twilio Verify (D117, D197) is no longer the planned channel. The Cloud API is used for codes only: reminders and notices stay push plus inbox (D110), and trainer WhatsApp reminders stay manual (D116). Indicative cost about $0.0053 per delivered Israeli code (Meta rate card effective 2026-10-01, to recheck before launch). Meta business account, number, display name and template approval belong to the user's business (D121); no account has been created |
| D201 | Members without WhatsApp | Explicit user answer, 2026-10-23 ("Desk approval"); refines D092-D095 | A member whose number cannot receive a WhatsApp code (no WhatsApp on the number, a blocked or kosher line) stays on the pending screen until a receptionist or manager confirms the person in person and approves the account in the staff app, binding the staff-registered phone. The approval is audited with the approving staff member. The approval flow, its screens and permissions are to be designed in the implementing plan |
| D202 | Staff verification frequency | Explicit user answer, 2026-10-23 ("staff can also log in using email but need to verify with whatsapp code just like members"; "Once, like members"); revises D096 and D160 | Staff sign in with Google, Apple or email and password like members and verify their phone once by WhatsApp code (D200); there is no code at every staff sign-in. Passkeys stay optional. Accepted cost: after that first verification a staff account, with its access to member data, is protected only by its Google, Apple or email sign-in |
| D205 | Couples workouts | Explicit user answers, 2026-10-23 ("couple workouts. same like personal, you buy packages of them, 1 members profile is linked to another, 1 workout consumes a couples workout count for them both"; "consultants and managers only"; "the count is seperated from the personal workouts"; "the price per is different"; First pilot; "Staff or either partner"; "One partner at a time"; "One trainer for the couple"; unlink: "keep them, unusable until they are linked to someone again"); extends D099-D104, D124 | First-pilot scope. A consultant or manager links two members of the branch as a couple; a member has at most one partner at a time. The couple has one assigned trainer, set and reassigned by consultants and managers as in D124. Couples workouts are counted separately from personal workouts, so a member can hold both at once. The couple buys a couples package together; each partner's couples count is credited, and the per-workout price differs from personal workouts (recorded with the package; the pilot processes no payments). One couples session uses one couples workout from each partner. Staff book couples sessions under the same role rules as personal sessions, and either partner may self-book with the couple's trainer as in D102; both partners are notified. A consultant or manager may remove the link only when no future couples session is booked; each member keeps their remaining couples workouts, unusable until that member is linked to a partner again. Claude inference, to confirm: because counts follow each member, relinked partners can hold different counts, so a booking needs a valid (unexpired, D135) couples workout from both partners and both partners active (D206); overlap, move, hand-off and cancellation rules apply to both partners (cancellation returns each partner's workout to its own package, D148). To be designed in its own subsystem plan; the import template needs couples counts, partner links and the couple's trainer |
| D206 | Membership status and expiry | Explicit user answer, 2026-10-23 ("one's membership to the gym isn't active ... this member cannot use them while he doesn't have an active membership. that is something the staff should be able to set on a members profile. memberships have experation date which is inserted manually by the staff"); refines D098 | A member is active while their gym membership is active. Staff record the membership's expiry date manually on the member's profile. Without an active membership the member cannot book or be booked for personal or couples workouts, even with workouts remaining; existing appointments stay and history and notices continue (D098). The gym's membership plans and prices are reference information in [BRANCH_INFORMATION.md](BRANCH_INFORMATION.md#membership-plans--user-supplied-october-23-2026); the app does not sell, bill or cancel memberships. Open: which staff roles set the expiry date (D098 named managers); whether the date is inclusive like package expiry (D135, proposed yes); whether a manual inactive switch remains beside the date (for example a frozen membership); the import template needs the expiry date |
| D207 | Trainer and consultant profile cards | Explicit user request, 2026-10-23 ("nice looking profile cards for the trainers and consultants that all users can look at": profile pic, background pic, full name, personal bio, professional certificates "displayed in med size cubes with the file already previewed, which users can expand and view ina bigger window", phone number, "a link to a conversation with them on whatsapp", social media links "if they choose to share them ( ofc with nice ui/ux, vendor logos and accent )"); user answers: first pilot in its own plan; self-edit, live, manager can hide; own verified phone, opt-in; signed-in users of the branch | First-pilot scope, built in its own subsystem plan after plan 13 and couples workouts (D205). Every trainer and consultant has a profile card that admitted members (inactive ones too) and staff of the same branch can open in the iOS/Android and Windows apps. The card shows a profile photo, a background photo, full name, a personal bio, professional certificates as medium tiles with the file already previewed that open in a larger viewer, and links to the social media profiles the staff member chooses to share, each shown with the platform's logo. Trainers and consultants edit their own card and changes show at once; managers can edit or hide any card, photo or certificate in their branch. The card shows the staff member's verified phone and a WhatsApp chat link only when that staff member switches it on; it is off by default. Photos and certificates live in protected, branch-scoped object storage served through short-lived access. Claude proposals for the plan, not user-confirmed: certificate files are PDF, JPEG or PNG with a size cap; supported links are Instagram, Facebook, TikTok, YouTube, LinkedIn, X, Threads and a personal website, validated per platform; vendor logos follow each vendor's brand guidelines; card colours follow D143 (yellow never text on white). No public web profile pages (D146) |
| D208 | Branch information page | Explicit user request, 2026-10-23 ("some place in the app for members and non members ( this would be accsiable from the login screen before you even logged in and also after you logged in ) to view information about the branch": a manager-set background picture "of the entrance of the gym for example", location, reception phone, customer service phone, "maybe some more smaller square pictures of the place which the manager can set", buttons for Google Maps, Waze and Apple Maps, "a contact us button for a whatsapp conversation with the main phone number"); user answers: first pilot, in one plan with D207; show opening hours from the booking hours; team list for signed-in users only; no prices; extends the branch information research in BRANCH_INFORMATION.md | First-pilot scope, built in the same subsystem plan as D207 profile cards. The phone apps open a branch information page from the login screen without signing in and from the app after sign-in; the Windows staff app shows the same page after sign-in. Managers set a background photo (for example the entrance), a small gallery of square photos, the address with a staff-verified map location, the reception phone, the customer service phone and the WhatsApp contact number (the "main phone number"; today the branch WhatsApp in BRANCH_INFORMATION.md). The page shows them with Google Maps, Waze and Apple Maps buttons, tap-to-call numbers and a "contact us" WhatsApp chat button; nothing is sent automatically. It shows this week's effective opening hours, including special dates, from the hours managers maintain (D150/D151), which brings the member hours display into the first pilot; announcements stay later. After sign-in the page lists the branch's trainers and consultants and opens their D207 cards; before sign-in there is no team list. No membership plans or prices. Everything shown before sign-in is public, so the unauthenticated read returns only these branch fields and public photos. Claude proposals for the plan, not user-confirmed: a gallery cap (about eight photos, manager-ordered); with one pilot branch the page opens directly and a branch picker waits for more branches; edits to public contact details and the map location are audited |

**Implementation notes (not new rules):**

- D200, implemented in plan 12 (branch `feat/whatsapp-verification`): the API generates the code, keeps a keyed digest (`sms_challenges.code_digest`) and sends it through the Meta Cloud API; `VERIFY_MODE` is `whatsapp`, `dev`, `disabled` or `fake`. Nothing has been created at Meta or sent; see [pilot/WHATSAPP_SETUP.md](pilot/WHATSAPP_SETUP.md).
- D201, implemented in plan 12 (branch `feat/whatsapp-verification`): `desk_verification_requests` table and the `/auth/desk-verification` and `/branches/{branchId}/desk-verifications` endpoints, with a staff approval screen; errors `DESK_REQUEST_CLOSED` and `PHONE_NOT_REGISTERED`.
- D202, implemented in plan 12 (branch `feat/whatsapp-verification`): `/auth/staff-challenges`, `STAFF_STEP_UP_REQUIRED` and `staff_step_up_required` were removed; the D167 check of the verified phone against the recorded staff phone remains.
