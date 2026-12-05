# Vendored: security-guidance

- Upstream: https://github.com/anthropics/claude-plugins-official, `plugins/security-guidance/`
- Commit: `0fbfda5a91f4adc311daca25acc99132f40f0b6e` (2026-11-25), plugin version 2.0.21
- Licence: Apache-2.0 (`LICENSE`)
- Vendored: 2026-11-28, for omnichannel-platform only. It loads as `omni-security-guidance@skills-dir`, and `.claude/settings.json` turns it on. Until 2026-11-28 this repo enabled 2.0.19 from the marketplace.

## Files

Every file of `plugins/security-guidance/` at that commit (99 files: `.claude-plugin/plugin.json`, `LICENSE`, `README.md`, `hooks/`, `tests/`), unchanged except `plugin.json`'s `name`, which is `omni-security-guidance`, and the local patches below, which add `tests/test_prompt_skips_snapshot_review_off.py` (100 files besides `VENDOR.md`). A skills-dir plugin doesn't load when an installed plugin has its name ("already taken by an installed plugin … which takes precedence"), and PCs that used this repo before 2026-11-28 still have `security-guidance@claude-plugins-official` installed at project scope. No hook code uses the name. `hooks/security_reminder_hook.py` and `hooks/sg-python.sh` keep their upstream 100755 bit.

## What it does here

- **SessionStart** (`hooks/ensure_agent_sdk.py`): makes sure the Claude Agent SDK is importable. If it isn't, it creates a venv at `~/.claude/security/agent-sdk-venv` and pip-installs the SDK there (network: PyPI). That folder and the plugin's logs and state (`~/.claude/security/`) are outside the repo; they already existed on this PC from 2.0.19.
- **Pattern warnings** (PostToolUse on Edit/Write/MultiEdit/NotebookEdit, and UserPromptSubmit): regex rules, no network.
- **Commit/push review** (PostToolUse on `git … commit`/`push`, asynchronous): an agentic reviewer through Claude Code on the user's sign-in, on the newest Opus (it asks `GET /v1/models` once a day), at most 20 a session-hour.
- **Diff review after each turn** (Stop): off here. `.claude/settings.json` sets `ENABLE_STOP_REVIEW=0`, because domain agents share a worktree and the README advises it for that case (user, 2026-11-28).

## Local patches

- **No prompt-time snapshot while the Stop review is off** (#314, owner, 2026-12-05). `hooks/security_reminder_hook.py`, `handle_user_prompt_submit`: when `ENABLE_STOP_REVIEW=0` or `ENABLE_CODE_SECURITY_REVIEW=0`, the prompt hook stores HEAD (`git rev-parse HEAD`) as the turn baseline instead of calling `capture_git_baseline` (`hooks/diffstate.py`), whose `add -u` on an index copy walks the work tree. Why: that snapshot took 5 to 22 s while spec worktrees were being created or removed, and past the hook's 30 s timeout at worst, while its main reader, the Stop review, is off here. The Write pattern filter (Write only, not Edit) still compares with the baseline, now HEAD rather than the work tree at the prompt: a risky pattern already committed is not warned again, one added only in uncommitted edits before the prompt now is, and one in HEAD but removed in those edits is no longer warned when a full-file Write puts it back; the owner accepted that gap (2026-12-05, #314, PR #315 review). Known limit: if the Stop review is switched on mid-session right after an interrupted review-off turn, the prompt keeps that turn's baseline, now bare HEAD rather than a snapshot of the dirty tree, so the next Stop review also covers tracked files changed before that turn; it widens the review, never narrows it. Tests: `tests/test_prompt_skips_snapshot_review_off.py` (new); `tests/test_slow_prompt_metrics.py`'s `test_slow_prompt_with_stop_review_off_takes_no_snapshot` (was `..._lists_nothing`) and a docstring in `tests/test_prompt_untracked_snapshot.py` changed with it. Upstream 2.0.23 still takes the snapshot with the review off.

Switches (environment variables, from the README): `SECURITY_GUIDANCE_DISABLE=1` turns the whole plugin off; `ENABLE_CODE_SECURITY_REVIEW=0` turns off every model review.

## Refresh

1. Shallow-clone `anthropics/claude-plugins-official` into a fresh, empty scratch folder and note its HEAD.
2. Delete this folder's contents except `VENDOR.md`, then `git -C <clone> -c core.autocrlf=false -c core.eol=lf archive HEAD:plugins/security-guidance | tar -x -C .claude/skills/security-guidance`.
3. Re-read `hooks/hooks.json` and the README's configuration table for new hooks, installs or network calls, and update "What it does here".
4. Re-apply the `plugin.json` name and each local patch above, unless upstream now does the same, and run its tests.
5. Review the diff, keep the 100755 bits upstream has, and commit with the new commit hash in this file.
