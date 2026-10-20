# Gym classes and phone notifications — planning notes

> Later/broader gym-product planning. The latest first pilot is [individual appointments and notifications only](pilot/README.md); this document does not add its features to that pilot.

October 11, 2026. Status: proposal supporting the current written design. No code, SQL migrations, contracts, jobs, or integrations have been implemented. Israel-first is a confirmed project requirement. Broader planned scope is appointments/class signup and phone notifications; the first pilot excludes classes; Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## Confirmed versus open

Confirmed: the gym has different classes; gym members can sign up to them; classes follow a weekly schedule that changes occasionally. Individual appointment providers include personal trainers, consultants, salespeople, and other services. Mobile notifications must support both time-based and action-based triggers.

Confirmed later: weekly cards show class/teacher/time and enrolled/total capacity; teachers see upcoming assigned classes and participant rosters with WhatsApp reminder actions. Pilot trainer-session creation follows D102–D103, including member assigned-trainer self-booking; staff booking/moving/deletion notifies the member (D111). Hebrew default and English secondary are confirmed. See [current flows](STAFF_MEMBER_FLOWS.md). Open: numerical class capacities, waitlists, room/equipment constraints, membership source and freshness, cross-branch/class eligibility, signup/cancellation deadlines, attendance/no-shows, override powers, and handling enrollments when a session changes. Pilot signup is Google/email-password, Apple later, with verified staff-pre-registered-phone admission (D091–D095); magic links are dropped. Later authoritative class-membership linking remains open.

Pilot notification rules (not automatic class policies): Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.

## Proposed domain boundaries

| Concept | Purpose | Important distinction |
|---|---|---|
| Individual appointment | One customer books an offering/provider time | Exclusive provider resource interval |
| Class template/series | Defines regular weekly local schedule | Not the actual event customers enroll in |
| Dated class session | Actual class occurrence, branch, instructor, time, version/status | Reserves the provider once; changes are deliberate |
| Class enrollment | One eligible member signs up for a session | Place/attendance state, not another provider reservation |
| Eligibility adapter | Reads the gym's authoritative membership/branch/class rights | Does not implement payment or membership billing |
| Notification event/job | Action message or timed reminder for an authorized recipient | Delivery does not determine whether a booking succeeded |

These are conceptual entities, not approved table/endpoint names. The earlier 18-table booking sketch remains historical context and needs revision before any expanded migration/contract plan.

## Resource consistency

An instructor leading a group class must conflict with an overlapping individual appointment for that same provider, globally across branches. A provider reservation belongs to one appointment or one class session. All class members reference that session; enrollment does not duplicate the resource reservation. Later room/resource needs are distinct from membership places and must not be inferred without a real gym requirement.

For finite classes, concurrent enrollment/cancellation must serialize the capacity decision. Unique active enrollment and idempotency prevent duplicate seats. A full-class response is a class-capacity conflict, not a trainer-availability conflict. Reducing capacity below enrollment must have an explicit policy; do not silently delete members. Any recurrence exception or edit should preserve past session/enrollment history.

## Weekly schedules and Israel

Resolve recurring class rules in `Asia/Jerusalem`; generate/publish actual dated sessions with authoritative instants. Decide the booking horizon and how an administrator handles ambiguous/nonexistent DST local times before implementing recurrence. Real gym weekdays, holidays, local week layout, and Hebrew/RTL content should drive presentation; exact defaults are not approved.

Schedule changes can mean one session, future sessions from an effective date, or the recurring template for unpublished occurrences. Display the scope explicitly to staff. Avoid changing enrolled sessions as a side effect of editing a template. Confirm whether changed sessions retain enrollments automatically, require customer reconfirmation, or are cancelled/recreated.

## Proposed notification flow

```text
Booking/enrollment/schedule transaction
  -> committed domain event + outbox
  -> recipient and preference evaluation
  -> durable notification job
  -> bounded dispatcher with retry/deduplication
  -> selected phone delivery mechanism
  -> app opens and fetches current authorized state

Timed reminder job
  -> due-time claim
  -> recheck current booking/session/enrollment status and version
  -> skip obsolete/cancelled/unauthorized work
  -> submit with stable logical delivery key
```

Logical deduplication key proposal: organization + booking/session event or reminder occurrence + recipient + message type/channel. For reminders, include the relevant version and intended send time. A class change captures its authorized affected recipients; cancellation notices must still reach people whose enrollment was just cancelled. Do not filter them out merely because they are now inactive. Recipient selection and retries must remain tenant-scoped.

Rescheduling/cancellation invalidates unsent old reminders. A cancellation message differs from the invalidated reminder. If a provider has already accepted a message, it may still arrive; the app fetches current state when opened and never acts on stale payload data as authority. Retries should not silently create duplicate jobs, and provider receipts should be reconciled when supported. No exactly-once or exact-minute-arrival guarantee is claimed.

Pilot offsets, already-passed-offset skipping and quiet hours follow D108–D109 above; D127 drops quiet-hours-held reminders that would arrive at or after appointment start; maximum retry age and other expiry rules remain open. For later classes, decide reminder timing/quiet hours and whether preferences can suppress cancellation/change notices. Choose one authoritative reminder strategy so server push and local OS schedules do not create duplicate reminders.

