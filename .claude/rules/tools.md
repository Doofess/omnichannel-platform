# Tools this project switches on

This project's plugins are switched on in `.claude/settings.json`; the user level holds only the workflow core. Use each one where it applies, and tell workers the same.

- **frontend-design**: load its skill before any styling or layout change in `apps/desktop` (React DOM, CSS) or `apps/android` (Compose). It decides the look, within D143/D144 (white, black and yellow; yellow is never text on white) and, on Android, D534 (today's Android flagship apps, not iOS patterns).
- **context7**: before relying on a library API that may be newer than mid-2026 or whose signature you are not sure of (Jetpack Compose, Robolectric, OkHttp, Hono, Drizzle, Zod, electron-vite, Vitest, the Supabase CLI), query its docs (`resolve-library-id`, then `query-docs`) instead of guessing. Verify against the installed version in the lockfile or Gradle catalog.
- **LSP**: `.kt` (kotlin-lsp), `.ts`/`.tsx`/`.mjs` (ts-native-lsp, the repo's TypeScript 7) and `.sql` (pg-lsp, against the local stack). Prefer goToDefinition, findReferences, hover and workspaceSymbol to grep for code navigation. Read the diagnostics reported after an edit. Avoid documentSymbol on very large files such as `packages/api-contract/src/openapi/manifest.ts`.
- **security-guidance**: a passive hook on edits. When it warns, deal with the warning (injection, unsafe eval, secrets, unsafe deserialization) or say in the reply why it does not apply; never silently dismiss it.
- **WhatsApp Business Tools MCP** (`whatsapp_biz` in `.mcp.json`, Meta's hosted server, in beta since September 2026): reads and manages the WhatsApp Business account behind the sign-in codes, such as message templates and their review status, phone numbers, webhooks and business verification. On first use, approve the server when Claude Code asks, then run `/mcp`, pick `whatsapp_biz` and sign in with the owner's Meta developer account (OAuth). Reading is free to use. Anything that changes the Meta account (creating or editing a template, registering a phone number, configuring webhooks, a verification step) or sends a message needs the user's explicit go-ahead first (`environment.md`). It does not speed up Meta's business verification.

Not switched on, by usage (2026-11-04). The user level (claude-setup) enables only superpowers and remember, so a plugin missing from `.claude/settings.json` is off here:
- the Playwright MCP: the desktop end-to-end tests use `@playwright/test` (`apps/desktop/e2e`), and the API host has no UI;
- dbhub: read the local database with `psql` or the pg-lsp hover;
- chrome-devtools, hookify, mattpocock-skills.

GitHub goes through the `gh` CLI only (user, 2026-11-24): issues, pull requests, reviews, checks and API calls (`gh api`). The official GitHub plugin and its MCP server (`github@claude-plugins-official`) stay off: `.claude/settings.json` sets it to `false` by name, and no GitHub server goes into `.mcp.json`. If GitHub MCP tools ever appear in a session, do not use them; say so and use `gh`.

Switch a plugin on here only when this project will use it.
