# Permissions

> Current pilot authority: D090–D142 for the booking rules below; D380 (role-based appointment visibility, 2026-11-07) narrows the viewing row. Use [pilot scope](pilot/README.md), [authentication](pilot/AUTHENTICATION.md), and [audit](pilot/END_TO_END_AUDIT.md). The current matrix below supersedes older staff-only trainer-session rules (D044). Every grant remains tenant/branch/ownership/field scoped.

## Pilot role capability matrix

| Capability | Member | Trainer | Consultant | Receptionist | Manager |
|---|---|---|---|---|---|
| View appointments | Own existing/history, including inactive | Only appointments they give, not their trainees' sessions with other trainers or consultant meetings; after reassignment only own retained sessions/history, no package details (D133, D380) | Own, plus all consultants' and trainers' in the branch with full details (D380) | All consultant meetings (D260, D380); all tours, their own and other receptionists' (D382, D396) | Managed scope; the manager family sees everything (D380, D288) |
| Book, move or cancel tours, correct the guest's details, mark came and joined (D382, D396-D404) | No | No | No | Their own tours only; moving and cancelling not after the tour starts; correcting the guest and marking also after it | Branch, vice and area managers (assigned branches) and the chain admin: any receptionist's, also after start, audited (D397); the fitness manager only sees tours |
| Book trainer session | Own assigned trainer; unexpired credit, published/open period and trainer-set 6–36 h notice (D101–D102/D114–D115) | Own trainees (D103) | For member (D103) | No (D103) | Yes (D103); the zero-credit override was removed by D303 |
| Move/delete trainer session | No (D104) | Before start has passed only (D141); own sessions; confirmed published-slot hand-off (D136); default-yes audited delete credit choice (D105) | No move/delete grant in D103 | No (D103) | Yes within scope; audited default-yes cancel credit choice (D131) |
| Move/cancel after appointment start has passed (D141) | No | No | No | No | Managed scope only; audited correction |
| Book consultant meeting | No | No | No | Open consultant availability (D100) | Yes (D100) |
| Enter purchased workout count / first trainer assignment | No | No | Yes (D101) | No | Yes (D103) |
| Reassign member trainer | No | No | Yes (D124) | No | Yes (D124) |
| Move/cancel consultant meeting | No | No | Before start has passed only (D141); own meeting, confirm and notify member (D122) | Before start has passed only (D141); confirm and notify member (D122) | Yes within scope, confirm and notify member (D122) |
| Default/per-period provider availability | No | Own; weekly (D106) | Own; weekly, two weeks ahead (D106/D183) | Reads consultant periods (R-05); never edits | Managed branch, unlocked drafts, reason + audit (D185) |
| View/manage standing appointments | No | Own provider profile; own current trainees; create/change/stop (D188–D191) | No | No | Any trainer provider in managed branch; writes require reason + audit (D188) |
| Register member phone | No | Yes | Yes | Yes | Yes (D094) |
| Revoke admission / set active-inactive / in-person recovery | No | No | No | No | Yes; audited, revoke old sessions/passkeys on recovery (D094/D097) |
| Add staff; turn access to a branch off and on; grant/remove multiple roles | No | No | No | No | Yes within scope (D137; access per branch is `staff.access`, D499) |
| Approve import validation report | No | No | No | No | Yes (D140); operator runs batch outside app |
| Manage type catalog | No | No | No | No | Yes (D099) |
| Set trainee self-booking minimum notice; trainer WhatsApp contact preferences | No | Own setting only, 6–36 h (D114); own contact (D104) | No | No | No; only the trainer changes them (D114/D104) |
| Set optional package expiry / extend expiry | No | No | Set optional expiry (D115) | No | Extend expiry (D115) |
| Open prepared appointment WhatsApp reminder | No | Own trainee appointment; contact scope (D116) | No grant in D116 | No grant in D116 | No additional grant in D116 |
| Change appointment duration | No | Authorized appointment | Authorized appointment | Authorized consultant appointment | Managed scope (D099) |

