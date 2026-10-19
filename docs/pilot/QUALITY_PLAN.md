# Pilot product-quality plan — research recommendations

October 11, 2026; scenarios updated October 19 for D090–D128. Quality recommendations are for human review, **not approved acceptance commitments and not tests already run**; cited D-numbers are confirmed business rules. Scope: individual appointments and notifications, including provider availability and workout-count support, Android/iOS plus staff-only Windows Electron (D145; web target revised by D146). The [pilot index](README.md) is the scope boundary; [research](RESEARCH.md) and [sources](SOURCES.md) contain the supporting evidence.

## Priorities and choices

Latest baseline: D090–D128; [signup/verified-phone admission, optional passkeys, staff SMS and inactive access](AUTHENTICATION.md). Scenarios below incorporate member trainer self-booking, counts and provider availability; no tests have run.

| Priority | Proposed quality requirement | Why / evidence | Reviewable outcome before implementation |
|---|---|---|---|
| P0 | Role-scoped staff bookings and member assigned-trainer self-booking on iOS/Android, plus Windows Electron for all four staff roles (D100–D103/D145; web revised by D146) | User requirement; Acuity illustrates mobile staff tools | Annotated desktop and phone create/move/cancel/details wireframes |
| P0 | Hebrew RTL and readable type colors | User requirement; W3C bidi/color/target guidance | Hebrew-first screens with mixed email/phone/time examples and English variants |
| P0 | Correct booking state, concurrency and rollback | Existing domain baseline; OWASP authorization | Explicit mutation/conflict/retry scenarios and confirmed permissions |
| P0 | Google/email-password signup, Apple later, verified-phone admission, staff SMS/passkeys and current-access checks (D091–D096) | User requirement; iOS/Android verified-link docs | Handoff diagram for installed/missing app and expired/revoked access |
| P0 | Honest notices and obsolete-reminder suppression | User requirement; Expo/APNs/FCM docs | Notification state model, payload/privacy choices and expiry/reminder rules |
| P0 | Member data access independent of push consent | Platform behavior; Android/Apple permission docs | Denied-permission screen and account/device isolation cases |
| P1 | Release-like Android/iOS and packaged Windows Electron test matrix (D145; web revised by D146) | Expo/store guidance | Written device/Windows version/distribution plan, no provisioning yet |
| P1 | Operator support, bounded retries, recovery | Existing reliability priority | Chosen incident owner, sender/push visibility and measured recovery plan |
| P1 | Trainer per-appointment manual WhatsApp reminder in pilot (D116) | User requirement; official click-to-chat | Contact permission, preview/missing-app states and honest action labels |
| Later | Classes, shifts, member hours display/broadcast UI, gate, wider hubs | Latest pilot scope excludes them | Keep broader docs without pilot navigation/placeholders |

P0 indicates proposed release-blocking importance, not consent to start implementation. Research alone selects no calendar component or full authentication stack; D117 explicitly selects Twilio Verify via Supabase's native adapter as the SMS planning route. No service purchased.

## Proposed end-to-end scenarios

### Staff/member appointment flows

1. Approved member opens their upcoming list on Android and iOS (store apps only, D146); only their records appear. An empty list offers assigned-trainer booking when eligible, with explicit zero-credit/inactive/no-assignment states (D098/D101–D102).
2. Authorized trainer books an own trainee on phone/desktop; consultant may book trainer sessions, receptionist cannot. Only receptionist/manager books consultant meetings (D100/D103); receptionist, manager or the meeting's consultant may move/cancel with confirmation and member notification (D122). Service duration and provider identity are authoritative, not changed through manipulated client fields.
3. Two staff race for the same provider interval: exactly one mutation succeeds; the losing form preserves input and explains the conflict. Different providers can book independently; overlapping appointments for the same member require a warning and booker confirmation (D123). D130 rejects member self-booking overlap with an explanation; staff keep D123 warn-and-confirm. Cross-branch provider overlap is denied.
4. Moving an appointment shows the old/new local time. A conflicting move fails with the original appointment intact. Repeated taps/retries do not create extra appointments or logical notices.
5. Cancel preserves audit and an explicit cancelled state; one logical cancellation event targets the member. A failed mutation emits no success notice. Members cannot move/cancel; trainer delete confirms audited credit return, default yes (D104–D105). Past/cancelled records stay visible, without attendance/no-show tracking (D107).
6. Permission revoked or account/branch changed while a detail form is open: save is denied, private caches cleared and no unrelated record is shown. Manipulated record IDs and staff-private fields do not bypass scope.
7. A network timeout after save cannot lead to blind duplicate creation: recover the idempotent request/result and show the current appointment. Online/offline/loading/error states have distinct text.

