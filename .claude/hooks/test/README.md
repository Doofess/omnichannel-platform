# Hook tests

`npx -y pnpm@12.4.1 test:hooks` runs them all (the folders are in `package.json`); `node --test <file>` runs one. `_helpers.mjs` holds the temp repos and `run`, which pipes a PreToolUse payload into a hook's process.

## Probe strings live in files

A probe string is a command a guard should judge, such as a gh write or a forced push. It lives in a file, never on a shell line: typed there, the shell runs it whenever the guard lets it through, and on 2026-12-04 a builder's probe ran a real `gh pr close 5` (sim 0028, #299). Two routes:

- a test file that calls the guard's exported check (`ghWrite` in `gh-reads.mjs`) or sends the payload with `run`;
- a payload file piped to the hook on stdin: `node .claude/hooks/<guard>.mjs [<agent name>] < <payload file>`, the payload file written with the Write tool in your scratch folder.

The shell line then names only the files, never the probe.
