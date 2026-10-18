# Appointment-only pilot — end-to-end planning audit

October 11, 2026, Asia/Jerusalem. Original review on main starting 5262d0c by Codex with the existing read-only review_plan helper; current stages and priorities updated October 18 for D090–D107. **Document review only: no running app, code, database, devices or vendor integration tested. Planning remains in force.**

## Outcome

The core journey is covered conceptually, but the pilot is **not ready for an implementation plan with settled contracts**. Several older maintained passages contradict newer decisions; their current wording has been reconciled in this audit. Other gaps are explicitly unresolved business choices, not contradictions and not permission to invent defaults. The audit's recommendations are proposals, not user decisions. This is a bounded document review, not proof nothing else can be missed.

Authority: newer explicit user requirements → shared DECISIONS ledger → [pilot scope](README.md) and [authentication](AUTHENTICATION.md). Broader drafts are filtered by this pilot boundary. Historical transcripts and original handoff snapshots remain immutable reference data.

## Stable pilot baseline

- Gold's Gym Landmark TLV; Android, iOS and web; Hebrew default/RTL and English secondary/LTR; Asia/Jerusalem dates/DST.
- Individual appointments and action/time phone notifications. D100–D103 define staff booking and member assigned-trainer self-booking with credit/published periods/minimum notice. Members cannot move/cancel (D104).
- Appointment type colors plus readable labels/history. Past-day greying was withdrawn after this audit (D087); no replacement styling selected.
- Google/email-password signup, Apple after SDK setup, then one-time SMS and staff-pre-registered verified-phone admission; no magic links (D091–D095). Staff SMS each sign-in or registered passkey (D096). Manager recovery (D097); inactive members retain existing records/notices but no new bookings by anyone (D098).
- Staff/manager appointment workflows on desktop web and phone app. Browser/native push parity is not required by the user; appointment state is shared.
- Classes, shifts, hours/broadcast UI, gates, full workout management, CRM/POS/payments and commerce are outside this first pilot. Workout counts/trainer assignment and provider availability are pilot support (D101/D106), separate from billing and employee shifts. Member appointment WhatsApp contact is settled by D104; common branch map placement remains open.

## Contradictions and misleading instructions

Evidence below names pre-audit passages at commit 5262d0c. This is an October 11 historical finding table, not the current grant/auth contract. D091 drops magic links, D102 supersedes the C01/C03 staff-only assumption for trainer sessions, and D104 resolves C02 member move/cancel as prohibited. Read the updated stages below for current policy.

| ID | Before audit | Controlling source | Resolution/status |
|---|---|---|---|
| C01 | PERMISSIONS.md “Create booking: Own” grants customer creation | D044/D056 staff-only | Corrected table to No; API overlay denies member creation |
| C02 | PERMISSIONS.md “Cancel/reschedule: Own, within policy” implies a settled grant | Later frontend/pilot explicitly leaves member change rights open | Corrected to unresolved; no grant inferred. Final policy still needed |
| C03 | API create example omits customer and derives authenticated customer; staff customer_id optional | Staff creates for specific selected member | Current overlay requires target-customer identification; final payload schema still open. Historical example labeled rather than represented as current executable contract |
| C04 | INFRASTRUCTURE lead/provision notes defer all SMS and include classes in current scope | D068/D071/D072 | Corrected to appointment-only pilot with Google/SMS dependency; class/gate deferred |
| C05 | Spec, ARCHITECTURE, FRONTEND login journey and Claude entry text remain email-only/future-only SMS | D071–D075 | Updated controlling passages and marked earlier scope/auth phases superseded |
| C06 | AUTH_AND_PILOT earlier “Confirmed rules”, phase table and costs sound current despite a late override | pilot/AUTHENTICATION.md and D071–D075 | Added controlling current section and explicitly marked older blocks superseded; source history retained |
| C07 | Broad draft navigation/acceptance includes classes/shifts/hours while pilot excludes them | D068/D069 | Not a new product contradiction where later boundary is already explicit. Pilot has its own navigation; broad draft must not become pilot task list |
| C08 | “Reserve new, release old” read literally conflicts with immediate unique/exclusion constraints when old/new overlap | Atomic move/failed-move preservation baseline | DATABASE clarified logical invariant versus SQL order; in-transaction reservation update/replacement still needs proof. No implemented defect claimed |
| C09 | Older ARCHITECTURE/PERMISSIONS access-content sections say gates/promotions current | Later scope | Marked earlier/superseded; no pilot gate adapter or content module |
| C10 | Core $160 estimate excludes SMS, which is now required for one pilot login path | Latest Google/SMS scope | Explicitly labeled incomplete for required auth scope; no tariff or vendor selection invented |
| C11 | STATUS “next planning choices” foregrounds class rules before pilot rules | Appointment-only focus | Reordered next choices around pilot; class rules remain later backlog |

