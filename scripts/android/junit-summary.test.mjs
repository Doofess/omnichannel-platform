// Tests for the Android gate's test summary (scripts/android/junit-summary.mjs), through its command line only,
// against JUnit XML fixtures shaped like Gradle's testDebugUnitTest output.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CLI = path.join(HERE, 'junit-summary.mjs');
const made = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function results(files) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'test-results-'));
  made.push(d);
  for (const [name, xml] of Object.entries(files)) fs.writeFileSync(path.join(d, name), xml);
  return d;
}

const run = (dir) => spawnSync(process.execPath, [CLI, dir], { encoding: 'utf8' });

const passing = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="dev.omni.pilot.a.ATest" tests="2" skipped="0" failures="0" errors="0" timestamp="2026-12-01T14:00:00">
  <testcase name="one" classname="dev.omni.pilot.a.ATest" time="0.1"/>
  <testcase name="two" classname="dev.omni.pilot.a.ATest" time="0.1"/>
</testsuite>
`;

const failing = `<?xml version="1.0" encoding="UTF-8"?>
<testsuite name="dev.omni.pilot.b.BTest" tests="3" skipped="0" failures="1" errors="0" timestamp="2026-12-01T14:00:00">
  <testcase name="keeps the hour" classname="dev.omni.pilot.b.BTest" time="0.1">
    <failure message="org.junit.ComparisonFailure: expected:&lt;[09]:00&gt; but was:&lt;[07]:00&gt;&#10;second line" type="org.junit.ComparisonFailure">org.junit.ComparisonFailure: expected
	at dev.omni.pilot.b.BTest.keeps(BTest.kt:12)
</failure>
  </testcase>
  <testcase name="two" classname="dev.omni.pilot.b.BTest" time="0.1"/>
  <testcase name="three" classname="dev.omni.pilot.b.BTest" time="0.1"/>
</testsuite>
`;

test('names each failing test with the first line of its message', () => {
  const r = run(results({ 'TEST-a.xml': passing, 'TEST-b.xml': failing }));
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.equal(lines[0], 'android: 4 tests passed, 1 failed');
  assert.equal(
    lines[1],
    '  FAILED dev.omni.pilot.b.BTest > keeps the hour: org.junit.ComparisonFailure: expected:<[09]:00> but was:<[07]:00>',
  );
  assert.equal(lines.length, 2);
});

test('counts a skipped test apart from the passed ones', () => {
  const skipped = passing.replace(
    '<testcase name="two" classname="dev.omni.pilot.a.ATest" time="0.1"/>',
    '<testcase name="two" classname="dev.omni.pilot.a.ATest" time="0.0">\n    <skipped/>\n  </testcase>',
  );
  const r = run(results({ 'TEST-a.xml': skipped }));
  assert.equal(r.stdout.trim(), 'android: 1 tests passed, 0 failed, 1 skipped');
});
