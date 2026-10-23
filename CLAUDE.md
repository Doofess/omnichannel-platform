# Claude project entry point

Read and follow the shared project instructions:

@AGENTS.md

Start with `docs/STATUS.md`, `docs/COLLABORATION.md`, `docs/DECISIONS.md`, and the current draft at `docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md`.

Claude and Codex use the same requirements, decisions, task ownership, and work log. Record durable information in these repository files; do not rely on either agent's chat memory. Before editing, check the other agent's active task and Git changes. Follow the shared handoff format in `docs/COLLABORATION.md`.

Claude-only working rules live in `.claude/rules/`: `environment.md` always loads, and the others load when you open files in their paths (migrations, strings, docs, mobile). They add how-to detail and never override AGENTS.md or newer user instructions.