### Login, links and reminders

8. Google/email-password signup with verification/reset email (Apple when ready) works across mobile and staff Electron authentication handoff (earlier web flow revised by D146). Every route requires bound phone verification and pre-registered-phone admission; no magic-link route. Wrong account, expired code and revoked admission cannot expose records (D091–D095).
9. Android/iOS notifications allowed, denied and later revoked all leave appointment data usable. Test foreground, background, locked/terminated state and multiple registered devices. Do not claim every state must deliver at an exact time.
10. Appointment moved/cancelled before a due reminder: old job invalidated, current notice/reminder correct. Provider-accepted old pushes may still arrive; opening always retrieves authorized current state.
11. Duplicate workers/retries, out-of-order notices and temporary provider outages: stable logical delivery keys; bounded expiry/retries; no promise of device exactly-once. Invalid destinations retired; failed delivery does not roll back a booking.
12. Switch account/logout/remove approval, then open a queued notification: no private record/token leakage. Lock-screen copy omits unnecessary private details; logging/analytics never capture link secrets or full contact text.
13. Trainer per-appointment manual WhatsApp reminder (D116): Hebrew message/phone normalized correctly, user reviews/sends outside our app, missing number/session handled and return refreshes current state. Preparation/opening is not labeled delivery.

### Calendar and localization

14. Asia/Jerusalem DST boundaries, midnight/date rollover and device timezone different from gym timezone: displayed day/time stay consistent. No importing foreign default week/hours policies.
15. Long Hebrew names mixed with Latin titles, email and international phone fields remain legible. Locale switching changes presentation rather than booking instant or permission.
16. Keyboard-only Windows Electron with a screen reader, VoiceOver, TalkBack, large text, reduced motion and one-handed phone: complete creation/move/cancel without drag, color discrimination or precision tapping. Past records remain readable.
17. Dense overlapping events for different providers, empty days and long lists do not freeze navigation or hide current filters. Measure actual pilot volume before selecting complex resource views.

These will require meaningful domain/database and end-to-end tests when implementation is authorized. For planning, first walk the scenarios through synthetic annotated wireframes; do not write implementation-mirroring tests or claim a library passes them.

## Proposed measurement plan

| Metric | Proposed interpretation / target | Limit |
|---|---|---|
| Correctness/security | Zero known duplicate-booking, lost-original-reschedule or cross-user/tenant leaks in acceptance suite | Passing tests is not proof every production case is covered |
| Human task success | Representative members understand their next appointment; staff complete core tasks unaided | Set numeric success/time thresholds after first observations, not from competitor marketing |
| Windows Electron responsiveness | Measure startup, calendar/list interaction, memory and hangs in the packaged app | Earlier public-web Core Web Vitals gate revised by D146; choose budgets from actual staff Windows devices |
| Native quality | Record cold/warm startup, navigation jank, crash/hang rates by OS/device/build | Set budgets from actual devices; do not assert universal 60fps/crash-free performance |
| Notice pipeline | Event-to-job and job-to-provider timing, overdue jobs, provider rejection rate | Provider acceptance is not human receipt; separate OS-disabled cases |
| Usability friction | Wrong date/member/provider selections, repeated save attempts, login recovery failures | Use privacy-preserving counts; avoid raw user/session recording by default |
| Support/recovery | Staff can diagnose failed notice vs failed booking; chosen restore drill succeeds | Recovery objectives/incident owner still need selection |

