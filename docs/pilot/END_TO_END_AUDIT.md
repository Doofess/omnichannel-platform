# Appointment-only pilot — end-to-end planning audit

October 11, 2026, Asia/Jerusalem. Reviewed on main starting 5262d0c by Codex with the existing read-only review_plan helper. **Document review only: no running app, code, database, devices or vendor integration tested. Planning remains in force.**

## Outcome

The core journey is covered conceptually, but the pilot is **not ready for an implementation plan with settled contracts**. Several older maintained passages contradict newer decisions; their current wording has been reconciled in this audit. Other gaps are explicitly unresolved business choices, not contradictions and not permission to invent defaults. The audit's recommendations are proposals, not user decisions. This is a bounded document review, not proof nothing else can be missed.

Authority: newer explicit user requirements → shared DECISIONS ledger → [pilot scope](README.md) and [authentication](AUTHENTICATION.md). Broader drafts are filtered by this pilot boundary. Historical transcripts and original handoff snapshots remain immutable reference data.

## Stable pilot baseline

- Gold's Gym Landmark TLV; Android, iOS and web; Hebrew default/RTL and English secondary/LTR; Asia/Jerusalem dates/DST.
- Individual appointments and action/time phone notifications. Authorized staff create/move/cancel for a specific member; members see their own appointments. Member creation is prohibited; cancellation/change-request rights are unresolved.
- Appointment type colors plus readable labels/history. Past-day greying was withdrawn after this audit (D087); no replacement styling selected.
- Both approved-email magic links and Google followed by six-digit SMS; optional passkeys after sign-in. Admission, manually maintained pilot activity, authentication and staff grants are distinct. Known inactive members may authenticate with restricted features/rejoin prompt.
- Staff/manager appointment workflows on desktop web and phone app. Browser/native push parity is not required by the user; appointment state is shared.
- Classes, shifts, hours/broadcast UI, gates, workout management, CRM/POS/payments and commerce are outside this first pilot. Common branch map/contact placement is still open, not automatically added to pilot acceptance.

## Contradictions and misleading instructions

Evidence below names the pre-audit passages at commit 5262d0c so future edits do not obscure the finding.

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
| 1. Pilot participation | Approved users, manual activity, distinct staff grants | Who approves/revokes; operator interface/capability; seed first manager; exact pilot participant record; invited/not-yet-joined member handling |
| 2. Staff identity | Individual accounts; member login gives no staff role | Staff login option, MFA/recovery policy, provider self-calendar versus branch-wide access, delegated creation/move/cancel/contact; acting provider versus logged-in actor |
| 3. Member records | Organization-wide customer distinct from auth | Who creates/corrects a pilot member and contact; required name/email/phone fields; duplicate merge authority; whether appointments may precede completed login/approval |
| 4. Email login | Generic response, one-use links, revoked/expired checks, native/browser handoff | Sender, expiry/resend limits, approved-email matching, phone requirement, cross-device completion and link-scanner handling; no secret logging |
| 5. Google/SMS | Bound verification, stable identity, admission/activity checks | Trusted mapping to approved record; changed Google email/shared/recycled phone; phone uniqueness scope; challenge TTL/resends/attempts; direct-provider endpoint behavior; Israel delivery/cost |
| 6. Linked login methods | Intended common identity, no duplicate/account takeover | Verified account-link/unlink process, handling conflicting email and phone records; never auto-merge solely on matching text; operator recovery audit |
| 7. Passkeys and recovery | Optional setup, fresh rights checks, domain/native fit noted | Provider fit, stable RP domain ownership, native associations, additional/removable keys, lost-all-credentials recovery and recent-auth requirements |
| 8. Inactive or revoked access | Inactive known member can log in, rejoin prompt; approval distinct | Exact permitted appointment/history/contact features and notifications; deactivation mid-session; revoked admission differs from inactive membership; future appointments remain or flagged? No automatic cancellation |
| 9. Workspace and privacy | Member list/staff calendar, scope checks and cache clearing | Final staff capability matrix, member-visible versus staff-only fields/notes, multi-role switching, tenant context and trainer access to contacts |
| 10. Appointment setup | Specific member/type/provider/time, server duration/buffers | Real type catalog/colors, localized titles, instance-title policy, duration/edit rights, provider roster/branch assignments; whether any price is shown/stored in pilot without adding commerce |
| 11. Bookable time | Resource schedules/exceptions, gym local time, indicative availability | Staff-created booking constraints: provider availability, manual blocks, operating/holiday hours source, travel buffers, override authority. Employee shift feature is deferred and not an implied constraint |
| 12. Create review | Atomic booking/outbox/audit, provider overlap, duplicate prevention | Required target-customer payload; member inactive/pending eligibility; same member booked with two different providers at overlapping times; past/short-notice booking; final preview and authorization errors |
| 13. Concurrent requests | Exclusion constraints, idempotency, expected versions | Contract key scope/retention/status lookup; all mutations consistent; same key simultaneous requests; expired key with late retry; old response must not bypass current authorization |
| 14. Timeout/offline | Save uncertainty, retries, retained form, current reads | Reconciliation UX and endpoint; read-cache freshness/retention; proposed online-only confirmed mutations, not a silent offline write queue; auth expiring during save |
| 15. Move/edit | Failed move retains old booking; old/new preview, versions | Change time/provider/type/member/branch fields permitted? Title edits notify? Same-appointment overlapping move strategy; booking buffers/duration after service edits; provider reassignment access/notice handling; provider/service disabled or removed while future appointments still exist |
| 16. Cancel/delete | Cancelled state/history proposed, release/audit/outbox atomic | Reason fields, confirmation, staff override/cutoff, repeated cancel, restore/rebook semantics. User's delete wording does not settle erasure of history; final lifecycle needed |
| 17. Appointment lifecycle | Confirmed/cancelled examples; upcoming/details | Ended appointment versus completed/no-show state; whether attendance actions are needed for pilot. Recurrence, waitlists and automatic provider assignment are not confirmed pilot requirements |
| 18. Member viewing | Own upcoming/detail, empty state; history proposed | Exact fields/statuses, cancelled/past grouping/retention; member acknowledges change or merely sees it? No confirmation workflow inferred; member change-request/contact path |
| 19. Action notifications | Successful create/move/cancel, transactional events | Which edits count; mandatory notice versus preference/quiet-hour rules; localization; multiple affected recipients; inactive and revoked recipients; in-app notice/history meaning versus push alone |
| 20. Timed reminders | Durable jobs/current version, invalidation/dedup | Offset(s), late/near-start booking, expiry/max retry age, quiet hours/DST, permission denied fallback, staff/provider reminders if any. No exact-minute delivery promise |
| 21. Device/delivery isolation | Per-account installations, logout/switch/invalid-token handling | Device registration/revocation API, reinstall/token rotation/multi-device rules, lock-screen content, provider receipts and delivery state visibility; never log actual tokens/secrets |
| 22. Notification tap | Login as needed; fetch authorized current state | Cold/warm/terminated launch, changed/cancelled record, wrong signed-in account, membership changed since sending; secure routing and safe not-found/permission-loss UX |
| 23. WhatsApp/support | Staff prepared reminders allowed; branch regular WhatsApp contact | Required pilot staff reminder feature? Contact disclosure grants; prefilled data/message language, missing number; opening is not delivery. Member contact/map screen release placement remains open |
| 24. Israel/accessible frontend | Hebrew/English, mixed bidi, type labels, readable history, screen-reader scenarios | Numeric/calendar display, local week start, long names, translations of user-authored titles; actual holiday operating constraints, overnight/DST invalid/ambiguous times; annotated all-state wireframes |
| 25. API/schema completeness | Framework-independent rules, scoped RLS/constraints, versioned API | Pilot admission/activity/linking/grant persistence, complete appointment/request/error/list schemas, pagination/filters/time ranges, admin and device APIs, event/reminder outbox state and retention. Historical table list is insufficient |
| 26. Release and operations | Separate environments, proposed backup/restore/monitoring, test matrix | Account/domain/signing/store ownership, distribution track and reviewers, supported OS/browser versions, SMS/email/push providers, failure support and named incident owner, agreed recovery targets and spend assumptions |
| 27. Data/account lifecycle | No actual customer data in Git, protected records, privacy-aware messages | Collect minimum data; retention/export/correction/deletion process; auth deletion versus appointment audit preservation; logs redaction; current privacy/accessibility/store applicability review before real users. This audit offers no legal conclusion |
| 28. Pilot evaluation | Synthetic concurrency/isolation/rollback/notification scenarios, usability study proposed | Real expected volume/device coverage, measurable acceptance and stop criteria, support/escalation, rollback/manual continuity and success evaluation owner |

