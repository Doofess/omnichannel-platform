# Appointment-only pilot — start here

Updated October 19, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.** The latest user answer limits the first pilot to individual appointments and their notifications; gate entry is explicitly excluded too.

## Scope and platforms

D145: every role completes all authorized workflows in the **Android and iOS store apps**. Trainers, consultants, receptionists and managers also use **Windows-only Electron**, pilot-only in its own monorepo folder such as `apps/desktop`, sharing booking domain, API client and Hebrew strings. The earlier public/member web app is **revised by D146**; the API host remains without member UI. Pilot branch: Gold's Gym Landmark TLV near Sarona Market, Israel, as identified by the user. Hebrew default/RTL, English secondary/LTR. Use the supplied logo and Asia/Jerusalem scheduling; regular hours are supplied in D150, dated exceptions are manager-maintained (D151), and other operational data still needs branch input.

In the pilot:

- D149: sign-up asks every member/staff user their Hebrew form of address; masculine/feminine UI variants follow the profile. Staff-facing copy about a member uses that member’s preference. Prefer-not-to-say with slash forms and Account editing remain assumptions pending confirmation.
- Google or email/password signup (verification/reset email), Apple when its SDK is ready; one-time six-digit SMS for every user, admission only by staff-pre-registered phone. Unlisted accounts remain pending with branch WhatsApp/re-check; E.164/international delivery, one member per phone (D091–D095). No magic links.
- Any staff register phones; managers revoke admission/manage activity and perform audited in-person recovery with old-session/passkey revocation (D094/D097). Staff SMS at every sign-in unless replaced by a registered passkey; optional enrollment (D096). See [authentication](AUTHENTICATION.md).
- Member own upcoming/details/history and assigned-trainer self-booking with credit in published open periods and trainer-set 6–36 h minimum notice, changeable only by that trainer (D101–D102/D114). Members cannot move/cancel; contact via opted-in trainer WhatsApp or branch fallback, branch for consultant meetings (D104). Inactive members retain records/notices but nobody can book new appointments for them (D098).
- Receptionists/managers book consultant meetings; receptionists, managers and the meeting's consultant may move/cancel them with confirmation and member notification (D122); trainers manage own trainees' sessions, consultants may book trainer sessions, receptionists do not handle trainer sessions (D100/D103). Managers maintain types; staff may adjust instance duration (D099).
- Consultants enter workout counts and first-ever trainer assignment; each trainer session uses one credit, zero blocks booking except manager override (D101). Trainer delete confirmation defaults credit return to yes and audits the choice (D105). Consultants may set an optional expiry date per package; expiry blocks new bookings and managers may extend expiry (D115/D128). Already-booked sessions after expiry remain; the trainer sees that the package is expired. Expiry is inclusive for session start on that Asia/Jerusalem date (D135); D138 moves preserve original funding. No attendance/no-show tracking; cancelled records remain visible (D107).
- Provider default and per-period availability: only open slots bookable, provider double-booking blocked (D106). Weekly trainer and two-weekly consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. D147 confirms the pilot launch Sunday as the shared two-week cycle anchor for every consultant (D125). Full authorized workflow parity on Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146).
- Distinct appointment-type colors with labels and readable history. The past-day greying requirement was withdrawn (D087); no replacement styling selected.
- Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Notification permission or delivery failure cannot hide current appointments or the inbox.
- In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.
- Shared authorization, tenant/branch structure, atomic provider conflict prevention, failed-reschedule preservation, audit/outbox, idempotency and current-version handling.

