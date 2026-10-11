# Desktop web and phone frontends — current planning baseline

October 11, 2026, Asia/Jerusalem. **Planning only; no UI or product code built.** This document consolidates the broader gym-product role/channel design and supersedes earlier customer-only or staff-web-only sketches. **Latest pilot boundary: [individual appointments and notifications only](pilot/README.md)**; classes/shifts/hours/broadcast UI and gate do not enter the first pilot. Current targets Android/iOS/web; larger future channels platform undecided. Confirmed: the user wants all staff and manager workflows on both desktop web and the phone app. Layouts/navigation below are proposals for review, not finalized visual designs.

## Shared experience and channel boundaries

One platform with member, employee/provider/teacher and manager workspaces, available according to verified capabilities. Proposed: one native app with role-aware navigation and a corresponding responsive website, rather than separate member/staff apps. Someone with both member and staff rights can explicitly switch workspace; switching does not change backend authorization. Staff sign-in/admission is still unresolved; member login or department affiliation must not grant staff tools.

All views use Hebrew by default with RTL layout and English as secondary with LTR. Language changes do not change business timezone: Asia/Jerusalem. The supplied Gold's Gym logo and proposed black/yellow pilot branding apply consistently across devices. Appointments retain distinct type colors and text labels; use yellow as a brand accent rather than making every status/type yellow. Typography, exact colors and final screen styling remain to be chosen.

Desktop web and native phone app support the same authorized business workflows. Responsive mobile web is proposed to support those web workflows too, using narrow-screen layouts; it does not become a native app or inherit native-only integrations. QR gate entry stays on the future native-phone roadmap and has no website flow. Phone app notifications are confirmed; web push is not requested or selected. Opening current records, hours and announcements never depends on successful push delivery.

| Role / workflow | Desktop web | Native phone app | Responsive phone browser |
|---|---|---|---|
| Member: own appointments | Upcoming/history lists and detail; no creation | Same lists/detail; no creation | Same web workflow, stacked layout |
| Member: classes | Weekly schedule, session detail, self-signup, own enrollments | Day selector + weekly list, detail, signup, own enrollments | Same web workflow, narrow layout |
| Member: hours/announcements | Current/next week and notices; proposed member parity | Hours popup/fade idea and notices | Same proposed web content |
| Staff: appointments | Calendar, authorized member lookup, create/move/cancel, reminder action | Day agenda/calendar, same mutations and reminder action | Same web workflow, day-first layout |
| Teacher: own classes/rosters | Soonest-first sessions, participant names/WhatsApp action | Same ordered sessions, participant rows/WhatsApp action | Same web workflow |
| Employee: availability/shifts | Own submission, deadline, own-team published roster | Same submission/deadline/team roster and my shifts | Same web workflow |
| Manager: weekly shifts | Availability review, draft roster, all-department view, preview/publish | All same operations through compact screens | Same web workflow |
| Authorized manager: hours/announcements | Regular/special hours, conflict review, announcement preview/publish | Same complete operations | Same web workflow |
| Action/timed push delivery | Not required; current data remains visible | Required delivery direction; provider/settings open | Not required; browser push undecided |
| Future QR entry | No | Later, display QR for reader; entry only | No |

Confirmed member web parity covers appointments/classes; parity for newly added hours/announcements is recommended here. Staff/manager business-workflow parity across desktop/app is explicit. Class-schedule publishing belongs to an authorized management capability; which staff receive that grant remains open. No payment, membership billing, commercial advertisements or payroll screen is added.

## Navigation proposals

| Workspace | Desktop web | Phone app / narrow web |
|---|---|---|
| Member | Sidebar: Home, My appointments, Classes, Hours & notices, Account | Bottom navigation: Home, My appointments, Classes, More; hours/notices accessible from Home and More |
| Staff / teacher | Sidebar: Today, Appointments, My classes if assigned, Work schedule, Account | Bottom navigation: Today, Appointments, Work, More; assigned classes/rosters reachable from Today and More |
| Manager | Staff navigation plus Team scheduling, Class management, Gym hours, Announcements | Same staff tabs; management hub under More with direct shortcuts on Today |

