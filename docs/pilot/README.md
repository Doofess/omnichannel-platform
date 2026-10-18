# Appointment-only pilot — start here

Updated October 19, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.** The latest user answer limits the first pilot to individual appointments and their notifications; gate entry is explicitly excluded too.

## Scope and platforms

Target **Android app, iOS app and web app** for the current gym product. Pilot branch: Gold's Gym Landmark TLV near Sarona Market, Israel, as identified by the user. Hebrew default/RTL, English secondary/LTR. Use the supplied logo and Asia/Jerusalem scheduling; exact operational data still needs branch input.

In the pilot:

- Google or email/password signup (verification/reset email), Apple when its SDK is ready; one-time six-digit SMS for every user, admission only by staff-pre-registered phone. Unlisted accounts remain pending with branch WhatsApp/re-check; E.164/international delivery, one member per phone (D091–D095). No magic links.
- Any staff register phones; managers revoke admission/manage activity and perform audited in-person recovery with old-session/passkey revocation (D094/D097). Staff SMS at every sign-in unless replaced by a registered passkey; optional enrollment (D096). See [authentication](AUTHENTICATION.md).
- Member own upcoming/details/history and assigned-trainer self-booking with credit in published open periods and trainer-set 6–36 h minimum notice, changeable only by that trainer (D101–D102/D114). Members cannot move/cancel; contact via opted-in trainer WhatsApp or branch fallback, branch for consultant meetings (D104). Inactive members retain records/notices but nobody can book new appointments for them (D098).
- Receptionists/managers book consultant meetings; receptionists, managers and the meeting's consultant may move/cancel them with confirmation and member notification (D122); trainers manage own trainees' sessions, consultants may book trainer sessions, receptionists do not handle trainer sessions (D100/D103). Managers maintain types; staff may adjust instance duration (D099).
- Consultants enter workout counts and first-ever trainer assignment; each trainer session uses one credit, zero blocks booking except manager override (D101). Trainer delete confirmation defaults credit return to yes and audits the choice (D105). Consultants may set an optional expiry date per package; expiry blocks new bookings and managers may extend expiry (D115/D128). Already-booked sessions after expiry remain; the trainer sees that the package is expired. Exact date cutoff remains open. No attendance/no-show tracking; cancelled records remain visible (D107).
- Provider default and per-period availability: only open slots bookable, provider double-booking blocked (D106). Weekly trainer and two-weekly consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. Anchoring the consultant two-week cycle on the pilot launch Sunday is a Claude assumption pending user confirmation (D125). Full authorized workflow parity on desktop web and phone app.
- Distinct appointment-type colors with labels and readable history. The past-day greying requirement was withdrawn (D087); no replacement styling selected.
- Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Notification permission or delivery failure cannot hide current appointments or the inbox.
- In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.
- Shared authorization, tenant/branch structure, atomic provider conflict prevention, failed-reschedule preservation, audit/outbox, idempotency and current-version handling.

Outside the first pilot, but preserved as broader planned gym-product requirements: member class signup/teacher rosters, employee shift availability/rosters, member opening-hours UI, holiday-hours popup and manager broadcasts. QR gate entry, commercial promotions, billing/payments/POS/inventory/reporting remain later as already recorded. Reading relevant branch operating constraints does not add an opening-hours publishing feature to the pilot. Future larger channels are **not assumed to be web apps**; their platform is undecided until a future discussion.

## Organization and shared-agent workflow

