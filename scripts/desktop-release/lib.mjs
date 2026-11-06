// Pure helpers for scripts/desktop-release.mjs (plain Node, no repo imports).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const AZURE_VARS = [
  'AZURE_TENANT_ID',
  'AZURE_CLIENT_ID',
  'AZURE_CLIENT_SECRET',
  'AZURE_SIGN_ENDPOINT',
  'AZURE_SIGN_ACCOUNT',
  'AZURE_SIGN_PROFILE',
];

export function parseArgs(argv, env = process.env) {
  const out = { version: '', env: 'staging', dryRun: false, sign: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--version') out.version = argv[++i] ?? '';
    else if (a === '--env') out.env = argv[++i] ?? '';
    else if (a === '--dry-run') out.dryRun = true;
    else if (a === '--sign') out.sign = true;
    else throw new Error(`unknown argument ${a}`);
  }
  if (!out.version) throw new Error('--version X.Y.Z is required');
  if (!/^\d+\.\d+\.\d+$/.test(out.version)) throw new Error('--version must look like X.Y.Z');
  if (out.env !== 'staging') throw new Error('only --env staging is supported for now');
  if (out.sign) {
    const missing = AZURE_VARS.filter((k) => !env[k]);
    if (missing.length) throw new Error(`signing is not set up yet (D359); missing ${missing.join(', ')}`);
  }
  return out;
}

// electron-builder writes latest.yml with spaces turned into dashes; GitHub would turn them into dots, so upload under the dashed name.
export function releaseAssetName(fileName) {
  return fileName.replace(/ /g, '-');
}

function topLevel(yml, key) {
  const m = yml.match(new RegExp(`^${key}:[ \t]*(.*)$`, 'm'));
  return m ? m[1].trim().replace(/^['"]|['"]$/g, '') : undefined;
}

export function checkArtifacts(dir, version) {
  const exe = `GymBro Staff Staging-Setup-${version}.exe`;
  const blockmap = `${exe}.blockmap`;
  const yml = 'latest.yml';
  for (const f of [exe, blockmap, yml]) {
    if (!existsSync(join(dir, f))) throw new Error(`missing artifact for ${version}: ${f}`);
  }
  const text = readFileSync(join(dir, yml), 'utf8');
  const ymlVersion = topLevel(text, 'version');
  if (ymlVersion !== version) throw new Error(`latest.yml version ${ymlVersion} does not match ${version}`);
  const want = createHash('sha512').update(readFileSync(join(dir, exe))).digest('base64');
  const sha = topLevel(text, 'sha512');
  if (sha !== want) throw new Error('latest.yml sha512 does not match the installer');
  const asset = releaseAssetName(exe);
  const path = topLevel(text, 'path');
  if (path !== asset) throw new Error(`latest.yml path ${path} does not match the uploaded asset ${asset}`);
  const url = text.match(/^\s*-\s*url:[ \t]*(.*)$/m)?.[1].trim().replace(/^['"]|['"]$/g, '');
  if (url !== asset) throw new Error(`latest.yml files[0].url ${url} does not match the uploaded asset ${asset}`);
  return { exe, blockmap, yml, url };
}

const nums = (v) => v.replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);

export function isNewer(version, latestTag) {
  if (!latestTag) return true;
  const a = nums(version);
  const b = nums(latestTag);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return false;
}

// electron-builder arguments. The process is spawned without a shell, so nothing here is expanded by cmd:
// the signing values are read from env and passed as literal arguments.
export function builderArgs(version, sign, env = process.env) {
  const args = ['--win', 'nsis', '--x64', '--publish', 'never', `-c.extraMetadata.version=${version}`];
  if (sign) {
    args.push(
      `-c.win.azureSignOptions.endpoint=${env.AZURE_SIGN_ENDPOINT}`,
      `-c.win.azureSignOptions.codeSigningAccountName=${env.AZURE_SIGN_ACCOUNT}`,
      `-c.win.azureSignOptions.certificateProfileName=${env.AZURE_SIGN_PROFILE}`,
    );
  }
  return args;
}

// The JS entry point of a package's bin, read from its package.json, so it can run as `node <file>` without npx.cmd or a shell.
export function binEntry(packageDir, binName) {
  const pkg = JSON.parse(readFileSync(join(packageDir, 'package.json'), 'utf8'));
  const rel = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.[binName];
  if (!rel) throw new Error(`${packageDir} has no bin ${binName}`);
  return join(packageDir, rel);
}

// The command that publishes the GitHub release: files, repo, title and notes are separate arguments (no quoting).
export function releaseCreateArgs({ repo, version, files, notes }) {
  return ['release', 'create', `v${version}`, ...files, '--repo', repo, '--title', `GymBro Staff Staging ${version}`, '--notes', notes];
}

export function releaseNotes(sha, branch) {
  return `Code commit ${sha} on branch ${branch}`;
}

// What to print when the tag is pushed but the release was not created.
export function recoveryHint({ repo, version, uploadDir }) {
  const tag = `desktop-v${version}`;
  return [
    `The tag ${tag} is already pushed but release v${version} was not created.`,
    `Retry:  gh release create v${version} <the files in ${uploadDir}> --repo ${repo} --title "GymBro Staff Staging ${version}"`,
    `Or undo the tag:  git push origin :refs/tags/${tag} && git tag -d ${tag}`,
  ].join('\n');
}
