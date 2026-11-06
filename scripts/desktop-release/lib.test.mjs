import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseArgs, checkArtifacts, isNewer, releaseAssetName } from './lib.mjs';

const exeName = (v) => `GymBro Staff Staging-Setup-${v}.exe`;

function makeDir({ version = '1.2.3', ymlVersion = version, hash, url, path } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'dr-'));
  const bytes = Buffer.from('fake installer ' + version);
  const exe = exeName(version);
  writeFileSync(join(dir, exe), bytes);
  writeFileSync(join(dir, exe + '.blockmap'), 'bm');
  const sha = hash ?? createHash('sha512').update(bytes).digest('base64');
  const asset = releaseAssetName(exe);
  writeFileSync(
    join(dir, 'latest.yml'),
    `version: ${ymlVersion}\nfiles:\n  - url: ${url ?? asset}\n    sha512: ${sha}\n    size: ${bytes.length}\npath: ${path ?? asset}\nsha512: ${sha}\nreleaseDate: '2026-11-06T00:00:00.000Z'\n`,
  );
  return dir;
}

test('requires_a_version', () => {
  assert.throws(() => parseArgs([]), /--version/);
  assert.throws(() => parseArgs(['--version', '1.2']), /X\.Y\.Z/);
  assert.deepEqual(parseArgs(['--version', '1.2.3']), { version: '1.2.3', env: 'staging', dryRun: false, sign: false });
  assert.equal(parseArgs(['--version', '1.2.3', '--dry-run']).dryRun, true);
});

test('only_staging_for_now', () => {
  assert.throws(() => parseArgs(['--version', '1.2.3', '--env', 'production']), /staging/);
  assert.equal(parseArgs(['--version', '1.2.3', '--env', 'staging']).env, 'staging');
});

test('sign_without_azure_is_refused', () => {
  assert.throws(() => parseArgs(['--version', '1.2.3', '--sign'], {}), /signing is not set up yet \(D359\)/);
  const env = { AZURE_TENANT_ID: 't', AZURE_CLIENT_ID: 'c', AZURE_CLIENT_SECRET: 's' };
  assert.equal(parseArgs(['--version', '1.2.3', '--sign'], env).sign, true);
});

test('checkArtifacts_accepts_a_matching_set', () => {
  const dir = makeDir();
  const r = checkArtifacts(dir, '1.2.3');
  assert.equal(r.exe, exeName('1.2.3'));
  assert.equal(r.blockmap, exeName('1.2.3') + '.blockmap');
  assert.equal(r.yml, 'latest.yml');
  assert.equal(r.url, 'GymBro-Staff-Staging-Setup-1.2.3.exe');
});

test('checkArtifacts_rejects_a_wrong_hash', () => {
  assert.throws(() => checkArtifacts(makeDir({ hash: 'AAAA' }), '1.2.3'), /sha512/);
});

test('checkArtifacts_rejects_a_version_mismatch', () => {
  assert.throws(() => checkArtifacts(makeDir({ ymlVersion: '1.2.4' }), '1.2.3'), /version/);
});

test('checkArtifacts_rejects_a_url_that_does_not_match_the_uploaded_asset', () => {
  assert.throws(() => checkArtifacts(makeDir({ url: 'other.exe' }), '1.2.3'), /url/);
  assert.throws(() => checkArtifacts(makeDir({ path: 'other.exe' }), '1.2.3'), /path/);
});

test('checkArtifacts_rejects_a_missing_file', () => {
  const dir = makeDir();
  assert.throws(() => checkArtifacts(dir, '9.9.9'), /9\.9\.9/);
});

test('isNewer_orders_numerically', () => {
  assert.equal(isNewer('0.0.10', 'v0.0.9'), true);
  assert.equal(isNewer('0.0.9', 'v0.0.10'), false);
  assert.equal(isNewer('1.0.0', 'v1.0.0'), false);
  assert.equal(isNewer('0.0.1', null), true);
  assert.equal(isNewer('2.0.0', 'v1.99.99'), true);
});