Outside the first pilot, but preserved as broader planned gym-product requirements: member class signup/teacher rosters, employee shift availability/rosters, member opening-hours UI, holiday-hours popup and manager broadcasts. QR gate entry, commercial promotions, billing/payments/POS/inventory/reporting remain later as already recorded. D150/D151 add manager maintenance of regular and dated branch hours as pilot booking support on both staff clients; member hours display, popup and broadcasts remain later. Future larger channels are **not assumed to be web apps**; their platform is undecided until a future discussion.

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
- [Launch readiness and operations blockers](LAUNCH_READINESS.md): public store and staff Windows Electron release (earlier web release revised by D146), privacy/accessibility review, account ownership, support, restore and whole-branch onboarding gates; evidence and applicability remain open.
- [Proposed data model and API contract](DATA_MODEL_AND_API.md): 39 entities, database invariants, atomic booking/move/publish sequences, RLS outline, 82 versioned endpoints and open questions Q01–Q19. Proposal only.
- [Screen journeys](SCREEN_JOURNEYS.md) and [clickable Hebrew mockup](mockups/screen-journeys.html): 42 phone/desktop screens with IDs, all-state annotations, visual tokens (D143/D144) and cross-role journeys J1–J7. Synthetic data; proposal only.
- [Pilot quality and validation plan](QUALITY_PLAN.md): proposed release gates, user-study scenarios and metrics.
- [Broader frontend plan](../FRONTEND_PLAN.md): future role/channel coverage; filter against this pilot scope before implementing.
- [Authentication](../AUTH_AND_PILOT.md), [architecture](../ARCHITECTURE.md), [permissions](../PERMISSIONS.md), [infrastructure options](../INFRASTRUCTURE.md).

## Proposed pilot navigation

| Role | Windows-only Electron (D145) | iOS / Android store app (web revised by D146) |
|---|---|---|
| Member | No member UI (D146) | My appointments/history, assigned-trainer booking/credit, detail/contact, account/language, inbox/settings |
| Trainer / consultant / receptionist | Scoped calendar/member lookup and role-specific booking; provider availability and trainer-only 6–36 h notice setting; consultant counts/assignment/reassignment/optional expiry; confirmed consultant meeting changes and overlap warnings; trainer WhatsApp reminders; phone registration | Same authorized operations via agendas and complete forms |
| Manager | Authorized appointment/package/type/admission/recovery and staff/multi-role administration (D137); reviews/approves operator validation report (D140), manual fixes through normal grants | Same authorized app workflows; no import upload/apply screen, shifts/member hours display/broadcast UI; manager booking-hours maintenance included (D150/D151) |

Do not add empty Classes, Gate, Work schedule or Store tabs as future placeholders. One role-aware app versus separate app distributions is proposed, not selected. No desktop push transport is selected; current data and inbox remain available in each authorized client.

## Consequential rules still open

D147 confirms the common launch-Sunday consultant anchor; D148 confirms older purchase first on equal expiry (including two no-expiry packages) and refunds to source; D150 confirms branch opening hours as maximum slots and supplies regular hours. D151 confirms manager-maintained per-date special hours/closures that shrink provider defaults. D129–D140 resolve draft booking, member-overlap rejection, manager credit choice/staff administration, old-trainer reads, first-publication notice, inclusive expiry, trainer hand-off and existing-session moves. Remaining: D149 prefer-not-to-say/slash fallback and Account editability assumptions; D151 staff outside-hours warning assumption; purchase-order import gaps, actual launch date, hours-change reconciliation with booked/locked/explicitly replaced availability; real durations/buffers, other edit rules, privacy/retries, linking/native/passkey fit, SMS/SMTP, detailed import safeguards and launch/support targets. Planning only.

## End-to-end completeness review

[Pilot audit](END_TO_END_AUDIT.md) is the latest cross-document review: 28 journey stages with D090–D128 resolutions and residual questions; earlier staff-only/magic-link findings are historical audit evidence. It qualifies readiness without changing the confirmed pilot. Read it before writing any implementation plan; user readiness still required.


Future main application now explicitly includes POS/CRM, all appointment-app capabilities and Voicenter CTI calling; see [MAIN_APPLICATION.md](../MAIN_APPLICATION.md). This does not add CTI/POS/CRM to this pilot.

## Confirmed release and appointment refinements — D117–D128

D117–D121: plan around Twilio Verify through Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Whole Landmark TLV branch from day one: all staff and all members with packages. Public App Store and Google Play release, plus staff-only Windows Electron (D145); the earlier public web release is revised by D146. Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Import the existing member/phone (E.164)/remaining-workout/package-expiry/trainer-assignment spreadsheet from the gym's current system into a template, validate before launch and let staff fix leftovers manually. No account, import, purchase or release has occurred.