Old ledger rows, source transcripts, preserved Task 001 and historical examples are **not independently active instructions**. Keep their provenance; use current overlays rather than erase original text. D019 widget values (15-minute grid, 30-day window, 2-hour notice, 24-hour cutoff) remain proposals, never approved business rules. Old foundation task is not ready-to-run authorization.

## End-to-end coverage and remaining decisions

“Covered” means described in documentation, not implemented or validated. References: [authentication](AUTHENTICATION.md), [quality scenarios](QUALITY_PLAN.md), [API](../API.md), [schema](../DATABASE.md), [permissions](../PERMISSIONS.md), [frontend](../FRONTEND_PLAN.md), [infrastructure](../INFRASTRUCTURE.md).

| Stage | Already covered | Missing decision/specification or failure case |
|---|---|---|
| 1. Pilot participation | Registered-phone admission, public signup (D091–D094) | Resolved: any staff register phones, managers revoke/set activity, first manager seeded, audited; pending account with WhatsApp/re-check (D093–D094). Still specify participant fields and pre-login appointment handling. |
| 2. Staff identity | Trainer/consultant/receptionist/manager; staff SMS each login or registered passkey (D090/D096) | Resolved booking roles under D100/D103 and recovery under D097. Still specify role-grant administration and detailed read/contact fields; actor and provider remain distinct. |
| 3. Member records | Member distinct from auth; any staff register phone, one member per E.164 phone (D092–D095) | Resolved verified-phone linkage, no name/email matching or shared profiles. Still specify required profile fields, corrections/duplicate handling and record creation before login. |
| 4. Email login | Email/password with verification and reset email; magic links dropped (D091) | Resolved login method and required phone verification (D092). Still choose sender, verification/reset expiry, resend limits and native/browser handoff. |
| 5. Google/SMS | Bound one-time phone verification and registered-phone link, pending/re-check, international E.164 (D092–D095) | Resolved admission/linking key and no shared phones. Still specify recycled/changed numbers, code TTL/resends/attempts, direct-provider controls and international delivery/cost. |
| 6. Linked login methods | Google/email-password, Apple later; link member by verified phone (D091–D092) | Resolved business linking key; still specify safe method link/unlink and conflicting account handling without automatic name/email merge. Manager recovery authority/audit settled by D097. |
| 7. Passkeys and recovery | Optional enrollment; staff passkey replaces repeated SMS (D096) | Resolved lost-phone/all-credentials recovery: manager ID verification in person, audited update, revoke old sessions/passkeys (D097). Still validate provider/native fit, RP/domain, extra/removable keys and recent-auth rules. |
| 8. Inactive or revoked access | Existing appointments/history/notices plus rejoin; no new bookings by anyone (D098) | Resolved inactive matrix; no auto-cancellation. Managers control activity/revocation (D094). Still specify revocation UX/session freshness separately from inactivity. |
| 9. Workspace and privacy | Role capability matrix (D090/D100–D103); trainer WhatsApp opt-in/fallback (D104) | Resolved core booking capabilities. Still specify field visibility, multi-role switching, contact reads beyond D104 and tenant context; see PERMISSIONS.md. |
| 10. Appointment setup | Manager catalog: Hebrew/English names, color/default duration; staff instance duration (D099) | Resolved catalog owner/fields. Still supply real catalog/durations, buffers, optional instance titles and provider branch assignments; no billing inferred. |
| 11. Bookable time | Own default/period availability; trainers weekly, consultants two-weekly; lock two days before start (D106) | Resolved open-slot-only/no double-booking and member published-period/minimum-notice requirement; staff exempt from that notice (D102). Still set exact notice hours, period start day, publication mechanics, lock-time semantics, operating constraints and buffers. Employee shifts remain deferred. |
| 12. Create review | Role-specific creation; one workout/session, zero blocks except manager; inactive blocks all (D098/D100–D103) | Resolved member self-booking to assigned trainer in published open slots. Still specify complete payload, same-member overlap across providers, past-booking rules and atomic credit consumption under concurrency. |
| 13. Concurrent requests | Exclusion constraints, idempotency, expected versions | Contract key scope/retention/status lookup; all mutations consistent; same key simultaneous requests; expired key with late retry; old response must not bypass current authorization |
| 14. Timeout/offline | Save uncertainty, retries, retained form, current reads | Reconciliation UX and endpoint; read-cache freshness/retention; proposed online-only confirmed mutations, not a silent offline write queue; auth expiring during save |
| 15. Move/edit | Trainers manage own trainees; managers full scope; members cannot move (D103–D104) | Resolved member denial and trainer scope. Still specify consultant-meeting move/delete grants beyond managers, mutable fields, duration/buffer effects, overlapping move mechanics and disabled-provider future bookings; failed move preserves original. |
| 16. Cancel/delete | Trainer confirmation offers workout return default yes, audited; cancelled stays visible (D103/D105/D107) | Resolved member cancellation denial (D104) and retained cancellation history. Still specify credit-return handling for other authorized deleters, repeated delete/credit idempotency, reasons and restore/rebook semantics. |
| 17. Appointment lifecycle | Past appointments move to history; no attendance/no-show tracking; cancelled visible (D107) | Resolved ended/cancelled pilot lifecycle. Retention still needs policy; recurrence and waitlists are not confirmed requirements. |
| 18. Member viewing | Own upcoming/history including inactive; no move/cancel; WhatsApp contact (D098/D104/D107) | Resolved trainer opt-in number or branch fallback; consultant meetings use branch. Still specify exact visible fields/retention; no acknowledgment workflow inferred. |
| 19. Action notifications | Successful create/move/delete notices; inactive retain notices (D098) | Resolved inactive-recipient behavior. Still specify which edits notify, quiet hours/privacy/localization, revoked recipients, recipient set and in-app history versus push. |
| 20. Timed reminders | Durable jobs/current version, invalidation/dedup | Offset(s), late/near-start booking, expiry/max retry age, quiet hours/DST, permission denied fallback, staff/provider reminders if any. No exact-minute delivery promise |
| 21. Device/delivery isolation | Per-account installations, logout/switch/invalid-token handling | Device registration/revocation API, reinstall/token rotation/multi-device rules, lock-screen content, provider receipts and delivery state visibility; never log actual tokens/secrets |
| 22. Notification tap | Login as needed; fetch authorized current state | Cold/warm/terminated launch, changed/cancelled record, wrong signed-in account, membership changed since sending; secure routing and safe not-found/permission-loss UX |
| 23. WhatsApp/support | Member trainer contact if opted in, branch fallback; consultant meetings branch (D104) | Resolved member appointment contact path. Staff prepared-reminder pilot requirement, disclosure grants/message content, missing app and common map placement remain open. Opening never proves delivery. |
| 24. Israel/accessible frontend | Hebrew/English, mixed bidi, type labels, readable history, screen-reader scenarios | Numeric/calendar display, local week start, long names, translations of user-authored titles; actual holiday operating constraints, overnight/DST invalid/ambiguous times; annotated all-state wireframes |
| 25. API/schema completeness | Framework-independent rules, scoped RLS/constraints, versioned API | Pilot admission/activity/linking/grant persistence, complete appointment/request/error/list schemas, pagination/filters/time ranges, admin and device APIs, event/reminder outbox state and retention. Historical table list is insufficient |
| 26. Release and operations | Separate environments, proposed backup/restore/monitoring, test matrix | Account/domain/signing/store ownership, distribution track and reviewers, supported OS/browser versions, SMS/email/push providers, failure support and named incident owner, agreed recovery targets and spend assumptions |
| 27. Data/account lifecycle | No actual customer data in Git, protected records, privacy-aware messages | Collect minimum data; retention/export/correction/deletion process; auth deletion versus appointment audit preservation; logs redaction; current privacy/accessibility/store applicability review before real users. This audit offers no legal conclusion |
| 28. Pilot evaluation | Synthetic concurrency/isolation/rollback/notification scenarios, usability study proposed | Real expected volume/device coverage, measurable acceptance and stop criteria, support/escalation, rollback/manual continuity and success evaluation owner |

