# Current project status

Updated October 20, 2026, Asia/Jerusalem. **Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized.**

- Private repo: https://github.com/Doofess/omnichannel-platform. Initial documentation/history commit `f0d8515` was successfully pushed to `main`.
- Local root: `C:\dev\omnichannel-platform`; read shared root instructions even when starting under `apps`.
- Plan 7 (provider availability API, [plan](superpowers/plans/2026-10-20-provider-availability-api.md)) is implemented on branch `feat/provider-availability-api`, pending final review and merge: provider-profile routes to read and edit the default week and unlocked draft weeks, manager edits with a reason and audit row (D185), no route creates a week (D186), 15-minute window edges (D187), plus trainer notice hours and WhatsApp contact preferences. Gate domain 201, db 580, api 759, typecheck 0.
- Consultant weekly-ahead periods (D183) are merged (plan 6, PR #8 at `6ac2544`): consultants set one Sunday–Saturday week at a time, two weeks ahead (lock and publish Friday 12:00 nine days before the week, reminder Wednesday 18:00 before that); trainers keep a two-day lock. Period kinds are `weekly` and `weekly_ahead`; the cycle anchor, `check_period_anchor()` and the window-offset triggers are dropped (migration `20261020000400_consultant_weekly_ahead.sql`). Launch item O17 is retired; O16 gains a 16-day lead for the worker before members book.
- Plan 5 ([period publication](superpowers/plans/2026-10-20-period-publication.md)) is merged (PR #7): weekly trainer and consultant draft periods 28 days ahead, Wednesday `provider_lock` reminder, Friday 12:00 publication, all run as the worker's `periods` step. The user approved the Hebrew copy of `provider_lock_reminder` on 2026-10-20. D183 later removed the consultant anchor and launch item O17. Period editing routes are plan 7; screens are left to a client plan.
- Plan 4 ([notifications](superpowers/plans/2026-10-20-notifications.md)) is merged: worker role, reminder planning/emission, Expo push/receipts, encrypted device registration, inbox API and runner. Commits through `aff3723` cover tasks 1–8 and review fixes; gate domain 168 / database 532 / API 645, typecheck 0. See WORKLOG for evidence limits and deferred client/period work; launch gates O13–O16 remain open.
- Plan 3 ([booking core](superpowers/plans/2026-10-19-booking-core.md)) is merged (through `c241efa`). Includes booking reads, create/move/hand-off/duration/cancel, contact links and outside-hours review; plan 4 now consumes its outbox records. See WORKLOG for controller-run verification and deferred work.
- Plan 2 (API core and auth context) is merged (see WORKLOG). Plan 1 (pilot foundation), merged: pnpm monorepo, `packages/booking-domain`, Supabase migrations with RLS and integration tests, and CI. No app, cloud project, deployment, login integration or SMS account exists yet.
- **First pilot: individual appointments and their notifications only**, on Android/iOS for every role and Windows Electron for all staff roles (D145; earlier web target revised by D146). Member assigned-trainer self-booking, staff booking by role, workout counts/trainer assignment and provider availability are included (D099–D106). Google/email-password signup, Apple later, verified-phone admission and optional passkeys (D091–D096). Classes, employee shifts, hours/broadcast UI and gate entry are outside this first pilot; preserve them in the broader gym-product plan.
- Pilot members use iOS/Android store apps for own-appointment lists; the earlier member web promise is revised by D146; staff and managers have all authorized pilot appointment workflows on Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146). Broader class/schedule parity is preserved for later in FRONTEND_PLAN.md.
- **Pilot login:** Google or email + password (verification/reset email), Apple once its SDK is ready; one-time six-digit SMS for every user and admission by staff-pre-registered phone (D091–D095). Optional passkeys; staff SMS at every sign-in unless replaced by a registered passkey (D096). Any staff register phones; managers revoke admission/manage activity and perform audited in-person recovery revoking old sessions/passkeys (D094/D097). Inactive members keep appointments/history/notices and rejoin prompt; no new bookings by anyone (D098). D117 selects Twilio Verify via Supabase's native adapter as the planning route, with 019/Inforu quotes in parallel and the Send SMS hook as the switch path; international costs/native fit remain to validate. No account created.

- Israel-first throughout. `Asia/Jerusalem` schedules/DST and ILS are the existing baseline; Hebrew/RTL is the default frontend; English/LTR is secondary. Pilot: Gold's Gym Landmark TLV near Sarona Market (user supplied).
- QR entry and gym promotions are preserved for later. Phone displays entry QR for reader scanning; exit is automatic; website has no gate flow. Gate supplier details will follow.
- Reliability first; budget flexible. Supabase + Vercel Frankfurt is selected, production Pro with seven-day PITR and staging Free + preview (D158); core hosting is estimated at about $150/month. Recovery targets and remaining suppliers still need validation; provisioning/purchasing remain unauthorized.

## Current planning files

- [Current design and sketches](superpowers/specs/2026-10-11-appointments-classes-notifications-design.md)
- [Class and notification boundaries](CLASSES_AND_NOTIFICATIONS.md)
- [Pilot signup and phone admission](AUTH_AND_PILOT.md)
- [Launch readiness and release/operations blockers](pilot/LAUNCH_READINESS.md)
- [Infrastructure options](INFRASTRUCTURE.md)
- [Shared Claude/Codex workflow](COLLABORATION.md), [decisions](DECISIONS.md), and [work log](WORKLOG.md)

The earlier customer-channels draft is marked superseded. The original history and earlier decisions remain available; later explicit requirements control current scope.

## Next step

Final review and merge of plan 7 (`feat/provider-availability-api`); then the worker home-host setup per [WORKER_HOME_HOST.md](pilot/WORKER_HOME_HOST.md). Cloud provisioning/purchasing remain unauthorized.

## Remaining planning choices

D090–D140 settle core pilot rules and release direction; see pilot/README.md and DATA_MODEL_AND_API.md §8. Staff draft booking protects booked time, member overlaps reject, expiry day is inclusive, existing-session moves preserve credit, trainer hand-off and manager multi-role staff administration are confirmed. Operator import is atomic with manager report approval, no app screen. D147/D148/D150 settle the consultant anchor, purchase tie-break/source refund and maximum-slot interpretation. Open: durations/buffers, other edit/override-return and optional no-return interaction, linking/native fit, notifications/privacy, import cutover/correction safeguards, contracts and launch/support targets. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## Latest experience requirements

Members self-book assigned-trainer sessions with credit in published open periods and trainer-set 6–36 h minimum notice, changeable only by that trainer (D101–D102/D114). Receptionists/managers book consultants; trainers manage own trainees and consultants may book trainer sessions (D100/D103). Members cannot move/cancel; WhatsApp contact follows D104. Deleted sessions offer audited credit return default yes (D105); past/cancelled records remain, without attendance tracking (D107). Company users get a calendar with appointment-type colors; members get their appointment list. Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Weekly trainer and weekly-ahead consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Consultants may set optional package expiry; expiry blocks new bookings and managers can extend (D115/D128). Already-booked post-expiry sessions stay and the trainer sees expired-package status; session-start expiry date is inclusive in Asia/Jerusalem (D135). In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot. Members browse weekly class cards with class/teacher/time and enrolled/capacity; teachers get soonest-first classes and participant rosters with individual WhatsApp reminder actions. Pilot trainer manual WhatsApp actions and later Business API delivery are separate planned modes (D116). [Current staff/member flows and supplied pilot logo](STAFF_MEMBER_FLOWS.md) records these requirements. No code/integrations have been built.


## Employee scheduling added

[Employee scheduling draft](EMPLOYEE_SCHEDULING.md): manager-set availability deadline, weekly draft/publish, app notification for employees with at least one shift, department-only employee views and all-department manager views. Members excluded. Employee app workspace is now requested, superseding staff-web-only sketches. Shift publication/edit policy, department assignments and exact shift deadline/week rules remain open. Pilot staff authentication follows D096. D106 provider booking availability is in pilot; deferred employee shifts remain separate.


## Member hours and manager announcements added

[Hours/broadcast planning draft](OPENING_HOURS_AND_ANNOUNCEMENTS.md): Israeli holidays and special dates, manager-adjustable opening hours, member current/next-week popup/fade concept, holiday-hours notices and general manager-authored in-app content. Hours changes flag existing appointment/class conflicts for staff review. D150 supplies regular branch hours and D151 assigns special dates to managers; calendar source, popup frequency, announcement audience/lifecycle and future-booking rules remain open. This is operational content; advertisements remain deferred. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


## Frontend review consolidated

[Current desktop/phone frontend plan](FRONTEND_PLAN.md) is the authoritative current screen/channel map. D145 confirms full authorized phone workflows for every role and Windows Electron parity for all four staff roles; earlier desktop web is revised by D146; web-only lead sketches have been reconciled. Proposed desktop calendars/roster grids become day views, lists and complete focused forms on phones. Member appointment lists/self-class signup, teacher rosters, employee department schedules, manager publication/hours/notices and authentication/error states are mapped. Past-day greying was withdrawn (D087); calendar dates still use Asia/Jerusalem. One role-aware app and exact navigation remain proposals; member-web parity is revised by D146. No UI implementation or visual prototype created.


## Latest appointment-only pilot focus and research

Start with [docs/pilot](pilot/README.md). The user explicitly selected individual appointments/notifications only and separately excluded gate entry. [Product-quality research](pilot/RESEARCH.md), [source ledger](pilot/SOURCES.md) and [quality plan](pilot/QUALITY_PLAN.md) are completed planning artifacts, not proven application results. Earlier sections describing added classes/shifts/hours/broadcasts are broader gym-product requirements, not first-pilot commitments.

Android/iOS for every role and Windows Electron for all staff roles (D145; earlier web target revised by D146) are confirmed for the current product. Future larger channels are not assumed to be web apps; platform choice is deferred. Organize pilot docs on shared main rather than a permanent divergent pilot branch; use short-lived implementation branches for authorized subsystem plans (D155). User interviews, visual review, actual device tests and remaining policy validation continue alongside subsystem plans; transactions, hosting and local database are selected (D157–D159). No build or resource provisioning occurred.

## Latest authentication update — October 18, 2026

D091 drops magic links in favor of Google/email-password signup, Apple later. D092–D095 establish verified-phone admission and pending/re-check; D096–D098 settle staff SMS/passkeys, manager recovery and inactive rights. Read [the controlling authentication plan](pilot/AUTHENTICATION.md). Provider/native fit, international SMS delivery and costs still need validation. No integration created.

## Future research and branch contact recorded

[Research index](research/README.md) now covers gym CRM/POS comparisons, workout-manager patterns, the supplied workbook, training science/biomechanics, weekly layouts only, and existing UI libraries/assets with license constraints. These are later planning topics, not additions to the appointment-only pilot or selected vendors. [Branch information](BRANCH_INFORMATION.md) records the supplied address, map-preview/navigation requirement and regular WhatsApp contact +972 54-710-9495. Exact map pin, preview provider and first-pilot placement remain open. No app or integrations built.


## End-to-end pilot audit

[END_TO_END_AUDIT.md](pilot/END_TO_END_AUDIT.md) covers 28 journey/operating stages and records 11 stale or misleading instruction findings with corrections/status. D090–D128 resolve audit groups 1–4 in substantial part; the audit records stage-specific resolutions and remaining details. Main gaps: remaining branch/package/availability details, safe method-linking mechanics, notification privacy/expiry/operations, current contracts and named launch/support owners. The core journey is described, but business choices and feasibility remain unresolved; no claim of implementation readiness or passing product tests. Existing historical examples are reference only. Next: execute the [first local foundation plan](superpowers/plans/2026-10-19-pilot-foundation-domain-and-schema.md) (D155); resolve remaining journey details in their subsystem plans.


Latest user change: D087 withdraws D064 past-day greying. Active frontend/pilot/research plans updated; no replacement styling chosen. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


## Latest main-application clarification — October 13, 2026

Future [main application](MAIN_APPLICATION.md): POS + CRM + all appointment-app capabilities + CTI telephony. User identifies Voicenter as the gym's current provider and requires calling from inside POS/CRM. Calling mode, inbound features, provider/account capabilities and main-app platform are unchosen. Appointment-only pilot scope remains unchanged; building is now authorized (D155).

## Documentation handoff — October 19, 2026

Codex, branch `codex/propagate-d108`: propagated explicit user decisions D108–D116 into the 12 assigned pilot/current-flow documents and corrected superseded D091/D092/D102 login/admission/booking passages in AGENTS.md, API.md, ARCHITECTURE.md, PROJECT.md, INFRASTRUCTURE.md and the October 11 design draft. Added the existing SMS/sign-in research to the pilot index and current inventory. No new business decision, product implementation or readiness approval.

Verification: 128 local Markdown targets resolved across 18 changed Markdown files; audit retains 28 stages/11 historical findings; SHA-256 checks confirmed DECISIONS.md, WORKLOG.md and all history files unchanged (19 protected files); whitespace check passed with CRLF accepted. Current inventory is refreshed and separately hash-checked. No product tests apply to this documentation-only pass.

Remaining details at this earlier D108 handoff (historical; subsequently refined by D117–D128): exact lock time, two-week anchor, expiry/existing-booking behavior, pre-lock reminder and stale held reminders; see the latest handoff below for current open questions. No unresolved active contradiction found in the targeted passages; historical ledger notes remain unchanged and later decisions control. All edits are uncommitted; no git commit was run. Historical next step, superseded by D155: execute the first local foundation plan after it is written under docs/superpowers/plans/.

## Documentation handoff — D117–D128, October 19, 2026

Codex in C:\dev\omni-wt-pass3 on branch `codex/propagate-d117`. Updated CLAUDE.md, AGENTS.md, README.md, STATUS.md, pilot/README.md, pilot/AUTHENTICATION.md, pilot/END_TO_END_AUDIT.md, PERMISSIONS.md, STAFF_MEMBER_FLOWS.md, FRONTEND_PLAN.md, pilot/QUALITY_PLAN.md, CLASSES_AND_NOTIFICATIONS.md and INFRASTRUCTURE.md; refreshed FILE_MANIFEST.json including LAUNCH_READINESS.md. Source: explicit user decisions D117–D128; D123 member-self-booking overlap and D125 launch-Sunday consultant anchor remain Claude assumptions awaiting confirmation. Import controls/QA are proposals supporting the confirmed spreadsheet import, not additional adopted policy.

D117–D121: plan around Twilio Verify through Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Whole Landmark TLV branch from day one: all staff and all members with packages. Public App Store and Google Play release, plus staff-only Windows Electron (D145); the earlier public web release is revised by D146. Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Import the existing member/phone (E.164)/remaining-workout/package-expiry/trainer-assignment spreadsheet from the gym's current system into a template, validate before launch and let staff fix leftovers manually. No account, import, purchase or release has occurred.

Current unresolved details are in Next planning choices and the pilot index. Next: coordinator reviews this uncommitted documentation and resolves the two confirmations plus import/contract/launch details with the user. No git commit, product implementation, resources or messages. Protected ledger/worklog/history and the other agent's DATA_MODEL_AND_API.md are outside this edit scope. Verification: 106 local Markdown link targets resolve across the 13 updated Markdown files; audit retains 28 stages and 11 historical findings, and stages 26-28 link to launch readiness; SHA-256 checks confirm all 19 pre-existing protected files unchanged. Inventory sizes/hashes refreshed and checked separately; Git whitespace check passed with CRLF accepted. No application tests apply to this documentation-only change. No unresolved active contradiction found in the targeted passages; historical notes remain reference evidence. All changes uncommitted.

## D129–D140 planning authority

For pilot booking, credits, availability, staff administration and import, read [pilot rules](pilot/README.md) and [model/API questions](pilot/DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D125/D132/D139 assumptions and remaining gaps are listed there. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## Screen journeys — October 19, 2026

D129–D146 recorded and propagated. [SCREEN_JOURNEYS.md](pilot/SCREEN_JOURNEYS.md) specifies 42 Hebrew screens (S-08 form of address, G-10 opening hours added) (iOS/Android for everyone, Windows Electron for staff; no public web app per D146) with all-state annotations, light/dark tokens (D143/D144) and journeys J1–J7; [the clickable mockup](pilot/mockups/screen-journeys.html) renders them with synthetic data. D147–D151 close the consultant anchor, funding tie-break and refunds, branch hours and holiday hours, and gendered copy. D152–D154 confirm the slash-form fallback and Account editing, block every booking outside branch hours or on closed dates, and flag (never auto-cancel) appointments left outside shrunk hours. Open: actual launch date, Electron auth/signing/update choices, typography/palette contrast sign-off, native-speaker copy review. Next: walk the mockup with the user and gym staff; an implementation plan only when the user says they are ready to build.