Branch/organization context stays visible. Hide irrelevant capabilities rather than showing every employee manager controls. Team scheduling, provider appointments and gym opening hours have distinct labels; “calendar” must not ambiguously refer to all three. One notification destination may route to different authorized workspaces, but cannot reveal private data while switching accounts/roles.

## Representative desktop and phone layouts

```text
DESKTOP MEMBER — Hebrew layout places sidebar at the right
Main area                                      | Right sidebar
Branch / dated week / language                 | Home
Next appointment | Enrolled upcoming class     | My appointments
Weekly classes + capacity                      | Classes
Published hours / active announcements         | Hours & notices
                                               | Account

PHONE MEMBER
Branch + account context
Next appointment card
Next enrolled class card
Opening hours / current notices
Home | My appointments | Classes | More

DESKTOP STAFF
Date / branch / provider filters / Create
Day or week calendar + type legend | selected appointment detail

PHONE STAFF
Date + branch + provider filter
Day agenda / optional day timeline
Create appointment -> full-screen staged form
Appointment detail -> Move / Cancel / WhatsApp reminder

DESKTOP MANAGER — TEAM SCHEDULING
Week + department filters + deadline + draft/published status
Availability review | employee/day roster grid
Validation/conflicts -> preview -> Publish

PHONE MANAGER — SAME WORKFLOW
Week / department -> submission summary -> employee shifts
Add/edit shift -> validation/conflicts -> weekly preview -> Publish
```

These are information-layout sketches, not rendered mockups. Phone users can complete every required operation without dragging tiny calendar cells or opening a desktop screen.

## Essential journeys and screen states

1. **Pilot login:** approved email magic link OR Google followed by bound six-digit SMS verification -> current admission/activity/staff checks -> authorized or inactive-limited workspace. Offer optional passkey setup after sign-in, and an existing-passkey login route. Include expired/used links, wrong account, OTP resend/expiry, revoked approval, unavailable verification and recovery states. No automatic public pilot admission. [Current authentication](pilot/AUTHENTICATION.md) controls; staff login/grants remain open.
2. **Member appointment viewing:** upcoming list -> appointment detail -> current provider/title/time/status. No Book appointment action. Member cancellation/change powers remain open; do not add editable controls until selected. Proposed past/cancelled grouping preserves history.
3. **Member class signup:** week/day -> class/teacher/time/enrolled-capacity -> session detail -> signup -> authoritative enrolled state. Show full, already enrolled, eligibility unavailable/denied, cancelled/changed and a seat taken by another member before confirmation. Do not expose participant names to members. Unenrollment/cutoffs remain policy choices.
4. **Staff appointment creation:** authorized member lookup -> type/title -> provider -> date/time -> review -> save -> success with current detail. Availability is a preview; handle last-moment conflicts, revoked scope and repeated taps without duplicate appointments. Moving preserves the original appointment if it fails. Cancellation is the proposed delete interpretation, with audit retained. WhatsApp opens a prepared message for manual testing, not a fake delivery receipt.
5. **Teacher roster:** upcoming assigned session -> participant full-name rows -> individual WhatsApp action if contact use is permitted. Missing number or unavailable WhatsApp gets a clear state. Reassignment/access revocation refreshes the screen and prevents contact actions; no general member directory is inferred.
6. **Employee availability:** dated target week + deadline -> own intervals -> save/update -> submission state. Show deadline passed, no submission, unpublished roster and published my/team shifts distinctly. Colleagues' private availability and other departments stay hidden.
7. **Manager roster publication:** week/department -> availability review -> draft shifts -> conflicts/validation -> preview -> publish -> published revision. Concurrent edit/publish returns a refresh/review path. Draft errors do not appear as published shifts. Publication failure preserves the draft; success remains success even if notification delivery is delayed. Multi-team scope and corrections/removal notices need policy.
8. **Manager gym hours:** regular hours/date exception -> resolved-week preview -> affected appointment/class list -> publish/change handling. Staff review resolves flagged bookings separately; hours changes do not silently cancel them. Publication blocking on unresolved conflicts is open.
9. **Manager announcement:** audience/context -> localized content -> member/staff preview -> publish -> active item. Scope/lifecycle/expiry and optional push remain open. Hours notices link to structured published hours rather than maintaining a second schedule in free text.
10. **Notification entry:** tap -> authenticate if needed -> resolve account/workspace/branch -> fetch current authorized record. Handle cancelled/deleted/reassigned/expired targets without exposing another member's data. Future gate notification/link behavior is not planned as current scope.