Keep this scope and research in **docs/pilot/** on shared main. Keep the existing broader docs linked and preserve history; do not move or duplicate original captures. This is a documentation boundary, not a separate application/database/tenant. Use short-lived task branches when future implementation is authorized; do not create a permanent divergent pilot branch merely to group notes. A releases/tags policy can be chosen later. No Git branch or product scaffold was created for this planning organization.

Both Claude and Codex start with root AGENTS.md and docs/STATUS.md, COLLABORATION.md, DECISIONS.md and recent WORKLOG.md, then this pilot index. Future tasks must name their pilot or later-phase scope explicitly. A recommendation in research is not user approval of a feature, supplier, library or deployment.

## Reviewable artifacts

- [Future gym CRM/POS research](../research/README.md): separate later-phase comparisons, not pilot scope.

- [Calendly and Square Appointments reference notes](BENCHMARKS.md): principal comparisons requested by the user.

- [Latest authentication plan](AUTHENTICATION.md): signup/verified-phone admission, staff SMS/passkeys, manual activity, pending/inactive access and manager recovery (D091–D098).

- [SMS suppliers and sign-in feasibility](SMS_AND_SIGNIN_RESEARCH.md): international delivery/cost evidence and Apple/native/passkey fit; D117 selects Twilio Verify via Supabase's native adapter as the planning route; quotes from 019/Inforu remain parallel work, with the Send SMS hook as the switch path. No accounts created.
- [Product-quality research](RESEARCH.md): competitor patterns, primary platform constraints, recommendations and tradeoffs.
- [Source ledger](SOURCES.md): URLs, evidence type and limitations; research access date October 11, 2026.
- [Launch readiness and operations blockers](LAUNCH_READINESS.md): public store/web release, privacy/accessibility review, account ownership, support, restore and whole-branch onboarding gates; evidence and applicability remain open.
- [Proposed data model and API contract](DATA_MODEL_AND_API.md): 39 entities, database invariants, atomic booking/move/publish sequences, RLS outline, 82 versioned endpoints and open questions Q01–Q19. Proposal only.
- [Pilot quality and validation plan](QUALITY_PLAN.md): proposed release gates, user-study scenarios and metrics.
- [Broader frontend plan](../FRONTEND_PLAN.md): future role/channel coverage; filter against this pilot scope before implementing.
- [Authentication](../AUTH_AND_PILOT.md), [architecture](../ARCHITECTURE.md), [permissions](../PERMISSIONS.md), [infrastructure options](../INFRASTRUCTURE.md).

## Proposed pilot navigation

| Role | Desktop web | Native phone app / responsive phone web |
|---|---|---|
| Member | My appointments/history, assigned-trainer booking/credit, detail/contact, account/language | Same booking and records in focused phone screens; notification inbox/settings |
| Trainer / consultant / receptionist | Scoped calendar/member lookup and role-specific booking; provider availability and trainer-only 6–36 h notice setting; consultant counts/assignment/reassignment/optional expiry; confirmed consultant meeting changes and overlap warnings; trainer WhatsApp reminders; phone registration | Same authorized operations via agendas and complete forms |
| Manager | Authorized appointment tools, type catalog, package-expiry extension, admission/activity and recovery administration; proposed scoped import review/correction process (importer role open) | Same authorized pilot workflows; no shift/hours/announcement management in this pilot |

Do not add empty Classes, Gate, Work schedule or Store tabs as future placeholders. One role-aware app versus separate app distributions is proposed, not selected. No native/web push parity is inferred; member current appointment data is shared across clients.

## Consequential rules still open

Open confirmations: applying member-overlap warn-and-confirm to member self-booking (Claude assumption, D123); anchoring consultant two-week cycles on pilot launch Sunday (Claude assumption, D125). Still specify expiry-date cutoff, real durations/buffers/operating constraints, notification privacy/remaining expiry/retries and revoked-recipient behavior, remaining edit/credit-return grants, safe account-linking mechanics, native/passkey fit, international SMS costs, SMTP/tooling, detailed import safeguards/authority and launch/support targets. D090–D128 resolve earlier roles, admission, inactive access, recovery, member changes and the notification/availability/notice/expiry/manual-WhatsApp policies above. Planning only.

## End-to-end completeness review

[Pilot audit](END_TO_END_AUDIT.md) is the latest cross-document review: 28 journey stages with D090–D128 resolutions and residual questions; earlier staff-only/magic-link findings are historical audit evidence. It qualifies readiness without changing the confirmed pilot. Read it before writing any implementation plan; user readiness still required.


Future main application now explicitly includes POS/CRM, all appointment-app capabilities and Voicenter CTI calling; see [MAIN_APPLICATION.md](../MAIN_APPLICATION.md). This does not add CTI/POS/CRM to this pilot.

## Confirmed release and appointment refinements — D117–D128

D117–D121: plan around Twilio Verify through Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Whole Landmark TLV branch from day one: all staff and all members with packages. Public App Store, Google Play and web release. Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Import the existing member/phone (E.164)/remaining-workout/package-expiry/trainer-assignment spreadsheet from the gym's current system into a template, validate before launch and let staff fix leftovers manually. No account, import, purchase or release has occurred.

D122–D128: receptionists, managers and the meeting's consultant may move/cancel consultant meetings with confirmation and member notification. Different-provider member overlaps require a warning and booker confirmation; provider overlaps remain blocked. Applying the same overlap warning/confirmation to member self-booking is a Claude assumption pending user confirmation (D123). Consultants and managers may reassign trainers; future sessions with the old trainer remain until changed, and both trainers are notified. Availability locks/auto-publishes Friday 12:00 Asia/Jerusalem before Sunday start; providers are reminded Wednesday 18:00. Anchoring the consultant two-week cycle on pilot launch Sunday is a Claude assumption pending user confirmation (D125). Drop quiet-hours-held reminders arriving at/after appointment start. Expiry blocks new bookings only; already-booked sessions after expiry remain and trainers see the expired-package state. Exact expiry-date cutoff remains open.

### Day-one spreadsheet import — process proposal supporting D121

Plan a scoped import screen/process: download template -> upload the gym export -> map/preview member, E.164 phone, remaining workouts, optional expiry and assigned trainer -> validate -> review row errors and totals -> confirm import -> reconcile results -> staff fix leftovers manually. Provide the authorized workflow on desktop and phone; the exact upload interaction and importer role are still to specify. Preserve existing phone admission, activity and staff-grant boundaries; importing a phone does not prove its possession or grant staff rights. Proposed safeguards: detect duplicate/existing phones, unknown/out-of-scope trainers and invalid counts/dates; show row-level corrections and a safe repeat-import outcome. Atomicity, repeat/import conflict rules, audit/rollback and temporary-file retention remain design work. Use synthetic examples only; no real spreadsheet imported.