D122–D128: receptionists, managers and the meeting's consultant may move/cancel consultant meetings with confirmation and member notification. Different-provider member overlaps require a warning and booker confirmation; provider overlaps remain blocked. D130 replaces the D123 member assumption: member self-booking overlap is rejected with an explanation; staff retain warn-and-confirm. Consultants and managers may reassign trainers; future sessions with the old trainer remain until changed, and both trainers are notified. Availability locks/auto-publishes Friday 12:00 Asia/Jerusalem before Sunday start; providers are reminded Wednesday 18:00. D147 confirms the pilot launch Sunday as the shared two-week cycle anchor for every consultant (D125). Drop quiet-hours-held reminders arriving at/after appointment start. Expiry blocks new bookings only; already-booked sessions after expiry remain and trainers see the expired-package state. Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138).

### Day-one spreadsheet import — D121/D140 operator workflow

D140 replaces the proposed import screen with an operator workflow: developer/Claude loads the gym export into the template, validates and produces a report; manager reviews/approves that report before go-live; operator applies one all-or-nothing batch and reconciles results. No in-app import screen on desktop or phone. Staff fix leftovers manually in the app under normal grants. Duplicate/phone/trainer/date/count validation, repeat/correction/cutover safeguards and temporary-data retention still need specification. Import never proves phone possession or grants staff rights. Synthetic examples only; no actual import performed.

## Current pilot refinements — D129–D140

Authorized staff may book draft open availability before Friday publication; members wait for published periods. Draft/template edits cannot remove already-booked time (D129). Member self-booking that overlaps another appointment is rejected with an explanation (D130); staff keep D123 warn-and-confirm and provider overlap stays blocked.

Trainer and manager cancellation confirmations ask whether to return credit, default yes, audited (D105/D131). Funding uses the soonest-expiring eligible package, no-expiry last (D132); D148 confirms older purchases first for equal expiry dates (including two no-expiry packages) and every returned workout goes to its source package. Expiry is inclusive for a session starting on the expiry date in Asia/Jerusalem (D135). Moving an existing inactive-member or expired-funded session is allowed, preserving its original credit; cancellation returns to the original package even if expired, where it cannot be reused (D138). D142 reverses cancelled zero-credit overrides without adding a workout. D148 fixes the destination of returned workouts; the audited D105/D131 no-return choice remains unless explicitly withdrawn.

After reassignment, the old trainer sees only sessions still with them and their own history; new bookings and package details belong to the new trainer (D133). A trainer may hand off one of their sessions to another trainer’s open published slot with confirmation; notify the member and both trainers, and keep assigned trainer unchanged (D136). Managers add/deactivate staff and assign/remove multiple roles per person within scope (D137).

Defaults start at maximum slots and providers trim/edit upcoming periods before lock (D139). D150 confirms maximum slots mean branch opening hours: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00, Asia/Jerusalem. Managers maintain regular hours and per-date special hours/closures; provider defaults shrink to the special hours on those dates (D151). Staff outside-hours warning rather than blocking remains a D151 assumption pending confirmation. Manager hours maintenance supports pilot booking; member hours display and broadcasts remain deferred. Deliberate provider clearing or a manager-set dated closure may yield empty effective availability (D139/D151); missing configuration is an error. New providers get no special first-availability notice; regular Friday publication notifies usual recipients (D134). D147 confirms the shared launch-Sunday consultant-cycle anchor.

D140: developer/Claude runs a template import as one all-or-nothing batch; a manager reviews and approves its validation report before go-live. There is no in-app import screen; post-launch fixes use authorized manual app actions. Exact mapping, cutover, correction/re-import safeguards and operational approval capture remain planning work. No import, product implementation or readiness approval occurs here.

D143–D144: mostly white with black/yellow accents; yellow is never text on white. Dark mode swaps white and black, keeps yellow and follows the device; Account has a manual light/dark/system switch. Exact tokens await contrast checks.
