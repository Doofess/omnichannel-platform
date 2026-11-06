import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  parseArgs,
  checkArtifacts,
  isNewer,
  releaseAssetName,
  builderArgs,
  binEntry,
  releaseCreateArgs,
  releaseNotes,
  recoveryHint,
} from './lib.mjs';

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
  const base = { AZURE_TENANT_ID: 't', AZURE_CLIENT_ID: 'c', AZURE_CLIENT_SECRET: 's' };
  // A missing sign endpoint, account or profile fails early and names what is missing.
  assert.throws(() => parseArgs(['--version', '1.2.3', '--sign'], base), /AZURE_SIGN_ENDPOINT, AZURE_SIGN_ACCOUNT, AZURE_SIGN_PROFILE/);
  const partial = { ...base, AZURE_SIGN_ENDPOINT: 'e', AZURE_SIGN_ACCOUNT: 'a' };
  assert.throws(() => parseArgs(['--version', '1.2.3', '--sign'], partial), /missing AZURE_SIGN_PROFILE/);
  const env = { ...partial, AZURE_SIGN_PROFILE: 'p' };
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

test('builderArgs_without_sign_has_no_azure_options', () => {
  const a = builderArgs('1.2.3', false, {});
  assert.deepEqual(a, ['--win', 'nsis', '--x64', '--publish', 'never', '-c.extraMetadata.version=1.2.3']);
});

test('builderArgs_with_sign_passes_literal_values_not_cmd_variables', () => {
  const env = { AZURE_SIGN_ENDPOINT: 'https://eus.codesigning.azure.net', AZURE_SIGN_ACCOUNT: 'my acct', AZURE_SIGN_PROFILE: 'prof%1' };
  const a = builderArgs('1.2.3', true, env);
  assert.ok(a.includes('-c.win.azureSignOptions.endpoint=https://eus.codesigning.azure.net'));
  assert.ok(a.includes('-c.win.azureSignOptions.codeSigningAccountName=my acct'));
  assert.ok(a.includes('-c.win.azureSignOptions.certificateProfileName=prof%1'));
  assert.ok(!a.some((x) => /%AZURE_/.test(x)));
});

test('releaseCreateArgs_keeps_awkward_branch_and_paths_as_single_unquoted_arguments', () => {
  const notes = releaseNotes('abc123', 'fix/50% "quoted" & branch');
  assert.equal(notes, 'Code commit abc123 on branch fix/50% "quoted" & branch');
  const files = ['C:/Users/a b/upload/x y.exe', 'C:/Users/a b/upload/latest.yml'];
  const a = releaseCreateArgs({ repo: 'o/r', version: '1.2.3', files, notes });
  assert.deepEqual(a, ['release', 'create', 'v1.2.3', ...files, '--repo', 'o/r', '--title', 'GymBro Staff Staging 1.2.3', '--notes', notes]);
  assert.ok(a.every((x) => !/^".*"$/.test(x)), 'no argument is wrapped in quotes');
});

test('binEntry_reads_the_bin_field_of_a_package_dir', () => {
  const dir = mkdtempSync(join(tmpdir(), 'bin-'));
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ bin: { tool: 'bin/tool.js' } }));
  assert.equal(binEntry(dir, 'tool'), join(dir, 'bin/tool.js'));
  assert.throws(() => binEntry(dir, 'other'), /no bin other/);
  const dir2 = mkdtempSync(join(tmpdir(), 'bin-'));
  writeFileSync(join(dir2, 'package.json'), JSON.stringify({ bin: 'cli.js' }));
  assert.equal(binEntry(dir2, 'x'), join(dir2, 'cli.js'));
});

test('recoveryHint_names_the_pushed_tag_and_both_ways_out', () => {
  const h = recoveryHint({ repo: 'o/r', version: '1.2.3', uploadDir: '/up' });
  assert.ok(h.includes('desktop-v1.2.3 is already pushed'));
  assert.ok(h.includes('gh release create v1.2.3'));
  assert.ok(h.includes('git push origin :refs/tags/desktop-v1.2.3 && git tag -d desktop-v1.2.3'));
});
