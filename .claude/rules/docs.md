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
- D-rows in `docs/DECISIONS.md`: `docs/agents/domain.md` (Recording a decision) says which choices get one and how a row is written.
- Leave `docs/history/`, the original capture files and the frozen `docs/STATUS.md`, `docs/WORKLOG.md` and `docs/COLLABORATION.md` as they are; their headers say where status, handoffs and history went.
- Plans are spec issues and their tickets (`docs/agents/issue-tracker.md`); research goes to `docs/research/`.