No actor may create new bookings for inactive members (D098), including managers. Zero workout credit blocks trainer booking for every role; the manager override (D101) was removed by D303, and a free workout or a free-workout request replaces it. Expiry blocks new bookings; already-booked sessions after expiry stay and the trainer sees the expired package (D115/D128); no expiry bypass is inferred from the zero-credit override. Weekly trainer and weekly-ahead consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. D183 replaces the consultant two-week cycle: each consultant week (Sunday to Saturday) locks and publishes nine days before it starts, so members see about two weeks of consultant times. Staff have no D102 member minimum-notice restriction; open availability and provider double-booking prevention still apply. D100 specifies consultant-meeting creation; D122 permits receptionist, manager and the meeting's consultant to move/cancel with confirmation and member notification. “No grant” is not permission to infer one from provider category.

Members keep existing appointments/history/notices when inactive, cannot move/cancel, and contact the opted-in trainer WhatsApp or branch fallback; consultant meetings use branch WhatsApp (D098/D104). Trainer/manager delete confirmation asks whether to return the workout, default yes, audited (D105/D131). Past/cancelled records remain, without attendance tracking (D107). Staff SMS each sign-in or registered passkey follows D096; identity proof alone grants no staff role.

## Pilot notification recipients and contact actions

Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot. Authorize inbox reads, destinations and targets separately; receiving a notice grants no new record/contact permission.

Standing occurrences use normal member booking notices. Skip notices (`standing_occurrence_skipped`) go only to the series trainer by push/inbox, never the trainee; worker skips notify, while an own-trainer save returns skip results without an extra notice. Out-of-hours notices (`standing_occurrence_outside_hours`) go to the booked appointment's current trainer/provider, once per appointment; the booking remains flagged for review. Recipient access is rechecked. Managers receive no additional standing notice merely for managing the series (D190). Change/stop defaults to keeping booked appointments; cancellation returns credits only for future confirmed sessions still with the series trainer, preserving handed-off sessions (D191).

## Earlier cross-branch proposal — superseded for pilot appointment capabilities

Sources: explicit cross-branch user example M013; proposed matrices and enforcement M014, M018, M022. Separate role capability from organization/branch scope and customer ownership. The table consolidates assistant defaults; sensitive-field and override rules remain to be confirmed.

## Access model

An organization is the tenant. Staff authenticate individually and have an organization-specific membership and branch assignments. Customer home branch, staff assigned branch, and area-manager branch set must be represented separately. A shared customer profile is organization-wide, but edit authority depends on scope; having read access does not imply edit access.

