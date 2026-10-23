# Claude Code Project Setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Claude Code in this repository loads exactly the plugins, MCP servers, hooks, rules and skills this project needs. Nothing changes in any other project.

**Architecture:** Everything lives in committed repo files: `.claude/settings.json`, `.mcp.json`, `.claude/hooks/`, `.claude/rules/`, `.claude/skills/` and a slimmer `CLAUDE.md`. Claude Code loads them only for sessions started inside this repo or its worktrees. The user-level `~/.claude/settings.json` is not edited. The one exception is the Expo MCP toggle, which `/mcp` stores per project in `~/.claude.json`.

**Tech Stack:** Claude Code settings and hooks; Node 26 (`node:test`) for hook scripts and their tests; DBHub 1.5.0 (MCP); gitleaks; Git Bash on Windows 11.

**Spec:** The user request of 2026-10-23 ("change the claude code cli setup on the project level … mcps, hooks, skills and plugins to fit this project best … applies only for the required project and nothing else") and the user's answers the same day:
- **Off here:** web-only skills, unused languages and tools, and unused connectors.
- **Database:** local read-only access plus the Supabase skills; the claude.ai Supabase connector is off here.
- **Expo:** skills now, MCP later.
- **Hooks:** protect migrations and secrets, plus repo hygiene.
- **Not chosen:** typecheck-on-finish and session-context hooks.

Research behind it lives in the session scratchpad: the Claude Code docs facts, the stack tooling research and the repo pain-point scan, with their key facts below.

## Global Constraints

- **Project scope only.** Never edit `~/.claude/settings.json`, `~/.claude/CLAUDE.md`, `~/.claude/skills` or `C:/dev/claude-setup`. A plugin is turned off here with `"<id>": false` under `enabledPlugins` in `.claude/settings.json`; for each plugin id, the highest-precedence file that names it wins.
- **Project settings cannot set `permissions.defaultMode` to `bypassPermissions`/`auto`,** and cannot set `skipDangerousModePermissionPrompt`. Don't try.
- **Skill precedence:** a user-level skill beats a project skill with the same name. Project skill names must not collide with `~/.claude/skills/*` (`find-skills`, `synced`, `underwater-photoshop`).
- **Hooks run for subagents too** (workers, reviewers). A hook must judge the repo the command targets, not only the session cwd: parse a leading `cd <dir> &&` and `git -C <dir>`, else use the hook input `cwd`.
- **Hook commands:**
  - Use exec form, with no shell: `"command": "node", "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks/<name>.mjs"]`.
  - Node only, no npm dependencies.
  - Narrow each handler with the `if` field (permission-rule syntax; it matches subcommands of compound commands), so scripts spawn only when relevant. Example: `"if": "Bash(git commit*)"` and `"if": "PowerShell(git commit*)"` for the commit hook.
  - There is no `MultiEdit` tool. File matchers are `Read|Edit|Write|NotebookEdit`.
  - Blocking uses `PreToolUse` JSON `hookSpecificOutput.permissionDecision: "deny"` with a reason that tells Claude the fix, or `PostToolUse` `decision: "block"`.
  - Each handler sets `timeout` (default 10 s; 60 s for the commit hook).
- **No secret values in any file, log or test.** Local Supabase uses the well-known CLI defaults (`postgres:postgres@127.0.0.1:54322`), which are not secrets.
- **Docs edits** keep each file's line endings byte for byte. Use Python byte-preserving scripts written with the Write tool, never Bash heredocs containing Hebrew. `FILE_MANIFEST.json` hashes come from index blobs (`git show :path` after `git add`); entries are updated in place and new ones appended; indent 2, LF line endings.
- `npx -y pnpm@12.4.1` (no corepack). Never kill processes by image name.
- **Commits** end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. **The PR body** ends with `🤖 Generated with [Claude Code](https://claude.com/claude-code)`. Merge with `gh pr merge --auto --merge`.

## Review Focus

1. **A worker commits from a worktree** (`cd /c/dev/omni-wt-x && git commit …`). The commit hook must scan that worktree's staged files, not the session's checkout.
2. **Applied vs new migration.** Editing a migration that exists on `origin/main` is blocked. Creating or editing a new, unmerged migration on a branch must stay allowed. If `origin/main` is missing, fall back to `main`, then allow with a warning.
3. **`.env` exceptions.** `.env.example`, `.env.*.example` and `apps/api/.env.op` (only `op://` references) stay readable. `.env`, `.env.local` and `.env.staging` are blocked for Read and for Bash `cat`/`type`/`Get-Content`/`less`/`head`/`tail`.
4. **The line-ending check on new, untracked files** must not block. It applies only to tracked `*.md`/`*.json` files.
5. **gitleaks missing on the machine:** the commit hook denies with the install command rather than silently passing (fail closed).
6. **`git commit -a` and `git commit <paths>`** commit more than the index. The hook checks the union of the index and the tracked changes those forms include (`git diff HEAD --name-only [-- <paths>]`).

