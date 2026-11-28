# Vendored: security-guidance

- Upstream: https://github.com/anthropics/claude-plugins-official, `plugins/security-guidance/`
- Commit: `0fbfda5a91f4adc311daca25acc99132f40f0b6e` (2026-11-25), plugin version 2.0.21
- Licence: Apache-2.0 (`LICENSE`)
- Vendored: 2026-11-28, for omnichannel-platform only. It loads as `omni-security-guidance@skills-dir`, and `.claude/settings.json` turns it on. Until 2026-11-28 this repo enabled 2.0.19 from the marketplace.

## Files

Every file of `plugins/security-guidance/` at that commit (99 files: `.claude-plugin/plugin.json`, `LICENSE`, `README.md`, `hooks/`, `tests/`), unchanged except one line: `plugin.json`'s `name` is `omni-security-guidance`. A skills-dir plugin doesn't load when an installed plugin has its name ("already taken by an installed plugin … which takes precedence"), and PCs that used this repo before 2026-11-28 still have `security-guidance@claude-plugins-official` installed at project scope. No hook code uses the name. `hooks/security_reminder_hook.py` and `hooks/sg-python.sh` keep their upstream 100755 bit.

## What it does here

- **SessionStart** (`hooks/ensure_agent_sdk.py`): makes sure the Claude Agent SDK is importable. If it isn't, it creates a venv at `~/.claude/security/agent-sdk-venv` and pip-installs the SDK there (network: PyPI). That folder and the plugin's logs and state (`~/.claude/security/`) are outside the repo; they already existed on this PC from 2.0.19.
- **Pattern warnings** (PostToolUse on Edit/Write/MultiEdit/NotebookEdit, and UserPromptSubmit): regex rules, no network.
- **Commit/push review** (PostToolUse on `git … commit`/`push`, asynchronous): an agentic reviewer through Claude Code on the user's sign-in, on the newest Opus (it asks `GET /v1/models` once a day), at most 20 a session-hour.
- **Diff review after each turn** (Stop): off here. `.claude/settings.json` sets `ENABLE_STOP_REVIEW=0`, because domain agents share a worktree and the README advises it for that case (user, 2026-11-28).

Switches (environment variables, from the README): `SECURITY_GUIDANCE_DISABLE=1` turns the whole plugin off; `ENABLE_CODE_SECURITY_REVIEW=0` turns off every model review.

## Refresh

1. Shallow-clone `anthropics/claude-plugins-official` into a fresh, empty scratch folder and note its HEAD.
2. Delete this folder's contents except `VENDOR.md`, then `git -C <clone> -c core.autocrlf=false -c core.eol=lf archive HEAD:plugins/security-guidance | tar -x -C .claude/skills/security-guidance`.
3. Re-read `hooks/hooks.json` and the README's configuration table for new hooks, installs or network calls, and update "What it does here".
4. Review the diff, keep the 100755 bits upstream has, and commit with the new commit hash in this file.