The explicit user example (revised by D408, 2026-11-10: branches are isolated, so reception no longer reads other branches' cards): a reception salesperson can view customer cards from other branches but cannot edit them; an area manager managing several branches can edit within that area. No user may cross into another chain's data merely by changing IDs or request parameters.

| Action | Customer | Reception | Branch manager | Area manager | Chain administrator |
|---|---|---|---|---|---|
| View customer card | Own permitted fields | Authorized chain view | Authorized chain view | Authorized chain view | Authorized organization |
| View own appointments | Own | Staff calendar within granted scope | Managed scope | Managed scope | Authorized organization |
| Create booking | Superseded by pilot trainer-session self-booking (D102) | Assigned branch, on behalf of customer | Managed branch | Assigned managed branches | Authorized organization |
| Cancel/reschedule | No member move/cancel (D104) | Assigned branch | Managed branch | Assigned managed branches | Authorized organization |
| Edit customer information | Own permitted fields | Assigned branch | Managed branch | Assigned managed branches | Authorized organization |
| Manage provider schedule | No | No by default | Managed branch | Assigned managed branches | Authorized organization |

M022 displayed a dash for staff under “view own appointments”; the staff-calendar entries here express the separate staff calendar capability and do not imply unrestricted access to every customer's appointments. Cross-branch customer-card viewing must not automatically expose all private booking, payment, health, or other sensitive data.

## Enforcement

- Check authentication, current organization, capability, allowed branches, resource tenant consistency, ownership, and field permissions on the backend for every lookup/list/mutation.
- Scope by server-side role and branch assignments. Do not trust user-supplied tenant/branch IDs or hide-button-only security.
- Apply database constraints and defense-in-depth RLS on exposed tables. Test authenticated, unauthenticated, customer, and staff paths.
- Never expose service-role credentials to clients. Privileged database functions need narrow grants and controlled search paths.
- Enforce prompt revocation when staff branch assignments change; long-lived JWT claims alone are insufficient for mutable authorization.
- Keep audit history for appropriate access/modifications; exact retention, event fields, and privacy access requirements remain unresolved.
- Reserve refunds/payment overrides/terminal control for explicit authorized scopes when those future modules are built. Do not infer a refund grant from a general editing role.

## Open policy questions

The shared profile has no single branch owner for every field. Define whether editing a customer is based on home branch, managed relationship, current booking branch, or field ownership; the historical example gives the intent but not a complete predicate. Define how receptionist chain-wide read access is assigned versus `staff_branch_access.can_view`, permitted sensitive fields, customer self-edit fields, field-level manager override authority and read/contact fields beyond the pilot matrix. D090/D103 now specify the pilot trainer role and own-trainee powers; platform-support access remains unspecified.

## Test matrix

1. Reception can read an authorized other-branch card but cannot change it.
2. Area manager can modify assigned branches, cannot modify unassigned branches, and loses access promptly after reassignment.
3. Customer cannot read or change another customer's appointment/profile.
4. Same role in another organization receives no access; test direct record IDs, list filters, join paths, and database policies.
5. Schedule maintenance requires the right capability and branch/resource scope.
6. Staff booking on behalf of a customer validates that customer and offering belong to the same organization and appropriate branch.
7. Direct reservation mutation and unauthorized privileged-function execution are denied.
8. Sensitive fields remain hidden when ordinary card viewing is allowed.
9. Future payment tests: unauthorized refunds and another branch's terminal control are denied.

Items extending the original acceptance examples into direct database/join/field tests are handoff verification recommendations, not additional claimed historical decisions.


## Earlier access/content boundaries — superseded scope

Earlier scope included mobile-displayed entry QR and gym promotions; both are later roadmap, excluded from the first pilot. Gate entry requires an identified eligibility source, branch/gate scope, reader authentication, and revocation/expiry/replay semantics. App exit and website gate controls are absent. Appointment ownership alone must not imply entry eligibility. Exact gate privileges, staff fallback, and content publishing permissions are proposals to define with the user and supplier. A client-provided mobile flag is not a security boundary. See the current customer-channel design draft for details; do not claim a finalized access-control policy.

## Broader classes and notifications — outside first-pilot class scope

Later scope defers gate/content work and includes class enrollment plus phone notifications. Pilot admission uses staff-pre-registered verified phones after phone-number-plus-WhatsApp-code sign-in (D376, which removed the Google, email-and-password and Apple sign-in of D091). Optional passkeys and manual activity status are covered in pilot/AUTHENTICATION.md. Real membership-backed class rights are later. Authentication/approval never automatically grants staff powers, cross-tenant rights, class membership eligibility, or future entry rights. Existing member source and pilot class-eligibility rules remain to be clarified.

Class session/roster editing, enrollment, notification recipients/device registration, pilot approval/revocation, and weekly changes require organization/branch/customer/capability enforcement. Bookable salesperson classification is not a reception/admin grant. Full contracts and policies remain in planning; no app behavior has been implemented.

## Current experience authorization clarification — October 11, 2026

D102 supersedes D044 for assigned-trainer self-booking; enforce credit, published open slots and trainer-set 6–36 h notice, changeable only by the trainer (D114), and unexpired workouts (D115) on the backend. Other creation follows D100/D103. Members cannot move/cancel (D104). Staff calendars remain tenant/branch/capability scoped. Teachers see their assigned class sessions and necessary roster fields; assignment changes revoke access. Member weekly cards show counts, not other participants' identities. WhatsApp actions disclose a contact destination, requiring an explicit contact-use grant even if the number is visually hidden. Verified-phone admission does not grant staff or membership rights. See [current flows](STAFF_MEMBER_FLOWS.md).


## Employee work schedules — current added scope

Member status grants no work-schedule access; reject member-only access at every backend operation, list/query and database policy. Verified employees submit/edit their own availability before the authoritative deadline and read published colleague shifts for their authorized department(s). Scheduling managers draft/publish and view all departments within assigned branch/organization scope. Client-selected department/branch IDs never grant access. Department affiliation, provider category and manager capabilities are distinct. Proposed: colleagues cannot read raw availability/private notes or unfinished drafts. Multi-team membership and delegated manager scope remain open. [Employee scheduling](EMPLOYEE_SCHEDULING.md) contains the current design.


## Opening-hours and announcement permissions

Members read the resolved published hours and active announcements for their authorized branch audience; they cannot edit or publish either. Manager hours/announcement capabilities stay organization/branch scoped and distinct from department schedule access. Drafts, employee-only content, private notes and member data must not leak through member broadcasts. Validate audience on list/read/publish and render manager text safely. [Hours and announcements](OPENING_HOURS_AND_ANNOUNCEMENTS.md) records open audience and publication rules.

## D121/D123/D124 authorization refinements

Staff get a warning and must confirm different-provider overlaps for the same member (D123); member self-booking instead rejects an overlap with an explanation (D130), without a confirmation bypass. Provider overlap remains blocked. Recheck staff confirmation freshness in the transaction.

Consultants/managers may change the assigned trainer within scope; keep future sessions with the old trainer until explicitly changed and notify both trainers (D124). D133 limits the old trainer to sessions still with them and their own history; exclude new bookings and package details. Retained-session read does not itself confer trainee-wide edit/contact authority. D136 separately allows a trainer to hand off their own session to another trainer's published open slot, with confirmation and member/both-trainer notices, keeping assignment unchanged.

D121/D140 require a developer/Claude-operated atomic template batch after validation, with manager review/approval of the report before go-live; no in-app import screen. Post-launch fixes use normal manual app grants. Field correction, duplicate/merge/re-import and cutover safeguards remain open; phone registration is not bulk credit/activity/staff authority. Record operator and approving manager separately, validate scope/trainer references and protect temporary files. D137 gives managers staff/role administration with multiple roles; D120 business account ownership alone grants no application role.

The no-charge rule (plan 32, D301, D311-D314). The five credit permissions above are the matrix and it is unchanged: `credits.cancel_no_charge` (M, A, X), `credits.request_no_charge` (T, C, V, F), `credits.grant_free_workout` and `requests.decide_free_workout` (the manager family M, V, F, A, X), `credits.request_free_workout` (T, C, R) and `requests.decide_no_charge` (M, A, X). Every no-charge cancellation of a trainer or couples session needs approval; no notice period returns a workout automatically. Roles with `credits.cancel_no_charge` choose to return the workout themselves. Roles with only `credits.request_no_charge` cancel with the workout used and may file a request that a role with `requests.decide_no_charge` approves or rejects. The rule covers workouts only; counselling and consultant meetings keep the return choice (D312, D131). Nobody decides their own request (D313). A requester who loses the requested role keeps open requests and gets the decision notice, but cannot withdraw (D314). A consultant holds `credits.request_no_charge` but cannot use it today, because consultants cancel only their own consultant meetings. The zero-credit booking override no longer exists (D303); a staff member who cannot book for lack of credit asks for a free workout, which the manager family grants or approves.

## Current pilot refinements — D129–D140

Authorized staff may book draft open availability before Friday publication; members wait for published periods. Draft/template edits cannot remove already-booked time (D129). Member self-booking that overlaps another appointment is rejected with an explanation (D130); staff keep D123 warn-and-confirm and provider overlap stays blocked.

Trainer and manager cancellation confirmations ask whether to return credit, default yes, audited (D105/D131). Funding uses the soonest-expiring eligible package, no-expiry last (D132); D148 confirms older purchases first for equal expiry dates (including two no-expiry packages) and every returned workout goes to its source package. Expiry is inclusive for a session starting on the expiry date in Asia/Jerusalem (D135). Moving an existing inactive-member or expired-funded session is allowed, preserving its original credit; if credit return is selected, cancellation returns to the original package even if expired, where it cannot be reused (D138). After an appointment's start time has passed, only a manager within authorized scope may move/cancel it, with the correction audited (D141); other otherwise-authorized staff receive `APPOINTMENT_IN_PAST`. D142 resolves override-funded cancellation: reverse the zero-credit manager override, adding no workout to any package. For package-funded cancellations, D138 returns to the original package only when the D105/D131 return choice is yes; no-return leaves the debit intact and is audited.

After reassignment, the old trainer sees only sessions still with them and their own history; new bookings and package details belong to the new trainer (D133). A trainer may hand off one of their sessions to another trainer’s open published slot with confirmation; notify the member and both trainers, and keep assigned trainer unchanged (D136). Managers add/deactivate staff and assign/remove multiple roles per person within scope (D137).

Defaults start at maximum slots and providers trim/edit upcoming periods before lock (D139). D150 confirms maximum slots mean branch opening hours: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00, Asia/Jerusalem. Managers maintain regular hours and per-date special hours/closures; provider defaults shrink to the special hours on those dates (D151). D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 keeps affected existing appointments and flags them for providers and managers to move or cancel; no automatic cancellation/refund. Removed time is no longer bookable, including locked/published availability and explicit provider replacements. Manager hours maintenance supports pilot booking; member hours display and broadcasts remain deferred. Deliberate provider clearing or a manager-set dated closure may yield empty effective availability (D139/D151); missing configuration is an error. New providers get no special first-availability notice; regular Friday publication notifies usual recipients (D134). D147 confirms the shared launch-Sunday consultant-cycle anchor.

D140: developer/Claude runs a template import as one all-or-nothing batch; a manager reviews and approves its validation report before go-live. There is no in-app import screen; post-launch fixes use authorized manual app actions. Exact mapping, cutover, correction/re-import safeguards and operational approval capture remain planning work. No import, product implementation or readiness approval occurs here.

## Roles and permissions: plan 30 (D288-D290, D297, D304)

This section is the maintained permission table. Where it differs from the five-role matrix above (written for the single D090 manager), this section controls. The source of truth in code is `ROLE_PERMISSIONS` in `packages/booking-domain/src/roles.ts`; the design is `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` section 3.

**Roles.** The stored and wire value `manager` means **branch manager** (existing grants keep their meaning). New stored values: `vice_manager`, `fitness_manager`, `area_manager`, `chain_admin`. Area managers and chain admins hold one grant per branch, like every other role, and have no screens yet (D289). The platform operator is not a staff role. The manager family is `manager`, `vice_manager`, `fitness_manager`, `area_manager`, `chain_admin`.

Permissions listed per role (an empty cell means not granted). Trainer and consultant rows marked "relational" also need the relation (own current trainees, own meetings) that `entitled()` in `packages/booking-domain/src/permissions.ts` keeps. Columns: T trainer, C consultant, R receptionist, M branch manager, V vice, F fitness, A area, X chain.

| Permission | T | C | R | M | V | F | A | X |
|---|---|---|---|---|---|---|---|---|
| `appointments.manage_workouts` | relational | book only (D103) | | yes | yes | yes | yes | yes |
| `appointments.manage_consultant_meetings` | | own (relational) | yes | yes | yes | yes | yes | yes |
| `appointments.correct_after_start` (D141) | | | | yes | yes | yes | yes | yes |
| `credits.cancel_no_charge` | | | | yes | | | yes | yes |
| `credits.request_no_charge` | yes | yes | | | yes | yes | | |
| `credits.grant_free_workout` | | | | yes | yes | yes | yes | yes |
| `credits.request_free_workout` | yes | yes | yes | | | | | |
| `requests.decide_free_workout` | | | | yes | yes | yes | yes | yes |
| `requests.decide_no_charge` | | | | yes | | | yes | yes |
| `packages.sell` | | yes | | yes | yes | yes | yes | yes |
| `packages.sell_counselling` | | yes | yes | yes | yes | yes | yes | yes |
| `packages.extend_expiry` | | | | yes | yes | yes | yes | yes |
| `price_list.read` | | yes | yes | yes | yes | yes | yes | yes |
| `price_list.edit` (D310; the operator also edits, through `app.operator_set_price` and `app.operator_retire_price`) | | | | | | | | yes |
| `history.read_amounts` | | yes | yes | yes | yes | yes | yes | yes |
| `history.read_counts` | yes (see note) | yes | yes | yes | yes | yes | yes | yes |
| `reports.branch_totals` | | | | yes | yes | yes | yes | yes |
| `members.register` (D094, D466) | | | yes | yes | yes | | yes | yes |
| `members.edit_names` (D442, D467) | own trainees (relational) | yes | yes | yes | yes | yes | yes | yes |
| `members.edit_client_number` (D305) | | | | yes | yes | | yes | yes |
| `members.reassign_trainer` (D124) | | yes | | yes | yes | yes | yes | yes |
| `members.couples` (D205) | | yes | | yes | yes | yes | yes | yes |
| `members.activity` (D098, D213) | | | | yes | yes | | yes | yes |
| `members.admission` (D094, D097) | | | | yes | yes | | yes | yes |
| `members.desk_verify` (D201, D203) | | | yes | yes | yes | | yes | yes |
| `availability.manage_any` (D185), `standing.manage_any` (D188) | | | | yes | yes | yes | yes | yes |
| `branch.hours_and_info` (D150) | | | | yes | yes | | yes | yes |
| `cards.manage` (D207, D335; plan 37b) | | | | yes | yes | yes | yes | yes |
| `catalog.manage` (D099) | | | | yes | yes | | yes | yes |
| `import.approve` (D140) | | | | yes | yes | | yes | yes |
| `staff.admin` | | | | yes | yes | | yes | yes |
| `staff.access` (D499) | | | | yes | | | yes | yes |
| `staff.grant_branch_manager` | | | | | | | yes | yes |

Notes. `history.read_counts` for a trainer is the flat grant in code today; the "own trainees only" limit comes with plan 31 (history reads). The price-list, sale, history, report and request permissions are in the table and the database mirror but have no endpoints until plans 31 and 32. The receptionist's counselling-only sale is `packages.sell_counselling`; every role with `packages.sell` also has it. The fitness manager has couples (package matter, D304) but not desk verification (admission). `cards.manage` (plan 37b ruling 1) replaces the server's `isManagerFamily` card checks (hide or show a card, edit another person's card, card pictures and certificates) so Android can gate on a permission; it is granted to the same five roles and revises plan 36 ruling 1, which kept cards off the matrix. Windows keeps `isManagerFamily` (the same set). An owner edits their own card in any staff role without it.

**Names (D442).** `members.edit_names` changes a member's Hebrew and English names: every staff role holds it, and a trainer only for their own current trainees (the database refuses the others as not found). A staff member's names are changed under `staff.admin`, for people with a live grant in the acting branch whom the actor does not rank below. Members hold neither and never set or edit their own names.

**Details (D464-D467; [plan](superpowers/plans/2026-11-19-first-sign-in-details.md)).**

- **Registering (D466).** `members.register` is held by the receptionist and the manager family except the fitness manager (branch, vice and area managers, chain admin); trainers, consultants and the fitness manager no longer register clients (revises D094). A client needs only the phone and the client number (D286); a staff member needs only the phone and the roles (`staff.admin`). Names, gender, birth date and a client's email are optional at registration. The API answers `STAFF_GRANT_REQUIRED` (403) to a role without the permission.
- **Own details.** Each person fills the details form once (`PUT /me/details`) and afterwards changes only their own email, a staff member's home address (optional and clearable, four fields, D505, D507), and their photo (a staff photo is replaced, never removed, D505) and certificates (`PATCH /me/details`, the card routes, and for a member `PUT /branches/{branch_id}/members/me/photo`). These are the person's own writes, not role permissions. A reopened form only fills empty fields: a held name, gender or birth date is locked, and a changed one is refused with `FORBIDDEN`.
- **Staff edits of another person.** A member's gender and birth date are changed under `members.edit_names` and its reach (a trainer only for their own current trainees, the database answers `FORBIDDEN` for another trainer's member); a staff member's gender and birth date under `staff.admin`, within reach and rank. The member body has no email or home address, and its strict body refuses the key; the staff body takes them since D512d (below). Both edits are audited; the person's own form writes are not.
- **Only the person changes their own email, and a manager a staff member's (D467, D512d).** Beyond the strict bodies, the trigger `app.guard_person_contact` refuses an `app_api` update of `customers.email`, `staff_members.email` or any of the four home-address columns of `staff_members` (`home_country`, `home_city_code`, `home_street`, `home_house_number`, D507) that does not come through the person's own definer functions (`app.set_my_details`, `app.set_my_contact`) or, for a staff member, the manager's `app.set_staff_contact` (D512d, the next item); registration still writes a client's email on insert.
- **A manager changes a staff member's email and home address (D512d).** The new definer function `app.set_staff_contact` (`EXECUTE` for `app_api` only) is the one way another person's email or address changes, and the guard trigger still refuses a direct `UPDATE`. It answers `FORBIDDEN` unless the acting role holds `staff.admin` (never the fitness manager), `NOT_FOUND` for a person outside the actor's organization or branch, `FORBIDDEN` on the actor's own record, and `ROLE_GRANT_FORBIDDEN` for a person who outranks the actor. `outbox_events_insert` has one more branch: aggregate `staff`, event `staff.contact_changed`, pending and unleased, only for an actor holding `staff.admin`. The staff list's `branches` field comes from `app.staff_branches_for_actor()`: a branch is listed only when the viewer holds `staff.admin`, the viewer's own staff record holds a live grant there that can read and write and whose role carries `staff.admin`, and the viewer's access to that branch is on (D408); the person must hold a live grant in that branch. A branch manager therefore never learns that a person also works in another branch.
- **Who sees what (D467).** Visibility follows the acting role, never a union. Every staff member who can see a member sees the member's gender and age (the age is computed in Asia/Jerusalem, never stored). The birth date and email go to staff with `members.edit_names` reach and to the member themself; elsewhere the keys are left out of the `Member` document, not sent as null. A staff member's gender, birth date, email and home address (the object with the city's names, D507) are carried only by the `staff.admin` staff list, and a member never has one, so a receptionist, a fitness manager and every card or team read never get them. Since D506 the database holds this too: `app_api` cannot select a staff member's email, home address or birth date from `app.staff_members` (gender stays readable), the audit rows of a details change are shown only to `staff.admin`, and `app.staff_admin_contacts()` returns them only to an acting `staff.admin` role for the staff in its reach; a client asking for the staff list gets 403. The staff start date in the chain (D510) is under the same rule: only `staff.admin` reads or changes it, the database keeps it from `app_api` like the birth date, its audit rows are `staff.details` rows, and the person does not see their own. A person never sees another person's details unless the rules above give them to the viewer. Since S07 (D516, built 2026-11-26) the staff list leaves a staff member's email, home address and birth date out for a viewer whom that person outranks, and marks the row `details_hidden`; the viewer's own row is never hidden, and the database withholds the values and the person's `staff.details` audit rows too. "Outranks" there is the plain comparison of `app.role_rank` between the person's roles in the acting branch and the viewer's acting role (D516), so a role held in another branch hides nothing and the paragraph above about other branches stands. It is not the edit rule `app.staff_outranks_actor`, which is also true for every area manager and chain admin. A client record of the same person is not covered and follows the member rules. A staff member's phone number is changed from the staff card by a holder of `accounts.recover`, never on their own row and never for a person the edit rule refuses (S07, D513); the ID check is ticked in a question on Save, and is not asked for a person who has never signed in.
- **Photos.** A member sets or removes their own photo only; staff read photos in bulk through `GET /branches/{branch_id}/members/photos?ids=` (at most 50 ids), only for members they can see. A member reads only their own photo row. Every staff role may own a card for its photo and certificates (ruling 7); the card background stays with the trainer, the consultant and the manager family, and a manager reads or moderates only cards whose owner the branch team list shows. Once a staff photo is set it can be replaced but not removed, by its owner or by a manager (`FORBIDDEN`, D505).

**Access per branch (D499).** `staff.access` turns a staff member's access to the acting branch off and on: the branch manager, the area manager and the chain admin, not the vice or fitness manager. Nobody switches their own access, and every live role of the person here must be one the actor may grant (`mayGrant`), else `ROLE_GRANT_FORBIDDEN`. The database enforces the permission, the branch and the not-self rule on `app.staff_branch_access_off`; the rank rule is the API's. While access is off the person's roles in that branch are kept but grant nothing: no staff request there, no staff notices, and nothing new booked with them.
**Phone pools per branch (D500).** Moving a client's number to the staff pool and bringing it back need no permission of their own: they follow the staff action that causes them. Creating staff or adding a first role needs `staff.admin` (with the granting rule below), turning access on needs `staff.access`, and the move needs the actor's `move_client` confirmation on top. Registering a member needs `members.register`; it restores a hidden client card when the number returns to the member pool. Nobody, whatever the role, sees or edits a hidden client card; staff may still move or cancel its kept appointments.

**Granting rule and ceiling (D297).** `area_manager` and `chain_admin` grants are operator-only: nobody grants them through the API. A `manager` grant needs `staff.grant_branch_manager` (area manager, chain admin). Every other role needs `staff.admin` and a rank not above the granter's (`ROLE_RANK`: chain admin 5, area manager 4, branch manager 3, vice manager 2, all others 1), so a vice manager may grant a vice manager but not a branch manager. `mayGrant(granter, role)` in `roles.ts` is the one function. Nobody removes their own last manager-family grant (`LAST_OWN_MANAGER_ROLE`). Staff rows that hold an `area_manager` or `chain_admin` grant are not editable through the API by anyone, the holder included.

**Enforcement.**
- The API checks every operation through `can(role, permission)` / `requirePermission` (`apps/api/src/auth/permissions.ts`) on the acting role (`X-Acting-Role`), never a union of the account's roles. A test fails if a role literal appears in `apps/api/src` outside the allowed files. `GET /me` returns `MeBranch.role_permissions` (`{role, permissions[]}` per live grant) so clients gate controls the same way.
- RLS checks through `app.actor_can(permission)` against the table `app.role_permissions`, which mirrors `ROLE_PERMISSIONS` (a db test fails on any difference). `app.actor_has_role('manager')` matches any manager-family acting role with a live grant; tables where the family differs use `actor_can` (staff grants and rows, branch hours and info, catalog, import batches, member activity and admission, desk decisions, client numbers). The remaining coarse manager checks are a stated defense-in-depth limit backed by the API.
- The trigger `guard_staff_member_ceiling` (on `staff_members`, for `app_api` only) refuses an update to a staff row that holds a grant above the actor's ceiling, that has no live grant in the actor's branch (unless it has none anywhere), or that changes `account_id` or `organization_id`, and refuses any insert with an `account_id`. Together with the grant-insert policy it keeps a vice manager from disabling or rebinding a branch manager.
- A staff link grants roles, so it obeys the same ceiling. Desk sign-in links only the request's organization's invited staff rows, at pickup (`app.desk_sign_in_bind`); the approval (`app.desk_sign_in_approve`) and the pickup both refuse with `ROLE_GRANT_FORBIDDEN`, changing nothing, when the person outranks the approver (a branch manager cannot desk-approve an invited branch manager; an area manager or the operator does). WhatsApp code sign-in (`app.sign_in_bind`) links across organizations, because the verified code is proof of possession of the phone.

## Trainee and couple colours (L26, D469)

- **Trainer-only.** Only an account acting as trainer sets or sees a trainee colour or a couple colour (D380). Every other acting role, and the same person acting as manager, consultant or receptionist, sees and sets nothing: row security hides both tables, the reads ignore them, the member body leaves the fields out and both PUT routes answer `NOT_FOUND`. Those roles keep the type and per-appointment colours.
- **Who writes.** Only the member's current trainer, acting as trainer. For a couple, the current trainer of both partners (D224, D322) while the couple is linked.
- **After a change.** An old trainer keeps the colour on their retained history (D133) but cannot change or clear it; the new trainer starts with none. After an unlink nobody can change the couple colour until the same two members are linked again.
- **Where it shows.** Only in that trainer's own view, and only on sessions the trainer gives. Nobody else sees it (D210), and it is not sent in notices.
