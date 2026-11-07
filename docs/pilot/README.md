# Appointment-only pilot — start here

Updated October 19, 2026, Asia/Jerusalem. **Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized.** The latest user answer limits the first pilot to individual appointments and their notifications; gate entry is explicitly excluded too.

## Scope and platforms

D145: every role completes all authorized workflows in the **Android and iOS store apps**. Trainers, consultants, receptionists and managers also use **Windows-only Electron**, pilot-only in its own monorepo folder such as `apps/desktop`, sharing booking domain, API client and Hebrew strings. The earlier public/member web app is **revised by D146**; the API host remains without member UI. Pilot branch: Gold's Gym Landmark TLV near Sarona Market, Israel, as identified by the user. Hebrew default/RTL, English secondary/LTR. Use the supplied logo and Asia/Jerusalem scheduling; regular hours are supplied in D150, dated exceptions are manager-maintained (D151), and other operational data still needs branch input.

In the pilot:

- D149: sign-up asks every member/staff user their Hebrew form of address; masculine/feminine UI variants follow the profile. Staff-facing copy about a member uses that member’s preference. D152 confirms prefer-not-to-say with slash forms and self-service Account editing for members and staff.
- Sign-in is phone number plus a WhatsApp code only, for everyone, before the first pilot launch; email/password, Google, Apple and Microsoft are removed (D376). Admission only by staff-pre-registered phone; an unlisted number gets no account and sees the branch WhatsApp link (D093, D376); E.164/international delivery, one member per phone (D091–D095). No magic links.
- Any staff register phones; managers revoke admission/manage activity and perform audited in-person recovery with old-session/passkey revocation (D094/D097). Phones stay signed in until 90 days without use and a manager can revoke staff sessions (D377); desk approval signs in people without WhatsApp (D378); Windows uses a 4-digit PIN after one WhatsApp code per PC (D379); passkey enrollment stays optional. See [authentication](AUTHENTICATION.md).
- Company theme (D370-D371): each organization has a hidden operator-set theme (accent colours and logo); the GymBro default (white, grey and black) shows until an account is linked to a branch, then the acting branch's organization theme; Gold's theme is today's white, black and yellow look; the Windows app remembers the last company's look per PC. The final app name is chosen later (D372) and UI/UX design is one bundle (D374).
- Appointment visibility by acting role (D380-D381): trainers see only their own appointments; consultants see all consultants' and trainers'; receptionists see all consultant meetings; managers see everything; managers and consultants get a dense multi-provider view.
- Member own upcoming/details/history and assigned-trainer self-booking with credit in published open periods and trainer-set 6–36 h minimum notice, changeable only by that trainer (D101–D102/D114). Members cannot move/cancel; contact via opted-in trainer WhatsApp or branch fallback, branch for consultant meetings (D104). Inactive members retain records/notices but nobody can book new appointments for them (D098).
- Receptionists/managers book consultant meetings; receptionists, managers and the meeting's consultant may move/cancel them with confirmation and member notification (D122); trainers manage own trainees' sessions, consultants may book trainer sessions, receptionists do not handle trainer sessions (D100/D103). Managers maintain types; staff may adjust instance duration (D099).
- Consultants enter workout counts and first-ever trainer assignment; each trainer session uses one credit, zero blocks booking except manager override (D101). Trainer delete confirmation defaults credit return to yes and audits the choice (D105). Consultants may set an optional expiry date per package; expiry blocks new bookings and managers may extend expiry (D115/D128). Already-booked sessions after expiry remain; the trainer sees that the package is expired. Expiry is inclusive for session start on that Asia/Jerusalem date (D135); D138 moves preserve original funding. No attendance/no-show tracking; cancelled records remain visible (D107).
- Provider default and per-period availability: only open slots bookable, provider double-booking blocked (D106). Weekly trainer and weekly-ahead consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Full authorized workflow parity on Windows Electron and iOS/Android app for pilot staff (D145; desktop web revised by D146).
- Distinct appointment-type colors with labels and readable history. The past-day greying requirement was withdrawn (D087); no replacement styling selected.
- Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Notification permission or delivery failure cannot hide current appointments or the inbox.
- In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.
- Shared authorization, tenant/branch structure, atomic provider conflict prevention, failed-reschedule preservation, audit/outbox, idempotency and current-version handling.

Outside the first pilot, but preserved as broader planned gym-product requirements: member class signup/teacher rosters, receptionist tours (D382), employee shift availability/rosters, member opening-hours UI, holiday-hours popup and manager broadcasts. QR gate entry, commercial promotions, billing/payments/POS/inventory/reporting remain later as already recorded. D150/D151 add manager maintenance of regular and dated branch hours as pilot booking support on both staff clients; member hours display, popup and broadcasts remain later. Future larger channels are **not assumed to be web apps**; their platform is undecided until a future discussion.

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

