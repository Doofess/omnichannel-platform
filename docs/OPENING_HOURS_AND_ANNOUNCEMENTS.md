# Gym opening hours and manager announcements — planning draft

> Deferred roadmap: earlier web/client parity here is revised by D146 for the pilot. D145 Windows Electron is pilot-only for appointment workflows; this document does not commit these deferred features to that desktop app. Future main-app platform remains undecided.

> Later/broader gym-product planning. The latest first pilot is [individual appointments and notifications only](pilot/README.md); member-facing hours/popup and broadcasts remain later. D150/D151 add manager-maintained booking-hours settings to pilot support; these do not bring member display or announcements into the pilot.

October 11, 2026, Asia/Jerusalem. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized. The user added member-visible opening hours and manager-authored in-app broadcasts to the current feature scope. This does not activate the deferred gym-advertising/promotions system or authorize implementation.

## Confirmed requirements

- Account for Israeli holidays and other special dates.
- Managers can manually change gym opening hours.
- Members can see the gym's opening hours in the app.
- Broadcast unusual holiday hours in the app.
- Proposed member presentation from the user: a popup showing the current week's hours, with the next week's hours fading in.
- Managers can manually author in-app announcements about topics of their choosing.
- When changed hours conflict with existing appointments/classes, flag the conflicts for staff review (explicit submitted answer).

Holiday/date information is context, not evidence that the gym closes. D150 supplies Landmark TLV regular hours in Asia/Jerusalem: Sunday–Thursday 06:00–23:00; Friday 07:00–17:00; Saturday 08:00–13:00 **and** 17:00–22:00 (two separate windows). Managers maintain regular hours in the app. D151 confirms managers set special hours or a closure per date for Israeli holidays and other dates; actual special-date values and a calendar context source remain to supply/verify. No actual holiday dates or legal closure requirements are asserted in this draft.

## Proposed opening-hours model

Keep regular weekly branch hours, dated special-hours overrides and calendar annotations separate. Support explicit closed dates and multiple opening intervals (Saturday requires two under D150); overnight handling remains a technical policy to specify. A holiday label without confirmed special hours uses regular hours and remains visibly a calendar annotation; it must not invent an opening interval or closure.

Recommended precedence: a published manager override for a specific date replaces that day's regular intervals. A holiday-source suggestion is a draft requiring manager confirmation before it becomes a published exception. Removing an override restores the regular schedule through an explicit, auditable action. Editing a dated exception must not change the permanent weekly template unintentionally. Manager preview should show the resolved daily hours, exception reason and publication scope.

Use branch-local dates in Asia/Jerusalem, timezone-aware actual interval instants and deliberate daylight-saving handling. Plan for holiday eves and other relevant observances/special dates as distinct dated annotations where the gym chooses them; a holiday title alone cannot supply its operating policy. Select and verify a calendar source/year coverage before implementation. Manager-created dates must work even when an external calendar source is unavailable.

Proposed: publish hours as a versioned transaction with its audit/change event, keeping drafts private and preventing concurrent managers from overwriting newer revisions. Define and validate overlapping dated overrides; do not resolve contradictory intervals with an accidental last-write-wins rule. If a publication creates automatic in-app notices, key them to the published revision and audience so a retry does not duplicate them.

Members see one resolved, published schedule per selected branch, with explicit date ranges for the current and next week, day/date, intervals or closed state, and an indication of special hours. Unknown/unpublished next-week exceptions must not be presented as manager-confirmed holiday hours. The authoritative resolved intervals should also drive automated hours announcements, so free-text copies do not become a second conflicting hours source.

## Member popup and manager screens

```text
MEMBER HOME — Hebrew default / RTL; English secondary / LTR
Opening hours -> selected branch -> current week (explicit dates)
               -> day/date | hours or closed | special-hours label
               -> fade to next week (explicit dates)
               -> persistent This week / Next week controls and Close
Announcements -> active holiday-hours message or manager-written message

MANAGER
Branch hours -> regular week -> date exceptions -> preview resolved week
Publish hours -> inspect appointment/class conflicts -> staff review queue
Announcement -> compose -> audience/branch -> preview -> publish
```