Earlier [web.dev thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds) are historical web research, revised by D146. Mobile performance reference: [React Native performance](https://reactnative.dev/docs/performance.md). Notification evidence: [Expo receipts](https://docs.expo.dev/push-notifications/sending-notifications/), [FCM lifetime](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan).

## Planned human research and launch preparation

Proposed initial participants: staff who actually arrange trainer/consultant appointments, a manager/admission operator and members using both Android and iPhone; include varied Hebrew/English confidence and accessibility needs. This is a sampling recommendation, not a fixed statistical study or people already contacted.

Observe: staff booking on behalf of a member while conversing; move to another day; failed move; member signup/phone admission and assigned-trainer self-booking; next-appointment lookup; notification permission denial; stale reminder; required pilot trainer manual WhatsApp action. Ask participants to explain what changed, what they believe is confirmed and whom to contact. Record synthetic-task completion/errors/time and anonymized feedback with consent. Avoid leading questions such as “Was that easy?”

Before a real pilot: confirm staff admission/contact scope, service rules, remaining cancellation/credit details, notification privacy/expiry/retries, exact branch calendar constraints, business-owned accounts (D120), public-release reviewer access (D119), current store/privacy requirements, chosen infrastructure and support owner. Do not activate accounts, provision services, contact users or send messages during this planning phase.

## Added authentication scenarios for later validation

- All selected signup paths link to the member by verified staff-pre-registered phone, never names/emails; public signup alone grants no record or staff access (D091–D092).
- Google-to-SMS challenge cannot be replayed or reassigned; wrong account/phone, expired code, retries and resend limits have explicit recovery.
- Passkey setup can be declined; challenge/origin/RP verification, multiple credentials, lost-device recovery and credential revocation are planned.
- Membership deactivation is enforced on fresh login and protected requests, including existing sessions; an unavailable membership backend is not automatically interpreted as inactive.
- Known inactive users retain existing appointments/history/notices and a rejoin prompt. Every actor, including manager, is denied new bookings for them; no automatic cancellation (D098).
- Research real Israeli/international SMS sender/delivery/cost constraints, selected auth/native fit and applicable Apple sign-in requirements before integration.


[End-to-end audit](END_TO_END_AUDIT.md) adds admission/record administration, trusted identity linking, inactive notices, member-overlap policy, provider/service deactivation with future bookings, same-appointment overlapping moves, account/data lifecycle and launch ownership to planning coverage. Final policies and measurable release gates remain unchosen; these cases are not tests already passed.

## Added D090–D128 scenarios for later validation

- Active member books only their assigned trainer, within a published open period and at least trainer-set 6–36 h notice ahead (D114). Only that trainer can change the setting; manager/other-trainer edits are denied. Reject other trainers, unpublished periods and short notice; authorized staff are exempt from member minimum notice (D102).
- At zero workouts, member/trainer/consultant booking fails; only an authorized manager can override (D101). Race two last-credit bookings: one consumes the available workout; a rejected/conflicting/rolled-back booking consumes none. No inactive booking even with a manager override (D098).
- Trainer and manager delete confirmations default workout return to yes (D131); declining retains consumption, audit records the choice, and retries cannot return credit twice (D105). Failed moves preserve original appointment and credit state. Consultants record count and first-ever trainer assignment without creating billing/POS records.
- Weekly trainer and two-weekly consultant availability allow default/per-period edits before lock, reject period changes after lock, and start periods on Sunday and auto-publish/lock the Friday before (D106/D112–D113); test Friday 12:00 Asia/Jerusalem immediately before/at/after lock (D125). D147 confirms launch Sunday as the common two-week cycle anchor for every consultant. Existing sessions, stale clients and manager actions cannot silently bypass the chosen lock policy. Published open slots remain indicative until atomic booking confirms no overlap.
- Unregistered verified phone keeps its signed-up account pending, shows branch WhatsApp/re-check and cannot read member records. After any staff registers that phone, re-check links only to the matching member (D092–D094). Test international E.164 normalization and deny shared-phone/profile switching (D095).
- Staff SMS on each sign-in, or registered passkey replacement; optional enrollment can be declined. Lost-phone/all-credential recovery requires in-person manager verification, audit, record update and revocation of old sessions/passkeys (D096–D097).
- Member details cannot move/cancel even through direct API calls. Trainer opt-in selects trainer WhatsApp; otherwise branch fallback, and consultant meetings always branch (D104). Opening WhatsApp does not imply sending/delivery.

## Added D108–D116 scenarios for later validation

- Verify 24 h/2 h reminders, skipping offsets passed at booking. Hold reminders due 22:00–07:00 Asia/Jerusalem until 07:00 across DST; staff-caused change notices remain immediate (D108–D109). Drop held reminders whose 07:00 release is at or after appointment start, including equality (D127); remaining expiry/retry rules stay open.
- Verify push plus in-app inbox independently of push consent/delivery; SMS carries sign-in codes only. Enforce recipient/tenant/account/device isolation (D110).
- Staff booking/move/delete notifies the member; 1/0-workout thresholds notify the member; trainee self-booking notifies the trainer; trainers/consultants receive pre-lock reminders, Wednesday 18:00 Asia/Jerusalem before Friday lock (D111/D126). Race/retry credit changes without duplicate logical notices.
- Enter future availability ahead of time; auto-publish at Friday lock for Sunday periods. Notify assigned trainees for trainer publication and receptionists for consultant publication, with no cross-tenant/unrelated recipients (D112–D113).
- Consultant sets optional package expiry; expired workouts cannot be booked; manager can extend (D115). Deny unauthorized edits and atomically reject expired-credit bookings without consumption. Already-booked sessions after expiry remain and the trainer sees expired status (D128). Expiry is inclusive for the session start date in Asia/Jerusalem (D135); existing inactive/expired-funded sessions may move retaining original credit (D138).
- Trainer action opens a prepared trainee WhatsApp reminder; handle missing app/contact and repeated clicks. Opening never claims sending/delivery; no Business API in pilot (D116).

Remaining policy values/mechanics are recorded in the [updated audit](END_TO_END_AUDIT.md); these scenarios are planning coverage, not application behavior already verified.

## Added D117–D128 scenarios for later validation

These are proposed QA scenarios, not tests performed. Public whole-branch scope is confirmed: all staff and package-holding members from day one on Android/iOS plus staff-only Windows Electron (D145; web target revised by D146) (D118–D119). Use actual branch volume estimates for future load/recovery acceptance; numeric targets remain open. [Launch readiness](LAUNCH_READINESS.md) supplies release/operations blockers and required evidence.

- **SMS route (D117):** validate Twilio Verify through Supabase's native adapter for bound initial OTP and repeat staff sign-in, international destinations, resend/race/abuse limits and outages. Compare 019/Inforu quotes and plan Send SMS hook switching without changing verified identity/admission. No real SMS sent in planning.
- **Business/public release (D119–D120):** verify the user's business owns store/Supabase/SMS/domain accounts; public reviewer journeys, privacy/deletion/accessibility evidence and operational recovery have owners. Public signup never bypasses phone admission or grants staff rights.
- **Import correctness (D121):** synthetic template round-trip preserves E.164 including leading '+', remaining counts, optional expiry and trainer association; operator validation report/totals agree with the atomic result, manager approval binds to that report, and no app import screen/API exists (D140). Reject malformed/missing/duplicate/shared phones, invalid or negative balances, ambiguous dates and unknown/out-of-scope trainers. Exact correction rules remain open.
- **Import safety (D140 plus proposed safeguards):** operator run only; missing/stale manager report approval prevents apply. Failure in any row rolls back all business rows/credits; retry cannot duplicate credit. Validate cross-tenant scope, collisions/re-import and concurrent corrections; manual app fixes follow normal field grants. File retention, detailed correction/cutover and operational recovery procedure remain open.
- **Consultant changes (D122):** receptionist, manager and the meeting's consultant may move/cancel with confirmation and one logical member notice; unrelated consultants, trainers and members denied. Failed move preserves original; stale/repeated actions do not duplicate cancellation/notices.
- **Member overlap (D123):** same-member different-provider overlap warns and requires booker confirmation, including after a stale preview/concurrent change; provider overlap remains blocked. No confirmation means no save. D130 member self-book overlap rejects with an explanation and no debit or confirmation bypass; race two self-bookings to verify the serialized check.
- **Reassignment (D124/D133):** consultant/manager changes assignment, both trainers notified, old-trainer sessions retained. Old trainer reads only own retained sessions/history, no new-provider bookings or package details; exercise list/detail/contact/package joins and stale clients. Retained-session edit details still open. D136 single-session hand-off preserves assignment and notifies member/both trainers.
- **Clock boundaries (D125–D126):** Friday 11:59:59/12:00 and Wednesday 18:00 in Asia/Jerusalem across DST, retries and delayed workers; auto-publication/lock and provider reminders occur once logically. Consultant launch-Sunday anchor is confirmed for all consultants (D147).
- **Held reminders (D127):** appointment start before/equal to 07:00 drops the held reminder; later start remains eligible subject to current state. Moved/cancelled/version-changed targets stay obsolete.
- **Expiry (D128/D135/D138):** session start on inclusive local expiry day qualifies, next date fails new funding. Existing inactive/expired-funded moves keep original debit; a selected package-funded cancel return goes to the original expired package, unusable for new bookings; no-return retains the debit, audited. D142 override cancellation instead reverses the override and adds no workout. D141 permits move/cancel after start only as an audited scoped-manager correction. Manager extension creates no credit. Exercise default-yes manager return, no-return audit/idempotency, expiry-order selection/no-expiry last; D148 confirms older purchase first on equal expiry (including two no-expiry packages) and every returned workout to its source package.

## D129–D140 planning authority

Additional future acceptance cases for D147–D154: all consultants share the launch-Sunday cycle across year/DST boundaries; equal-expiry and two no-expiry packages select older purchase, including imports where import order differs from purchase order; unknown source order must surface for reconciliation. Selected returns go to the original package, including expired packages; no-return and override reversal remain separate. For every signup route and staff/member role, masculine/feminine Hebrew variants follow the profile; staff text about a member follows that member. D152 requires prefer-not-to-say/slash fallback and self-service Account editing at any time for members and staff; verify persistence after sign-in on phone/Electron, own-account authorization, enum validation, stale-version rejection, updated_at/version changes and no admission/grant changes; cover unknown imported preferences without guessing gender. Verify manager-only tenant/branch-scoped regular/date-hours edits on phone/Electron; Saturday’s two windows and closed gap; special-date replacement/closure/default shrinkage; preserved trims; existing-booking conflict review without cancellation; concurrent revisions; no member hours screen. D153 tests reject direct API create/move/hand-off/duration changes outside current effective branch hours for every role, including manager and zero-credit overrides. Cover regular/date replacement precedence, closures, Saturday gap, exact opening/closing containment, start inside/end outside, Asia/Jerusalem DST and a manager changing that date's hours before retry. Cover draft/locked/published/explicit replacement availability and hours-edit races using the shared guard; no warning-confirmation bypass. Failed moves/hand-offs retain original appointment, funding, provider reservation, reminders and outbox. D154 tests shrink regular and special-date hours with existing appointments: retain bookings/credits/reservations/reminders and derive flags only for affected confirmed appointments; special overrides shield dates from unrelated regular edits. Verify provider-own/manager-scoped conflict-list visibility and denied member/reception/foreign-tenant access, current hours revision, and flag removal after a valid move, cancellation or hours re-expansion. Removed time disappears from bookable results even against locked snapshots/replacements. No automatic cancellation/refund; explicit cancellation uses existing credit rules and post-start corrections retain D141 restrictions. These are future acceptance scenarios, not executed product tests.

Additional future acceptance cases: authorized staff draft booking succeeds while member draft booking fails; template/period edits removing booked draft time roll back; publication preserves booking/credit without duplicate creation notices. A new provider receives only the regular Friday publication notice (D129/D134/D139). Hand-off rejects unpublished/occupied targets and rolls back; success notifies member/both trainers and preserves assignment (D136). Managers add/deactivate staff and grant/revoke several scoped roles; revoked roles lose current access while other roles are independently checked (D137). These are planned, not executed tests.

For pilot booking, credits, availability, staff administration and import, read [pilot rules](README.md) and [model/API questions](DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D147/D148 confirm the shared launch-Sunday consultant anchor, older-purchase tie-break and refund-to-source; D150/D151 confirm branch hours as maximum slots and manager-maintained dated exceptions. D152 confirms slash fallback and self-service Account editing; D153 blocks appointments outside effective branch hours for every role; D154 retains and flags existing out-of-hours bookings for providers/managers without automatic cancellation/refund. Remaining gaps are listed there. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## D141–D142 validation additions

These are planned scenarios, not executed product tests.

- **Past move/cancel (D141):** exercise trainer sessions and consultant meetings just before and after the original start. After start, otherwise-authorized trainers, consultants and receptionists receive `APPOINTMENT_IN_PAST`; members remain denied under D104. Only a currently authorized manager within scope succeeds, with before/after audit and required member notices. Recheck time after lock acquisition so a queued command cannot bypass the rule; denial/failure preserves booking, credit, reminders and outbox. Duration-only past-edit grants remain separate and unresolved.
- **Override cancellation (D142):** cancel a zero-credit manager-funded session and reverse exactly its override debit with no package return or added workout, including after later package purchase and either package-return choice. Race/retry cancellations and confirm a single reversal; rollback leaves override and booking intact. Apply D141 after start. For package funding, selected return reverses the original debit even if expired; no-return retains it, audited (D105/D131/D138).

## D143–D146 validation additions

- Verify every role's authorized workflows on both Android and iOS, plus every trainer/consultant/receptionist/manager workflow in packaged Windows Electron. Members have no desktop/public web UI; the API host serves no member UI (D146).
- Check mostly white light mode with black/yellow accents; yellow is never text on white. Check inverted white/black dark mode, retained yellow, system-following behavior and Account light/dark/system override, including restart, RTL and contrast. Exact tokens remain proposals.
- Validate Electron auth/OTP/email callback and optional passkeys, logout and secure credential storage, external WhatsApp actions, inbox refresh and API compatibility. Renderer/IPC boundaries, navigation and external-link handling need a security design and packaged-runtime evidence.
- Plan business-controlled Windows code signing certificate, installer install/uninstall/upgrade and auto-update channel checks, including signature verification, interrupted/failed updates and recovery. Supported Windows versions, tooling, distribution/update hosting and desktop notification transport remain open. No builds or tests have occurred.
