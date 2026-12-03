// Tests for where the Android toolchain helper (scripts/android/sdk.mjs) finds a Java 17: the one lookup the installer,
// the gate and the session-start warning share. The version probe stands in for running each `java -version`.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { JDK, java17 } from './sdk.mjs';

const made = [];
after(() => {
  for (const d of made) fs.rmSync(d, { recursive: true, force: true });
});

function tmp() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-test-'));
  made.push(d);
  return d;
}

/** A LOCALAPPDATA holding setup:android's JDK when `installed` is true. */
function localAppData(installed) {
  const lad = tmp();
  if (installed) {
    const bin = path.join(lad, 'omni', 'jdk', JDK.release, 'bin');
    fs.mkdirSync(bin, { recursive: true });
    fs.writeFileSync(path.join(bin, 'java.exe'), '');
  }
  return lad;
}

const JH = path.join('C:', 'jdks', 'temurin-17');
/** A version probe: JAVA_HOME's java answers `home`, PATH's java answers `onPath` (null: no java there). */
const probe = ({ home = null, onPath = null }) => (java) => (java === 'java' ? onPath : java === path.join(JH, 'bin', 'java') ? home : null);

test('a Java 17 in JAVA_HOME is the one used, before PATH and the installed JDK', () => {
  const env = { JAVA_HOME: JH, LOCALAPPDATA: localAppData(true) };
  assert.deepEqual(java17(env, probe({ home: '17', onPath: '17' })), { from: 'JAVA_HOME', home: JH });
});

test('PATH\'s Java 17 is used when JAVA_HOME is not a 17', () => {
  const env = { JAVA_HOME: JH, LOCALAPPDATA: localAppData(true) };
  assert.deepEqual(java17(env, probe({ home: '21', onPath: '17' })), { from: 'PATH', home: null });
});

test('setup:android\'s JDK is used when neither JAVA_HOME nor PATH has a Java 17', () => {
  const lad = localAppData(true);
  assert.deepEqual(java17({ LOCALAPPDATA: lad }, probe({ onPath: '21' })), {
    from: 'installed',
    home: path.join(lad, 'omni', 'jdk', JDK.release),
  });
});

test('there is no Java 17 when none of the three has one', () => {
  assert.equal(java17({ JAVA_HOME: JH, LOCALAPPDATA: localAppData(false) }, probe({ home: '11' })), null);
});
