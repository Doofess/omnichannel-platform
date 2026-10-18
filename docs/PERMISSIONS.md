# Permissions

> Current pilot authority: D090–D128. Use [pilot scope](pilot/README.md), [authentication](pilot/AUTHENTICATION.md), and [audit](pilot/END_TO_END_AUDIT.md). The current matrix below supersedes older staff-only trainer-session rules (D044). Every grant remains tenant/branch/ownership/field scoped.

## Pilot role capability matrix

| Capability | Member | Trainer | Consultant | Receptionist | Manager |
|---|---|---|---|---|---|
| View appointments | Own existing/history, including inactive | Own trainees within scope | Authorized scope; detailed read fields still to specify | Authorized scope; detailed read fields still to specify | Managed scope |
| Book trainer session | Own assigned trainer; unexpired credit, published/open period and trainer-set 6–36 h notice (D101–D102/D114–D115) | Own trainees (D103) | For member (D103) | No (D103) | Yes; credit override (D101/D103) |
| Move/delete trainer session | No (D104) | Own trainees; confirm delete/credit choice (D103/D105) | No move/delete grant in D103 | No (D103) | Yes, within managed scope (D103) |
| Book consultant meeting | No | No | No | Open consultant availability (D100) | Yes (D100) |
| Enter purchased workout count / first trainer assignment | No | No | Yes (D101) | No | Yes (D103) |
| Reassign member trainer | No | No | Yes (D124) | No | Yes (D124) |
| Move/cancel consultant meeting | No | No | Own meeting, confirm and notify member (D122) | Yes, confirm and notify member (D122) | Yes within scope, confirm and notify member (D122) |
| Default/per-period provider availability | No | Own; weekly (D106) | Own; two-weekly (D106) | No | Managed scope; lock override not specified |
| Register member phone | No | Yes | Yes | Yes | Yes (D094) |
| Revoke admission / set active-inactive / in-person recovery | No | No | No | No | Yes; audited, revoke old sessions/passkeys on recovery (D094/D097) |
| Manage type catalog | No | No | No | No | Yes (D099) |
| Set trainee self-booking minimum notice | No | Own setting only, 6–36 h (D114) | No | No | No; only trainer changes it (D114) |
| Set optional package expiry / extend expiry | No | No | Set optional expiry (D115) | No | Extend expiry (D115) |
| Open prepared appointment WhatsApp reminder | No | Own trainee appointment; contact scope (D116) | No grant in D116 | No grant in D116 | No additional grant in D116 |
| Change appointment duration | No | Authorized appointment | Authorized appointment | Authorized consultant appointment | Managed scope (D099) |

No actor may create new bookings for inactive members (D098), including managers. Zero workout credit blocks trainer booking except manager override (D101). Expiry blocks new bookings; already-booked sessions after expiry stay and the trainer sees the expired package (D115/D128); no expiry bypass is inferred from the zero-credit override. Weekly trainer and two-weekly consultant periods start Sunday in Asia/Jerusalem; availability locks and automatically publishes Friday 12:00 before that Sunday (D106/D112–D113/D125). Staff may enter future availability ahead of time. Anchoring the consultant two-week cycle on the pilot launch Sunday is a Claude assumption pending user confirmation (D125). Staff have no D102 member minimum-notice restriction; open availability and provider double-booking prevention still apply. D100 specifies consultant-meeting creation; D122 permits receptionist, manager and the meeting's consultant to move/cancel with confirmation and member notification. “No grant” is not permission to infer one from provider category.

Members keep existing appointments/history/notices when inactive, cannot move/cancel, and contact the opted-in trainer WhatsApp or branch fallback; consultant meetings use branch WhatsApp (D098/D104). Trainer delete confirmation asks whether to return the workout, default yes, audited (D105). Past/cancelled records remain, without attendance tracking (D107). Staff SMS each sign-in or registered passkey follows D096; identity proof alone grants no staff role.

## Pilot notification recipients and contact actions

Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot. Authorize inbox reads, destinations and targets separately; receiving a notice grants no new record/contact permission.

## Earlier cross-branch proposal — superseded for pilot appointment capabilities