## Highest-priority choices before implementation planning

1. **Access matrix — core resolved by D090/D092–D096/D098/D100–D104:** roles, registration/revocation/activity owners, staff SMS/passkey rule, inactive records/notices and booking capabilities. Remaining: detailed read/contact fields and staff grant administration.
2. **Identity linking/recovery — core resolved by D091–D097:** signup replaces magic links; verified pre-registered phone is the member key; unlisted pending/re-check, one member per international E.164 phone, manager in-person recovery/revocation. Remaining: safe method-link/unlink conflict mechanics, recycled numbers, code limits and supplier/native feasibility.
3. **Appointment business rules — core resolved by D099–D107:** manager type catalog/staff duration changes, receptionist consultant booking, consultant counts/first trainer assignment, member assigned-trainer self-booking and staff powers, no member changes, WhatsApp contact, delete-credit choice, availability periods/lock and history without attendance. Remaining: package expiry, reassignment beyond managers, notice-hours value, period start day/publication/lock semantics, buffers/operating constraints, same-member overlap and unspecified edit/credit-return cases.
4. **Notifications:** reminder offsets, action/edit policy, quiet hours/privacy/expiry, revoked-recipient behavior, inbox/fallback (inactive notices settled by D098) and manual WhatsApp pilot requirement.
5. **Technical feasibility:** choose/validate auth provider for the full native/web flow, stable domain plan, Israeli/international SMS and email delivery/quotes (D095); complete API/schema and atomic overlapping-move design.
6. **Release readiness:** annotated Hebrew desktop/phone states, agreed pilot acceptance, support/store ownership, retention/recovery/incident targets. Supplier research, privacy review and restore drills happen before real-user launch; no provisioning during this planning review.