## Couples workouts and membership status — D205/D206, October 23, 2026

- **Couples workouts (D205, first pilot):** consultants and managers link two members as a couple, one partner at a time, with one assigned trainer for the couple. Couples workouts are counted separately from personal workouts and priced differently; the couple buys a package together and each partner's couples count is credited. One couples session uses one couples workout from each partner. Staff book it under the usual role rules and either partner may self-book with the couple's trainer; both are notified. Unlinking needs no future couples session booked; leftover couples workouts stay with each member until they are linked again. Needs its own subsystem plan (data model, booking, import columns).
- **Membership status (D206):** a member is active while their gym membership is active; staff enter the membership expiry date manually on the member's profile. Without an active membership no personal or couples workout can be booked for them; existing appointments stay (D098). Plans and prices are reference only ([BRANCH_INFORMATION.md](../BRANCH_INFORMATION.md#membership-plans--user-supplied-october-23-2026)); the app does no membership billing.
- **Membership expiry details (D213):** only managers set or change the expiry date; it is inclusive (Asia/Jerusalem, like D135); the manual active/inactive switch stays beside it (for example a frozen membership), and a member is active only while the switch is on and the date has not passed.
- **Couples booking rule (D215, confirms the D205 inference):** a couples session needs both partners active and a valid couples workout from each; overlap, move, hand-off and cancellation rules apply to both, and a cancellation returns each partner's workout to its own package.
- **Plans and details (D216-D219):** plan 14 builds member administration (DATA_MODEL_AND_API §5.5) with D213 membership expiry; plan 15 builds couples workouts. Every package may record an optional informational per-workout price in agorot; a couples package has one shared expiry date; couples get standing weekly times like personal sessions.
- **Activity and expiry (D220-D222):** a newly registered member starts inactive until a manager switches them on; no membership expiry date means the switch alone decides; a manager may remove a package's expiry (audited like an extension), never move it earlier.
- **Consultant meetings (D223):** no booking of any kind, consultant meetings included, while a member's membership is inactive (switch off, expiry passed, or new and not yet activated).
- **Couples details (D224-D227):** the couple's trainer is both partners' personal trainer (link only with the same trainer; reassigning one partner reassigns both); partners see each other's name only; a manager may override a missing couples workout per partner; couples import comes in one later importer update before launch. Plan 15 ([plan](../superpowers/plans/2026-10-24-couples-workouts.md)) builds couples workouts.
- **Plan 15 built (not deployed):** couples workouts on the API and database side (couple link and unlink, couples packages with one shared expiry, couples sessions booked by staff or either partner, standing couples times; DATA_MODEL_AND_API section 2.4, 4.1-4.8, 5.5) on branch `feat/couples-workouts`. Phone and Windows screens for couples come with the client plans; the importer needs its couples columns first (D227).
- **Plan 14 built (not deployed):** the member administration API (DATA_MODEL_AND_API §5.5: member list and card, phone registration, packages with optional price, credits, trainer reassignment, activity switch, membership expiry, admission revocation) implements D213, D216, D217 and D220-D222 on branch `feat/member-administration`; `restore-admission` stays unbuilt (Q03). Plan 15 (couples workouts) is next.

## Trainer and consultant profile cards — D207, October 23, 2026

- First pilot, in its own subsystem plan after plan 13 and couples workouts. Admitted members (inactive ones too) and staff of the branch open a card for any trainer or consultant in the phone and Windows apps.
- Card content: profile photo, background photo, full name, bio, professional certificates as medium preview tiles that open in a larger viewer, and optional social media links with each platform's logo.
- Trainers and consultants edit their own card, live at once; managers can edit or hide any card, photo or certificate in their branch.
- The verified phone and a WhatsApp chat link appear only when the staff member switches them on (off by default).
- Confirmed for plan 16 (D229, D231): JPEG, PNG or PDF certificates of up to about 10 MB, with a preview image the uploading device makes; links to Instagram, Facebook, TikTok, YouTube, LinkedIn, X, Threads and a personal website, checked per platform.

## Branch information page — D208, October 23, 2026

- First pilot, in the same plan as the D207 profile cards. Opens from the phone login screen without signing in and from the apps after sign-in.
- Managers set a background photo, a small gallery of square photos, the address with a verified map location, reception and customer service phones and the WhatsApp contact number.
- Buttons for Google Maps, Waze and Apple Maps, tap-to-call and a WhatsApp "contact us" chat. Nothing is sent automatically.
- Shows this week's effective opening hours from D150/D151, so the member hours display joins the first pilot; announcements stay later.
- After sign-in it lists trainers and consultants and opens their cards; before sign-in, no team list. No prices.
- **Plan 16 details (D228-D231):** plan 16 builds the API and storage for D207 and D208, with screens later. All photos and files stay in private storage behind short-lived links, the public branch photos included. The gallery holds up to eight photos in the manager's order; with one branch the page opens directly; edits to public contact details and the map location are audited.

