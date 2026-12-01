# Claude project entry point

Read and follow the shared project instructions:

@AGENTS.md

Start with `docs/STATUS.md`, `docs/COLLABORATION.md`, `docs/DECISIONS.md`, and the current draft at `docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md`.

Every coding agent and session (on the laptop and the desktop) uses the same requirements, decisions, task ownership, and work log. Record durable information in these repository files; do not rely on any agent's chat memory. Before editing, check other sessions' active tasks and Git changes. Follow the shared handoff format in `docs/COLLABORATION.md`.

First-pilot rules that AGENTS.md does not repeat: the pilot rules are D090-D128 (`docs/pilot/README.md`). Managers maintain member activity; inactive members keep their appointments, history and notices, but nobody can create new bookings for them (D098). The first pilot also covers workout counts and trainer assignment (D101), member self-booking of assigned-trainer sessions (D102), provider availability (D106) and receptionist tours (D382, D396-D404). Sign-in is phone number plus WhatsApp code only (D376-D379), each company has its own theme (D370) and appointment visibility follows the acting role (D380).

Claude-only working rules live in `.claude/rules/`: `environment.md` and `tools.md` always load, and the others load when you open files in their paths (migrations, strings, android, docs). They add how-to detail and never override AGENTS.md or newer user instructions.

## How work runs

1. **Questions:** open design questions go through AskUserQuestion, up to four per call with the recommended option first, never as numbered questions in chat.
2. **Plan:** `superpowers:writing-plans` writes it to `docs/superpowers/plans/YYYY-MM-DD-<name>.md`, on a short-lived task branch in its own worktree (Worktrees, below).
3. **Execute:** `superpowers:executing-plans` by default, dispatching each task that edits more than a couple of files to the agent that owns them (Agents, below); `superpowers:subagent-driven-development` for a plan too long for one context. The ledger is `.superpowers/sdd/<plan basename>/progress.md`: after compaction, trust it and `git log`. The SessionStart note prints the next task.
4. **Review:** `omni-reviewer` on the whole branch, then one fix pass.
5. **Ship:** a pull request with CI `check`, then the `pre-merge-review` skill and the merge it prescribes (`environment.md`), and the WORKLOG handoff (AGENTS.md).

- Before saying done, fixed or passing, run the check in this turn and quote the relevant output.
- Bugs and failures: `superpowers:systematic-debugging` first.
- Don't run `superpowers:diagnosing-superpowers` here: it can file upstream issues.

## Agents

Each domain agent carries the tools for its area and may edit only its folders: a hook refuses its Edit and Write calls anywhere else (`.claude/hooks/agent-areas.mjs` holds the list). Shell commands and generators aren't checked, so the agents are told to keep those inside their folders too.

| Agent | Edits | Model | Brings |
|---|---|---|---|
| `android` | `apps/android/`, `packages/strings/` | Sonnet, high | Kotlin LSP, frontend-design, Context7 |
| `desktop` | `apps/desktop/`, `packages/client-core/`, `packages/strings/` | Sonnet, high | TypeScript LSP, frontend-design, Context7, Chrome DevTools MCP (only here) |
| `backend` | `apps/api/`, `supabase/`, `tests/integration/`, `packages/` booking-domain, api-contract, api-client, member-import, branch-setup, strings | Opus, high | TypeScript and Postgres LSP, supabase-postgres-best-practices, Context7 |
| `worker` | anything no domain agent owns: root files, `scripts/`, `docs/`, `deploy/`, `.github/`, `.claude/` | Sonnet, medium | the general tools |
| `omni-reviewer` | nothing (read-only) | Opus, xhigh | the whole-branch review |

- Dispatch by the files a task touches. A task across areas is one dispatch per area: a D431 pair is `android`, then `desktop` with the Android change in its brief.
- The five agents above set their own model: leave `model` off their dispatches, except to raise it for one hard task (a concurrency path, a tricky bug), since a `model` on the call replaces theirs. Set `model` on every other Agent call: `Explore` (Haiku) for searches and reading, and `Plan` or `general-purpose` with the model the work needs.
- Run dispatches in parallel only when their files don't overlap, and let at most one reset the shared local database. The generators write across areas (`openapi:generate` and `openapi:kotlin` into the clients and `apps/android`, `strings:kotlin` into `apps/android`), so a dispatch that runs one runs alone.
- A brief names the plan task's brief path, the scratch folder and whether to commit. Explore and Plan don't load `CLAUDE.md` or the rules: give them what they need.
- Check every report: read the diff and run the tests yourself.

## Worktrees

- From the main checkout: `git worktree add .claude/worktrees/<name> -b <branch> origin/main`, copy `.claude/settings.local.json` into it, run `pnpm install`, then EnterWorktree with `path` (or start `claude` there). If the desktop app then says "Electron uninstall", run `node install.js` in `node_modules/.pnpm/electron@*/node_modules/electron` once.
- In a worktree session, git runs as plain single commands from the worktree root, never aimed at the main checkout or a sibling worktree. Anything longer goes in a script file.
- These rules override using-git-worktrees' default folder.

## Tools

- `.claude/rules/tools.md` lists what is switched on and when to use it.
- Once per PC: `npx -y pnpm@12.4.1 setup:kotlin-lsp`, and `"syncClaudeAiSkills": false, "syncClaudeAiPlugins": false` in `.claude/settings.local.json`. The SessionStart note warns when either is missing.
- Language servers advise; `pnpm typecheck`, the tests and the Android gate decide when they disagree.
- Edit files with Edit and Write; docs keep their line endings (`docs.md`).
- Keep output small: quiet flags, `tail`, only failures; read long docs by heading with `offset` and `limit`.
- Read-only side work (wide searches, long reads, web research) can go to Antigravity through `agy-ask`.

## Agent skills

### Issue tracker

GitHub Issues in Doofess/omnichannel-platform, through the `gh` CLI. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one root `GLOSSARY.md`; decisions are the D-rows in `docs/DECISIONS.md`, never `docs/adr/`. See `docs/agents/domain.md`.

## Compact instructions

When compacting, keep decisions, file paths, the ledger path, open todos and failing test names.