Push is confirmed for the pilot (D110); device tokens are delivery destinations, not user identities or authorization proof. Validate registration against the signed-in account/installation, detach on logout/account switching, retire invalid tokens, and keep sensitive information out of lock-screen payloads. Notification failure or denied permission must not remove access to current appointments/class enrollments in the app.

## Meaningful future verification

- Class capacity with simultaneous signups; independent sessions; duplicate/idempotent enrollments and cancellation releasing a place.
- Cross-tenant member/session/provider references denied; invalid/expired membership denied according to the chosen policy.
- One resource reservation per group session; overlapping individual appointment or other class for the same provider denied.
- Weekly schedule edits preserve history and apply the selected enrollment/capacity/change-notice policy.
- Rescheduled/cancelled appointments and sessions suppress obsolete timed reminders; new current reminders remain valid.
- Duplicate workers/provider retries, stale message deep links, class recipient fan-out, account switching, and wrong-tenant push registration.
- Notification delivery failure leaves the booking committed; disabled notification permission still leaves current booking state accessible.
- `Asia/Jerusalem` DST, real branch hours/exceptions, ILS amounts, and Hebrew-default RTL and secondary English/LTR layouts tested when implemented.

These are planned acceptance cases, not tests claimed to pass. Membership integration and notification provider details must be discovered before their final contracts are written.

## Latest pilot event refinements — D122–D128

D122 permits receptionist, manager and the meeting's consultant to move/cancel consultant meetings with confirmation and member notice. D124 permits consultant/manager trainer reassignment, notifies both trainers and retains future old-trainer sessions until changed. These events do not imply class or employee-shift capabilities.

Availability locks and auto-publishes Friday 12:00 Asia/Jerusalem before Sunday start; trainer/consultant reminders run Wednesday 18:00 (D125–D126). D183: a consultant week locks nine days before it starts (Friday 12:00), with its reminder the Wednesday before that; there is no cycle anchor. D127 drops quiet-hours-held reminders arriving at/after appointment start. D128 keeps booked sessions after package expiry and shows the trainer expired status; expiry blocks new funding after the inclusive Asia/Jerusalem session-start date (D135), while D138 allows moves preserving original credit. Different-provider member overlaps require warning/confirmation, while provider overlap stays blocked; D130 rejects overlapping member self-booking instead of offering confirmation. Do not transfer these pilot rules to later class enrollment without a decision.

## Current pilot refinements — D129–D140

Authorized staff may book draft open availability before Friday publication; members wait for published periods. Draft/template edits cannot remove already-booked time (D129). Member self-booking that overlaps another appointment is rejected with an explanation (D130); staff keep D123 warn-and-confirm and provider overlap stays blocked.

Trainer and manager cancellation confirmations ask whether to return credit, default yes, audited (D105/D131). Funding uses the soonest-expiring eligible package, no-expiry last (D132); D148 confirms older purchases first for equal expiry dates (including two no-expiry packages) and every returned workout goes to its source package. Expiry is inclusive for a session starting on the expiry date in Asia/Jerusalem (D135). Moving an existing inactive-member or expired-funded session is allowed, preserving its original credit; if credit return is selected, cancellation returns to the original package even if expired, where it cannot be reused (D138). After an appointment's start time has passed, only a manager within authorized scope may move/cancel it, with the correction audited (D141); other otherwise-authorized staff receive `APPOINTMENT_IN_PAST`. D142 resolves override-funded cancellation: reverse the zero-credit manager override, adding no workout to any package. For package-funded cancellations, D138 returns to the original package only when the D105/D131 return choice is yes; no-return leaves the debit intact and is audited.

After reassignment, the old trainer sees only sessions still with them and their own history; new bookings and package details belong to the new trainer (D133). A trainer may hand off one of their sessions to another trainer’s open published slot with confirmation; notify the member and both trainers, and keep assigned trainer unchanged (D136). Managers add/deactivate staff and assign/remove multiple roles per person within scope (D137).

Defaults start at maximum slots and providers trim/edit upcoming periods before lock (D139). D150 confirms maximum slots mean branch opening hours: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00, Asia/Jerusalem. Managers maintain regular hours and per-date special hours/closures; provider defaults shrink to the special hours on those dates (D151). D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 keeps affected existing appointments and flags them for providers and managers to move or cancel; no automatic cancellation/refund. Removed time is no longer bookable, including locked/published availability and explicit provider replacements. Manager hours maintenance supports pilot booking; member hours display and broadcasts remain deferred. Deliberate provider clearing or a manager-set dated closure may yield empty effective availability (D139/D151); missing configuration is an error. New providers get no special first-availability notice; regular Friday publication notifies usual recipients (D134). D147 confirms the shared launch-Sunday consultant-cycle anchor.

D140: developer/Claude runs a template import as one all-or-nothing batch; a manager reviews and approves its validation report before go-live. There is no in-app import screen; post-launch fixes use authorized manual app actions. Exact mapping, cutover, correction/re-import safeguards and operational approval capture remain planning work. No import, product implementation or readiness approval occurs here.