---

### Task 1: Project settings, plugins and connectors

**Files:**
- Create: `.claude/settings.json`

- [ ] **Step 1:** Record the "before" state for the isolation check. From `C:/dev/omni-wt-ccsetup`, then from `C:/dev/claude-setup`, run `claude mcp list` and `claude plugin list --json`. Save both outputs to the scratchpad as `before-project.txt` and `before-other.txt`.
  - Also record the SHA-256 of `~/.claude/settings.json` with the `advisorModel` key removed (the controller toggles that key for plan 13).
  - Record the projected token cost from `claude plugin details <id>` for the five plugins being turned off and for `expo@claude-plugins-official`.
- [ ] **Step 2:** Install Expo for this project first: `claude plugin install expo@claude-plugins-official --scope project` (it writes `.claude/settings.json`). Then complete `.claude/settings.json`:
  - `enabledPlugins`:
    - `false` for `good-css@good-css`, `modern-web-guidance@claude-plugins-official`, `pyright-lsp@claude-plugins-official`, `rust-analyzer-lsp@claude-plugins-official` and `mcp-server-dev@claude-plugins-official`
    - `true` for `expo@claude-plugins-official`
  - `"disableClaudeAiConnectors": true` removes the claude.ai Supabase, Cloudflare and Resend connectors here. Adobe is already off.
  - `"enabledMcpjsonServers": ["dbhub"]` (the server itself arrives in Task 2; hooks are wired in Task 3).
- [ ] **Step 3:** `git status --short` shows only `.claude/settings.json` added.
- [ ] **Step 4:** Leave the Expo MCP server off for this project. In an interactive session, the user turns it off with `/mcp` (the choice is stored per project in `~/.claude.json`). If `claude mcp list` shows it connected or prompting, tell the user the exact `/mcp` step; don't edit `~/.claude.json` by hand.
- [ ] **Step 5:** Run the "after" listings for both directories.
  - Expected for the project: the five plugins are off, Expo is on, and no claude.ai Supabase, Cloudflare or Resend connectors appear.
  - Expected for `C:/dev/claude-setup`: identical to `before-other.txt`.
  - Quote the relevant lines.
- [ ] **Step 6:** Commit: `chore(claude): project plugins and connectors for this repo`.

### Task 2: Read-only local database MCP and Supabase skills

**Files:**
- Create: `.mcp.json`
- Create: `.claude/skills/supabase-postgres-best-practices/**`, vendored and pinned

- [ ] **Step 1:** Write `.mcp.json` with one server, `dbhub`.
  - On Windows `npx` is a `.cmd` shim, so the command is `cmd` with args `/c npx -y @bytebase/dbhub@1.5.0 …`, with the transport `stdio`, the read-only flag named in DBHub 1.5.0's docs (check it on https://dbhub.ai or the README at that version), and a DSN.
  - DSN: `postgresql://postgres:postgres@127.0.0.1:54322/postgres?sslmode=disable&options=-c%20default_transaction_read_only%3Don`
  - This gives two independent locks: DBHub's read-only mode, and Postgres refusing writes in that session.
- [ ] **Step 2:** With the local stack running (`npx supabase status`), prove the DSN is read-only.
  - Run a Node one-off with `pg` from the workspace, or `psql` if present, using the DSN.
  - `CREATE TABLE public.mcp_probe(x int)` must fail with `cannot execute CREATE TABLE in a read-only transaction`.
  - `SELECT count(*) FROM app.app_accounts` must succeed.
  - Quote both.
- [ ] **Step 3:** Run `claude mcp list` from the worktree. Expected: `dbhub` listed and connected (after the one-time approval prompt, which the user may need to accept in an interactive session).
- [ ] **Step 4:** Vendor the skill.
  - Fetch `supabase/agent-skills` at a fixed commit and copy only the `supabase-postgres-best-practices` skill directory and its LICENSE.
  - Read every file before committing (no scripts that run on load, no instructions to use the hosted MCP or a cloud project). Record the commit SHA in a `SOURCE.md` beside it.
  - If any file tells Claude to call the hosted Supabase MCP or the CLI against a cloud project, delete or neutralise that part and note it in `SOURCE.md`.
