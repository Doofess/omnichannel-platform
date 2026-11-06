// Pure helpers for scripts/desktop-release.mjs (plain Node, no repo imports).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const AZURE_VARS = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'];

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
  if (out.sign && !AZURE_VARS.every((k) => env[k])) throw new Error('signing is not set up yet (D359)');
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
