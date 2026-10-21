# Shared work log

Append session entries in chronological order. Do not rewrite historical discussion or treat one agent's recommendations as human approval.

## October 11, 2026 — Codex — P001

**Context:** User requested reading the existing handoff, creating a GitHub repository, continuing sketches/planning/infrastructure choices, and leaving readable notes for Claude and Codex. User then requested planning with Superpowers and exactly one assisting subagent.

**Confirmed during this session:** reliability first, flexible infrastructure budget. Customer phone app: appointments, schedule, gym promotions, and QR gym entry. Customer web: the same appointment/schedule/promotion capabilities, without gate opening. Phone displays the QR for a gate reader to scan. Entry only; exit opens automatically. Gate supplier details will follow.

**Repository:** private `Doofess/omnichannel-platform` created using the authenticated GitHub account. Existing history comprises 29 captured messages. The source package's 20 manifest entries all matched their original byte sizes and SHA-256 hashes before edits. No application code existed.

**Planning work:** shared agent entry points and coordination workflow; current design draft, customer screen sketches, infrastructure comparison, and durable decision updates. One subagent was dispatched for a read-only planning review. No contact was made with Claude.

**Infrastructure recommendation:** managed Next.js + Expo + Supabase, separate staging/production data, production PITR with a restore drill, co-located API/database, dedicated SMTP, monitoring, and separate object recovery when photos are introduced. Costs were checked against official provider pages on October 11, 2026; this is a recommendation and no services were purchased.

**Publication / verification:** initial commit and push pending. Document and archive verification results will be recorded after they run. No product test/build is applicable to the documentation-only state.

**Next:** human reviews the draft; Claude or Codex can claim P002 for further review. Gate supplier and eligibility source are prerequisites for choosing the real gate protocol. Resolve pilot policies before implementing them. See `STATUS.md` and `COLLABORATION.md` for current ownership.


## October 11, 2026 — Codex — subsequent planning clarification

**Starting point:** initial docs/history commit `f0d8515` was pushed successfully to `main` at the private remote. Source package preservation and 36 current inventory entries were checked; 25 maintained-document link targets resolved. Limited credential-pattern scan found no matches. New-document whitespace check passed with CR-at-EOL handling; original historical formatting was intentionally preserved.

**Later explicit requirements:** current product is appointments (trainers, consultants, salespeople, other services), member class enrollment from a changing weekly schedule, and time/action phone notifications. Israel-first must inform the entire platform. The user explicitly requires planning only until they say they are ready to build and prefers no repeated permission requests for already authorized work.

**Pilot authentication:** manual approved EMAIL addresses with EMAIL MAGIC LINK login, explicitly selected. Earlier member-linked six-digit SMS OTP is future rollout, with Israeli SMS cost/implementation research later. A pilot email approval is not proof of gym membership or staff permissions. No approved-user list or actual login has been implemented.

**Design revision:** current draft is `superpowers/specs/2026-10-11-appointments-classes-notifications-design.md`; earlier customer-channel draft marked superseded. Added `CLASSES_AND_NOTIFICATIONS.md` and `AUTH_AND_PILOT.md`. Maintained project/architecture/permissions/decisions and both agent entry points reflect later scope. QR entry and promotions remain roadmap requirements.

**Review:** the same single read-only subagent reviewed provider reliability, gate boundaries, class/session/enrollment separation, shared resource conflicts, notification consistency, and authentication-admission concerns. No second agent was spawned, no Claude message was sent, and no product work/resources were created.

**Open next:** member data source and pilot class rules; class capacities and session-change/cancellation policy; appointment policies; notification timing/delivery; languages; pilot approval process and production email sender; infrastructure/recovery choice. Continue planning with the user; readiness to build remains their decision. This entry describes documentation work; current commit is discoverable through Git history.

**Latest revision verification:** current inventory sizes/hashes matched; all 20 original handoff files remained byte-identical through preserved originals/snapshots; original captured conversation still had 29 messages; maintained Markdown file links resolved; limited credential-pattern scan had no matches. The current draft received read-only review from the same assisting subagent. No product tests/build were applicable because this is documentation-only planning.

## October 11, 2026 — latest experience, language and pilot asset handoff

Agent: Codex; P006; main starting at 39a6aa8. Documentation and supplied-asset maintenance only. Recorded latest human requirements in STAFF_MEMBER_FLOWS.md, current spec, PROJECT, DECISIONS D043–D051, PERMISSIONS, class/notification notes, STATUS, root AGENTS/README and selected session history. Added supplied logo unchanged under docs/assets. COLLABORATION and current inventory updated. One existing read-only review_plan subagent reviewed permission/contact/notification gaps; no other agent spawned.

Confirmed: only staff create individual appointments; staff calendar/member appointment lists; type colors; create/move/delete app notifications; class counts/capacity/teacher/time; teacher rosters and WhatsApp icons; manual WhatsApp testing and Business API direction; Hebrew default/English secondary; user-named Gold's Gym Landmark TLV pilot and logo. Logical cancellation, accessible labels, black/yellow visual direction and authorization details are proposals. No branch facts or WhatsApp provider rules/pricing externally asserted.

Open: staff edit grants, member change/cancellation rights, numerical capacities, membership source/pilot class eligibility, branch hours, reminder offsets, WhatsApp contact permissions/sender rules, bilingual titles and infrastructure/recovery selection. Next action: refine actual branch scheduling/policy examples with the user. Remain planning-only. Commit/push will contain only docs and supplied asset; no app scaffold, dependencies, integrations, cloud resources or messages.


Verification observed: current manifest matched all file sizes/SHA-256; original 20-file handoff preserved byte-for-byte; original conversation still 29 messages; maintained Markdown links resolved; limited credential-pattern scan had no matches. Supplied logo SHA-256 matches attachment: 357fa0d46abe25764c1afb62477d03c6e2df341c34205038d5fb925bfed6eb1e. No product tests applicable to documentation-only planning. Publication pending below this handoff; inspect Git commit/remote for final state.


## October 11, 2026, Asia/Jerusalem — employee scheduling handoff

Agent: Codex; P007; main starting commit 8389ebd (confirmed pushed previously). Added EMPLOYEE_SCHEDULING.md and updated PROJECT, DECISIONS D052–D056, PERMISSIONS, ARCHITECTURE, current spec, STAFF_MEMBER_FLOWS, STATUS, AGENTS, README, COLLABORATION, selected planning history and current inventory. Working tree was clean before editing; no overlapping task ownership. Existing review_plan subagent supplied read-only planning review; no new agent spawned.

Explicit requirements: employee availability with manager-set deadline; manager weekly roster/publish; publication notification to employees with >=1 shift; own-department colleague visibility; managers all-department view; member exclusion. Staff-only member appointments reaffirmed. Department interpretation, scoped manager authority, draft privacy, atomic revision/outbox, distinct recipients and separate shift/bookability modeling are proposals. No explicit shift constraint selected. A shift must not reserve the entire provider as busy for bookings.

Open: staff authentication; exact departments/multi-team membership; branch-local week/deadline and late submissions; publication boundary; corrections/removal notices; manager overrides; appointment/shift relationship if later needed. Next action: user/agents refine manager publishing and real branch policy. No product code, dependencies, migrations, infrastructure or message delivery. Completed ownership released; documentation commit/publication follows verification.