- [ ] **Step 5:** Commit: `chore(claude): read-only local DB MCP and Supabase Postgres skill`.

### Task 3: Safety hooks (migrations, secrets, hygiene)

**Files:**
- Create:
  - `.claude/hooks/lib.mjs` (stdin JSON reader, target-repo resolver, decision helpers)
  - `.claude/hooks/guard-files.mjs`
  - `.claude/hooks/guard-bash.mjs`
  - `.claude/hooks/pre-commit.mjs`
  - `.claude/hooks/line-endings.mjs`
  - `scripts/update-manifest.mjs`
- Tests: `.claude/hooks/test/*.test.mjs` (`node:test`, temp git repos made with `git init`)
- Modify:
  - `.claude/settings.json` (hooks block)
  - `package.json` (script `"test:hooks": "node --test .claude/hooks/test/"`)
  - `.github/workflows/ci.yml` (run `pnpm test:hooks`)

**Interfaces:**
- **Input:** each hook reads the documented hook JSON on stdin (`tool_name`, `tool_input`, `cwd`).
- **Output:** a deny prints `{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":"<what was blocked and the fix>"}}`. Allow prints nothing and exits 0.
- **`resolveRepo(command, cwd)`:** in `lib.mjs`, returns the absolute git top-level for a leading `cd <dir> &&`, `cd "<dir>" &&` or `git -C <dir>`, else for `cwd`. It accepts both `/c/dev/x` and `C:\dev\x` forms.

**Hooks wiring:**

| Event | Matcher | Script |
|---|---|---|
| PreToolUse | `Read\|Edit\|Write\|NotebookEdit` | guard-files |
| PreToolUse | `Bash\|PowerShell` | guard-bash; pre-commit (60 s, only with `if` `Bash(git commit*)` / `PowerShell(git commit*)`) |
| PostToolUse | `Edit\|Write` | line-endings (`if` on `*.md` and `*.json`) |

