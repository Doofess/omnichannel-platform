# Claude Code setup for omnichannel, with domain agents (2026-11-28)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** rebuild this repo's Claude Code tool set after claude-setup's clean slate (Doofess/claude-setup #72, 2026-11-28 removed every user-level plugin, agent, hook, language server and the global CLAUDE.md), and add domain agents that each carry the tools for one part of the codebase.

**Architecture:** everything lives in this repo. Plugins are vendored into `.claude/skills/<name>/` and load as `<name>@skills-dir` with no install. Five agents in `.claude/agents/`: `android`, `desktop` and `backend` each own a set of folders (an agent-only hook refuses edits outside them), `worker` takes the rest, and `omni-reviewer` reviews read-only. Chrome DevTools MCP is defined inside the `desktop` agent only, so no other session loads its tools.

**Tech Stack:** Claude Code 2.1.332 (Windows 11), Node 26 (`node --test` for hook tests), pnpm 12.4.1, Superpowers 7.0.2, Chrome DevTools MCP 1.14.0, Context7 (remote HTTP), JetBrains kotlin-lsp 271.2085.0, the repo's TypeScript 7 and `@postgres-language-server/cli` 0.28.2.

**Spec:** the Decisions below, answered by the user through AskUserQuestion on 2026-11-28. Model: Marshell's setup, branch `claude-tooling` of Doofess/marshell, `docs/superpowers/plans/2026-11-28-claude-code-setup.md` (checked out on the laptop at `C:\dev\marshell\.claude\worktrees\claude-tooling`). Engine facts: the 2.1.332 binary (its agent frontmatter keys are `name, description, prompt, tools, disallowedTools, model, effort, permissionMode, mcpServers, hooks, maxTurns, autoCompactWindow, skills, initialPrompt, memory, background, omitClaudeMd, isolation`) and https://code.claude.com/docs/en/sub-agents.md.

**Branch:** `claude-tooling` from `origin/main` at `1d2c39c4`, worktree `.claude/worktrees/claude-tooling`. Baseline there: `pnpm test:hooks` 241 pass; `pnpm test` 1643 pass, 1 flaky (`packages/strings/test/titles.test.ts` fails in the full run, passes alone; pre-existing on main).

## Decisions (2026-11-28)

1. **Workflow:** Superpowers 7.0.2 vendored (same pin as Marshell), plus agents.
2. **Agents:** `android`, `desktop`, `backend` (domain), `worker` (cross-cutting), `omni-reviewer` (read-only).
3. **Models:** `android` and `desktop` Sonnet, effort high; `backend` Opus, effort high (migrations, RLS, auth); `worker` Sonnet, medium; `omni-reviewer` Opus, xhigh. The main session may raise the model for one dispatch.
4. **Scope:** an agent-only PreToolUse hook refuses each domain agent's edits outside its folders.
5. **Delivery:** every plugin vendored into `.claude/skills/` at a pinned commit with a `VENDOR.md`; the `omni-local` marketplace goes.
6. **Kotlin LSP:** a repo script installs the pinned 271.2085.0 once into `%LOCALAPPDATA%\omni\kotlin-lsp\271.2085.0`, shared by every worktree, with no Path change; the vendored plugin starts it from there.
7. **TypeScript LSP:** probe omni's own `ts-native-lsp` and upstream `typescript-native-lsp` v2.2.0; keep the one that reports exactly the deliberate error.
8. **Turned off here:** the synced plugins (`design`, `engineering`, `humanizer`), the claude.ai skills (`syncClaudeAiSkills`/`syncClaudeAiPlugins: false`), and the bundled skills `claude-api`, `claude-approvals`, `dataviz`, `plugin-authoring`, `run`. Connectors stay off.
9. **MCP:** `.mcp.json` holds `whatsapp_biz` (as now) and `context7` (remote HTTP, replacing the plugin); Chrome DevTools MCP lives inline in the `desktop` agent.
10. **Hooks added:** the pre-merge gate, a SessionStart resume note, `onFailure: "block"` on guard-files and guard-bash.
11. **Other agents:** Codex-only files go (`.codex/config.toml`, `.claude/dbhub.toml`, and `.agents/skills/` unless agy reads it); Marshell's `agy-ask` skill is ported.
12. **Tokens:** spending more than before is fine (more agents, stronger models, higher effort).
13. **Handoff:** a note in the repo lets the desktop session catch up with this work.