Actual verification: current inventory sizes/SHA-256 matched; original 20-file handoff remained byte-identical; original captured conversation remained 29 messages; maintained Markdown links resolved; limited credential-pattern scan had no matches. Read-only subagent review incorporated shift-versus-reservation distinction and removed-last-shift notification gap. No product tests were applicable to this documentation-only change. Final commit/push state is discoverable in Git.


## October 11, 2026, Asia/Jerusalem — holiday hours and announcements handoff

Agent: Codex; P008; main starting 8a06c32 (prior push verified). Clean working tree and task ownership inspected. Added OPENING_HOURS_AND_ANNOUNCEMENTS.md; updated PROJECT, DECISIONS D057–D061, PERMISSIONS, ARCHITECTURE, current spec, STAFF_MEMBER_FLOWS, AGENTS, STATUS, README, COLLABORATION, selected session history and inventory. Same existing review_plan subagent provided read-only review; no new agent spawned.

Explicit requirements: Israeli holiday/other-date awareness; managers manually adjust opening hours; member app hours; holiday-hours and manager-written in-app broadcasts; current-week/next-week popup/fade idea; flag affected appointments/classes for staff review. Proposed: regular plus dated overrides, manager-confirmed calendar suggestions, versioned publishing, one resolved hours source, scoped/safe announcements and accessible motion controls. No holiday date, legal rule or external calendar supplier asserted/selected.

Open: actual branch hours/week convention/date source; conflict timing/publication blocking and future-booking rules; popup trigger/frequency/fade; announcement audience/expiry/translation and optional delivery channels. Next action: refine real branch hours and manager preview/publication examples with the user. Employee shifts remain separate; no automatic booking cancellation; no implementation/resources/messages. Completed documentation task released; commit/push follows checks.


Actual verification: current inventory sizes/SHA-256 matched; all 20 original handoff files remained byte-identical; original conversation still contained 29 messages; maintained Markdown links resolved; limited credential-pattern scan had no matches. Read-only review incorporated holiday-eve distinction, publication concurrency, popup accessibility and stale-notice boundaries. No application tests applicable to documentation-only planning. Inspect Git for final publication state.


## October 11, 2026, Asia/Jerusalem — desktop/phone frontend review handoff

Agent: Codex; P009; main starting beb8a13. Clean tree/task ownership inspected. Added FRONTEND_PLAN.md with role/channel parity, navigation/layout sketches, complete journeys, responsive/RTL/state/accessibility coverage and readiness boundaries. Reconciled stale web-only/customer-only lead sketches in current spec, PROJECT, STATUS, STAFF_MEMBER_FLOWS and EMPLOYEE_SCHEDULING; corrected confirmed-language reference in class notes. Updated AGENTS, README, DECISIONS D062–D064, COLLABORATION, selected session history and inventory. Existing review_plan subagent independently audited read-only; no new agent spawned.

Explicit: review both frontends; all staff/manager workflows on desktop web and phone app; greyed-out past days. Proposed: one role-aware app, responsive mobile web parity, member-web hours/announcements parity, concrete navigation/layouts, local-date/readable past styling and state handling. Native notifications/gate boundaries preserved. No UI code, dependencies, visual prototype, infrastructure or messages created. These documents are reviewable plans, not verified application behavior or final visual approval.

Open: staff authentication; member change rights; exact role/navigation/type palette; member-web operational content parity; app distribution strategy; announcement/shift/hour policies and actual branch data. Next action: review representative phone/desktop screen wireframes with user using synthetic data, then refine missing business rules. Planning-only until explicit readiness; task ownership released. Commit/push follows documentation checks.


Actual verification: current inventory sizes/SHA-256 matched; original 20-file handoff remained byte-identical; original chronological capture remained 29 messages; maintained Markdown links resolved; limited credential-pattern scan had no matches. Read-only frontend review incorporated stale-spec reconciliation, all-role screen coverage, app/web parity and private-cache isolation. No product tests applicable to documentation-only changes. Final publication is recorded by Git.


## October 11, 2026, Asia/Jerusalem — deep appointment-only pilot research and organization

Agent: Codex; P010; main starting 3122b73 (previous push verified). Clean tree and shared ownership inspected. Used Exa Search skill and same read-only review_plan helper; no new agent spawned. Root: 23 successful searches with 115 candidate slots plus six fetch calls/22 URL occurrences. Helper: 11 searches/55 entries plus five fetch calls/19 URL occurrences (18 unique fetched pages). An initial required-objective schema error was corrected; no connection failure. Counts describe discovery/excerpts, not unique fully read sources or hands-on product testing.

Added docs/pilot/README.md, RESEARCH.md, SOURCES.md and QUALITY_PLAN.md. Updated current scope in README, AGENTS, CLAUDE, PROJECT, STATUS and DECISIONS D065–D070; added pilot-scope warnings to broader frontend/spec/class/employee/hours docs and maintained auth/staff notes. Updated COLLABORATION, selected session history and inventory. No original captures modified; supplied logo unchanged.

Explicit user decisions: current Android/iOS/web target; future larger channels not assumed web, decide later; first pilot individual appointments/notifications only; gate excluded. Prior broader gym requirements remain later. User asked pilot organization; docs/pilot on shared main and future short-lived task branches are Codex recommendations, not permission to scaffold. UX patterns, quality targets and component choices in research are proposals.

Research compared Acuity, Calendly, SimplyBook, Mindbody, Glofox, bsport, Arbox, Google Calendar, Outlook, Fantastical and later staffing patterns. Primary Apple/Android/W3C/Expo/FCM/OWASP/performance/store guidance grounded reliability/accessibility/platform findings. Vendor claims and review snippets were labeled; no competitor app install, paid demo, human interview, product tests, resource provisioning, store submission or messages performed. Current-source corrections: Apple 44pt is recommended comfortable/default, not asserted minimum; Expo simulator support acknowledged; provider acceptance not device delivery.

Open next: staff auth/grants, real appointment durations/buffers/type catalog, member change policy, reminder offsets/privacy/expiry, manual WhatsApp requirement, approved identity linkage, branch operating constraints, app strategy, stack/library selection, recovery/incident ownership. Next action: annotated appointment-only Android/iOS/web wireframes and representative branch task interviews using synthetic scenarios. No product build until user explicitly ready. Completed task released; docs commit/push follows verification.


Actual documentation verification: current inventory sizes/SHA-256 matched; all original 20 handoff files remained byte-identical; original captured conversation retained 29 messages; maintained Markdown file links resolved; limited credential-pattern scan had no matches. Primary-source provenance and explicit requirement/proposal boundaries recorded. Research does not establish application usability, accessibility compliance, device delivery or production availability. Final Git commit/remote verification follows.


## October 11, 2026, Asia/Jerusalem — authentication, future research and branch information

Agent: Codex with existing read-only review_plan helper; P011–P014; main starting 3122b73. Continued authorized planning and repository documentation. Added pilot authentication and focused Calendly/Square notes; future gym-platform reports/source ledger/evaluation scenarios; training-program, science, weekly-layout and source reports; UI-library/license research; branch map/member-contact plan. Updated shared requirements, decisions D071–D084, status, collaboration, selected history and inventory. No Claude edits removed or original history rewritten.

