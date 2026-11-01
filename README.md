# Omnichannel platform

Private project repository: [Doofess/omnichannel-platform](https://github.com/Doofess/omnichannel-platform). Working name; public brand is undecided.

We are planning an Israel-first gym product for Android/iOS for every role and Windows Electron for all staff roles (D145; earlier web target revised by D146). **The first pilot is individual appointments and notifications only**: members self-book their assigned trainer with workout credit in published open slots (D101–D102); receptionists/managers book consultant meetings (D100), and authorized staff handle trainer sessions (D103). Provider availability is in scope (D106/D112–D113): Sunday periods lock and auto-publish Friday 12:00 Asia/Jerusalem (D125). Only each trainer changes their own 6–36 h self-booking notice (D114); optional package expiry is consultant-set and manager-extendable (D115). Account signup uses Google or email/password, Apple later, then verified-phone admission (D091–D095); magic links are dropped. Start with [the pilot scope and research](docs/pilot/README.md). Classes, employee scheduling, member-facing hours UI and manager broadcasts remain broader planned features outside the first pilot. D150/D151 manager regular/special-hours maintenance supports pilot booking; D149 collects Hebrew form of address at signup; D152 confirms prefer-not-to-say/slash fallback and self-service Account editing. QR entry and commercial promotions remain later; the pilot has no gate feature. Larger future channels are not assumed to be web apps; their platform is undecided.

Current phase: **building authorized** (D155). Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized. There is no application implementation or cloud deployment. Reliability is the priority and the infrastructure budget is flexible; pilot hosting is selected (D158); purchases still need separate authorization.

## Start here — humans, Claude, and Codex

1. Read root [AGENTS.md](AGENTS.md). Claude's [CLAUDE.md](CLAUDE.md) points to the same instructions.
2. Read [current status](docs/STATUS.md), [shared workflow](docs/COLLABORATION.md), [decisions](docs/DECISIONS.md), and [latest handoffs](docs/WORKLOG.md).
3. Review the [appointment/class/notification design draft and screen sketches](docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md) and [infrastructure options](docs/INFRASTRUCTURE.md).
4. Consult the existing [project](docs/PROJECT.md), [architecture](docs/ARCHITECTURE.md), [database](docs/DATABASE.md), [API](docs/API.md), and [permissions](docs/PERMISSIONS.md) documents for detailed booking context.

Use the repository root `C:\dev\omnichannel-platform` for shared project work. `apps/android` (native Android, Kotlin), `apps/desktop` (pilot-only Windows Electron) and the API-host folder are implementation locations; the native iOS app (SwiftUI) comes later, once a Mac is available. The Expo phone app in `apps/mobile` was retired and deleted (D296). The earlier `apps/web` customer/staff UI plan is revised by D146; Next.js may host the API without a member UI. Git does not track empty directories; their existence locally is not an application scaffold.

Both agents leave decisions, open questions, task ownership, and verification in ordinary Markdown. Neither agent automatically reads the other's chats; the repository is the shared record. Do not independently fork the requirements into agent-specific documents.

## Proposed direction

One TypeScript/pnpm monorepo, Next.js customer/staff web and initial versioned API, native Android (Kotlin) and later native iOS (SwiftUI) phone apps, a Windows Electron staff app (D296), Supabase PostgreSQL/Auth, Drizzle, and a framework-independent booking domain. Separate individual appointments, dated class sessions/enrollments, eligibility, and notification delivery. Review docs/CLASSES_AND_NOTIFICATIONS.md and docs/AUTH_AND_PILOT.md. Pilot phone admission and international SMS delivery/costs are current planning dependencies (D092–D095). Future membership activity uses the authoritative backend. Identity proof does not grant staff/class/entry rights.

Membership billing, POS, payments/EMV integration, inventory, and advanced reporting remain later work. The existing [first foundation task](docs/CODEX_TASK_001.md) is historical proposal text; D155 authorizes the first local foundation plan instead.

## Preserved discussion and verification

The original **Appointment App Cost Estimate** discussion was captured on October 11, 2026: 29 chronological messages, 15 user and 14 completed assistant answers. Exact selected rendered text is in [original-chat.md](docs/history/original-chat.md); captured HTML, links, hashes, and variants are in `docs/history/original-chat.json` and the browser-capture JSON files. [History coverage](docs/HISTORY_COVERAGE.md) records limits and provenance. The [current planning-session messages](docs/history/2026-10-11-planning-session.md) are recorded separately.

The historical source is preserved without rewriting wording. Earlier suggestions do not override later explicit requirements. Historical prices and legal statements are archived context; [INFRASTRUCTURE.md](docs/INFRASTRUCTURE.md) contains the separately checked selected pilot infrastructure (D158).

`docs/VERIFICATION.md` records the original handoff verification, including the old downloadable ZIP. That ZIP claim is historical, not a current build artifact. `docs/history/initial-handoff/FILE_MANIFEST.json` preserves the original package manifest; original copies of maintained documents changed during repository setup are stored beside it. Root `FILE_MANIFEST.json` is the current documentation inventory and excludes itself, Git metadata, and local bootstrap files. Current checks and publication results are recorded in `docs/WORKLOG.md`.


## Current pilot presentation

Gold's Gym Landmark TLV near Sarona Market, Israel, is the user-named first branch. Hebrew is the default frontend language; English is secondary. Members self-book assigned-trainer sessions under D101–D102; staff booking powers follow D100/D103. Members cannot move/cancel (D104). Workout counts are pilot records, without billing/POS. [Staff/member flows, calendar/class sketches and the supplied logo](docs/STAFF_MEMBER_FLOWS.md) captures the latest requirements for both Claude and Codex. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


The planned scope also includes [employee-only availability and weekly work schedules](docs/EMPLOYEE_SCHEDULING.md), with manager publishing, department views and app notifications. This remains documentation-only planning.


Members will also see [gym opening hours and manager announcements](docs/OPENING_HOURS_AND_ANNOUNCEMENTS.md), with Israeli holiday/date context and manual hours overrides. Hours changes flag existing appointment/class conflicts for staff review. The weekly popup/fade remains a design concept.


Review the [current desktop and phone frontend plan](docs/FRONTEND_PLAN.md) for role/channel coverage, navigation, screen states and responsive sketches. D145 confirms every authorized workflow on iOS/Android and Windows Electron for all four staff roles; earlier web/app parity is revised by D146. The earlier greyed-out past-day requirement was withdrawn (D087). Earlier web-only sketches are superseded.


## Latest shared planning references

- [Pilot authentication: signup, verified-phone admission and optional passkeys](docs/pilot/AUTHENTICATION.md)
- [Calendly and Square Appointments benchmark notes](docs/pilot/BENCHMARKS.md)
- [Future gym platforms, workout science and existing UI assets](docs/research/README.md)
- [Branch map and member WhatsApp contact](docs/BRANCH_INFORMATION.md)

D090–D128 supersede earlier magic-link and staff-only trainer-session instructions. Workout counts/trainer assignment and provider availability support pilot appointments; full workout management/CRM remain later. Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot. All artifacts are planning documentation.


[End-to-end pilot audit and remaining decisions](docs/pilot/END_TO_END_AUDIT.md): current cross-document consistency/readiness review, with stale instructions corrected and open business rules preserved.


Future [main application: POS, CRM, appointment capabilities and Voicenter CTI](docs/MAIN_APPLICATION.md). User-confirmed future scope; main-app platform and exact call integration remain open. D155 authorizes the appointment-only pilot.

## Latest pilot release and operating rules — D117–D128

D117–D121: plan around Twilio Verify through Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Whole Landmark TLV branch from day one: all staff and all members with packages. Public App Store and Google Play release, plus staff-only Windows Electron (D145); the earlier public web release is revised by D146. Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Import the existing member/phone (E.164)/remaining-workout/package-expiry/trainer-assignment spreadsheet from the gym's current system into a template, validate before launch and let staff fix leftovers manually. No account, import, purchase or release has occurred.

D122–D128: receptionists, managers and the meeting's consultant may move/cancel consultant meetings with confirmation and member notification. Different-provider member overlaps require a warning and booker confirmation; provider overlaps remain blocked. D130 replaces the D123 member assumption: member self-booking overlap is rejected with an explanation; staff retain warn-and-confirm. Consultants and managers may reassign trainers; future sessions with the old trainer remain until changed, and both trainers are notified. Availability locks/auto-publishes Friday 12:00 Asia/Jerusalem before Sunday start; providers are reminded Wednesday 18:00. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Drop quiet-hours-held reminders arriving at/after appointment start. Expiry blocks new bookings only; already-booked sessions after expiry remain and trainers see the expired-package state. Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138).

See the [release and operations checklist](docs/pilot/LAUNCH_READINESS.md) for open blockers; no launch approval or compliance certification is implied.

## D129–D140 planning authority

For pilot booking, credits, availability, staff administration and import, read [pilot rules](docs/pilot/README.md) and [model/API questions](docs/pilot/DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D183 replaces D147's consultant anchor with weekly-ahead periods; D148 confirms older-purchase tie-break and refund-to-source; D150/D151 confirm branch hours as maximum slots and manager-maintained dated exceptions. D152 confirms slash fallback and self-service Account editing; D153 blocks appointments outside effective branch hours for every role; D154 retains and flags existing out-of-hours bookings for providers/managers without automatic cancellation/refund. Remaining gaps are listed there. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


D143–D146 control the pilot experience: mostly white with black/yellow accents; yellow is never text on white. Dark mode swaps white and black, retains yellow and follows the device, with Account light/dark/system selection. Every role completes all authorized work on iOS/Android; trainers, consultants, receptionists and managers also use Windows-only Electron, pilot-only in its own monorepo folder (such as apps/desktop), sharing booking domain, API client and Hebrew strings. Earlier public/member web promises are revised by D146: store apps only for members, API host retained without member UI. Future main-app technology remains undecided. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

Latest technical decisions: server-managed Drizzle API transactions run domain rules; PostgreSQL constraints are the final guard, with Postgres functions not the primary mechanism (D157). Pilot hosting is selected: Supabase + Vercel Frankfurt, production Pro with seven-day PITR, staging Supabase Free + Vercel preview (D158). Local development/database tests use Supabase CLI in Docker, without cloud resources (D159). Prompt staff to register an optional passkey at first sign-in so SMS becomes the fallback; D096 remains (D160).

## Development

Prerequisites: Node 26 (see `.nvmrc`), pnpm 12 (via Corepack), and Docker Desktop.

```sh
pnpm install
pnpm test
pnpm typecheck
pnpm db:start
pnpm db:reset
pnpm test:db
pnpm db:stop
```

The local Supabase stack uses public demo keys; nothing from it goes in the repo.
The app schema is not exposed through the Data API.

### Windows desktop app (apps/desktop)

Windows staff app (Electron 45, electron-vite 6, React 19.3), unpackaged until plan 3. It needs the local Supabase stack and the API running (`pnpm db:start`, `pnpm --filter @omni/api dev`).

```sh
cp apps/desktop/.env.example apps/desktop/.env.local   # then fill in the MAIN_VITE_* values from `supabase status`
pnpm desktop:dev                                       # dev window with hot reload
pnpm test:desktop                                      # Vitest (main process and renderer)
pnpm --filter @omni/desktop test:e2e                   # builds in test mode, then launches the built app with Playwright
```

The MAIN_VITE_* settings are read by the main process only and never reach the renderer. The first install downloads the Electron binary (`allowBuilds: electron` in `pnpm-workspace.yaml`). Research notes are in `docs/research/DESKTOP_ELECTRON.md`.
