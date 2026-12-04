# Vendor note: kotlin-lsp

Upstream: `anthropics/claude-plugins-official`, `plugins/kotlin-lsp/.claude-plugin/plugin.json` (Apache-2.0).
Upstream commit: `0fbfda5a91f4adc311daca25acc99132f40f0b6e (2026-11-25)`

## What changed and why

`.claude-plugin/plugin.json` is the upstream manifest with five edits:

- `name` is `omni-kotlin-lsp`, so it loads as `omni-kotlin-lsp@skills-dir`: a skills-dir plugin doesn't load when an installed plugin has its name, and PCs that used this repo before 2026-11-28 still have `kotlin-lsp@claude-plugins-official` installed at project scope.
- `command` is `node` and `args` is `["${CLAUDE_PLUGIN_ROOT}/launch.mjs", "--stdio"]`, where upstream runs a `kotlin-lsp` command from PATH. That command came from a per-PC shim; the launcher starts the install this repo pins, and exits at once with a message naming `npx -y pnpm@12.4.1 setup:kotlin-lsp` when it is missing.
- `version` is this repo's own, from `1.1.0` (upstream `1.0.0`), raised with each server bump below.
- `author` names this repo (upstream: Anthropic support), since the launcher and installer are maintained here.
- `description` says it starts the repo-pinned 271.3588.0 install.

`kotlin-lsp.mjs`, `launch.mjs` and `install.mjs` are this repo's own code (not upstream): the pinned version and download URLs, the launcher (which leaves `omni-expired.txt` in the install folder when the server reports that its build has expired, and the SessionStart note warns while it is there), and `npx -y pnpm@12.4.1 setup:kotlin-lsp`, which installs into `%LOCALAPPDATA%\omni\kotlin-lsp\<version>` only when the download matches the SHA-256 pinned in `KOTLIN_LSP_SHA256` (and the published one).

## Bumping the Kotlin server version

1. Grep the repo for the old version and change every live mention; history docs under `docs/` stay as written. The code reads only `KOTLIN_LSP_VERSION` in `kotlin-lsp.mjs`.
2. Record the new hashes: set each architecture's entry in `KOTLIN_LSP_SHA256` beside it from JetBrains' published `<zip>.sha256` at the new version, and check one by hashing the downloaded zip. The installer refuses any other archive.
3. Run `npx -y pnpm@12.4.1 setup:kotlin-lsp` (installs the new folder beside the old one; delete old folders by hand) and `node --test .claude/hooks/test/kotlin-lsp.test.mjs`.
4. Bump `version` in `plugin.json` so Claude Code reloads the plugin.

## Taking a newer upstream manifest

Diff upstream's `plugin.json` against this one, keep the five edits above, and write the new upstream commit at the top of this file.