Explicit: both email magic links and Google/SMS login, optional passkeys, manual pilot activity/backend later, inactive-member restricted access; serious gym CRM/POS and workout research; weekly layouts only; science/biomechanics perspective; existing free assets; supplied address and regular WhatsApp member-contact number. Provider/stack choices, inactive feature matrix, exact map pin, asset clearance, workout algorithms and pilot common-info placement remain proposals/open. Appointment-only pilot scope remains unchanged.

Discovery methods/limits: combined pilot/auth/benchmark 49 searches, 20 fetches, 67 URL occurrences. Future gym research 32 searches/10 fetches/48 occurrences. Training research 38 searches/11 fetches/39 occurrences. UI assets root 6 searches/18 slots/1 fetch/7 occurrences; helper 11 searches/55 slots/4 fetches/28 occurrences. Map guidance 4 searches/12 slots. Counts include repeats and excerpts, not a systematic literature review or hands-on vendor audit. Primary vendor/docs/papers linked in source ledgers; marketing claims and uncertain extrapolations labeled. No app installs, vendor demos, supplier selection or production capability claims.

Workbook read-only inspection used bundled Python/openpyxl: six session labels, 39 exercise rows and Day/Exercise/NoOfSets/NoOfReps/Weight columns. 27 rep cells are stored as Excel dates; intended ranges cannot safely be reconstructed. Source SHA-256 26e9dbb58c83c18ccdb17c67125a89d6cac95a6c4c46eb5ddce2538de486b26c remained unchanged. Personal workbook stays outside Git; no workbook edits or actual personal weights copied into docs.

No product code, dependencies, cloud resources, auth/SMS/WhatsApp/map integration, live messages or full training generator created. Next: annotated Hebrew appointment-only desktop/phone wireframes and resolve real branch appointment/auth/notification policies; keep future topics separately scoped. User explicitly controls readiness to build. Verification and Git publication follow; inspect Git for final commit/remote state.


Actual final documentation checks: 60 inventory entries matched size/SHA-256; original 20-file handoff preserved byte-for-byte; original capture retained 29 messages; 124 maintained Markdown file targets resolved; limited credential-pattern scan had no matches; maintained-document whitespace check passed. No application tests were run because no product implementation exists. Commit/push and clean-tree/remote-head verification follow these checks.


## October 11, 2026, Asia/Jerusalem — P015 end-to-end pilot audit

Agent: Codex with existing read-only review_plan; main starting 5262d0c; initial Git tree clean. User requested full pilot review and conflicting-decision search. Shared task ownership claimed before edits. Used Superpowers verification discipline; no new subagent spawned. Reviewed root/current scope and auth, pilot research/quality/benchmarks, broader spec/frontend/staff flow, architecture/schema/API/permissions, infrastructure and history coverage. This was a repository document audit, not live application/vendor/legal validation.

Added docs/pilot/END_TO_END_AUDIT.md with 28 journey stages, C01–C11 stale/misleading instruction findings, missing rules and ordered next planning choices. Reconciled PERMISSIONS customer creation/cancellation, API actor/target-customer semantics, reservation self-overlap interpretation, infrastructure current auth/scope/cost exclusions, architecture/spec/frontend/Claude stale login passages, AUTH_AND_PILOT historical headings, root auth instruction and STATUS next choices. Updated pilot quality/index, PROJECT, README, DECISIONS D085/D086, shared agent instructions, selected history and inventory. Historical examples remain labeled; original captures/snapshots untouched.

Explicit: user wants audit; existing staff-only and Google/SMS requirements control corrections. Recommendations: prioritized decision sequence, domain/RP ownership planning, online-only confirmed mutations, lifecycle/retention/operational scenarios. No role grants, member change privileges, durations/cutoffs, SMS supplier, domain purchase, reminder policy or readiness adopted. Passkey enrollment optional for user does not permit silent product omission. Independent helper confirmed substantive gaps: staff access, dual-login linking, inactive access, branch policy/member overlap, notification operations, complete contracts and launch owners.

Open: see audit's six highest-priority groups. Next: resolve staff/admission/inactive access, linking/recovery, appointment policies and notifications using branch scenarios; then annotated Hebrew native/web flows. All product work stays planning until explicit human readiness. No code, dependencies, migrations, cloud resources, messages or app tests created/run. Ownership released. Fresh documentation integrity and Git publication checks follow; inspect Git for final commit/remote state.

Actual verification: audit table counts matched 28 stages and 11 findings; targeted consistency checks confirmed staff-only creation, unresolved member change grant, actor/target customer distinction, self-overlapping move clarification and current SMS dependency. Inventory verified 63 entries with sizes/SHA-256; all original 20 handoff files preserved byte-for-byte; original capture retained 29 messages; 151 maintained Markdown file targets resolved; limited credential-pattern scan had no matches; maintained-doc whitespace check passed. First integrity run detected that newly maintained API/DATABASE originals needed archive copies. Recovered their exact pre-edit Git bytes into initial-handoff snapshots only after matching the original manifest hashes, then reran successfully. No original capture or existing snapshot was rewritten. Commit/push and remote-head/clean-tree checks follow; Git is the final publication record.


## October 11, 2026, Asia/Jerusalem — P016 remove past-day greying

Codex; main starting 3aa5084, initial tree clean. Explicit user withdrew greyed-out older days. D087 supersedes D064; updated active shared instructions, PROJECT/STATUS, frontend/spec, pilot scope/research/quality/audit and gym research. No replacement styling or permission rule chosen. Original history and prior worklog preserved; selected withdrawal recorded separately. No product implementation. Next: continue pilot policy planning. Fresh inventory/history/link/whitespace checks and Git publication follow.

Actual verification: 63 inventory entries matched size/hash; original 20 handoff files preserved; original capture remained 29 messages; 151 maintained file links resolved; limited credential scan had no matches; whitespace check passed. Targeted remaining-grey search in active plans showed only explicit withdrawal statements. Git records final publication state.


## October 13, 2026, Asia/Jerusalem — P017 main-app and Voicenter clarification

Codex; main starting 3c3b9c5; initial tree clean, shared ownership checked. User confirms future main app POS+CRM+all appointment-app features+CTI, existing Voicenter and calling from POS/CRM. Added MAIN_APPLICATION.md; updated PROJECT/ARCHITECTURE/STATUS, DECISIONS D088/D089, README/AGENTS/pilot boundary, COLLABORATION, selected history and inventory. Superpowers brainstorming used to keep intent, confirmed scope and unchosen architecture separate. No new subagent.

Proposed only: shared authoritative customer/appointment contracts and a scoped telephony integration boundary. Open: actual provider account/API setup, calling/media mode, inbound needs, role/contact permissions, main-app platform and reliability. No recording, transcription, inbound popup, SIP/WebRTC, provider replacement or domain purchase inferred. No code/resources/dependencies/integration/live calls/provider contact. Next: research actual Voicenter setup and clarify outbound/inbound journeys in future design; pilot continues independently. Verification/Git publication follows.