Optional passkey **enrollment by a user** is confirmed; this does not make providing the requested capability optional for the product. If the proposed provider cannot reliably support native/web passkeys, choose a suitable approach or explicitly agree a release-scope change; do not silently drop the requirement.

The ordering is a recommendation. No new numerical default, role entitlement, supplier or launch approval is adopted through this list.

## Domain clarification from the preceding discussion

WhatsApp's contact URL needs no domain owned by us. A web/API deployment needs a public HTTPS address, which may initially be host-provided. A custom domain purchase is not universally required for every feature. **However, the required passkey flow means stable relying-party identity/domain ownership and native app association need design before credential enrollment.** A throwaway preview address is not an interchangeable production identity. Domain naming/ownership and callback/link routes belong in the pilot plan; no domain purchased or selected. See primary references already recorded in AUTHENTICATION.md and RESEARCH.md. This qualifies the earlier simplified “hosting address is enough initially” explanation, without inventing a compulsory purchase.

## Verification boundary and next action

This pass checked root instructions, current status/workflow/decision history, pilot scope/auth/research/quality/benchmarks, broader spec/frontend/staff flows, historical architecture/API/schema/permissions, infrastructure, branch information and preserved task/history coverage. Findings refer to reviewed documentation; existing supplier findings were not re-certified during this consistency audit. Original history and snapshots remain unchanged. Inventory/link/whitespace checks establish documentation integrity only.

October 18 update: D090–D107 resolve the core of groups 1–3 as recorded above; original C01–C11 evidence remains historical. Next: settle residual rules and notification group 4, then annotate member signup/self-booking/contact, role-specific staff booking, availability and count/assignment flows in Hebrew on web/phone, including failure states. No build until the user explicitly says ready.
