#!/usr/bin/env node
// Builds the staging Windows installer and publishes it (docs/pilot/DESKTOP_RELEASE.md).
// Usage: node scripts/desktop-release.mjs --version X.Y.Z [--dry-run] [--sign]
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkArtifacts, releaseAssetName, isNewer, parseArgs } from './desktop-release/lib.mjs';

const REPO = 'Doofess/gymbro-desktop-releases';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const desktop = join(root, 'apps', 'desktop');
const releaseDir = join(desktop, 'release');

function run(cmd, args, cwd = root, inherit = false) {
  const r = spawnSync(cmd, args, { cwd, shell: true, encoding: 'utf8', stdio: inherit ? 'inherit' : 'pipe' });
  return { code: r.status ?? 1, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}
function fail(msg) {
  console.error(`desktop-release: ${msg}`);
  process.exit(1);
}
const kb = (f) => `${(statSync(f).size / 1024).toFixed(0)} KB`;

let opts;
try {
  opts = parseArgs(process.argv.slice(2));
} catch (e) {
  fail(e.message);
}
const { version, dryRun, sign } = opts;

if (run('git', ['status', '--porcelain']).out) fail('the working tree is not clean; commit or stash first');
const sha = run('git', ['rev-parse', 'HEAD']).out;
const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).out;
if (!run('git', ['branch', '-r', '--contains', 'HEAD']).out) {
  if (dryRun) console.warn('warning: HEAD is not on any remote branch (a real release would refuse)');
  else fail('HEAD is not pushed to any remote branch; push it first');
}

// Newer than the latest release?
const view = run('gh', ['release', 'view', '--repo', REPO, '--json', 'tagName', '--jq', '.tagName']);
let latest = null;
if (view.code === 0) latest = view.out;
else if (/release not found/i.test(view.err)) console.log('note: no previous release');
else if (dryRun) console.log(`note: could not read releases of ${REPO}; treating as no previous release`);
else fail(`cannot read the latest release of ${REPO} (does the repository exist?)`);
if (!isNewer(version, latest)) fail(`version ${version} is not newer than the latest release ${latest}`);

rmSync(releaseDir, { recursive: true, force: true });
console.log(`building ${version} from ${sha.slice(0, 10)} (${branch})`);
let r = run('op', ['run', '--env-file', join(desktop, '.env.staging.op'), '--', 'npx', 'electron-vite', 'build'], desktop, true);
if (r.code) fail('electron-vite build failed');
const builder = ['electron-builder', '--win', 'nsis', '--x64', '--publish', 'never', `-c.extraMetadata.version=${version}`];
if (sign) {
  builder.push(
    '-c.win.azureSignOptions.endpoint=%AZURE_SIGN_ENDPOINT%',
    '-c.win.azureSignOptions.codeSigningAccountName=%AZURE_SIGN_ACCOUNT%',
    '-c.win.azureSignOptions.certificateProfileName=%AZURE_SIGN_PROFILE%',
  );
}
r = run('npx', builder, desktop, true);
if (r.code) fail('electron-builder failed');

let a;
try {
  a = checkArtifacts(releaseDir, version);
} catch (e) {
  fail(e.message);
}
// GitHub renames spaces to dots; upload copies carrying the names latest.yml expects.
const upload = join(releaseDir, 'upload');
mkdirSync(upload, { recursive: true });
const files = [a.exe, a.blockmap].map((n) => [join(releaseDir, n), join(upload, releaseAssetName(n))]);
files.push([join(releaseDir, a.yml), join(upload, a.yml)]);
for (const [from, to] of files) copyFileSync(from, to);
for (const [, to] of files) console.log(`  ${to.split(/[\/]/).pop()}  ${kb(to)}`);
console.log(`latest.yml url: ${a.url}`);

if (dryRun) {
  console.log('dry run: nothing uploaded, nothing tagged');
  process.exit(0);
}
const notes = `Code commit ${sha} on branch ${branch}`;
r = run('gh', ['release', 'create', `v${version}`, ...files.map(([, to]) => `"${to}"`), '--repo', REPO,
  '--title', `"GymBro Staff Staging ${version}"`, '--notes', `"${notes}"`]);
if (r.code) fail(`gh release create failed: ${r.err.split('\n')[0]}`);
console.log(r.out);
r = run('git', ['tag', `desktop-v${version}`]);
if (r.code) fail('git tag failed');
r = run('git', ['push', 'origin', `desktop-v${version}`]);
if (r.code) fail('git push of the tag failed');
console.log(`released v${version}`);