## Responsive, RTL and accessibility design requirements proposed for review

- Use desktop space for multi-column calendars/tables and split detail views. On phones, default to single-column lists/day views, full-screen forms and explicit week/day controls. Large roster grids may offer scrolling as an alternate view, but basic editing must not require it.
- Keep explicit create/edit/move controls alongside any optional drag/drop. Destructive actions need clear record context and confirmation; exact copy is a design choice. Avoid mixing “published” and “saved draft” success states.
- Hebrew RTL applies to navigation, form alignment and reading order. Isolate email, phone numbers, times, numerical counts and mixed-script titles so they remain readable. English LTR switches layout direction deliberately. Dates show the actual branch-local day; capacity shows unambiguous enrolled and total labels in both languages.
- Class colors and appointment-type colors do not replace text/status icons. Support keyboard navigation, visible focus, readable contrast, large text and labeled touch targets. Popups/sheets need sensible focus and Close controls. The hours fade has explicit This week/Next week controls, pause/reduced-motion behavior and readable dated headings.
- Confirmed later user requirement: past days appear greyed out across calendar/schedule surfaces. Determine “past day” by the displayed day's date compared with today's branch-local date in Asia/Jerusalem, not the device timezone or an individual event's end time. Proposed: muted day background/date styling while retaining readable type labels, class details and history; today/future days retain normal styling with a clear today indicator. Grey styling alone does not disable reading or grant/deny editing; deadline/booking permissions remain separate. Recompute after midnight and when returning to the app. Do not grey all of today merely because some of today's sessions have ended.
- Present loading, empty, validation failure, permission loss, offline/stale data and retry states. Proposed: show cached reads with freshness information and require a server-confirmed result for mutations; do not show offline class signup, shift publication or appointment saving as completed.
- Clear private cached staff/member data on logout/account changes and permission revocation; never reuse another workspace's private cached records merely because its navigation is hidden.
- Guard unsaved changes during navigation and handle stale-version edits. Long lists/rosters need searching/pagination without losing branch/date context. Refresh capacity/status and drafts when returning from background or WhatsApp.

## Shared frontend foundation — proposal

Share API contracts, validation, localization keys, semantic colors/tokens and business-state definitions between web and native. Use native controls and responsive web controls suited to their platforms; sharing domain logic does not require identical rendered widgets. Neither frontend owns capacity, deadline, membership or staff-scope authority. Both consume the same authorized current state and permissions.

Technical framework/runtime choices remain the existing proposals, not approved implementation. One phone app with role switching versus separate distributions, account recovery/staff login, exact navigation names, typography/type-color palette, portrait/landscape/tablet behavior, popup triggers, announcement language fallback and final mutation/override policies remain open.

## Review outcome and readiness

Resolved this review: full staff/manager workflows on desktop and phone; member appointment lists with no self-creation; employee app workspace; one clear role/channel map. Older web-only/customer-only lead sketches are superseded and current documents are reconciled. Hours/announcements on member web and one role-aware app remain explicit proposals.

Before implementation, walk through representative member/staff/teacher/manager scenarios on desktop and phone wireframes using synthetic data, including keyboard/RTL/reduced-motion behavior, permission denial, stale data and conflict recovery. Written plans and future visual mockups do not count as tested application flows. Readiness to build remains the user's decision.


## Additional planning references

Common branch-information menu proposal: small destination map, supplied address, Google Maps/Apple Maps/Waze links and member WhatsApp contact; see [BRANCH_INFORMATION.md](BRANCH_INFORMATION.md). Exact pilot placement remains open. Use Hebrew-first labels with text beside icons and external-app/browser fallbacks. Member-initiated WhatsApp contact is distinct from staff reminder actions.

Existing component/icon/font assets are compared in [UI_LIBRARIES_AND_ASSETS.md](research/UI_LIBRARIES_AND_ASSETS.md); no final component stack chosen. Future workout-manager and weekly-layout screens are documented in [research](research/README.md), outside the appointment-only pilot. Do not add a full-program generator to the explicitly requested layout suggestion.
