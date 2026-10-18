# Claude project entry point

Read and follow the shared project instructions:

@AGENTS.md

Start with `docs/STATUS.md`, `docs/COLLABORATION.md`, `docs/DECISIONS.md`, and the current draft at `docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md`.

Claude and Codex use the same requirements, decisions, task ownership, and work log. Record durable information in these repository files; do not rely on either agent's chat memory. Before editing, check the other agent's active task and Git changes. Follow the shared handoff format in `docs/COLLABORATION.md`.


Current user instruction: planning only until the user explicitly says they are ready to build. First-pilot scope is individual appointments and notifications, with the supporting rules in D090–D128. Pilot login uses Google or email + password (verification/reset email), Apple once its SDK is ready; one-time six-digit SMS for every user and admission by staff-pre-registered phone (D091–D095). Optional passkeys; staff SMS at every sign-in unless replaced by a registered passkey (D096). Magic links are dropped. Managers maintain activity; inactive members retain appointments/history/notices but nobody can create new bookings for them (D098). Classes are broader scope. SMS sender/cost and bound native auth fit require pilot planning; real membership-source integration belongs to the future rollout. Read docs/AUTH_AND_PILOT.md and docs/CLASSES_AND_NOTIFICATIONS.md. Preserve QR entry/promotions as later requirements.

Latest first-pilot scope: read docs/pilot/README.md plus its research/source/quality documents. Individual appointments and notifications, including workout counts/trainer assignment (D101), member self-booking of assigned-trainer sessions (D102) and provider availability (D106); classes/employee shifts/hours/broadcasts/gate remain outside first pilot. Current targets Android/iOS/web; future larger channels platform undecided. AGENTS.md remains the shared source of instructions, and research recommendations are not implementation approval.


Latest shared research: docs/research/README.md; branch map/member WhatsApp: docs/BRANCH_INFORMATION.md. Read the current shared decision ledger D090–D128; earlier magic-link and staff-only trainer-booking instructions are superseded. Future training/CRM research is not implementation authorization.


D108–D116 settle reminders/channels/recipients, Sunday periods with Friday automatic publication/lock, trainer-only 6–36 h booking notice, optional package expiry and pilot manual WhatsApp reminders. Read docs/pilot/README.md for rules and residual details.

Before a pilot implementation plan, read docs/pilot/END_TO_END_AUDIT.md. The user requested completeness/conflict review; unresolved business choices are not approved defaults. No implementation readiness has been given.

Latest D117–D128 control release and remaining appointment rules. Read docs/pilot/README.md for the Twilio-first route, whole-branch public release under business-owned accounts, spreadsheet import, consultant meeting changes, member-overlap confirmation, trainer reassignment and exact lock/reminder/expiry rules. D123 member-self-booking overlap handling and D125 launch-Sunday cycle anchor are Claude assumptions awaiting user confirmation. Read docs/pilot/LAUNCH_READINESS.md before release planning. Planning only; no product build or provisioning authorized.
