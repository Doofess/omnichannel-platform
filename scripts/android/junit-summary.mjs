#!/usr/bin/env node
// The Android gate's test summary: `node scripts/android/junit-summary.mjs <dir>` reads Gradle's JUnit XML in <dir>
// and prints the passed and failed counts, then each failing test with the first line of its message.
// The gate runs Gradle with -q, which keeps failing test names out of its log (#260): this puts them in CI's job log.
// It only reports; Gradle's exit status decides whether the gate fails. Node built-ins only.
import fs from 'node:fs';
import path from 'node:path';

const SHOWN = 30; // enough to read a failure pattern, few enough to keep the log small

const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

const attr = (tag, name) => {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? decode(m[1]) : '';
};

const dir = process.argv[2];
let files = [];
try {
  files = fs.readdirSync(dir).filter((f) => f.endsWith('.xml'));
} catch {}
if (files.length === 0) {
  console.log('android: no test results');
  process.exit(0);
}

let passed = 0;
let skipped = 0;
const failures = [];
for (const f of files) {
  const xml = fs.readFileSync(path.join(dir, f), 'utf8');
  for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const body = m[3] ?? '';
    const bad = body.match(/<(failure|error)\b[^>]*>/);
    if (bad) {
      const first = attr(bad[0], 'message').split('\n')[0].trim();
      failures.push(`  FAILED ${attr(m[1], 'classname')} > ${attr(m[1], 'name')}: ${first}`);
    } else if (/<skipped\b/.test(body)) skipped++;
    else passed++;
  }
}
console.log(`android: ${passed} tests passed, ${failures.length} failed${skipped ? `, ${skipped} skipped` : ''}`);
for (const line of failures.slice(0, SHOWN)) console.log(line);
if (failures.length > SHOWN) console.log(`  ... and ${failures.length - SHOWN} more (the uploaded test report has them all)`);