## Account photos, phone prefill and Microsoft sign-in — D209, October 23, 2026

- Every account has an optional profile photo. Signing up through Google, Apple or Microsoft copies the account photo once; the user can replace or remove it, and provider changes later do not overwrite it.
- A phone number from the provider account only prefills the phone screen; the WhatsApp code still confirms it (D092/D200 unchanged).
- A member's photo is visible to the member and staff of the branch only. Staff photos default the D207 card photo.
- Microsoft sign-in joined Google and Apple here, but D376 (2026-11-07) removed all third-party sign-in; the provider photo and phone prefill described in this section are historical.
- The activity pane shows a small round photo beside each notification.
- Provider facts to recheck: Apple shares no photo or phone; Google's phone needs an extra reviewed permission; Microsoft personal accounts often lack a phone.

## Personal appointment colours and glass — D210/D211, October 23, 2026

- Each appointment type has its own default colour. Every user can recolour a type for themselves and a single appointment; single appointment beats personal type colour beats default. Colours are private, never notify, and never carry meaning alone.
- Confirmed (D214, [research](../research/APPOINTMENT_COLOURS.md)): six named colours (Blue, Teal, Violet, Orange, Berry, Graphite) in a grid, no free wheel; defaults Personal = Blue, Couples = Teal, Consultant = Berry; tinted blocks with a coloured leading bar. Picker placement, Hebrew colour names and managers' choice of type defaults remain proposals.
- Glass (D211): tab bar, headers, sheets and floating buttons use Liquid Glass on supporting iPhones and blur elsewhere; buttons and cards get soft highlight, shadow and press animation. Reduce-transparency and reduce-motion settings are respected.

## Israeli holidays on the calendar — D212, October 23, 2026

- Every user sees Israeli observances by name on their calendars, Israel calendar, Hebrew or English with the app language: major holidays with eves and Chol HaMoed, Chanukah, Purim, the fasts, Yom HaShoah, Yom HaZikaron, Yom Ha'atzmaut, Yom Yerushalayim, Tu BiShvat, Lag BaOmer, Tu B'Av, Rabin Memorial Day and the Swords of Iron memorial day. No Rosh Chodesh, Omer count or Shushan Purim in Tel Aviv.
- A Hebrew date shows only on Tisha B'Av (ט׳ באב). Observances never change hours or booking and never grey out days.
- Data: a reviewed per-year table in our database, generated offline (the GPL Hebcal library never ships in the apps). Design: neutral text markers; see [research](../research/ISRAELI_HOLIDAYS.md).

## Consequential rules still open

D183 replaces D147's consultant anchor with weekly-ahead periods; D148 confirms older purchase first on equal expiry (including two no-expiry packages) and refunds to source; D150 confirms branch opening hours as maximum slots and supplies regular hours. D151 confirms manager-maintained per-date special hours/closures that shrink provider defaults. D129–D140 resolve draft booking, member-overlap rejection, manager credit choice/staff administration, old-trainer reads, first-publication notice, inclusive expiry, trainer hand-off and existing-session moves. D152 confirms prefer-not-to-say/slash fallback and self-service Account editing; D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 retains affected appointments and flags them for the provider and scoped managers to move or cancel, without automatic cancellation/refund. Current hours cap locked/published snapshots and explicit provider replacements, so removed time is no longer bookable. Remaining: purchase-order import gaps, actual launch date; real durations/buffers, other edit rules, privacy/retries, linking/native/passkey fit, SMS/SMTP, detailed import safeguards and launch/support targets. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## End-to-end completeness review

[Pilot audit](END_TO_END_AUDIT.md) is the latest cross-document review: 28 journey stages with D090–D128 resolutions and residual questions; earlier staff-only/magic-link findings are historical audit evidence. It qualifies readiness without changing the confirmed pilot. Read it before writing any implementation plan; user readiness still required.


Future main application now explicitly includes POS/CRM, all appointment-app capabilities and Voicenter CTI calling; see [MAIN_APPLICATION.md](../MAIN_APPLICATION.md). This does not add CTI/POS/CRM to this pilot.

## Confirmed release and appointment refinements — D117–D128