The popup/fade is the user's design idea; automatic launch frequency, transition timing and placement remain open. Proposed: offer explicit week navigation, pause any automatic rotation, honor reduced-motion preferences, and keep both weeks readable without animation. Closing the popup should not remove access to hours. Focus/reading order and dates remain clear in both languages; do not rely on faded low-contrast text to convey next-week information.

## Conflicts and schedule boundaries

Confirmed: changing hours flags affected existing appointments/classes for staff review. Preserve those bookings/enrollments; do not automatically cancel or notify cancellation merely because branch hours changed. Show the affected records and new hours to authorized staff, who resolve them using the existing booking/class change policies. D154 confirms pilot regular/special-hours shrinkage retains appointments for provider/manager move/cancel review without automatic cancellation/refund. Apply hours changes while retaining flagged bookings; separate future class/publication handling remains open.

D150 confirms branch hours as the maximum-slot source for provider defaults. D151 shrinks provider defaults to special hours on the affected date; a closure yields no default slots. Preserve provider trims and immutable snapshots. D153 blocks booking, moving and hand-off outside effective branch hours or on closed dates for every role, including managers; a manager first changes that date's hours. D154 retains affected appointments and flags them for the provider and scoped managers to move or cancel, without automatic cancellation/refund. Current hours cap locked/published snapshots and explicit provider replacements, so removed time is no longer bookable.

Branch opening hours, employee shifts and provider appointment availability are separate concepts. D153 replaces the warning proposal: server-side blocking applies to every role, managers included, on appointment create/move/hand-off outside effective branch hours or on closed dates. A manager first changes that date's hours; provider availability and overlap checks still apply. Later class outside-hours policy is not decided. Employee shifts outside member opening hours can have a legitimate purpose, so no shift cancellation or automatic shift restriction is inferred.

## In-app announcements and scope

Confirmed broadcasts are in-app content. This does not by itself require push, WhatsApp or SMS delivery for every announcement. Proposed records include author, tenant/branch audience, localized title/body, draft/published status, publication version, effective/expiry times and audit history. Specific audience controls, scheduling, acknowledgement, unread markers and expiry defaults remain unchosen. Managers may write any topic within their authorized scope; they do not gain access to unrelated branches/tenants.

Keep member-facing announcements distinct from private employee-only communications. Before publishing, preview what the intended audience sees and verify branch scope. Render authored content safely; publishing privileges do not permit executable HTML/scripts. Staff cannot use a broad member broadcast to expose customer rosters, private appointment details or employee availability.

Holiday-hours messages should reference the relevant published hours revision/date range. An hours edit should invalidate or update outdated linked content by an explicit chosen policy; do not leave two active contradictory hours notices. Generic manual text remains manager-authored and may need a warning/review if it refers to obsolete dates. Offline cached hours/announcements need freshness labeling and expiry handling; do not silently present stale exceptions as current.

## Open choices and future verification

Regular weekly hours are supplied (D150) and managers maintain dated special hours/closures (D151). D153/D154 settle pilot outside-hours blocking and existing-booking reconciliation. Resolve special-date values/calendar source and labels, popup trigger/frequency/fade behavior, announcement audience/expiry/language policy and separate future class/publication conflict handling. Member-web presentation is proposed for shared customer parity, not newly confirmed by the app-specific request.

Future acceptance cases: tenant/branch publish/read isolation, member denial of editing, regular/exception precedence and explicit closure, split/overnight intervals, holiday eves and year rollover, Asia/Jerusalem DST, current/next-week boundaries, concurrent hours revisions, existing booking/class conflict identification without cancellation, linked notice staleness, manager content/audience safety, Hebrew/English direction, popup dismissal and reduced motion. These are planned scenarios; no application tests have been implemented or run.