## Global Constraints

- Nothing in `~/.claude/` or Doofess/claude-setup changes; the only files outside the repo this plan writes are `%LOCALAPPDATA%\omni\kotlin-lsp\` (Task 3) and the main checkout's untracked `.claude/settings.local.json` (Task 12).
- Never run a headless `claude -p --plugin-dir …` against the real config (Marshell rule). Headless checks run `claude -p` from the worktree, with `--settings <scratch file>` when a setting must differ.
- `docs/**`, `*.md` and `*.json` keep their existing line endings (`.claude/rules/docs.md`); new files are LF. After `git add`, run `node scripts/update-manifest.mjs` and stage `FILE_MANIFEST.json` if it changed.
- This session's subagents don't load this repo's `CLAUDE.md`, rules or hooks: each brief restates the rules it needs, and before every commit the main session runs `pnpm test:hooks`, `node scripts/update-manifest.mjs` and `gitleaks protect --staged --redact -v`.
- Never kill a process by image name; stop only a PID you started.
- Vendored files are byte-for-byte upstream (LF, exec bits kept: `git -c core.autocrlf=false -c core.eol=lf archive`).
- `CLAUDE.md` stays under 200 lines. Commit messages read `type(scope): what changed, as a sentence`.

## Review Focus

1. **A domain agent working in a worktree**: the scope hook judges paths against the repo that holds the file (the worktree), not the main checkout.
2. **Path spellings**: `C:\dev\…`, `C:/dev/…`, `/c/dev/…` and relative paths all reach the same verdict.
3. **Paths outside the repo** (scratch files under `%TEMP%`) and `.superpowers/**` stay allowed for every domain agent.
4. **kotlin-lsp not installed yet**: the launcher exits non-zero at once with a message naming `pnpm setup:kotlin-lsp`, never hangs the session.
5. **A missing or malformed Superpowers ledger**: the SessionStart note fails open and still prints the branch line.

---

### Task 1: Vendor Superpowers and frontend-design, ignore worktrees

**Files:**
- Create: `.claude/skills/superpowers/**` (with `VENDOR.md`), `.claude/skills/frontend-design/{SKILL.md,LICENSE.txt,VENDOR.md}`
- Modify: `.gitignore` (add `.claude/worktrees/`), create `.worktreeinclude` with `.claude/settings.local.json`

- [ ] **Step 1:** Export both folders from Marshell's branch, byte for byte: `git -C C:/dev/marshell -c core.autocrlf=false -c core.eol=lf archive origin/claude-tooling .claude/skills/superpowers .claude/skills/frontend-design | tar -x -C <worktree>`.
- [ ] **Step 2:** Verify: `git hash-object` of every exported file equals the blob in `git -C C:/dev/marshell ls-tree -r origin/claude-tooling .claude/skills/superpowers .claude/skills/frontend-design`, and the files that are 100755 there get `git update-index --chmod=+x` here.
- [ ] **Step 3:** Edit each `VENDOR.md` only where it names Marshell; upstream commits and file lists stay.
- [ ] **Step 4:** `pnpm typecheck` and `pnpm test` give the baseline (vendored `.ts` must not enter either).
- [ ] **Step 5:** Commit `chore(claude): vendor Superpowers 7.0.2 and frontend-design into .claude/skills`.

### Task 2: Vendor security-guidance

**Files:** Create `.claude/skills/security-guidance/**` and its `VENDOR.md`.

- [ ] **Step 1:** Shallow-clone `anthropics/claude-plugins-official` into a fresh scratch folder; record HEAD; `git archive` `plugins/security-guidance/` (the version the cache holds is 2.0.19).
- [ ] **Step 2:** Read its `hooks/hooks.json`, `ensure_agent_sdk.py`, `llm.py` and `review_api.py`; write in `VENDOR.md` what it runs, what it installs or downloads and where, and which network calls it makes. If it installs anything outside the repo or the plugin's data folder, stop and report before committing.
- [ ] **Step 3:** Commit `chore(claude): vendor security-guidance <version>`.

### Task 3: Language servers as skills-dir plugins

**Files:**
- Create: `.claude/skills/kotlin-lsp/{.claude-plugin/plugin.json,kotlin-lsp.mjs,install.mjs,launch.mjs,VENDOR.md}`, `.claude/skills/pg-lsp/{.claude-plugin/plugin.json,.lsp.json}`, `.claude/skills/ts-native-lsp/{.claude-plugin/plugin.json,.lsp.json}`, `.claude/skills/typescript-native-lsp/**` (from Marshell's branch, as in Task 1)
- Delete: `.claude/marketplace/`
- Modify: `package.json` (script `setup:kotlin-lsp`: `node .claude/skills/kotlin-lsp/install.mjs`)
- Test: `.claude/hooks/test/kotlin-lsp.test.mjs`

**Interfaces (`.claude/skills/kotlin-lsp/kotlin-lsp.mjs`):**
- `KOTLIN_LSP_VERSION = '271.2085.0'`
- `kotlinLspUrls(version: string, arch: string): { zip: string, sha256: string } | null` — `AMD64`/`X64` → no suffix, `ARM64` → `-aarch64`, else `null`; zip is `https://download.jetbrains.com/language-server/kotlin-server/<v>/kotlin-server-<v><suffix>.win.zip`, sha256 is zip + `.sha256`.
- `sha256FromText(text: string): string | null` — the first 64-hex token at a line start, lower case.
- `installDir(env = process.env, version = KOTLIN_LSP_VERSION): string` — `<LOCALAPPDATA>\omni\kotlin-lsp\<version>`.
- `serverCommand(dir: string): { command: string, args: string[] }` — the same command line as claude-setup's removed `kotlin-lsp.cmd` shim (`git -C C:/dev/claude-setup show a61d76d^:install.ps1`, `Install-KotlinLsp`, lines 270–330).

- [ ] **Step 1: Write the failing tests** (`node:test`): urls for `AMD64`, `ARM64` and `X86` (null); `sha256FromText('ABC…64hex *file.zip\n')` is the lower-case hash and `'nothing'` is null; `installDir({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' })` ends with `omni\\kotlin-lsp\\271.2085.0`; `launch.mjs` run with `LOCALAPPDATA` pointing at an empty temp folder exits non-zero within 5 s and its stderr contains `pnpm setup:kotlin-lsp`.
- [ ] **Step 2:** `node --test .claude/hooks/test/kotlin-lsp.test.mjs` fails (module missing).
- [ ] **Step 3:** Implement `kotlin-lsp.mjs`; `launch.mjs` spawns `serverCommand(installDir())` with `stdio: 'inherit'` and exits with its code, or prints the setup message and exits 1 when the binary is missing; `install.mjs` downloads to a temp folder, checks the SHA-256 against the published file, extracts with `tar -xf`, checks the archive holds the server binary, then moves it into `installDir()` (nothing is left half-installed; an existing install is reported and kept).
- [ ] **Step 4:** Tests pass; `pnpm setup:kotlin-lsp` installs on this PC and a second run says it is already installed.
- [ ] **Step 5:** `plugin.json` for kotlin-lsp: the official manifest (`lspServers.kotlin-lsp`, `.kt`/`.kts`, `startupTimeout: 120000`) with `command: "node"`, `args: ["${CLAUDE_PLUGIN_ROOT}/launch.mjs", "--stdio"]`, version `1.1.0`; `VENDOR.md` names the upstream manifest's commit (from Task 2's clone) and the change. pg-lsp and ts-native-lsp move from `.claude/marketplace/` with version `1.1.0` and an `lspServers` block in `plugin.json` only if `.lsp.json` beside it doesn't load (Task 9 checks).
- [ ] **Step 6: TypeScript probe** (Decision 7). Two headless runs from the worktree, each with a scratch `--settings` that enables exactly one of `ts-native-lsp@skills-dir` / `typescript-native-lsp@skills-dir`, `--model haiku --no-session-persistence --debug-file <scratch>/ts-<name>.log`. Each run edits `packages/booking-domain/src/lsp-probe.ts` (created first, holding one correct relative import from a sibling module and one deliberate type error). Pass: the debug log's published diagnostics for that file are exactly the deliberate error, with no "Cannot find module './…'" or "Cannot find name". Delete the probe file by its literal path. Keep the winner, delete the other folder, record both results in the commit message.
- [ ] **Step 7:** Commit `feat(claude): language servers as skills-dir plugins, with a shared kotlin-lsp install`.

### Task 4: Agent scope hook

**Files:**
- Create: `.claude/hooks/agent-areas.mjs`, `.claude/hooks/agent-scope.mjs`
- Test: `.claude/hooks/test/agent-scope.test.mjs`

**Interfaces (`agent-areas.mjs`):**
- `AREAS: Record<'android'|'desktop'|'backend', string[]>` — repo-relative folder prefixes, POSIX, trailing `/`:
  - `android`: `apps/android/`, `packages/strings/`
  - `desktop`: `apps/desktop/`, `packages/strings/`, `packages/client-core/`
  - `backend`: `apps/api/`, `supabase/`, `tests/integration/`, `packages/booking-domain/`, `packages/api-contract/`, `packages/api-client/`, `packages/member-import/`, `packages/branch-setup/`
  - every area also: `.superpowers/`
- `ownerOf(rel: string): string` — the first area whose prefixes match, else `'worker or the main session'`.
- `scopeVerdict(area: string, absFile: string, cwd: string): string | undefined` — a deny reason or nothing. Unknown area → deny. File outside the git top level of its own folder → allow. Uses `normalizePath`, `absPath`, `topLevel`, `toPosix` from `lib.mjs`.
- `agent-scope.mjs <area>`: `runPre` with `failClosed: true`, reading `tool_input.file_path ?? notebook_path`. Deny text: `` `<area>` agent may edit only <prefixes>. <rel> belongs to <owner>: report it back instead of editing it. ``

- [ ] **Step 1: Write the failing tests:** android allows `apps/android/app/src/main/x.kt` and `packages/strings/he.json`, denies `apps/desktop/src/x.tsx` (reason names `desktop`) and `package.json` (names `worker or the main session`); backend allows `supabase/migrations/x.sql`; all four spellings of one path agree; a path in a second temp git repo (standing in for a worktree) is judged against that repo; `%TEMP%\scratch\x.txt` is allowed; `.superpowers/sdd/p/progress.md` is allowed; area `nope` denies; the script fed hook JSON on stdin prints a deny for a desktop file under `android`.
- [ ] **Step 2:** They fail; **Step 3:** implement; **Step 4:** `pnpm test:hooks` passes (241 + new).
- [ ] **Step 5:** Commit `feat(claude): an agent-scope hook that keeps each domain agent in its folders`.

### Task 5: Settings, MCP and the resume note

**Files:**
- Modify: `.claude/settings.json`, `.mcp.json`
- Create: `.claude/hooks/session-start.mjs`, `.claude/hooks/test/session-start.test.mjs` (ported from Marshell's branch, adapted)
- Delete: `.claude/dbhub.toml`

- [ ] **Step 1:** `.mcp.json`: keep `whatsapp_biz`; add `"context7": { "type": "http", "url": "https://mcp.context7.com/mcp" }`.
- [ ] **Step 2:** `.claude/settings.json`, keeping everything else:
  - `$schema`; `enabledPlugins` → `superpowers`, `security-guidance`, `kotlin-lsp`, `pg-lsp` and the Task 3 TypeScript winner, each `@skills-dir: true`; `design@synced`, `engineering@synced`, `humanizer@synced: false`; `github@claude-plugins-official: false` stays; the other `@claude-plugins-official` and `@omni-local` entries and `extraKnownMarketplaces` go.
  - `skillOverrides`: `claude-api`, `claude-approvals`, `dataviz`, `plugin-authoring`, `run` → `"off"`.
  - `enabledMcpjsonServers: ["whatsapp_biz", "context7"]`.
  - `permissions.deny` gains `Read(~/.claude/.credentials.json)`.
  - `onFailure: "block"` on every guard-files and guard-bash entry.
  - PreToolUse `Bash` and `PowerShell` each gain `{ "type": "command", "command": "python -I -S ~/.claude/skills/pre-merge-review/gate.py check; exit 0", "timeout": 30 }` (Marshell's line; check the gate's own docs in `~/.claude/skills/pre-merge-review/` for the PowerShell form).
  - `SessionStart` (`startup|resume|compact|clear`): `node ${CLAUDE_PROJECT_DIR}/.claude/hooks/session-start.mjs`, timeout 5.
- [ ] **Step 3:** Port session-start and its test: the branch line, the uncommitted count, each `.superpowers/sdd/<plan>/progress.md` ledger's plan, last line and next task, capped at 15 lines, failing open; it warns when `.claude/settings.local.json` lacks `syncClaudeAiSkills: false` or `syncClaudeAiPlugins: false`, or when `%LOCALAPPDATA%\omni\kotlin-lsp\271.2085.0` is missing (naming `pnpm setup:kotlin-lsp`). Tests include Review Focus 5 (no `.superpowers/`, a ledger with no task lines).
- [ ] **Step 4:** Write the two sync keys into the worktree's `.claude/settings.local.json`. `pnpm test:hooks` passes.
- [ ] **Step 5:** Commit `feat(claude): project settings, .mcp.json and a resume note after the clean slate`.

### Task 6: The five agents

**Files:** Create `.claude/agents/{android,desktop,backend,worker,omni-reviewer}.md`.

Shared body for the three domain agents and `worker` (from Marshell's `worker.md`, adapted): do what the brief says, nothing more; take the smallest reading of an ambiguous brief and say which; never `git checkout`/`restore`/`reset`/`stash`, never revert a file the brief doesn't name; scratch files only in the folder the brief names; never kill by image name, stop only PIDs you started; never start a dev server unless the brief says so; dependency changes are reported, not made; edit with Edit/Write (docs with mixed line endings per `.claude/rules/docs.md`); commit only when the brief says so; keep output small; report the files changed, each test command with its result line, and open questions.

| Agent | `model` / `effort` | `tools` | `skills` | Own config |
|---|---|---|---|---|
| `android` | `sonnet` / `high` | Read, Edit, Write, Grep, Glob, Bash, PowerShell, LSP, Skill, `mcp__context7__*` | `frontend-design`, `superpowers:test-driven-development`, `superpowers:verification-before-completion` | scope hook `android`; body: Gradle only through `apps/android/gradlew`, `.claude/rules/android.md`, D431 counterpart is reported for the desktop agent |
| `desktop` | `sonnet` / `high` | as android, plus `mcp__chrome-devtools__*` | as android | scope hook `desktop`; inline `mcpServers` `chrome-devtools` (below); `disallowedTools`: `mcp__chrome-devtools__new_page`, `…__close_page`, `…__select_page`; body: live-check steps from Task 10 |
| `backend` | `opus` / `high` | as android | `supabase-postgres-best-practices`, the two Superpowers skills | scope hook `backend`; body: `.claude/rules/migrations.md`, never edit applied migrations, local stack only (`pnpm db:start`), the AGENTS.md test classes (concurrency, authorization, tenant isolation, rollback, idempotency, timezone) |
| `worker` | `sonnet` / `medium` | inherit (omit `tools`) | none | no scope hook |
| `omni-reviewer` | `opus` / `xhigh` | Read, Grep, Glob, Bash, LSP | none | from Marshell's `marshell-reviewer.md`: read-only, Critical/Important/Minor grades; checklist from AGENTS.md Working practice, D431 pairing, `.claude/rules/{strings,migrations,android}.md`, secrets and synthetic data |

Each domain agent's frontmatter `hooks`:
```yaml
hooks:
  PreToolUse:
    - matcher: "Edit|Write|NotebookEdit"
      hooks:
        - type: command
          command: node
          args: ["${CLAUDE_PROJECT_DIR}/.claude/hooks/agent-scope.mjs", "<area>"]
          timeout: 10
          onFailure: block
```
`desktop`'s `mcpServers` (Marshell's `webview` server, renamed, on port 9223):
```yaml
mcpServers:
  - chrome-devtools:
      type: stdio
      command: cmd
      args: ["/c", "npx", "-y", "chrome-devtools-mcp@1.14.0", "--browser-url=http://127.0.0.1:9223", "--no-usage-statistics", "--no-performance-crux", "--memoryDebugging"]
      env: { CHROME_DEVTOOLS_MCP_NO_USAGE_STATISTICS: "1", CHROME_DEVTOOLS_MCP_NO_UPDATE_CHECKS: "1", CHROME_DEVTOOLS_MCP_NO_CONFIG_DISCOVERY: "1" }
```
Each `description` says which folders the agent owns and when to dispatch it ("Use for any change under apps/android …").

- [ ] **Step 1:** Write the five files. **Step 2:** Commit `feat(claude): android, desktop, backend, worker and omni-reviewer agents`.

### Task 7: agy-ask and the Codex leftovers

**Files:** Create `.claude/skills/agy-ask/SKILL.md` (from Marshell's branch, Marshell names replaced); delete `.agents/skills/` unless agy reads it; delete the untracked `.codex/config.toml` in the main checkout after listing it for the user.

- [ ] **Step 1:** Check whether agy reads `.agents/skills/` (`agy --help`, its docs). Record the finding in the commit message.
- [ ] **Step 2:** Port `agy-ask` (`--mode plan --sandbox --settings '{"permissions":{"allow":[]}}'` stays).
- [ ] **Step 3:** Commit `chore(claude): port agy-ask and drop the Codex-only files`.

### Task 8: CLAUDE.md and rules

**Files:** Modify `CLAUDE.md`, `.claude/rules/tools.md`, `.claude/rules/environment.md`, `.claude/rules/docs.md` (heading only).

- [ ] **Step 1:** `CLAUDE.md` keeps its current text (Codex wording → "every coding agent") and gains, under 200 lines in all:
  - **How work runs:** open design questions through AskUserQuestion (up to four, recommended option first); a plan with `superpowers:writing-plans` in `docs/superpowers/plans/`, in its own worktree; execution with `superpowers:executing-plans` or `subagent-driven-development`, trusting the ledger and `git log` after compaction; review by `omni-reviewer` and one fix pass; ship through the `pre-merge-review` skill. Before saying done, run the check and quote it.
  - **Agents:** the table of areas → agent (from `agent-areas.mjs`); dispatch by the files a task touches; a D431 pair is one `android` and one `desktop` dispatch; files no area owns go to `worker`; the main session can raise `model` per dispatch; Explore and Plan don't load `CLAUDE.md`, so their brief carries what they need; check every report and run the tests yourself.
  - **Worktrees:** `git worktree add .claude/worktrees/<name> -b <branch> origin/main` from the main checkout, copy `.claude/settings.local.json`, `pnpm install`; git in a worktree session runs as plain single commands from the worktree root.
  - **Tools:** what is vendored and where, refreshed by PR per `VENDOR.md`; `pnpm setup:kotlin-lsp` once per PC; Chrome DevTools only through the `desktop` agent; Context7 queries name a library and a topic, never project details; the gate.
  - **Compact instructions:** keep decisions, file paths, the ledger path, open todos and failing test names.
- [ ] **Step 2:** `tools.md` and `environment.md`: replace every claim about the user level (superpowers/remember enabled there, claude-setup installing kotlin-lsp, the marketplace) with the repo-level facts; keep the GitHub-through-`gh` and WhatsApp rules.
- [ ] **Step 3:** `node scripts/update-manifest.mjs` after `git add`; commit `docs(claude): CLAUDE.md and rules for the repo-level setup and domain agents`.

### Task 9: Headless verification

From the worktree, `claude -p --no-session-persistence --model haiku`, a few turns each; outputs to a scratch folder; no `--plugin-dir`.

- [ ] **Plugins:** superpowers, security-guidance, kotlin-lsp, pg-lsp and the TypeScript server load (`/plugin`-equivalent: ask for the loaded plugin list in `--output-format stream-json` init event). A hover in a `.kt`, a `.ts` and a `.sql` file answers.
- [ ] **Off:** the five bundled skills, the synced plugins' skills and the claude.ai skills are absent; no `mcp__claude_ai_*` and no `mcp__chrome-devtools__*` tools in the main session; `mcp__context7__*` and `mcp__whatsapp_biz__*` are listed.
- [ ] **Agents:** each of the three domain agents, dispatched with "list your tools and preloaded skills, then try to Write `<a file in another area>`", reports its allow-list, its preloaded skills (if `superpowers:<skill>` names don't preload, switch to a line in the body telling it to invoke them, and record that), and the scope hook's refusal. `desktop` lists `mcp__chrome-devtools__*` without the three denied tools.
- [ ] **Hooks:** the SessionStart note appears; `echo gh pr merge 999999` is refused by the gate; guard-bash refuses `taskkill /IM foo.exe`.
- [ ] **MCP:** Context7 resolves "hono".
- [ ] Record the results for the PR; skills-dir plugins that need the trust prompt and don't load headless go to the interactive check in Task 12.

### Task 10: Desktop live check through the desktop agent

Ask the user first: it opens the staff app on their desktop.

- [ ] **Step 1:** Find how to start the dev app with a remote-debugging port (`electron-vite dev` options, or `--remote-debugging-port=9223` passed to Electron) and confirm with `curl http://127.0.0.1:9223/json/version`.
- [ ] **Step 2:** Dispatch `desktop` to run `list_pages`, `take_snapshot`, `evaluate_script`, `press_key`, `emulate` (forced colours), `take_screenshot` into the scratch folder and `list_console_messages`, against the app's `pageId`.
- [ ] **Step 3:** Write the start command and the tool sequence into `desktop.md`'s body; findings into `docs/research/2026-11-28-chrome-devtools-mcp-desktop-live-check.md`. Stop only the PIDs started. Commit `docs(claude): Chrome DevTools live check of the desktop app`.

### Task 11: Whole-branch review

- [ ] A fresh `general-purpose` agent, `model: opus`, `effort: xhigh`, gets the goal, the Decisions, this plan, `git diff origin/main...claude-tooling` and the Task 9–10 outputs, with no verdict of mine. It re-runs what it doubts. Triage every finding; fix or answer each before the PR.

### Task 12: Ship, then the desktop handoff

- [ ] **Step 1:** WORKLOG entry (COLLABORATION.md format) and a STATUS line; update-manifest; push; PR with the Task 9–10 results; CI `check`.
- [ ] **Step 2:** `pre-merge-review` skill, then the merge it prescribes. (The gate hook is on this branch, so it can't gate this merge; Task 11 stands in.)
- [ ] **Step 3:** Main checkout: add the two sync keys to `.claude/settings.local.json`, keeping its keys; `pnpm install`; list the scratch folders and the worktree for the user's OK before deleting.
- [ ] **Step 4:** The user starts `claude` in the main checkout, accepts trust, and checks `/plugin`, `/mcp`, `/agents` and the SessionStart note.
- [ ] **Step 5: Desktop handoff note**, `docs/research/2026-11-28-claude-code-setup-desktop-handoff.md`: what changed and why (this plan's path), what the desktop must do (pull, the two `settings.local.json` keys, `pnpm setup:kotlin-lsp`, the trust prompt, the interactive checks), and the domain-agent pattern with the engine facts behind it, in case Marshell adopts it. A copy goes beside `MARSHELL-LAPTOP-SETUP.md` in `OneDrive\Projects\claude-setup` if the user wants it there.