D117–D121: plan around Twilio Verify through Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Whole Landmark TLV branch from day one: all staff and all members with packages. Public App Store and Google Play release, plus staff-only Windows Electron (D145); the earlier public web release is revised by D146. Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Import the existing member/phone (E.164)/remaining-workout/package-expiry/trainer-assignment spreadsheet from the gym's current system into a template, validate before launch and let staff fix leftovers manually. No account, import, purchase or release has occurred.

D122–D128: receptionists, managers and the meeting's consultant may move/cancel consultant meetings with confirmation and member notification. Different-provider member overlaps require a warning and booker confirmation; provider overlaps remain blocked. D130 replaces the D123 member assumption: member self-booking overlap is rejected with an explanation; staff retain warn-and-confirm. Consultants and managers may reassign trainers; future sessions with the old trainer remain until changed, and both trainers are notified. Availability locks/auto-publishes Friday 12:00 Asia/Jerusalem before Sunday start; providers are reminded Wednesday 18:00. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Drop quiet-hours-held reminders arriving at/after appointment start. Expiry blocks new bookings only; already-booked sessions after expiry remain and trainers see the expired-package state. Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138).

### Day-one spreadsheet import — D121/D140 operator workflow

D140 replaces the proposed import screen with an operator workflow: developer/Claude loads the gym export into the template, validates and produces a report; manager reviews/approves that report before go-live; operator applies one all-or-nothing batch and reconciles results. No in-app import screen on desktop or phone. Staff fix leftovers manually in the app under normal grants. Duplicate/phone/trainer/date/count validation, repeat/correction/cutover safeguards and temporary-data retention still need specification. Import never proves phone possession or grants staff rights. Synthetic examples only; no actual import performed.

## Current pilot refinements — D129–D140

Authorized staff may book draft open availability before Friday publication; members wait for published periods. Draft/template edits cannot remove already-booked time (D129). Member self-booking that overlaps another appointment is rejected with an explanation (D130); staff keep D123 warn-and-confirm and provider overlap stays blocked.

Trainer and manager cancellation confirmations ask whether to return credit, default yes, audited (D105/D131). Funding uses the soonest-expiring eligible package, no-expiry last (D132); D148 confirms older purchases first for equal expiry dates (including two no-expiry packages) and every returned workout goes to its source package. Expiry is inclusive for a session starting on the expiry date in Asia/Jerusalem (D135). Moving an existing inactive-member or expired-funded session is allowed, preserving its original credit; cancellation returns to the original package even if expired, where it cannot be reused (D138). D142 reverses cancelled zero-credit overrides without adding a workout. D148 fixes the destination of returned workouts; the audited D105/D131 no-return choice remains unless explicitly withdrawn.

After reassignment, the old trainer sees only sessions still with them and their own history; new bookings and package details belong to the new trainer (D133). A trainer may hand off one of their sessions to another trainer’s open published slot with confirmation; notify the member and both trainers, and keep assigned trainer unchanged (D136). Managers add/deactivate staff and assign/remove multiple roles per person within scope (D137).

Defaults start at maximum slots and providers trim/edit upcoming periods before lock (D139). D150 confirms maximum slots mean branch opening hours: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00, Asia/Jerusalem. Managers maintain regular hours and per-date special hours/closures; provider defaults shrink to the special hours on those dates (D151). D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 keeps affected existing appointments and flags them for providers and managers to move or cancel; no automatic cancellation/refund. Removed time is no longer bookable, including locked/published availability and explicit provider replacements. Manager hours maintenance supports pilot booking; member hours display and broadcasts remain deferred. Deliberate provider clearing or a manager-set dated closure may yield empty effective availability (D139/D151); missing configuration is an error. New providers get no special first-availability notice; regular Friday publication notifies usual recipients (D134). D147 confirms the shared launch-Sunday consultant-cycle anchor.

D140: developer/Claude runs a template import as one all-or-nothing batch; a manager reviews and approves its validation report before go-live. There is no in-app import screen; post-launch fixes use authorized manual app actions. Exact mapping, cutover, correction/re-import safeguards and operational approval capture remain planning work. No import, product implementation or readiness approval occurs here.

D143–D144 (now Gold's theme, D370): mostly white with black/yellow accents; yellow is never text on white. Dark mode swaps white and black, keeps yellow and follows the device; Account has a manual light/dark/system switch. Exact tokens await contrast checks.

Latest technical decisions: server-managed Drizzle API transactions run domain rules; PostgreSQL constraints are the final guard, with Postgres functions not the primary mechanism (D157). Pilot hosting is selected: Supabase + Vercel Frankfurt, production Pro with seven-day PITR, staging Supabase Free + Vercel preview (D158). Local development/database tests use Supabase CLI in Docker, without cloud resources (D159). Prompt staff to register an optional passkey at first sign-in so SMS becomes the fallback; D096 remains (D160).
