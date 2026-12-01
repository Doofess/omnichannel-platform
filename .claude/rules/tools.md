# Tools this project switches on

Everything below except mattpocock-skills is vendored in `.claude/skills/` (each with a `VENDOR.md`) or listed in `.mcp.json`, and `.claude/settings.json` turns it on for this repo only; since claude-setup's clean slate (2026-11-28) the user level adds no plugins, agents, hooks or MCP servers. The domain agents carry the subset their area needs (`CLAUDE.md`, Agents); tell any other subagent what applies.

- **frontend-design** (a project skill): load it before any styling or layout change in `apps/desktop` (React DOM, CSS) or `apps/android` (Compose); the android and desktop agents preload it. It decides the look, within D143/D144 (white, black and yellow; yellow is never text on white) and, on Android, D534 (today's Android flagship apps, not iOS patterns).
- **Context7** (`context7` in `.mcp.json`, remote, no key; about 1,000 calls a month on the free plan): before relying on a library API that may be newer than mid-2026 or whose signature you are not sure of (Jetpack Compose, Robolectric, OkHttp, Hono, Drizzle, Zod, electron-vite, Vitest, the Supabase CLI), query its docs (`resolve-library-id`, then `query-docs`) instead of guessing. A query names the library and the topic, never project details, paths, schema or code. Verify against the installed version in the lockfile or Gradle catalog.
- **LSP**:
  - `.kt`/`.kts`: `omni-kotlin-lsp`, the repo-pinned JetBrains kotlin-lsp 271.2085.0 that `npx -y pnpm@12.4.1 setup:kotlin-lsp` installs once per PC into `%LOCALAPPDATA%\omni\kotlin-lsp\`;
  - `.ts`/`.tsx`/`.mts`/`.cts`/`.js`/`.mjs`: `typescript-native-lsp` 2.2.0, the repo's own TypeScript 7 server (needs `pnpm install`) with a bridge that pushes each edited file's diagnostics (TypeScript 7 doesn't push them; the repo's earlier ts-native-lsp showed none);
  - `.sql`: `omni-pg-lsp` (folder `pg-lsp`), the pinned `@postgres-language-server/cli`, live against the local stack when it runs.

  Prefer goToDefinition, findReferences, hover and workspaceSymbol to grep for code navigation. Read the diagnostics reported after an edit. Avoid documentSymbol on very large files such as `packages/api-contract/src/openapi/manifest.ts`.
- **omni-security-guidance** (security-guidance 2.0.21): pattern warnings on edits, and a background review after `git commit` and `git push`. The review after every turn is off (`ENABLE_STOP_REVIEW=0`, user, 2026-11-28). When it warns, deal with the warning (injection, unsafe eval, secrets, unsafe deserialization) or say in the reply why it does not apply; never silently dismiss it.
- **Superpowers** 7.0.2: the workflow skills (writing-plans, executing-plans, subagent-driven-development, test-driven-development, systematic-debugging, verification-before-completion, using-git-worktrees).
- **agy-ask**: Antigravity headless in read-only plan mode for wide searches, long reads, web research and the occasional second opinion; never for edits or decisions.
- **mattpocock-skills** (`mattpocock-skills@claude-plugins-official`, on at project scope in `.claude/settings.json`, 2026-12-01): Matt Pocock's skills. Each clone installs it once with claude-setup's `install.ps1 -Project <clone>`. His phase skills (to-spec, to-tickets, implement-spec, grill-with-docs and the like) are the user's to type; the model does not start them. Inside his skills `code-review` means `/mattpocock-skills:code-review`; merging keeps Claude Code's built-in `/code-review high` through the pre-merge-review skill.
- **Chrome DevTools MCP**: only inside the `desktop` agent, for live checks of the staff app; no other session loads its tools.
- **WhatsApp Business Tools MCP** (`whatsapp_biz` in `.mcp.json`, Meta's hosted server, in beta since September 2026): reads and manages the WhatsApp Business account behind the sign-in codes, such as message templates and their review status, phone numbers, webhooks and business verification. On first use, approve the server when Claude Code asks, then run `/mcp`, pick `whatsapp_biz` and sign in with the owner's Meta developer account (OAuth). Reading is free to use. Anything that changes the Meta account (creating or editing a template, registering a phone number, configuring webhooks, a verification step) or sends a message needs the user's explicit go-ahead first (`environment.md`). It does not speed up Meta's business verification.

Switched off here: the synced claude.ai plugins (design, engineering, humanizer) and skills, the claude.ai connectors, and the bundled skills claude-api, claude-approvals, dataviz, plugin-authoring and run. The plugins this repo used before 2026-11-28 (kotlin-lsp, security-guidance, frontend-design and context7 from the official marketplace; pg-lsp and ts-native-lsp from the removed `omni-local` one) are set to `false` by name, since a PC may still have them installed; the vendored copies that share a name are renamed `omni-*` so an installed copy cannot shadow them.

Not switched on, by usage (2026-11-04):
- the Playwright MCP: the desktop end-to-end tests use `@playwright/test` (`apps/desktop/e2e`), and the API host has no UI;
- dbhub: read the local database with `psql` or the pg-lsp hover;
- hookify.

GitHub goes through the `gh` CLI only (user, 2026-11-24): issues, pull requests, reviews, checks and API calls (`gh api`). The official GitHub plugin and its MCP server (`github@claude-plugins-official`) stay off: `.claude/settings.json` sets it to `false` by name, and no GitHub server goes into `.mcp.json`. If GitHub MCP tools ever appear in a session, do not use them; say so and use `gh`.

Switch a tool on here only when this project will use it: vendor it with a `VENDOR.md`, or add it to `.mcp.json`.