Sources: explicit cross-branch user example M013; proposed matrices and enforcement M014, M018, M022. Separate role capability from organization/branch scope and customer ownership. The table consolidates assistant defaults; sensitive-field and override rules remain to be confirmed.

## Access model

An organization is the tenant. Staff authenticate individually and have an organization-specific membership and branch assignments. Customer home branch, staff assigned branch, and area-manager branch set must be represented separately. A shared customer profile is organization-wide, but edit authority depends on scope; having read access does not imply edit access.

The explicit user example: a reception salesperson can view customer cards from other branches but cannot edit them; an area manager managing several branches can edit within that area. No user may cross into another chain's data merely by changing IDs or request parameters.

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

Later scope defers gate/content work and includes class enrollment plus phone notifications. Pilot admission uses staff-pre-registered verified phones after Google/email-password signup, Apple later (D091–D095); magic links are dropped. Optional passkeys and manual activity status are covered in pilot/AUTHENTICATION.md. Real membership-backed class rights are later. Authentication/approval never automatically grants staff powers, cross-tenant rights, class membership eligibility, or future entry rights. Existing member source and pilot class-eligibility rules remain to be clarified.

Class session/roster editing, enrollment, notification recipients/device registration, pilot approval/revocation, and weekly changes require organization/branch/customer/capability enforcement. Bookable salesperson classification is not a reception/admin grant. Full contracts and policies remain in planning; no app behavior has been implemented.

## Current experience authorization clarification — October 11, 2026

D102 supersedes D044 for assigned-trainer self-booking; enforce credit, published open slots and trainer-set 6–36 h notice, changeable only by the trainer (D114), and unexpired workouts (D115) on the backend. Other creation follows D100/D103. Members cannot move/cancel (D104). Staff calendars remain tenant/branch/capability scoped. Teachers see their assigned class sessions and necessary roster fields; assignment changes revoke access. Member weekly cards show counts, not other participants' identities. WhatsApp actions disclose a contact destination, requiring an explicit contact-use grant even if the number is visually hidden. Verified-phone admission does not grant staff or membership rights. See [current flows](STAFF_MEMBER_FLOWS.md).


## Employee work schedules — current added scope

Member status grants no work-schedule access; reject member-only access at every backend operation, list/query and database policy. Verified employees submit/edit their own availability before the authoritative deadline and read published colleague shifts for their authorized department(s). Scheduling managers draft/publish and view all departments within assigned branch/organization scope. Client-selected department/branch IDs never grant access. Department affiliation, provider category and manager capabilities are distinct. Proposed: colleagues cannot read raw availability/private notes or unfinished drafts. Multi-team membership and delegated manager scope remain open. [Employee scheduling](EMPLOYEE_SCHEDULING.md) contains the current design.


## Opening-hours and announcement permissions

Members read the resolved published hours and active announcements for their authorized branch audience; they cannot edit or publish either. Manager hours/announcement capabilities stay organization/branch scoped and distinct from department schedule access. Drafts, employee-only content, private notes and member data must not leak through member broadcasts. Validate audience on list/read/publish and render manager text safely. [Hours and announcements](OPENING_HOURS_AND_ANNOUNCEMENTS.md) records open audience and publication rules.

## D121/D123/D124 authorization refinements

Different-provider overlaps for the same member require a booker warning and explicit confirmation (D123); provider overlap remains blocked. Applying that confirmation to member self-booking is a Claude assumption pending user confirmation, not a settled member grant. Define server enforcement/confirmation freshness before contracts are finalized.

Consultants/managers may change the assigned trainer within scope; keep future sessions with the old trainer until explicitly changed and notify both trainers (D124). Reassignment must not silently move/cancel appointments or grant unrelated member/contact access. The old trainer's necessary access to retained future sessions versus revoked trainee-profile access remains to specify.

D121 requires validated prelaunch import of members, E.164 phones, remaining workouts, expiry and trainer assignments, followed by manual staff corrections. Importer role, field correction authority and existing-record merge behavior remain open; phone registration is not a blanket count/activity/staff-grant import permission. Proposed import operations validate tenant/branch and trainer references, record authorized actor/results and protect temporary files. D120 account ownership is the user's business; it does not supply application staff privileges.