Actual documentation verification: 64 inventory entries matched size/hash, original 20-file handoff byte-identical, original captured conversation 29 messages, 157 maintained Markdown file targets resolved, limited credential-pattern scan no matches, whitespace check passed. No application/provider tests applicable to scope notes. Final commit/publication is recorded in Git.


## October 18–19, 2026, Asia/Jerusalem — P018 resolve pilot decision groups 1–6 (Claude + Codex workers)

Date/time and timezone: October 18, 2026 22:34 – October 19, 2026 ~00:50, Asia/Jerusalem.
Agent: Claude (Opus 5.5) coordinating; Codex CLI (`codex exec`, gpt-6.1-sol) as headless workers in separate git worktrees.
Task / branch / starting commit: P018 on main, starting a059b55. Worker branches codex/propagate-d090, codex/sms-research, codex/propagate-d108, codex/launch-compliance, codex/pilot-data-model, codex/propagate-d117 — each reviewed, committed by Claude (the Codex sandbox could not write git's index.lock), merged and deleted.
Purpose: close the audit's highest-priority decision groups with the user and propagate them.
Changed files: DECISIONS.md (D090–D128); new docs/pilot/SMS_AND_SIGNIN_RESEARCH.md, docs/pilot/LAUNCH_READINESS.md, docs/pilot/DATA_MODEL_AND_API.md; propagation across AGENTS.md, CLAUDE.md, README.md, STATUS.md, pilot README/AUTHENTICATION/END_TO_END_AUDIT/QUALITY_PLAN/SOURCES, AUTH_AND_PILOT, PERMISSIONS, STAFF_MEMBER_FLOWS, FRONTEND_PLAN, CLASSES_AND_NOTIFICATIONS, API, ARCHITECTURE, PROJECT, INFRASTRUCTURE, design spec, FILE_MANIFEST.json.
Decisions and their source/status: D090–D128 are explicit user answers given through structured questions, except D123's member self-booking extension and D125's consultant-cycle anchor (Claude assumptions, flagged). Major changes: magic link dropped for Google/email+password/Apple signup with phone-registry admission (D091–D095); member self-booking of assigned-trainer sessions supersedes D044 for those sessions (D102); package credits and trainer assignment (D101); provider availability with Friday 12:00 auto-publish (D106/D112/D125); whole-branch public store release owned by the user's business (D118–D120). Research and data-model content are recommendations/proposals, not selections.
Verification commands and observed results: Codex reported 128/106 local links resolved, manifest entries verified, protected history hashes unchanged, whitespace clean on its passes; Claude reviewed diffs of AGENTS.md, CLAUDE.md, pilot README, PERMISSIONS and the data-model invariants/sequences before merging. No application tests exist (planning only).
Open questions / blockers: DATA_MODEL_AND_API.md §8 Q01–Q19; LAUNCH_READINESS.md lawyer/vendor list; D123/D125 confirmations; import permissions/rollback; annotated Hebrew screen flows.
Next action and suggested owner: user answers business-facing Q-items; then annotated Hebrew phone/desktop journeys; implementation plan only after explicit user readiness.
Commit or PR / uncommitted work: all work committed on local main; not pushed.

## October 19, 2026, Asia/Jerusalem — P019 propagate D129–D140

Codex in `C:\dev\omni-wt-d129`, branch `codex/propagate-d129`, starting `440d7ce`; initial working tree clean. User explicitly requested planning-document propagation with DECISIONS.md protected and no commit. Existing permissions and staff/member flow files are under docs/, not docs/pilot/; updated those canonical paths without creating duplicates. No delegation, product code, scaffolding, dependencies, migrations, provisioning, import or messages.

Changed files: docs/pilot/DATA_MODEL_AND_API.md, README.md, AUTHENTICATION.md, END_TO_END_AUDIT.md, QUALITY_PLAN.md and LAUNCH_READINESS.md; docs/PERMISSIONS.md, STAFF_MEMBER_FLOWS.md, CLASSES_AND_NOTIFICATIONS.md, FRONTEND_PLAN.md, STATUS.md, COLLABORATION.md and this WORKLOG.md; root AGENTS.md, CLAUDE.md, README.md and FILE_MANIFEST.json. Sources: D129–D140 in the unchanged decision ledger. Updated draft booking and booked-time protection, self-book overlap rejection/error, credit funding/cancellation/expiry/moves, old-trainer reads, hand-off recipients, multi-role staff administration, maximum defaults/branch-hours setting and operator atomic import with digest-bound manager report approval; removed client import routes/screen proposal. Technical entities, contracts and operational safeguards remain proposals.

Actual verification before this handoff: 15 changed Markdown files checked; 132 local link targets resolved; 40 Markdown tables had consistent column counts; all 47 endpoint-specific error codes were present in the catalogue; D129–D140 present; 19 question groups retained (7 resolved, 4 partial, 8 open); no client import endpoint remained. Audit retained 28 stages and 11 historical findings. Protected DECISIONS.md and history had no Git diff; whitespace check passed with CRLF accepted. Preserved unchanged lines' original mixed CRLF/LF bytes and the original model handoff body, labelled historical. Final handoff/inventory checks follow; no product tests apply to this planning-only change.

Unresolved: D125 launch-Sunday consultant anchor; D132 oldest-package tie-break/general source-refund assumptions; D139 branch-hours meaning of maximum and actual hours. D138's original-package return and D105/D131's optional no-return choice still need their interaction specified; override-funded returns and other remaining Q-item details are not silently resolved. D134 settles first-publication notices but does not select the original Q06 initial minimum-notice value; the trainer must choose within D114's range. Retained-session read does not independently settle every edit/contact grant. Import source/mapping/cutover/re-import/credential/report-approval capture and retention safeguards remain open. No remaining active contradiction identified in the targeted current summaries; prior worklog/ledger/history remain historical evidence.

Next: coordinator reviews the uncommitted diff, then resolves the remaining assumptions and gaps with the user. All edits left uncommitted as requested; no Git history-changing command run. The requested Remember handoff destination is outside this sandbox's writable roots, so this repository handoff provides the continuation record instead. Building still requires explicit user readiness.

Final documentation verification: 16 changed Markdown files, 132 resolving local links and 40 structurally consistent tables; question/error/audit/protected-file checks passed again after the handoff. Whitespace passed with CRLF accepted. Inventory entries refreshed and rechecked separately; temporary maintenance scripts removed before final review.

## D143–D146 propagation — October 19, 2026

Codex in C:\dev\omni-wt-d143, branch codex/propagate-d143. User-authorized planning/document maintenance only. Source: explicit user decisions D143–D146 at the bottom of unchanged DECISIONS.md; no new business decisions. Every role completes authorized iOS/Android workflows; all four staff roles also use pilot-only Windows Electron, sharing booking domain/API client/Hebrew strings. Public/member web promises are marked revised by D146; API host and necessary policy/support/deletion resources remain. Light/dark/system appearance and white/black/yellow rules propagated. Launch planning adds Windows signing certificate, installer and auto-update channel gates; IS 5568/app/Electron applicability remains for counsel. Pilot role wording corrected without renaming deferred class/employee features or legal-source categories.

Changed files: AGENTS.md, CLAUDE.md, README.md, docs/API.md, docs/ARCHITECTURE.md, docs/AUTH_AND_PILOT.md, docs/CODEX_TASK_001.md, docs/COLLABORATION.md, docs/COSTS.md, docs/EMPLOYEE_SCHEDULING.md, docs/FRONTEND_PLAN.md, docs/INFRASTRUCTURE.md, docs/OPENING_HOURS_AND_ANNOUNCEMENTS.md, docs/PROJECT.md, docs/STAFF_MEMBER_FLOWS.md, docs/STATUS.md, docs/pilot/AUTHENTICATION.md, docs/pilot/DATA_MODEL_AND_API.md, docs/pilot/END_TO_END_AUDIT.md, docs/pilot/LAUNCH_READINESS.md, docs/pilot/QUALITY_PLAN.md, docs/pilot/README.md, docs/pilot/RESEARCH.md, docs/pilot/SMS_AND_SIGNIN_RESEARCH.md, docs/research/UI_LIBRARIES_AND_ASSETS.md, docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md, docs/superpowers/specs/2026-10-11-customer-channels-design.md, docs/WORKLOG.md.

Actual verification: 27 changed Markdown files checked before this handoff; 167 local Markdown file targets resolved and 54 Markdown tables had consistent columns. All 19 protected SHA-256 hashes matched (DECISIONS.md, FILE_MANIFEST.json and historical files). Git whitespace check passed with CRLF accepted. Final post-handoff checks follow. No product tests/builds, research revalidation, compliance assessment, accounts, purchases, provisioning or messages performed. SCREEN_JOURNEYS.md and mockups/ were neither created nor edited. No commit; FILE_MANIFEST.json deliberately not regenerated per user request, so its hashes now lag these edits.

Open gaps: exact appearance tokens/contrast; supported Windows versions/architecture, Electron auth/passkeys/session/IPC design, installer/signing supplier and cost, auto-update distribution/hosting/recovery and desktop notification transport. Counsel must assess accessibility rules/IS 5568 for the revised channels; the removed member website cannot be assumed as an app-accessibility exemption. Existing public policy/support/deletion URLs are distinct from a member booking UI, not a contradiction of D146. Future main-app/POS/CRM platform remains undecided.

Unrelated pre-existing inconsistencies left visible: older PROJECT/spec paragraphs still prohibit all member appointment creation despite D102; the older pilot cancellation questions still mention unresolved override-return behavior despite newer D142, and some past-edit summaries may need D141 propagation. This pass covers D143–D146 only. D125/D132/D139 assumptions and earlier credit-policy interaction gaps remain recorded in the pilot model; no resolution inferred here.

Next: coordinator reviews/commits the uncommitted documentation, handles D141–D142 consistency separately, and resolves the remaining planning gaps with the user. Build readiness remains with the user. The requested Remember destination is outside this sandbox's writable roots; this append-only repository handoff is the available continuation record.

## P020 screen journeys — October 19, 2026

Claude (main thread) with a Sonnet worker for the mockup and Codex workers for propagation. Planning only; no app code, accounts or provisioning.

Done: user answers recorded as D129–D146 (pre-publication staff booking, member self-booking overlap blocked, manager cancel credit, funding order, old-trainer access, first notice, inclusive expiry, trainer hand-off, staff admin, edge moves, max-slot defaults, import operator, past appointments read-only, override cancel, white/black/yellow visual direction, dark mode, Electron staff desktop, no public web app). Codex propagated D129–D140, D143–D146 and a D102/D141/D142 consistency pass (merged). New: pilot/SCREEN_JOURNEYS.md and pilot/mockups/screen-journeys.html (self-contained, synthetic data).

Verification: all D-numbers cited in SCREEN_JOURNEYS.md exist in DECISIONS.md; mockup checked in Playwright: dir=rtl, all 40 screen IDs present, no horizontal overflow at 390px, desktop disabled for members, no console errors, light phone and dark desktop screenshots reviewed. Bidi fix: times use "בשעה 12:00" rather than a maqaf prefix.

Open: D125, D132 and D139 assumptions; Electron auth/passkeys, Windows signing and auto-update; palette contrast and typography sign-off; Hebrew copy review; English toggle in the mockup is a stub.

Next: user walkthrough of the mockup; implementation plan only after the user says ready to build.

## D147–D151 assumptions closed — October 19, 2026

User answers: consultant cycle anchored on launch Sunday (D147); equal expiry uses the older purchase first and refunds return to the source package (D148); Hebrew copy gendered by profile, asked at sign-up (D149); Landmark TLV branch hours are the maximum slots: Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 and 17:00–22:00 (D150); managers set per-date special hours or closures for Israeli holidays and other dates, and defaults shrink to them (D151). Hours source: user correction of the shift-sheet derivation; no personal data copied from the branch files.

Codex propagated D147–D151 across 16 docs (merged). SCREEN_JOURNEYS.md and the mockup now have 42 screens: S-08 form of address, G-10 opening hours (regular plus special dates), a form-of-address control in the mockup toolbar, branch-hour defaults in T-06.

Open: D149 prefer-not-to-say slash fallback and Account editability; D151 warn rather than block when staff book outside hours; hours-change reconciliation with booked/locked availability; actual launch date; imported purchase ordering; Electron auth/signing/update; palette and typography sign-off; Hebrew copy review.

## D152–D154 — October 19, 2026

User answers: "prefer not to say" uses slash forms and everyone edits their form of address in Account (D152, confirms D149); "if the place is closed they can't train anyone", so no role, managers included, can book, move or hand off outside branch hours or on a closed date; a manager changes that date's hours first (D153, replaces the D151 warn assumption); shrinking hours keeps already-booked appointments and flags them for the provider and managers, with no automatic cancel or refund (D154).

SCREEN_JOURNEYS: T-03/R-03 never offer out-of-hours times, G-01 shows the "מחוץ לשעות — לטיפול" flag, G-10 lists flagged appointments; open points for D149/D151 removed. Mockup G-10 "outside" state now lists flagged appointments; checked in Playwright (42 screens, no overflow at 390px, 0 console errors). Codex propagated D152–D154 to the other docs.

Open: actual launch date; imported purchase ordering; Electron auth/signing/update; palette and typography sign-off; Hebrew copy review.

## October 19, 2026 — Codex — D155–D160 propagation

**Context/source:** 2026-10-19, explicit user request and DECISIONS.md D155–D160. Building is authorized with one plan per subsystem: first the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants tested locally (D155). Code lives here beside docs/ (D156). API, mobile, desktop, notifications and import follow separately. Cloud provisioning/purchasing remain unauthorized.

**Changed files:** AGENTS.md, CLAUDE.md, README.md; docs/ARCHITECTURE.md, AUTH_AND_PILOT.md, BRANCH_INFORMATION.md, CLASSES_AND_NOTIFICATIONS.md, CODEX_TASK_001.md, COLLABORATION.md, EMPLOYEE_SCHEDULING.md, FRONTEND_PLAN.md, INFRASTRUCTURE.md, OPENING_HOURS_AND_ANNOUNCEMENTS.md, PROJECT.md, STAFF_MEMBER_FLOWS.md, STATUS.md, WORKLOG.md; docs/pilot/AUTHENTICATION.md, DATA_MODEL_AND_API.md, END_TO_END_AUDIT.md, LAUNCH_READINESS.md, QUALITY_PLAN.md, README.md, SMS_AND_SIGNIN_RESEARCH.md; docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md.

**Propagation:** Replaced active readiness bans while keeping later roadmap features deferred and historical handoffs intact. Drizzle API transactions run domain rules, with PostgreSQL constraints as the final guard; Postgres functions are not primary (D157). Selected Frankfurt Supabase/Vercel, production Pro plus seven-day PITR, staging Free plus preview/keep-alive/no automatic backups (D158); adjusted core hosting estimate from about $160 to $150/month. Added sourced AWS comparison and conditional il-central-1 plain RDS residency fallback, plus UTC cron/Asia-Jerusalem dispatcher guidance. Local development/database tests use Supabase CLI Docker without cloud resources (D159). First-sign-in staff passkey prompt preserves optional enrollment and D096 SMS fallback; documented Israeli SMS and staff-volume cost estimates (D160).

**Verification:** Local Markdown targets resolve (170 links), 50 table blocks have consistent column counts, protected Git-blob checks match for DECISIONS.md, FILE_MANIFEST.json and all history (19 files), and whitespace check passes with CRLF accepted. Checked LF/CRLF styles without normalizing existing mixed-ending files. Reviewed requested official AWS, Vercel, Supabase and SMS sources; estimates are not quotes or measured product results. No product tests apply to this documentation-only task.

**Gaps/next action:** docs/superpowers/plans/ and the first implementation plan are absent in this worktree. Write the first plan there, then execute it as the next step (D155); this propagation does not create a plan or product code. Native/passkey fit, actual SMS spend, counsel's residency assessment and restore/recovery evidence remain to validate; hosting selection does not close those gates.

**Repository state:** branch codex/propagate-d155 in C:\dev\omni-wt-d155; all edits uncommitted, no commit run. No product scaffold, dependency, migration, resource, purchase, deployment or external message created. Protected ledger, manifest and history remain byte-identical. Handoff is recorded here within the authorized repository scope.

## October 19, 2026 — Claude — plan 1 handoff (pilot foundation)

**Done:** Tasks 1–14 on `feat/pilot-foundation`: monorepo, booking domain (54 tests), 11 migrations (schema, availability, appointments and credits, RLS, three hardening passes), 212 DB integration tests, CI workflow, README Development section, D161 default package expiry helper. Final local check: `pnpm test:db` 212 passed, `pnpm test` 54 passed, `pnpm typecheck` clean.

**Deferred (not blocking plan 2):** approval-event and actor capture; manager-grant check on `approved_by_staff_id`; special-hours write skew (H6); `credit_overrides` appointment/member immutability; kind/type change checks after funding; INSERT-time import approval rules; DELETE of an approved batch; `hours_revision` never advanced; per-actor RLS predicates (plan 2).

**Next:** CI confirmation on the PR (`supabase db start` applying migrations, pnpm 12 with `pnpm/action-setup` v6), whole-branch review, merge, then plan 2 (API).

## October 19, 2026 — Claude — plan 2 handoff (API core and auth context)

**Done:** Tasks 1–10 on `feat/api-core`: Hono API on Vercel Node `fra1`; JWT verification (JWKS) with session registration and security-epoch fencing; transaction-local actor context and per-role RLS; idempotent operations; SMS step through Supabase Verify with API-owned challenge state (D165); phone admission; `/me`, preferences, signout (revokes `session_access` and deletes `auth.sessions`), public `/auth/configuration`, passkey stubs returning 422; manager import approval with grant check and audit capture (Q19). Migrations 20261019001300–002200.

**Verification:** `pnpm typecheck` clean; domain 56, db 385, api 366 tests pass after `supabase db reset` (includes the whole-branch review fix passes: approver forgery, SECURITY DEFINER session registration and security-state writes, manager-only hours, audit actor binding, JWKS 503, global auth guard, admission cap, import issue allowlists). Smoke: `GET /api/v1/auth/configuration` returns 200 with `x-request-id`; `GET /api/v1/me` without a token returns 401.

**Deferred:** per-role booking RLS and consultant/receptionist limits (plan 3; a consultant booking trainer sessions needs a SECURITY DEFINER command); worker credential; Twilio Verify credentials in the hosted Supabase project; passkeys; rate limit on `pending_check` events; H6 special-hours write skew; `credit_overrides` immutability; D129 draft-window containment; `hours_revision`.

**Open:** challenge numbers (Q02/Q17: TTL, resend, attempts, hourly caps, 24 h replay) are placeholders in `apps/api/src/sms/limits.ts`; local stack may issue HS256 tokens, so manual end-to-end needs `supabase gen signing-key` plus `signing_keys_path`; confirm no violating `import_batches` rows on any hosted DB before applying 002200; unverified phone factor challenge not tested against the local GoTrue.

## October 20, 2026 — Claude — plan 3 booking core

**Done:** Plan 3 booking core is implemented on `feat/booking-core` through `c241efa` (commits `242e952..c241efa`), pending review/merge. Changed areas include migrations `20261019002500..20261019002800` (staff phone, booking helpers, trainer event scope and contact access), the preceding booking RLS migration `20261019002400`, `apps/api/src/booking/*`, booking read/write/contact routes, `packages/booking-domain` and domain/DB/API tests. Reads cover types, providers, availability, appointment lists/calendar/detail and outside-hours review; writes cover booking, cancellation/credit return, moves, trainer hand-off and duration changes. Contact links and prepared WhatsApp reminders do not send messages. D167–D171 are explicit decisions in DECISIONS.md; controller rulings in the plan progress record refine the implementation, including the post-lock D141 permission recheck in `c241efa`.

**Verification (controller-run output, supplied for this handoff; not rerun by the documentation editor):** `pnpm exec supabase db reset` ok; `pnpm test` Tests 104 passed (104); `pnpm test:db` Tests 504 passed (504); `pnpm test:api` Tests 536 passed (536); `pnpm typecheck` exit 0.

**Deferred:** Notifications and reminder delivery, including Q15 policy and obsolete-reminder handling; members, packages and assignment administration; provider setup and publication jobs, including D104 trainer WhatsApp opt-in editing; staff administration making `staff_members.phone_e164` required. C4 availability editors must take locks conflicting with booking locks and reject edits that remove booked time. `hours_revision` is never bumped because no hours editor exists yet. `CONTACT_UNAVAILABLE` has no reachable missing-branch-contact case while `branches.whatsapp_phone_e164` is NOT NULL.

**Documentation handoff:** Updated only docs/WORKLOG.md, docs/STATUS.md, docs/pilot/DATA_MODEL_AND_API.md and docs/pilot/LAUNCH_READINESS.md. O10 records owner-role staff-phone SQL and migration backfill; the write guard raises `FORBIDDEN`, while the step-up mismatch error is `STAFF_PHONE_MISMATCH`. O10 stays a launch blocker until staff administration requires the phone and the flow is verified. Section 5.4 reflects the implemented branch-scoped routes, cursor/overlap/hour metadata, mutation permissions and contact shapes. All 71 public error codes were already in section 6; 0 added. Corrected the invariant-error mapping to match the API. No new business decisions, personal data, secrets or live messages added.

**Documentation verification:** Exactly the four permitted files changed; 29 Markdown tables have consistent columns, 37 local links resolve, all 71 public catalogue codes are covered, and `git diff --check` passes with CRLF accepted. Product tests were not rerun for these documentation edits.

**Next/state:** Review/merge plan 3, then plan notifications with Q15 resolved; members/packages/assignment administration follows under a separate subsystem plan. Cloud provisioning/purchasing remain unauthorized.

## October 20, 2026 — Codex — plan 4 notifications documentation handoff

**Shipped implementation / review state:** [Plan 4](superpowers/plans/2026-10-20-notifications.md), tasks 1–8, on `feat/notifications`, pending review/merge. Tasks 1–7 include the narrow worker role (`8f7386f`, appointment-column/lock hardening `9dd920c`), notification domain/templates (`95278ed`, `58d6ffd`), outbox handlers/planning (`56c12a3`), reminder emission (`6628cc4`), encrypted device registration (`664b16b`), Expo dispatch/receipts (`66921e1`) and inbox API (`72f7fb9`). Review fixes include retry accounting/post-lock timestamps (`df3e4cd`, `f61ef31`), independent member reminders (`6103234`), push rechecks/fencing/token-aware invalidation (`f1efc05`), overlapping inbox polling (`61ff4f6`) and reachable-recipient planning (`1101686`). Task 8 adds the runner (`aff3723`) and this documentation.

**Rulings:** D172–D179 are explicit user decisions. For behavior-changing implementation rulings, use the ledger summary in the PR handoff, backed by the [authoritative progress ledger](../.superpowers/sdd/2026-10-20-notifications/progress.md); do not treat superseded plan wording as runtime behavior. Sections 4.5/5.7 of DATA_MODEL_AND_API.md record the implemented contract, including six total outbox tries, four push tries and `page.next_since` overlap rather than changing `as_of`.

**Deferred:** Period materialization/publication job emitting `availability.published` and the Wednesday 18:00 Asia/Jerusalem `provider_lock` reminder; only the publication handler exists here. Client Expo registration, Android channel with private lock-screen visibility (D179), and Electron polling using `next_since`, ID deduplication and Windows popups while running (D177). Inbox retention and withdrawal on cancellation remain undecided/unimplemented; notices stay visible. Hebrew copy review of all 13 notification templates remains required. Deferred minor: consultant publication selects current receptionist grants at handling time rather than grants as of publication; send-time access is rechecked.

**Launch/runner:** `pnpm worker` runs reminder emission → outbox → push → receipts in a loop with a 15-second wait; SIGTERM finishes the pass. Needs `WORKER_DATABASE_URL` for `app_worker_authenticator`, `PUSH_TOKEN_KEY` and, for the enhanced-security release configuration, `EXPO_ACCESS_TOKEN` (optional in code). O13–O16 add encryption-key/rotation, Expo security, EAS FCM v1/APNs credentials and worker-hosting blockers. Preserve the login's 60-second transaction timeout. `pnpm worker --once` runs a single pass and exits, for a host that schedules a run every minute.

**Evidence and ownership:** Read commits `0b0c47f..1101686`, ledger rulings, worker/notify/routes code, migrations `20261019002900..20261019003400` and D172–D179. Controller gate after Task 8 (`aff3723`): domain 168 / database 532 / API 645, typecheck 0; `pnpm worker --once` against the local database started and stopped cleanly. The loop's SIGTERM shutdown is verified by reading the code only (Windows cannot deliver a catchable SIGTERM). Documentation verification: 44 local Markdown links resolve; scoped `git diff --check` passes with CRLF accepted. No product tests run for this docs-only task.

**Changed files/state:** Only docs/pilot/LAUNCH_READINESS.md, docs/WORKLOG.md, docs/STATUS.md and docs/pilot/DATA_MODEL_AND_API.md edited by this task in `C:\dev\omni-wt-plan4`; left uncommitted. Concurrent runner/code/test work is preserved. No ledger, manifest, decisions, history, code, tests or migrations edited by this task. No personal data, secrets or live messages added. Next: review/merge, then period-job plan or client plan at the user's choice. Cloud provisioning/purchasing remain unauthorized.

## October 20, 2026 — Claude — plan 5 period publication handoff

**Shipped implementation / review state:** [Plan 5](superpowers/plans/2026-10-20-period-publication.md), tasks 1–5, on `feat/period-publication` in `C:\dev\omni-wt-plan5`, pending review/merge. Domain period schedule and `provider_lock_reminder` template, migration `20261020000200_period_publication.sql` (`app.worker_lock_period`, `app.worker_publish_period`, `app.touch_appointment_version`), `materializePeriods`/`publishDuePeriods`, the `provider_lock` reminder path, and the runner's `periods` step (before reminders; a materialize failure does not stop publish or later steps). Rulings are in the [progress ledger](../.superpowers/sdd/2026-10-20-period-publication/progress.md) and the §4.4 implementation note in DATA_MODEL_AND_API.md.

**Decisions/settled:** the user approved the Hebrew copy of `provider_lock_reminder` on 2026-10-20 and confirmed the consultant cycle is a fixed 14 days from a Sunday they will name (D147).

**Deferred/launch:** `consultant_anchor_sunday` stays null until the user names the Sunday (LAUNCH_READINESS O17); without it consultants get no periods. O16 worker hosting now also covers Friday publication. Period editing routes and screens belong to the provider-setup plan.

## October 20, 2026 — Claude — consultant weekly-ahead handoff (D183)

**Shipped implementation / review state:** branch `feat/consultant-weekly-ahead` in `C:devomni-wt-plan6`, pending review/merge, on top of plan 5. Domain `periodKindFor`, `periodSchedule` and `periodStartsToMaterialize` (`packages/booking-domain`); migration `20261020000400_consultant_weekly_ahead.sql`; `materializePeriods` in `apps/api/src/worker/periods.ts`. Rulings are in the [progress ledger](../.superpowers/sdd/2026-10-20-consultant-weekly-ahead/progress.md).

**Decisions/settled:** D183 (explicit user answer) replaces the fixed 14-day consultant cycle of D106, D125 and D147. Every period is seven days (`ends_on = starts_on + 7`). Trainer weeks lock at start − 2 days 12:00 with the reminder at start − 4 days 18:00; consultant weeks lock at start − 9 days 12:00 with the reminder at start − 11 days 18:00 (Asia/Jerusalem). Kinds are `weekly` and `weekly_ahead`; `consultant_anchor_sunday`, `check_period_anchor()` and the anchor triggers are dropped, as are the `check_window_offset` and `check_kind_change_offsets` triggers (`day_offset` is a plain 0–6 CHECK on both window tables). The migration raises if any `two_weekly` row exists rather than converting it. Horizon stays 28 days, so the farthest consultant week is editable for about 19 days. `CONFIGURATION_INCOMPLETE` stays in the error table but the worker no longer emits it for a missing anchor. `provider_lock_reminder` args are `{period_start, locks_at}`.

**Deferred/launch:** O17 is retired. O16 now says to start the worker at least 16 days before members book, because a week is created only while its lock is ahead (first bookable consultant week 9–15 days after the first run; trainers 2–8 days). Period editing routes and screens still belong to the provider-setup plan.

## October 20, 2026 — Claude — plan 7 provider availability API handoff

**Shipped implementation / review state:** [Plan 7](superpowers/plans/2026-10-20-provider-availability-api.md) on `feat/provider-availability-api` in `C:\dev\omni-wt-plan7`, pending final review and merge. Gate domain 201, db 580, api 759, typecheck 0. Routes under `/branches/:branch_id/providers/:profile_id/` (profile id, not staff id): GET/PUT `availability-template`, GET periods and PUT `availability-periods/:period_id`, GET/PUT `trainer-settings`, GET/PATCH `contact-preferences`. Rulings are in the [progress ledger](../.superpowers/sdd/2026-10-20-provider-availability-api/progress.md).

**Decisions/settled:** D185 (managers edit any provider's default and unlocked draft weeks in the managed branch with a required reason and audit row; nobody edits after the lock; no provider notice; trainer notice and WhatsApp stay the trainer's own), D186 (only the worker creates weeks, so `POST availability-periods` is dropped), D187 (window edges on 15-minute steps; booking starts stay on the :00/:30 grid, D169). Q04 is resolved by D137 + D185. Edits reject removal of booked time with `AVAILABILITY_HAS_BOOKINGS` and a `conflicts` list (D129).

**Deferred/launch:** no client screens yet (T-06, T-07, C-05 and the manager reason field are specified in SCREEN_JOURNEYS). Next: final review and merge, then the worker home-host setup ([WORKER_HOME_HOST.md](pilot/WORKER_HOME_HOST.md)). Cloud provisioning/purchasing remain unauthorized.

## October 21, 2026 — Claude — staging environment handoff

**Done (user-directed):** the user created Supabase project `gymbro-staging` (Frankfurt, Postgres 17.11) after deleting the Tokyo one, chose staging first and Vercel Hobby for now. Claude linked the repo, applied all migrations with `supabase db push`, set both login-role passwords from 1Password, generated `REQUEST_DIGEST_KEY`/`PUSH_TOKEN_KEY` into 1Password, created Vercel project `gymbro-api-staging` (root `apps/api`, Node 24.x, `fra1`) with its environment, and deployed to `https://gymbro-api-staging.vercel.app`. Details: [INFRASTRUCTURE.md](INFRASTRUCTURE.md#staging-environment--october-21-2026).

**Repo changes (branch `chore/vercel-staging-deploy`):** `apps/api/build-vercel.mjs` bundles the API with esbuild (Vercel's runtime cannot load `@omni/booking-domain`, which exports `.ts`); `apps/api/vercel.json` sets the Hono preset, build command and `dist` output; `esbuild` 0.28.2 devDependency (already in the lockfile through tsx); root `.vercelignore` keeps `.env.local`, docs, tests and migrations out of the upload. Earlier attempts (a root entry file, `typeRoots`, a `.js` package export) were reverted: the export change dropped the package from Vercel's file trace.

**Verification:** migration lists match; 44 `app` tables with forced RLS; both roles log in through the pooler, including the exact stored URL; `/api/v1/auth/configuration` 200 and `/api/v1/me` 401 (API problem JSON), `x-vercel-id` `fra1`, on the public URL without a bypass. Typecheck 0, domain 201 passed. `test:db`/`test:api` could not run locally (the Docker database refused connections) and passed in CI on PR #10 at `addd194`: domain 201, db 580, api 759. One PR run first failed `security_epoch_changed_at > moves again on each later bump` (two updates in the same millisecond compare equal as JS dates; a pre-existing flaky test) and passed on re-run. Not verified: a signed-in request.

**Open:** Vercel Pro before real members; SMS (`VERIFY_MODE=disabled`); a staging user to exercise authenticated routes; the worker against staging; Node 24 on Vercel vs Node 26 locally; Free-project pause keep-alive; production role passwords as SCRAM verifiers. Cloud production provisioning and purchasing remain unauthorized.

## October 21, 2026 — Claude — local gate after Docker restart

**Done:** the local Supabase database container had stopped with Docker and not restarted; `supabase stop` then `supabase start` restored it. 28 older migrations in this checkout still had CRLF working copies despite `*.sql text eol=lf` (written before the rule); re-checking them out as LF fixed the local-only `staff-phone` backfill-marker failure (CI was unaffected). The flaky `security_epoch_changed_at > moves again on each later bump` test compared JS Dates (millisecond precision) against `clock_timestamp()` stamps; it and the two other bump comparisons now compare microseconds.

**Verification (local, branch `chore/vercel-staging-deploy`):** db 580 passed, api 759 passed; the fixed file passed 20 of 20 repeated runs; integration typecheck 0. The global `pnpm` shim fails here ("points back at the shim"), so suites ran through `node_modules/.bin/vitest` with the same `--project` arguments.

**Open:** unchanged from the staging handoff; D188–D192 and the standing-appointments plan remain uncommitted for the user's review.

## October 22, 2026 — Claude — plan 8 standing appointments handoff

**Shipped/review state:** [Plan 8](superpowers/plans/2026-10-21-standing-appointments.md), Tasks 1–6 implemented on `feat/standing-appointments` through `3e3b355`; final review pending. Migration `20261021000100_standing_series.sql`, domain rules/templates, occurrence booker, worker steps and four provider-profile series routes. Task 7 updated docs/pilot/DATA_MODEL_AND_API.md, docs/PERMISSIONS.md, docs/pilot/SCREEN_JOURNEYS.md, docs/STATUS.md, docs/WORKLOG.md and docs/pilot/LAUNCH_READINESS.md (drafted by Codex, reviewed and committed by Claude).

**Decisions/settled:** D188–D191 authorize standing trainer sessions; D192 concerns staging separately. Implementation rulings accepted during execution (listed in the plan 8 pull request) control over older plan wording: 15–240 minute durations in 15-minute steps, 11 skip reasons including `PROVIDER_UNAVAILABLE`, chronological same-day booking, catalogue statuses, all not-ended provider periods locked in ID order before cancellation/booking, and handed-off appointments retained. Own-trainer saves return skip results without an extra skip notice; worker/other-saver skips notify the trainer only. No new business decision added.

**Verification:** controller gate on `3e3b355`: domain 224, db 655, api 829 passed; typecheck 0. Two read-only Codex reviews found six defects (provider eligibility, same-day credit order, self-booked skip reason, two period lock-order cycles, handed-off cancels), all fixed in `3e3b355` test-first. Documentation checked against the committed code.

**Deferred/open:** Final review and merge; client T-09 and related dialogs remain screen proposals. Deploy migration `20261021000100` with matching API and worker (launch gate O18), then verify hosted behavior separately. A repeatedly failing occurrence is logged and retried on later worker passes; a retry cap remains a final-review consideration. No deployment, provisioning, purchase or live messaging performed. Next owner: controller/reviewer; documentation ownership released for review.
