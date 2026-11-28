# Chrome DevTools MCP against the desktop app: first live check (2026-11-29)

Plan: `docs/superpowers/plans/2026-11-28-claude-code-setup.md`, Task 10. Goal: prove that the `desktop` agent's own Chrome DevTools MCP server (defined inline in `.claude/agents/desktop.md`, so no other session loads it) attaches to the Electron staff app and can drive a live check.

## Setup

- Branch `claude-tooling`, worktree `.claude/worktrees/claude-tooling`, Windows 11, Claude Code 2.1.332, chrome-devtools-mcp 1.14.0, electron-vite 6.0.0, Electron 45.1.0 (Chrome/156.0.8078.49).
- Started from `apps/desktop` with `npx electron-vite dev --remoteDebuggingPort 9223`, by PID, with synthetic `MAIN_VITE_*` values (local API and Supabase addresses, a made-up publishable key and branch UUID, app id `il.gymbro.staff.dev`). The local stack was down, so the app showed its sign-in screen.
- A headless `claude -p` session in the worktree dispatched the `desktop` agent, which ran the steps below. The app was stopped by PID afterwards; ports 9223 and 5173 closed.

## Findings

| Step | Tool | Result |
|---|---|---|
| Pages | `list_pages` | One page, pageId 1, "GymBro" at `http://localhost:5173/` |
| State | `evaluate_script` | title "GymBro", `lang="en"`, `dir="ltr"`, 1 button |
| Tree | `take_snapshot` | Sign In heading, help text, "Phone number" textbox (named by its label), "Send code by WhatsApp" button, Terms and Privacy links |
| Keyboard | `press_key` Tab, `evaluate_script` | Focus on the phone `input type="tel"` |
| Forced colours | `emulate` | `matchMedia('(forced-colors: active)')` true while emulated; reset with `"auto"` |
| Look | `take_screenshot` | Saved in the scratch folder; the dark sign-in card renders |
| Console | `list_console_messages` | No messages |

- No tool failed. The agent's tool list had the full chrome-devtools set (memory debugging included) without `new_page`, `close_page` and `select_page`.
- **Gotchas found:**
  - The main process stops at start without the `MAIN_VITE_*` settings ("Missing build-time setting MAIN_VITE_API_URL"); with none, DevTools listens but there is no page.
  - In a fresh worktree, `pnpm install` left Electron without its binary ("Electron uninstall"); `node install.js` in the electron package folder fixed it (from the download cache).
- **Observed, not judged:** before sign-in the page is English and LTR (`lang="en"`). Whether the pre-sign-in screen should follow the device language or default to Hebrew is a product question, not part of this check.
