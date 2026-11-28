# Claude Code setup for omnichannel: handoff for the desktop (2026-11-29)

Written by the laptop session that built it, for the Claude Code session on the desktop. Read it all before running anything, and ask the user before any step that writes outside this repo.

## What changed

claude-setup's clean slate (Doofess/claude-setup #72 and #73, 2026-11-28) removed every user-level plugin, agent, hook, language server and the global `CLAUDE.md`. This branch (`claude-tooling`) rebuilt omnichannel's tool set inside the repo, the way Marshell's `claude-tooling` branch did, and added **domain agents** that each carry the tools for one part of the codebase.

- **The record:** `docs/superpowers/plans/2026-11-28-claude-code-setup.md` (the user's decisions, the tasks and the rulings) and `docs/research/2026-11-28-chrome-devtools-mcp-desktop-live-check.md`.
- **Vendored in `.claude/skills/`, loaded with no install:** Superpowers 7.0.2, `omni-security-guidance` (security-guidance 2.0.21, per-turn review off), `omni-kotlin-lsp`, `typescript-native-lsp` 2.2.0 (it replaced the repo's ts-native-lsp, which pushed no diagnostics), `pg-lsp`, frontend-design, agy-ask.
- **Agents (`.claude/agents/`):** `android` (Sonnet, high), `desktop` (Sonnet, high, with Chrome DevTools MCP defined inside it only), `backend` (Opus, high), `worker` (Sonnet, medium), `omni-reviewer` (Opus, xhigh). A hook keeps each domain agent inside its folders (`.claude/hooks/agent-areas.mjs`).
- **Settings:** `.mcp.json` has Context7 and whatsapp_biz; `.claude/settings.json` turns the vendored plugins on and the old marketplace plugins, synced claude.ai plugins and five bundled skills off, and registers the pre-merge gate and a SessionStart note.
- **`CLAUDE.md`** now carries the workflow rules the global `CLAUDE.md` used to: how work runs, the agent table, worktrees, tools, compact instructions.

## What the desktop does after the PR merges

Check each and tell the user what's missing; install nothing without asking.

1. In the main checkout: `git pull --ff-only`, then `pnpm install`.
2. Add `"syncClaudeAiSkills": false` and `"syncClaudeAiPlugins": false` to the main checkout's `.claude/settings.local.json`, keeping its other keys. Worktrees copy that file (`.worktreeinclude`).
3. Once per PC: `npx -y pnpm@12.4.1 setup:kotlin-lsp` (downloads the JetBrains kotlin-lsp 271.2085.0 into `%LOCALAPPDATA%\omni\kotlin-lsp\`, SHA-256 checked). Until then Kotlin has no language server, and the SessionStart note says so.
4. Delete the untracked Codex leftovers if they exist in the desktop's main checkout: `.codex/config.toml` and `.agents/skills/` (identical copies of tracked skills; agy doesn't read them). Look at them first.
5. Leave the old project-scope marketplace installs (kotlin-lsp, security-guidance, frontend-design, context7) alone: `.claude/settings.json` sets them `false` by name, and the vendored copies have different names so they load anyway. Superpowers keeps its own name: if `superpowers@claude-plugins-official` is still installed at any scope on the desktop (`claude plugin list`), the repo's 7.0.2 copy doesn't load and the installed one runs instead; tell the user.
6. Check `~/.claude/settings.json` has no `enabledPlugins` entries. On the laptop, Claude Code's LSP plugin recommendation installed `typescript-lsp@claude-plugins-official` at user level by itself after a `.mjs` edit; it was uninstalled. The switch that stops it, `lspRecommendationDisabled` in `~/.claude.json`, belongs in claude-setup.
7. Ask the user to start `claude` in the main checkout, accept the trust prompt, and check: the SessionStart note (branch line, no warnings); `/plugin` lists the five `@skills-dir` plugins with no errors; `/mcp` lists `whatsapp_biz` and `context7`; `/agents` lists the five agents.

## The domain-agent pattern (for Marshell too)

Checked against Claude Code 2.1.332's binary and docs on 2026-11-28/29:

- Agent frontmatter keys: `name, description, prompt, tools, disallowedTools, model, effort, permissionMode, mcpServers, hooks, maxTurns, autoCompactWindow, skills, initialPrompt, memory, background, omitClaudeMd, isolation` (and `color`).
- An MCP server defined inline in an agent's `mcpServers` connects only while that agent runs; the main session never loads its tools. A string entry shares the session's connection instead.
- `skills:` preloads the full skill text at start, plugin skills by their namespaced name (`superpowers:test-driven-development` worked).
- Agent `hooks` run only while that agent runs. The scope hook is one; settings hooks still apply inside agents.
- Language servers come only from plugins and are session-wide: an agent can't have its own. They start on the first file of their type, so idle ones cost little.
- A skills-dir plugin doesn't load when an installed plugin has the same name ("already taken by an installed plugin … which takes precedence"): rename it in `plugin.json`.
- TypeScript 7's server never pushes diagnostics, and Claude Code only listens for pushed ones: use a bridge like typescript-native-lsp.

## Gotchas met on the way

- A prompt placed after `--allowedTools` in `claude -p` is read as a tool name; pass the prompt on stdin.
- The system git config has `core.autocrlf=true`; vendored bash scripts need `.claude/skills/** -text` in `.gitattributes` or a fresh clone gets CRLF scripts.
- In a fresh worktree, Electron may have no binary after `pnpm install` ("Electron uninstall"): run `node install.js` in `node_modules/.pnpm/electron@*/node_modules/electron`.
- The desktop app's main process needs the `MAIN_VITE_*` build settings; without them DevTools listens but no page opens.
