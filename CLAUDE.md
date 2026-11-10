# Claude project entry point

Read and follow the shared project instructions:

@AGENTS.md

Start with `docs/STATUS.md`, `docs/COLLABORATION.md`, `docs/DECISIONS.md`, and the current draft at `docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md`.

Claude and Codex use the same requirements, decisions, task ownership, and work log. Record durable information in these repository files; do not rely on either agent's chat memory. Before editing, check the other agent's active task and Git changes. Follow the shared handoff format in `docs/COLLABORATION.md`.

First-pilot rules that AGENTS.md does not repeat: the pilot rules are D090-D128 (`docs/pilot/README.md`). Managers maintain member activity; inactive members keep their appointments, history and notices, but nobody can create new bookings for them (D098). The first pilot also covers workout counts and trainer assignment (D101), member self-booking of assigned-trainer sessions (D102), provider availability (D106) and receptionist tours (D382, D396-D400). Sign-in is phone number plus WhatsApp code only (D376-D379), each company has its own theme (D370) and appointment visibility follows the acting role (D380).

Claude-only working rules live in `.claude/rules/`: `environment.md` always loads, and the others load when you open files in their paths (migrations, strings, docs). They add how-to detail and never override AGENTS.md or newer user instructions.
