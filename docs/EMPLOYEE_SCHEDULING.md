# Employee availability and weekly shifts — planning draft

> Deferred roadmap: earlier web/client parity here is revised by D146 for the pilot. D145 Windows Electron is pilot-only for appointment workflows; this document does not commit these deferred features to that desktop app. Future main-app platform remains undecided.

> Later/broader gym-product planning. The latest first pilot is [individual appointments and notifications only](pilot/README.md); this document does not add its features to that pilot.

October 11, 2026, Asia/Jerusalem. The user added employee work scheduling to the planned app. No application or scheduling integration has been built. Later explicit scope includes this feature alongside appointments, member classes and notifications; employee schedules remain deferred; pilot building is authorized under D155.

## Confirmed user requirements

- Employees submit availability for the upcoming week until a deadline chosen by the manager arranging the schedule.
- The manager creates the weekly work schedule in the app and publishes it.
- Publishing sends an app notification to each employee who has at least one shift in the published week.
- Salespeople, trainers, consultants and other gym departments get separate schedule views. Employees see their own department's schedule, including colleagues in that department; managers see all departments.
- Members cannot see or use employee scheduling.

Interpretation: “sub branch” means a department/team inside the gym branch, not a new physical branch or tenant. Managers' all-department view remains inside their authorized organization/branch scope; it does not grant access to unrelated chains. Multi-department employees and manager scope details remain open.

## Proposed screens

```text
EMPLOYEE APP — Hebrew default, English secondary
My availability -> upcoming week -> manager-set deadline
                -> available time intervals -> submit/update before deadline
Team work schedule -> published week -> own department's employees and shifts
My shifts -> upcoming shifts -> current published details

MANAGER APP
Week + branch -> department -> submission status and availability
Draft roster -> employees/time intervals -> validate -> preview
Publish -> weekly revision saved -> notify employees with one or more shifts
All departments -> combined view with department filters
```

Availability submission is a preference/input, not an assigned shift. A draft is distinct from a published schedule. Exact day/week layout and start-of-week convention need branch input; no automatic roster generation, shift swaps, time clock, payroll or labor-law calculation has been requested.

## Proposed domain and publish behavior

| Concept | Purpose |
|---|---|
| Department membership | Branch/team affiliation for schedule visibility; separate from provider category and role grants |
| Weekly availability submission | Employee's intervals for a target local week, version and submission state |
| Submission deadline | Manager-controlled closing instant, displayed in Asia/Jerusalem; server enforces cutoff |
| Weekly roster draft | Manager's unpublished assignments for a defined week and branch |
| Assigned shift | Employee, branch/department, actual start/end and status; supports overnight intervals if required |
| Published revision | Stable weekly schedule revision and publication event; retains previous revisions for audit |

Proposed publication transaction: validate authorized scope and current draft version, save the published revision, and write its publication event/outbox together. Snapshot distinct recipients with at least one shift in the published week; multiple shifts or departments do not create multiple logical publish notices for the same employee/revision. Delivery occurs afterward and cannot undo publication. Idempotent retry of the same publish must not create a new revision or duplicate logical notice.

Employees see published shifts rather than unfinished manager drafts; this is a recommendation pending workflow detail. Availability privacy is separate: employees edit their own submission, managers read submissions in their scope, and colleagues see published shifts rather than private availability or absence reasons. A member who is also an employee can access the feature only through verified staff capability, not member status.

Define the publication boundary (all departments together or one department at a time). A manager sees other departments, but cross-branch authority is unchanged. Reopening submissions, changing the deadline, late submissions and manager overrides require explicit policy. Do not use the employee's phone clock to enforce the cutoff.

After publication, define how edits are republished and whom to notify. The confirmed first-publication rule covers employees with a shift; removing someone's last shift may require a change notice even though they no longer meet that recipient predicate. Do not silently infer an approved change-notification policy from the first-publication rule.

## Scheduling consistency and open choices

Store actual shift/deadline instants with timezone awareness and render in Asia/Jerusalem; model target weeks in branch-local time. Resolve overnight shifts, week boundaries, holidays and daylight-saving transitions deliberately. An employee working across departments/branches must not be accidentally assigned overlapping shifts; manager override policy is open.

The user answered the shift/bookability question by reaffirming that trainers/consultants set appointments and members cannot create appointments; members sign up for classes and later use gate entry. This resolves appointment creation rights, but does not explicitly select a backend shift constraint. Working proposal: keep employee shifts separate from appointment availability until an actual constraint is requested. Do not turn availability submissions into bookable provider hours. A shift is working coverage, not an exclusive booking reservation: reserving a provider for the whole shift would block all appointments/classes inside it. If a future rule links shifts to bookings, shift edits must detect existing appointment/class conflicts and follow an explicit resolution policy without silently cancelling bookings.

Also open: staff login/admission (member email/SMS flows do not define staff roles); exact departments and multi-team memberships; delegated manager scope; exact responsive scheduling layouts (staff web/app parity is confirmed); weekly publication boundary; default submission deadline; required availability format and absence handling; manager scheduling outside submitted availability; shift breaks; who may change published shifts; notification wording/preferences and removed-shift notices.

## Future verification scenarios

Plan backend tests for member denial, department/tenant/branch isolation, manager grants, own-submission editing and cutoff enforcement. Verify concurrent manager edits/publish, idempotent publication, failed-publication rollback, one notification per employee/revision, zero-shift exclusion, multi-department recipients, account/device isolation and delivery failure preserving publication. Include deadline DST and overnight/week-boundary shifts, and appointment/class conflict behavior once selected. These are planned cases, not implemented or passing tests.
