# Shared workflow for Claude and Codex

> **Frozen on 2026-12-01.** Nothing is appended below this header. Status lives in the road map (#250), handoffs in pull request bodies, and history in the agent wiki. What follows is history.

Confirmed user requirement, October 11, 2026: both agents will work on the project and must leave information that the other can read easily.

## Start every session

1. Locate the repository root, even if the session starts under `apps/`. Read root `AGENTS.md`; Claude also reads `CLAUDE.md`.
2. Read `STATUS.md`, `DECISIONS.md`, and the latest `WORKLOG.md` entries. Read the relevant spec and domain documents before planning or changing them.
3. Inspect branch, recent commits, `git status --short`, and the diff. Account for another agent's uncommitted work.
4. Check task ownership below. Claim a narrow task before editing and identify affected paths. A claim is coordination information, not an automatic filesystem lock.
5. In separate checkouts, fetch remote changes before claiming work. Publish the claim when sharing it through Git; claims in an unpushed branch are not visible to the other agent. If ownership is uncertain, coordinate through the user before overlapping edits.

## Source of truth

| File | Purpose |
|---|---|
| `PROJECT.md` | Latest product scope; later dated clarifications supersede historical proposals |
| `DECISIONS.md` | Stable IDs, status, source, reasoning, and superseding decisions |
| `superpowers/specs/2026-10-11-appointments-classes-notifications-design.md` | Current design draft for human review |
| `INFRASTRUCTURE.md` | Current provider research, options, estimates, and provisioning state |
| `STATUS.md` | Concise current state and next useful steps |
| `WORKLOG.md` | Append-only session handoffs with evidence and remaining work |
| `history/` | Preserved original discussion and subsequent explicitly recorded messages |

Use Markdown and ordinary repository-relative links. Keep one shared decision ledger and work log. Avoid separate Claude and Codex versions of product truth. Neither agent automatically sees the other's chats, and future chat messages do not automatically synchronize into Git.

## Task ownership

| ID | Task | Owner | State | Affected paths |
|---|---|---|---|---|
| P001 | Repository setup and shared planning handoff | Codex | Complete; initial publication f0d8515 | Root instructions, maintained docs, Git setup |
| P002 | Review customer-channel and infrastructure draft | Unassigned | Ready for review | Current spec, infrastructure, decisions |
| P003 | Confirm future gate supplier and entry source | User | Future phase; supplier details will follow | Gate roadmap notes |
| P004 | Continue planning and resolve pilot business rules | User + agents | Build authorized; one plan per subsystem, local foundation first (D155–D156) | Current spec and decision ledger |
| P005 | Identify class membership source and pilot email approval process | Unassigned | Open planning question | AUTH_AND_PILOT.md, class/notification notes |
| P006 | Record staff/member flows, Hebrew-first UI and named pilot branch | Codex | Complete; documentation and supplied logo only | Current spec, STAFF_MEMBER_FLOWS.md, maintained requirements, decisions, history, status, worklog, inventory |
| P007 | Plan employee availability and published weekly shifts | Codex | Complete; documentation only | EMPLOYEE_SCHEDULING.md, maintained scope/spec/permissions, decisions, history, status, worklog, inventory |
| P008 | Plan holiday-aware member hours and manager announcements | Codex | Complete; documentation only | OPENING_HOURS_AND_ANNOUNCEMENTS.md, maintained scope/spec, decisions, history, status, worklog, inventory |
| P009 | Consolidate role-based desktop and phone frontend plan | Codex | Complete; documentation only | FRONTEND_PLAN.md, current spec, maintained scope/channel notes, decisions, history, status, worklog, inventory |
| P010 | Deep product-quality research for current Android/iOS/web gym product | Codex + existing read-only review_plan | Complete; research/documentation only | Research report/source ledger, frontend quality plan, platform boundary, decisions, status, history, worklog, inventory |
| P011 | Plan added Google/SMS/passkey and inactive-member access | Codex + existing read-only review_plan | Complete; authentication research/documentation only | pilot/AUTHENTICATION.md, research/quality/source extension, maintained auth/pilot scope, decisions, status, history, worklog, inventory |
| P015 | End-to-end pilot completeness and contradiction audit | Codex + existing read-only review_plan | Complete; document audit only, business choices remain open | pilot audit/checklist, current requirement overlays, decisions, status, history, worklog, inventory |
| P020 | Annotated Hebrew phone/Electron screen journeys and clickable mockup | Claude + worker (mockup) + Codex (D143–D146 and D102/D141/D142 propagation) | Complete; planning artifacts only | pilot/SCREEN_JOURNEYS.md, pilot/mockups/screen-journeys.html, decisions D129–D146, pilot docs |

When working simultaneously, use separate branches/checkouts for implementation and keep the main branch as shared accepted state. Do not have both agents edit the same database migration, API contract, dependency lockfile, or shared documentation at once. Reconcile changes before assigning overlapping work. Do not erase, reset, stash, or force-push another agent's work.

## End every session

Update relevant requirements and decisions, then `STATUS.md`. Append a work-log entry with:

```text
Date/time and timezone:
Agent:
Task / branch / starting commit:
Purpose:
Changed files:
Decisions and their source/status:
Verification commands and observed results:
Open questions / blockers:
Next action and suggested owner:
Commit or PR / uncommitted work:
```

Release completed task ownership. Keep secrets, actual customer data, QR entry credentials, and live tokens out of logs, screenshots, fixtures, and Git. A recommendation is not a confirmed user choice; a plan is not proof of implementation.


## Current user workflow preference

Continue authorized repository/document work without repeatedly asking for permission. Ask for consequential missing requirements, not renewed consent for steps already requested. Platform-enforced filesystem/network access controls still apply. Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized.


## Claude Code project setup

Claude-only tooling lives in `.claude/` (settings, plugins, hooks, rules, skills): `.claude/settings.json` switches on this project's plugins and `.claude/rules/tools.md` says when each is used. Claude no longer runs the dbhub MCP (removed 2026-11-04, unused); Codex's dbhub config `.claude/dbhub.toml` was removed on 2026-11-29 (the Codex subscription ended); a checkout may still hold the untracked `.codex/config.toml` and `.agents/skills/`, which nothing uses now. Codex no longer works in this repository; AGENTS.md stays the file every coding agent reads. For Claude, hooks enforce the shared rules: applied migrations and `.env` files cannot be edited or read, processes cannot be killed by image name, commits are scanned with gitleaks, and a stale `FILE_MANIFEST.json` blocks the commit. After `git add` of changed docs, run `node scripts/update-manifest.mjs` (any agent may use it). The full local gate is `bash scripts/gate.sh` after `npx supabase db reset`.

## Pilot research organization

The latest pilot scope and source-backed quality artifacts live under docs/pilot on shared main. Read its README before assigning a pilot task; the broader frontend/domain documents include later gym features. Future larger channels platform is undecided. Use short-lived task branches for authorized subsystem plans (D155) rather than maintaining an independent permanent pilot branch; do not create a separate data tenant or application solely for documentation organization. Research/supplier/library recommendations remain proposals. No additional Git branch or app scaffold created in this research session.


## Completed research ownership

P012 future gym CRM/POS, P013 workout/science/weekly layouts and P014 UI assets/branch information: Codex with the same read-only review_plan helper; complete documentation-only research. No additional agent spawned. Affected paths: docs/research, docs/BRANCH_INFORMATION.md, maintained scope/index/decisions/history/worklog/inventory. Ownership released; no product implementation. Both agents should start at pilot/README.md for first-pilot scope and research/README.md for later topics.


P016 past-day greying withdrawal: Codex, complete documentation-only update. Affected shared instructions, frontend/spec/pilot/research requirements, decision/status/history/worklog/inventory. Ownership released; no implementation.


P017 main-app/Voicenter scope clarification, October 13, 2026: Codex; complete documentation only. Files: MAIN_APPLICATION, shared requirements/architecture/status/decisions/index, selected history, worklog/inventory. No agent delegation, integration or live call; ownership released.

P019 D129–D140 propagation, October 19, 2026: Codex in `C:\dev\omni-wt-d129`, user-assigned documentation task. Scope: pilot model/API, audit, permissions/flows, contradictory current summaries, worklog and inventory. DECISIONS.md and historical captures excluded; no commit or product work. No active overlapping claim found; no delegation. Uncommitted handoff and verification recorded in WORKLOG.md; ownership released for coordinator review.

P020 D143–D146 propagation, October 19, 2026: Codex in C:\dev\omni-wt-d143, branch codex/propagate-d143; documentation only. Claim: maintained client/visual/launch summaries and shared instructions. Excludes DECISIONS.md, FILE_MANIFEST.json, history, pilot/SCREEN_JOURNEYS.md and pilot/mockups/ (another agent owns journeys/mockups). No delegation, commit or product work.

P020 handoff: D143–D146 propagation complete in maintained docs; ownership released for coordinator review. Actual checks and open gaps are appended to WORKLOG.md. All changes uncommitted; DECISIONS.md, FILE_MANIFEST.json, historical captures and the other agent's journeys/mockups untouched.

## D102 / D141–D142 consistency handoff — October 19, 2026

Codex in `C:\dev\omni-wt-d141`, branch `codex/consistency-d141`; user-assigned planning-only consistency pass, ownership complete/released. No commit, application code, scaffolding, resources or external messages. Sources: existing explicit decisions D102/D114/D141/D142; no new business policy adopted. Historical PROJECT/spec creation bans are retained with adjacent trainer-session supersession notes. Current permission/flow/audit/API/QA text now records scoped manager-only audited move/cancel after start and zero-credit override reversal without adding a package workout. Package-funded return/no-return remains distinct. `APPOINTMENT_IN_PAST` added to move/cancel errors and catalogue; transactions recheck the original start under lock.

Changed: docs/PROJECT.md, docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md, docs/PERMISSIONS.md, docs/STAFF_MEMBER_FLOWS.md, docs/CLASSES_AND_NOTIFICATIONS.md, docs/FRONTEND_PLAN.md, docs/pilot/DATA_MODEL_AND_API.md, docs/pilot/END_TO_END_AUDIT.md, docs/pilot/QUALITY_PLAN.md and this coordination file. Before this handoff: 73 local links resolved and 37 Markdown tables had consistent columns across the nine content files; Git whitespace check passed with CRLF accepted; all 22 protected SHA-256 hashes matched. Product tests do not apply; QA scenarios are proposed, not executed. Final checks follow after handoff.

Excluded DECISIONS.md, WORKLOG.md, STATUS.md, pilot/README.md, FILE_MANIFEST.json, all history and SCREEN_JOURNEYS/mockups remain untouched. Existing manifest is deliberately not refreshed. Remaining: D125 cycle anchor, D132 tie-break/general refund assumptions, D139 maximum-slot interpretation, duration-only past-edit grants and other Q-item details; D141/D142 no longer appear as unresolved move/cancel or override-return policy. Next: coordinator reviews the uncommitted diff; planning-only readiness remains with the user. The requested Remember path is outside this workspace's permitted writable roots, so this append-only coordination handoff is the available record.

## D147–D151 propagation handoff — October 19, 2026

Codex in `C:\dev\omni-wt-d147`, branch `codex/propagate-d147`; user-assigned documentation maintenance, ownership released for coordinator review. D147 confirms the common consultant launch-Sunday anchor; D148 confirms older purchase first for equal expiry (including two no-expiry packages) and every returned workout to its original package. These supersede the unresolved D125/D132 wording in earlier handoffs above. D150 confirms maximum slots mean branch opening hours and supplies regular hours, including Saturday's two windows; D151 adds manager-maintained per-date special hours/closures and default reductions. Manager booking-hours maintenance is pilot support; member hours display/popup and broadcasts remain deferred. D149 confirms signup collection and profile-driven masculine/feminine Hebrew copy, including member-based wording in staff views. Schema, endpoint shapes and privacy minimization remain technical/counsel proposals.

Changed: root AGENTS.md, CLAUDE.md, README.md; docs/BRANCH_INFORMATION.md, CLASSES_AND_NOTIFICATIONS.md, FRONTEND_PLAN.md, OPENING_HOURS_AND_ANNOUNCEMENTS.md, PERMISSIONS.md, STAFF_MEMBER_FLOWS.md; docs/pilot/README.md, AUTHENTICATION.md, DATA_MODEL_AND_API.md, END_TO_END_AUDIT.md, QUALITY_PLAN.md, LAUNCH_READINESS.md; and this append-only handoff. DECISIONS.md, STATUS.md, WORKLOG.md, FILE_MANIFEST.json, SCREEN_JOURNEYS.md, mockups and all history remain untouched. No commit, product code, scaffold, integration, resource or external message.

Verification before this handoff: 117 local Markdown link targets and 41 tables checked across the 15 content files; no missing targets or inconsistent columns. Git whitespace check passed with CRLF accepted. All 23 protected SHA-256 hashes matched. Final checks include this handoff. Product tests do not apply; QA additions are future acceptance scenarios, not executed tests.

Remaining: D149 prefer-not-to-say/slash fallback and Account editability; D151 staff outside-hours warning; actual launch date; purchase-date/order representation, missing imported purchase history and identical purchase timestamps; preference synchronization/unknown imported profiles; hours-change reconciliation with booked/locked time and explicit provider period replacements; existing duration/buffer and other Q-item gaps. D148 settles return destination without explicitly withdrawing the D105/D131 audited no-return choice; D142 override reversal adds no package credit. Next: coordinator reviews/combines the uncommitted documentation and resolves remaining assumptions with the user. Planning-only readiness remains with the user. The configured Remember path is outside this workspace's writable root; this repository handoff preserves continuation evidence.


## D152–D154 propagation — October 19, 2026

Codex claims maintained requirements, shared instructions and pilot model/API/QA docs in `C:\dev\omni-wt-d152`, branch `codex/propagate-d152`. User-assigned planning-only propagation; no delegation or commit. Excluded: DECISIONS.md, SCREEN_JOURNEYS.md, mockups, STATUS.md, WORKLOG.md, FILE_MANIFEST.json and history. Earlier handoff open items for D149 fallback/editability, D151 outside-hours warning and hours-change reconciliation are superseded by D152–D154; dated handoffs above remain historical records.

Ownership released for coordinator review. D152 confirms sign-up prefer-not-to-say/slash forms and self-service Account editing for members/staff; `/me/preferences` now specifies the own-profile update with ordinary updated_at/version handling, without extra audit. D153 adds server-side full-interval effective-hours containment, blocking `OUTSIDE_BRANCH_HOURS` for every role on create/move/hand-off/duration edits; manager first changes that date's hours. D154 uses a derived `outside_branch_hours` read model and provider-own/manager-scoped list endpoint; preserve existing bookings, funding/reservations/reminders and immutable availability, while current hours exclude removed time from bookability. Shared hours-revision locking and retained draft-source intervals at publication are technical proposals supporting the confirmed rules. QA scenarios remain future tests, not executed product tests.

Changed: AGENTS.md, CLAUDE.md, README.md; docs/ARCHITECTURE.md, BRANCH_INFORMATION.md, CLASSES_AND_NOTIFICATIONS.md, COLLABORATION.md, FRONTEND_PLAN.md, OPENING_HOURS_AND_ANNOUNCEMENTS.md, PERMISSIONS.md, STAFF_MEMBER_FLOWS.md; docs/pilot/README.md, AUTHENTICATION.md, DATA_MODEL_AND_API.md, END_TO_END_AUDIT.md, QUALITY_PLAN.md, LAUNCH_READINESS.md; and docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md. Source: explicit D152–D154, no new business decision or readiness approval. All edits uncommitted on `codex/propagate-d152`, base `6611c6e`; no code/scaffolding/provisioning/messages.

Verification: 133 local Markdown link targets and 45 tables across 18 changed files checked with zero errors; original line-ending styles and BOM state preserved. All 23 protected hashes matched (including excluded ledger/status/worklog/manifest/journeys/mockups and history); Git whitespace check passed with CRLF accepted. Final checks repeat after this handoff. No active D149 fallback/editability, D151 warning or hours-reconciliation assumption remains in the edited requirements; earlier append-only handoffs above and excluded owner files retain historical wording.

Remaining: actual launch Sunday/later anchor-change policy; unknown imported form-of-address display fallback and linked-profile synchronization; purchase-date/order import gaps; real durations/buffers, duration-only past-edit grants and other existing Q-item/auth/notification/import/release details. D152–D154 requested policy questions are resolved. Next: coordinator reviews/combines this uncommitted propagation with separately owned journeys/status/worklog/inventory updates; building still awaits explicit readiness. The configured Remember path is outside the permitted writable root, so this repository handoff carries continuation evidence.
