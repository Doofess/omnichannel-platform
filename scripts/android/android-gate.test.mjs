// scripts/android-gate.sh prints the test counts from Gradle's JUnit XML. When Gradle fails before the tests run (a
// compile error), it must not print an earlier run's counts beside "tests FAILED" (review of #240, finding 7). The gate
// runs from a copy whose gradlew, java and npx are stand-ins, so no real build, SDK or slot is touched.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const made = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

// Git Bash by its own path on Windows, where a bare `bash` from a PowerShell parent can be WSL's.
function gitBash() {
  if (process.platform !== 'win32') return 'bash';
  const r = spawnSync('git', ['--exec-path'], { encoding: 'utf8', windowsHide: true });
  if (r.status !== 0) return null;
  const bash = path.resolve(r.stdout.trim(), '..', '..', '..', 'bin', 'bash.exe');
  return fs.existsSync(bash) ? bash : null;
}
const BASH = gitBash();

const STALE = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="dev.omni.pilot.a.ATest" tests="2" skipped="0" failures="0" errors="0" timestamp="2026-12-01T14:00:00">
  <testcase name="one" classname="dev.omni.pilot.a.ATest" time="0.1"/>
  <testcase name="two" classname="dev.omni.pilot.a.ATest" time="0.1"/>
</testsuite>
`;

function write(file, text, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, mode ? { mode } : undefined);
}

/** A copy of the gate in a tree whose Gradle fails at compile time, with an earlier run's results still on disk. */
function gateTree() {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'android-gate-')));
  made.push(dir);
  fs.mkdirSync(path.join(dir, 'scripts', 'android'), { recursive: true });
  fs.copyFileSync(path.join(REPO, 'scripts', 'android-gate.sh'), path.join(dir, 'scripts', 'android-gate.sh'));
  fs.copyFileSync(path.join(REPO, 'scripts', 'android', 'junit-summary.mjs'), path.join(dir, 'scripts', 'android', 'junit-summary.mjs'));
  write(path.join(dir, 'scripts', 'android', 'sdk.mjs'), 'process.exit(1);\n'); // no Java 17 lookup: PATH's stand-in
  write(path.join(dir, 'apps', 'android', 'gradlew'), '#!/bin/sh\necho "e: stand-in compile error"\nexit 1\n', 0o755);
  write(path.join(dir, 'apps', 'android', 'local.properties'), 'sdk.dir=unused\n');
  write(path.join(dir, 'apps', 'android', 'app', 'build', 'test-results', 'testDebugUnitTest', 'TEST-stale.xml'), STALE);
  const bin = path.join(dir, 'bin');
  write(path.join(bin, 'java'), `#!/bin/sh\necho 'openjdk version "17.0.9" 2023-10-17' >&2\n`, 0o755);
  write(path.join(bin, 'npx'), '#!/bin/sh\nexit 1\n', 0o755);
  // The gate wants gradlew tracked as 100755. Git Bash puts its own git first on PATH, so a real index, not a stand-in.
  for (const args of [['init', '-q'], ['add', 'apps/android/gradlew'], ['update-index', '--chmod=+x', 'apps/android/gradlew']]) {
    const g = spawnSync('git', args, { cwd: dir, encoding: 'utf8', windowsHide: true });
    assert.equal(g.status, 0, `git ${args.join(' ')}: ${g.stderr}`);
  }
  return dir;
}

function runGate(dir) {
  const env = { ...process.env, GATE_LOG_DIR: path.join(dir, 'logs'), ANDROID_HOME: dir, OMNI_LOCK_HELD: 'android' };
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  env[key] = `${path.join(dir, 'bin')}${path.delimiter}${env[key]}`;
  env.OMNI_SUPABASE_PUBLISHABLE_KEY = 'stand-in';
  delete env.USERPROFILE; // or the gate makes ~/.m2/repository in the real profile
  delete env.JAVA_HOME;
  delete env.JAVA_TOOL_OPTIONS;
  return spawnSync(BASH, ['scripts/android-gate.sh'], { cwd: dir, env, encoding: 'utf8', timeout: 60_000, windowsHide: true });
}

test("a build that fails before its tests run prints no earlier run's counts", { skip: !BASH && 'no Git Bash' }, () => {
  const dir = gateTree();
  const r = runGate(dir);
  const out = `${r.stdout}${r.stderr}`;
  assert.match(out, /android: tests FAILED/, out);
  assert.doesNotMatch(out, /tests passed/, 'printed counts from an earlier run');
  assert.match(out, /android: no test results/, out);
  assert.equal(r.status, 1, out);
});
