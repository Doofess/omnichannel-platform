# Environment (Windows 11 machine)

- Use Git Bash or PowerShell. pnpm runs as `npx -y pnpm@12.4.1` (there is no corepack on Node 26).
- Never kill processes by image name (`taskkill /IM`, `Stop-Process -Name`, `pkill`). Find the PID and stop only that process.
- If local Supabase on 127.0.0.1:54322 times out, check for a stale `wslrelay` PID holding the port and stop only that PID.
- Secrets live in 1Password, in the Projects vault (D199). Read them only through `op run --env-file` / `op://` references. Never print values, and never read `.env` files (a hook blocks it).
- Never send live WhatsApp, SMS or Meta messages without the user's explicit go-ahead. Cloud provisioning and purchases are the user's to do. Use synthetic data only.
- `main` is protected: changes go through a PR with CI `check`, merged with `gh pr merge --auto --merge`.
- Code intelligence: the LSP tool uses `kotlin-lsp` (claude-setup installs the server) for Kotlin, and the project plugin `ts-native-lsp@omni-local` (`.claude/marketplace/`) for TypeScript. That plugin runs the repo's own TypeScript 7 server, `node node_modules/typescript/lib/tsc.js --lsp --stdio`, so it needs `pnpm install` first. The user-level `typescript-lsp` plugin is off in this project, because TypeScript 7 ships no `tsserver.js` for `typescript-language-server`. On a new PC, the first session registers the local marketplace and the server works from the next session or after `/reload-plugins`.
