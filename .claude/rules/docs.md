---
paths:
  - "docs/**"
  - "FILE_MANIFEST.json"
  - "AGENTS.md"
  - "CLAUDE.md"
---

# Shared docs (read by every coding agent)

- Docs mix CRLF and LF lines, and `.gitattributes` keeps `*.md` and `*.json` bytes as-is. Keep every existing line ending. Edit with a byte-preserving Python script saved with the Write tool. A hook blocks edits that change line endings.
- After `git add`, run `node scripts/update-manifest.mjs`. It recomputes `FILE_MANIFEST.json` from the staged blobs: entries are updated in place, new `docs/` files are appended, indent is 2 and line endings are LF. The commit hook rejects a stale manifest.
- `docs/DECISIONS.md` rows stay in numeric order. Each row records the source of the decision: the user's own words, a recommendation, or an open choice. Implementation notes go under "Implementation notes (not new rules)".
- `docs/WORKLOG.md` is append-only. Each entry uses the `docs/COLLABORATION.md` handoff format: changed files, decision source, verification, open questions, next action, branch and commit. `docs/STATUS.md` gets one line per change.
- Never rewrite `docs/history/` or original capture files.
- Plans go to `docs/superpowers/plans/YYYY-MM-DD-<name>.md` and research to `docs/research/`.
