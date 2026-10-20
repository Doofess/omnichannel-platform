# Claude project entry point

Read and follow the shared project instructions:

@AGENTS.md

Start with `docs/STATUS.md`, `docs/COLLABORATION.md`, `docs/DECISIONS.md`, and the current draft at `docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md`.

Claude and Codex use the same requirements, decisions, task ownership, and work log. Record durable information in these repository files; do not rely on either agent's chat memory. Before editing, check the other agent's active task and Git changes. Follow the shared handoff format in `docs/COLLABORATION.md`.


Current user instruction: Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized. First-pilot scope is individual appointments and notifications, with the supporting rules in D090–D128. Pilot login uses Google or email + password (verification/reset email), Apple once its SDK is ready; one-time six-digit SMS for every user and admission by staff-pre-registered phone (D091–D095). Optional passkeys; staff SMS at every sign-in unless replaced by a registered passkey (D096). Magic links are dropped. Managers maintain activity; inactive members retain appointments/history/notices but nobody can create new bookings for them (D098). Classes are broader scope. SMS sender/cost and bound native auth fit require pilot planning; real membership-source integration belongs to the future rollout. Read docs/AUTH_AND_PILOT.md and docs/CLASSES_AND_NOTIFICATIONS.md. Preserve QR entry/promotions as later requirements.

Latest first-pilot scope: read docs/pilot/README.md plus its research/source/quality documents. Individual appointments and notifications, including workout counts/trainer assignment (D101), member self-booking of assigned-trainer sessions (D102) and provider availability (D106); classes/employee shifts/hours/broadcasts/gate remain outside first pilot. Current targets Android/iOS plus staff-only Windows Electron (D145; web target revised by D146); future larger channels platform undecided. AGENTS.md remains the shared source of instructions, and research recommendations are not implementation approval.


Latest shared research: docs/research/README.md; branch map/member WhatsApp: docs/BRANCH_INFORMATION.md. Read the current shared decision ledger D090–D128; earlier magic-link and staff-only trainer-booking instructions are superseded. Future training/CRM research is not implementation authorization.


D108–D116 settle reminders/channels/recipients, Sunday periods with Friday automatic publication/lock, trainer-only 6–36 h booking notice, optional package expiry and pilot manual WhatsApp reminders. Read docs/pilot/README.md for rules and residual details.

Before a pilot implementation plan, read docs/pilot/END_TO_END_AUDIT.md. The user requested completeness/conflict review; unresolved business choices are not approved defaults. No implementation readiness has been given.

Latest pilot rules are D090–D154: read docs/pilot/README.md and docs/pilot/DATA_MODEL_AND_API.md §8. D130 resolves the D123 member-overlap assumption as rejection. D183 replaces D147's consultant anchor with weekly-ahead periods; D148 confirms older-purchase tie-break and refund-to-source; D150/D151 settle branch-hour defaults and dated exceptions. D152 confirms prefer-not-to-say/slash fallback and self-service Account editing. D153 blocks booking/move/hand-off outside effective branch hours for all roles, including managers; a manager must first change that date's hours. D154 retains and flags existing out-of-hours bookings for providers/managers without automatic cancellation/refund. Read docs/pilot/LAUNCH_READINESS.md before release planning. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

## D129–D140 planning authority

For pilot booking, credits, availability, staff administration and import, read [pilot rules](docs/pilot/README.md) and [model/API questions](docs/pilot/DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D183 replaces D147's consultant anchor with weekly-ahead periods; D148 confirms older-purchase tie-break and refund-to-source; D150/D151 confirm branch hours as maximum slots and manager-maintained dated exceptions. D152 confirms slash fallback and self-service Account editing; D153 blocks appointments outside effective branch hours for every role; D154 retains and flags existing out-of-hours bookings for providers/managers without automatic cancellation/refund. Remaining gaps are listed there. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.


D143–D146 control the pilot experience: mostly white with black/yellow accents; yellow is never text on white. Dark mode swaps white and black, retains yellow and follows the device, with Account light/dark/system selection. Every role completes all authorized work on iOS/Android; trainers, consultants, receptionists and managers also use Windows-only Electron, pilot-only in its own monorepo folder (such as apps/desktop), sharing booking domain, API client and Hebrew strings. Earlier public/member web promises are revised by D146: store apps only for members, API host retained without member UI. Future main-app technology remains undecided. Pilot building is authorized under subsystem plans (D155–D156); cloud provisioning/purchasing remain unauthorized.

Latest technical decisions: server-managed Drizzle API transactions run domain rules; PostgreSQL constraints are the final guard, with Postgres functions not the primary mechanism (D157). Pilot hosting is selected: Supabase + Vercel Frankfurt, production Pro with seven-day PITR, staging Supabase Free + Vercel preview (D158). Local development/database tests use Supabase CLI in Docker, without cloud resources (D159). Prompt staff to register an optional passkey at first sign-in so SMS becomes the fallback; D096 remains (D160).
