---
paths:
  - "docs/**"
  - "FILE_MANIFEST.json"
  - "AGENTS.md"
  - "CLAUDE.md"
---

# Shared docs (read by every coding agent)

- Edit docs with the Edit and Write tools; the one other route is taking back a file whose line endings an edit changed, in Bash as the hook's message says (`.claude/hooks/line-endings.mjs`). `.gitattributes` pins each doc's line ending: most are LF, and the few it keeps byte for byte (`docs/history/` and the CRLF docs it lists) take Edit, since Write writes LF. A hook blocks an edit that changes a doc's line endings.
- After `git add`, run `node scripts/update-manifest.mjs`. It recomputes `FILE_MANIFEST.json` from the staged blobs: entries are updated in place, new `docs/` files are appended, indent is 2 and line endings are LF. The commit hook rejects a stale manifest.
- D-rows in `docs/DECISIONS.md`: `docs/agents/domain.md` (Recording a decision) says which choices get one and how a row is written.
- Leave `docs/history/`, the original capture files and the frozen `docs/STATUS.md`, `docs/WORKLOG.md` and `docs/COLLABORATION.md` as they are; their headers say where status, handoffs and history went.
- Plans are spec issues and their tickets (`docs/agents/issue-tracker.md`); research goes to `docs/research/`.
