# Source

- Repository: https://github.com/supabase/agent-skills
- Path: `skills/supabase-postgres-best-practices` (skill version 1.1.1 in its frontmatter), plus the repository `LICENSE` (MIT, Copyright (c) 2026 Supabase)
- Commit: `c9be0e931b7930f7d02126d04774d904c381e7d7` (shallow clone of the default branch)
- Vendored: 2026-10-23
- Files: `SKILL.md`, `CHANGELOG.md`, `LICENSE`, 34 files under `references/` (including the contributor files `_contributing.md`, `_sections.md`, `_template.md`), and this `SOURCE.md`

## Changes made

None. Every file was read in full; none instructs Claude to use the hosted Supabase MCP, `mcp.supabase.com`, `supabase link` or a cloud project, and none runs commands on load. The files match the upstream commit except in line endings: upstream is LF, and every file but `LICENSE` and this `SOURCE.md` went in as CRLF (checked against upstream's blob hashes, 2026-12-04, #305).

## Notes for this project

- Treat the guidance as generic Postgres advice. Where it conflicts with `AGENTS.md` or `docs/DECISIONS.md` (for example its preference for `bigint` identity or UUIDv7 keys, while this project uses UUIDs), the project rules win.
- Update by re-cloning at a newer commit, re-reading every file and recording the new SHA here.