## Highest-priority choices before implementation planning

1. **Access matrix:** who participates, staff authentication/grants, who administers admission/activity, and exactly what inactive users can still see/do.
2. **Identity linking/recovery:** approved record → email/Google/phone/passkeys; phone changes, duplicates, denied/unavailable states and recovery authority.
3. **Appointment business rules:** real providers/types/durations/buffers, member overlap, allowed scheduling constraints/overrides and mutable fields; member cancellation/change requests; past/ended/cancelled lifecycle.
4. **Notifications:** reminder offsets, action/edit policy, quiet hours/privacy/expiry, inactive-recipient behavior, inbox/fallback and manual WhatsApp pilot requirement.
5. **Technical feasibility:** choose/validate auth provider for the full native/web flow, stable domain plan, Israeli SMS/email delivery and quotes; complete API/schema and atomic overlapping-move design.
6. **Release readiness:** annotated Hebrew desktop/phone states, agreed pilot acceptance, support/store ownership, retention/recovery/incident targets. Supplier research, privacy review and restore drills happen before real-user launch; no provisioning during this planning review.

Optional passkey **enrollment by a user** is confirmed; this does not make providing the requested capability optional for the product. If the proposed provider cannot reliably support native/web passkeys, choose a suitable approach or explicitly agree a release-scope change; do not silently drop the requirement.

The ordering is a recommendation. No new numerical default, role entitlement, supplier or launch approval is adopted through this list.

## Domain clarification from the preceding discussion

WhatsApp's contact URL needs no domain owned by us. A web/API deployment needs a public HTTPS address, which may initially be host-provided. A custom domain purchase is not universally required for every feature. **However, the required passkey flow means stable relying-party identity/domain ownership and native app association need design before credential enrollment.** A throwaway preview address is not an interchangeable production identity. Domain naming/ownership and callback/link routes belong in the pilot plan; no domain purchased or selected. See primary references already recorded in AUTHENTICATION.md and RESEARCH.md. This qualifies the earlier simplified “hosting address is enough initially” explanation, without inventing a compulsory purchase.

## Verification boundary and next action

This pass checked root instructions, current status/workflow/decision history, pilot scope/auth/research/quality/benchmarks, broader spec/frontend/staff flows, historical architecture/API/schema/permissions, infrastructure, branch information and preserved task/history coverage. Findings refer to reviewed documentation; existing supplier findings were not re-certified during this consistency audit. Original history and snapshots remain unchanged. Inventory/link/whitespace checks establish documentation integrity only.

Next planning artifact: turn the first four decision groups into a short branch-operating rule sheet, then annotate staff create/move/cancel and member login/list/detail flows in Hebrew across web and phone, including failure states. No build until the user explicitly says ready.
