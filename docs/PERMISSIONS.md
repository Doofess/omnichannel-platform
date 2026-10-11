# Permissions

> Current first pilot: staff-created individual appointments and notifications only. Use [pilot scope](pilot/README.md), [authentication](pilot/AUTHENTICATION.md), and [end-to-end audit](pilot/END_TO_END_AUDIT.md). Role rows below are proposals unless explicitly sourced; trainer/consultant/salesperson grants and member change rights remain unresolved.

Sources: explicit cross-branch user example M013; proposed matrices and enforcement M014, M018, M022. Separate role capability from organization/branch scope and customer ownership. The table consolidates assistant defaults; sensitive-field and override rules remain to be confirmed.

## Access model

An organization is the tenant. Staff authenticate individually and have an organization-specific membership and branch assignments. Customer home branch, staff assigned branch, and area-manager branch set must be represented separately. A shared customer profile is organization-wide, but edit authority depends on scope; having read access does not imply edit access.

The explicit user example: a reception salesperson can view customer cards from other branches but cannot edit them; an area manager managing several branches can edit within that area. No user may cross into another chain's data merely by changing IDs or request parameters.

| Action | Customer | Reception | Branch manager | Area manager | Chain administrator |
|---|---|---|---|---|---|
| View customer card | Own permitted fields | Authorized chain view | Authorized chain view | Authorized chain view | Authorized organization |
| View own appointments | Own | Staff calendar within granted scope | Managed scope | Managed scope | Authorized organization |
| Create booking | **No: staff only (D044/D056)** | Assigned branch, on behalf of customer | Managed branch | Assigned managed branches | Authorized organization |
| Cancel/reschedule | **Unresolved; no member grant assumed** | Assigned branch | Managed branch | Assigned managed branches | Authorized organization |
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

The shared profile has no single branch owner for every field. Define whether editing a customer is based on home branch, managed relationship, current booking branch, or field ownership; the historical example gives the intent but not a complete predicate. Define how receptionist chain-wide read access is assigned versus `staff_branch_access.can_view`, permitted sensitive fields, customer self-edit fields, manager override authority, and trainer-specific access. No trainer permission role or platform-support role was fully specified.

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

Later scope defers gate/content work and includes class enrollment plus phone notifications. Pilot admission is manually approved; both email magic links and Google followed by six-digit SMS verification are current requirements. Optional passkeys and manual activity status are covered in pilot/AUTHENTICATION.md. Real membership-backed class rights are later. Authentication/approval never automatically grants staff powers, cross-tenant rights, class membership eligibility, or future entry rights. Existing member source and pilot class-eligibility rules remain to be clarified.

Class session/roster editing, enrollment, notification recipients/device registration, pilot approval/revocation, and weekly changes require organization/branch/customer/capability enforcement. Bookable salesperson classification is not a reception/admin grant. Full contracts and policies remain in planning; no app behavior has been implemented.

## Current experience authorization clarification — October 11, 2026

Only authorized staff create individual appointments; customer self-creation must be denied on the backend as well as absent in the UI. Member change/cancellation capabilities are unchosen. Staff calendars remain tenant/branch/capability scoped. Teachers see their assigned class sessions and necessary roster fields; assignment changes revoke access. Member weekly cards show counts, not other participants' identities. WhatsApp actions disclose a contact destination, requiring an explicit contact-use grant even if the number is visually hidden. Pilot email approval does not grant staff or membership rights. See [current flows](STAFF_MEMBER_FLOWS.md).


## Employee work schedules — current added scope

Member status grants no work-schedule access; reject member-only access at every backend operation, list/query and database policy. Verified employees submit/edit their own availability before the authoritative deadline and read published colleague shifts for their authorized department(s). Scheduling managers draft/publish and view all departments within assigned branch/organization scope. Client-selected department/branch IDs never grant access. Department affiliation, provider category and manager capabilities are distinct. Proposed: colleagues cannot read raw availability/private notes or unfinished drafts. Multi-team membership and delegated manager scope remain open. [Employee scheduling](EMPLOYEE_SCHEDULING.md) contains the current design.


## Opening-hours and announcement permissions

Members read the resolved published hours and active announcements for their authorized branch audience; they cannot edit or publish either. Manager hours/announcement capabilities stay organization/branch scoped and distinct from department schedule access. Drafts, employee-only content, private notes and member data must not leak through member broadcasts. Validate audience on list/read/publish and render manager text safely. [Hours and announcements](OPENING_HOURS_AND_ANNOUNCEMENTS.md) records open audience and publication rules.
