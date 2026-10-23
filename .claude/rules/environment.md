# Environment (Windows 11 machine)

- Use Git Bash or PowerShell. pnpm runs as `npx -y pnpm@12.4.1` (there is no corepack on Node 26).
- Never kill processes by image name (`taskkill /IM`, `Stop-Process -Name`, `pkill`). Find the PID and stop only that process.
- If local Supabase on 127.0.0.1:54322 times out, check for a stale `wslrelay` PID holding the port and stop only that PID.
- Secrets live in 1Password, in the Projects vault (D199). Read them only through `op run --env-file` / `op://` references. Never print values, and never read `.env` files (a hook blocks it).
- Never send live WhatsApp, SMS or Meta messages without the user's explicit go-ahead. Cloud provisioning and purchases are the user's to do. Use synthetic data only.
- `main` is protected: changes go through a PR with CI `check`, merged with `gh pr merge --auto --merge`.