- [ ] **Step 1: Write the tests first, and see them fail** (`node --test .claude/hooks/test/` fails with module not found):
  - **guard-files:**
    - Edit of an applied migration (committed on the temp repo's `main`) → deny, with a reason naming "add a new migration".
    - Edit or Write of a new migration not on `main` → allow.
    - Read `.env` / `.env.local` → deny.
    - Read `.env.example`, `apps/api/.env.op`, `docs/x.md` → allow.
  - **guard-bash:**
    - `taskkill /IM node.exe /F`, `taskkill //IM node.exe`, `Stop-Process -Name node`, `pkill node` and `killall node` → deny, with a reason "stop the specific PID".
    - `taskkill /PID 123 /F` and `Stop-Process -Id 123` → allow.
    - `cat .env`, `type .env.local` and `Get-Content apps/api/.env` → deny; `cat .env.example` → allow.
    - `sed -i … supabase/migrations/<applied>.sql`, `> supabase/migrations/<applied>.sql` and `rm supabase/migrations/<applied>.sql` → deny. The same against a new migration → allow.
  - **pre-commit:**
    - **Manifest mismatch:** `git commit` in a temp repo whose staged `docs/a.md` hash differs from its `FILE_MANIFEST.json` entry → deny, naming the path and `node scripts/update-manifest.mjs`.
    - **Manifest OK:** matching hashes → allow.
    - **New file:** a staged new `docs/b.md` missing from the manifest → deny.
    - **Code-only commit:** a commit staging only `apps/**` files → no manifest check.
    - **Leaked secret:** a staged fake secret (`AKIA` + 16 uppercase characters, built at runtime so the test file itself holds no literal key) → deny when gitleaks is on PATH. Skip that case with a message when it isn't.
    - **gitleaks missing:** `PATH` stripped of gitleaks → deny, with the install command `winget install Gitleaks.Gitleaks`.
    - **Worktree target:** `cd <tempWorktree> && git commit -m x` resolves the worktree, not `cwd`.
    - **`-a` form:** `git commit -a -m x` with a modified, unstaged, manifest-listed `docs/a.md` → deny (the file would be committed).
  - **line-endings:**
    - A tracked CRLF `.md` rewritten with LF → `decision: "block"`, with a reason naming "byte-preserving".
    - The same content edited keeping CRLF → nothing.
    - An untracked new `.md` → nothing.
    - Uses `git diff --numstat` vs `git diff --numstat --ignore-cr-at-eol` on that path.
  - **update-manifest:** updates the `bytes`/`sha256` of staged paths already listed, from index blobs. It appends staged new paths under `docs/`, keeps the order and indent 2, and writes LF line endings.
- [ ] **Step 2: Implement the scripts until the tests pass.**
  - The applied-migration test is `git cat-file -e origin/main:<path>`, falling back to `main`. If neither ref exists, allow and print a warning to stderr.
  - gitleaks runs as `gitleaks git --pre-commit --staged --redact --no-banner` in the target repo. Use the subcommand of the installed version; check `gitleaks --help`.
  - The manifest check runs only when a staged path is listed in `FILE_MANIFEST.json` or is a new file under `docs/`. Compare against `git show :<path>` bytes.
- [ ] **Step 3: Wire the hooks** in `.claude/settings.json` per the table. Add the `test:hooks` script and a CI step `pnpm test:hooks` after typecheck.
  - `.github/workflows/ci.yml` is listed in `FILE_MANIFEST.json`, so this commit must update its entry with `node scripts/update-manifest.mjs`.
  - The new commit hook checks exactly that, which makes this commit the first end-to-end proof.
- [ ] **Step 4: Live check** in this worktree.
  - **Machine prep:** install gitleaks if missing (`winget install Gitleaks.Gitleaks`; a free local tool, not a cloud purchase).
  - **Applied migration:** in a new Claude session started in the worktree, ask it to append a comment to `supabase/migrations/20261019000100_foundation.sql`. Expected: denied with the reason.
  - **Process kill:** ask it to run `taskkill /IM notepad.exe`. Expected: denied.
  - Quote both denials.
- [ ] **Step 5:** Commit: `chore(claude): safety hooks for migrations, secrets, process kills, line endings and the manifest`.

### Task 4: Path-scoped rules and project skills

**Files:**
- Create:
  - `.claude/rules/migrations.md`, with `paths: ["supabase/migrations/**", "tests/integration/db/**"]`
  - `.claude/rules/strings.md`, with `paths: ["packages/strings/**"]`
  - `.claude/rules/docs.md`, with `paths: ["docs/**", "FILE_MANIFEST.json", "AGENTS.md", "CLAUDE.md"]`
  - `.claude/rules/mobile.md`, with `paths: ["apps/mobile/**"]`
  - `.claude/rules/environment.md`, with no `paths`, so it always loads (keep it under 15 lines)
  - `.claude/skills/staging-deploy/SKILL.md`
  - `scripts/gate.sh`

Each rule holds short, imperative facts the repo has paid for, with no history.

- [ ] **Step 1: migrations.md:**
  - Applied migrations are never edited; add a new `YYYYMMDDNNNNNN_name.sql`.
  - SECURITY DEFINER functions set `search_path = ''` and schema-qualify everything (`pg_catalog.now()`).
  - When a function signature changes, re-grant EXECUTE.
  - Per-phone advisory lock order: phone, then the account's request rows, then the account, then registry, member and staff.
  - Verify with `npx supabase db reset`, then `bash scripts/gate.sh`.
  - DB tests use RED-first and lock-parking helpers.
- [ ] **Step 2: strings.md:**
  - Use `g(male, female, slash)` for any instruction to the user.
  - Neutral text uses impersonal `אפשר/צריך + infinitive`.
  - Buttons use the gerund.
  - The terms are קבלה, קוד אימות, מזהה בקשה, תור, אימון, מנוי and וואטסאפ.
  - No `// draft copy` markers (a test enforces it).
  - The en and he keys stay in parity.
  - Never put Hebrew in Bash heredocs.
  - Source: D204 and the research summary.
- [ ] **Step 3: docs.md:**
  - Use byte-preserving Python edits (mixed CRLF/LF; `.gitattributes` has `*.md -text`).
  - Update `FILE_MANIFEST.json` from index blobs with `node scripts/update-manifest.mjs` after `git add`.
  - DECISIONS rows stay in numeric order.
  - The WORKLOG handoff is append-only and uses the COLLABORATION format.
  - Plans go in `docs/superpowers/plans/`.
- [ ] **Step 4: mobile.md:**
  - Expo `~58.0.17`, RN 0.88.0, Expo Router.
  - Use RTL-safe logical `start`/`end` styles.
  - Hebrew is the default.
  - Run the Jest tests with `npx -y pnpm@12.4.1 test:app`.
  - Expo plugin skills are available; the Expo MCP stays off until an EAS account exists.
- [ ] **Step 5: environment.md:**
  - Windows 11 with Git Bash and PowerShell.
  - Use `npx -y pnpm@12.4.1`.
  - Never kill processes by image name.
  - If local Supabase times out on 54322, a stale `wslrelay` PID may hold the port; stop that PID only.
  - Secrets come only via `op run --env-file` / `op://` (D199) and never print.
  - No live WhatsApp, SMS or Meta sends without the user's explicit go-ahead.
  - Cloud provisioning and purchases are the user's.
  - Use synthetic data only.
- [ ] **Step 6: scripts/gate.sh:**
  - This replaces the per-plan gitignored copy.
  - It runs typecheck, `test`, `test:db`, `test:api` and `test:app` via `npx -y pnpm@12.4.1`.
  - It prints only each suite's summary lines and failures, then `gate_exit=<n>`.
  - Start from the plan-13 copy at `C:/dev/omni-wt-plan13/.superpowers/sdd/gate.sh`.
  - Run it once and quote the tail. Expected: `gate_exit=0`.
- [ ] **Step 7: staging-deploy skill:**
  - Frontmatter: `disable-model-invocation: true`, so the skill runs only when the user types `/staging-deploy`.
  - Steps:
    1. `npx supabase db push --dry-run`.
    2. Push with the password from `op://Projects/GymBro - Supabase/Supabase staging - db owner` via `op run`.
    3. `vercel deploy --prod` from `main`.
    4. Smoke-test `https://gymbro-api-staging.vercel.app`: configuration returns 200 and `/me` returns 401.
  - It stops on any unexpected dry-run output.
- [ ] **Step 8: Check the rules load.**
  - In a new session, read a file under `supabase/migrations/`.
  - `/memory` (or `/context`) should list `migrations.md` as loaded, while `strings.md` stays unloaded.
  - Quote it.
- [ ] **Step 9:** Commit: `chore(claude): path-scoped project rules, staging-deploy skill and committed gate script`.

### Task 5: Slim CLAUDE.md, docs, isolation proof, PR

**Files:**
- Modify:
  - `CLAUDE.md`
  - `docs/COLLABORATION.md`
  - `docs/WORKLOG.md`
  - `docs/STATUS.md`
  - `FILE_MANIFEST.json`

- [ ] **Step 1: Slim `CLAUDE.md`.**
  - New content:
    - the title
    - `@AGENTS.md`
    - the "Start with …" reading line
    - the shared-notes paragraph
    - one line pointing to `.claude/rules/`
  - Remove the duplicated scope paragraphs (all of them repeat AGENTS.md).
  - Quote `wc -c CLAUDE.md` before and after.
  - AGENTS.md is shared with Codex and stays unchanged in this plan.
- [ ] **Step 2: COLLABORATION.md** gets one paragraph:
  - Claude-only tooling lives in `.claude/` and `.mcp.json`.
  - Codex is unaffected.
  - The hooks enforce the migration, secret and manifest rules for Claude.
  - Run `node scripts/update-manifest.mjs` after `git add` when docs change.
- [ ] **Step 3: WORKLOG handoff and STATUS line**, then update `FILE_MANIFEST.json` with the new script. The commit hook must accept it, which is the end-to-end proof.
- [ ] **Step 4: Isolation proof.** Rerun the Task 1 listings.
  - Expected: the `C:/dev/claude-setup` output is byte-identical to `before-other.txt`. Show it with `diff`.
  - Expected: the advisor-stripped SHA-256 of `~/.claude/settings.json` equals the Task 1 value.
  - Report the token savings measured with `claude plugin details`.
- [ ] **Step 5: Final review, then PR.**
  - Get one Opus review of the branch, with this plan's Review Focus, and do one fix pass.
  - Push and open the PR, then turn on auto-merge.
  - Note in the PR body: open worktrees (for example `omni-wt-plan13`) pick the setup up when they merge `main`.

### Follow-up (separate PR, user-approved 2026-10-23): dedupe AGENTS.md

Rewrite AGENTS.md as one current paragraph per topic. Keep every rule still in force, point to DECISIONS and the pilot docs for history, and drop superseded wording (SMS at every staff sign-in, Twilio, step-up). Use a byte-preserving edit, and update FILE_MANIFEST. Put the before/after `wc -c` and a rule-by-rule checklist in the PR body so the user can read the diff. Codex reads the same file, so leave a WORKLOG handoff for it.
