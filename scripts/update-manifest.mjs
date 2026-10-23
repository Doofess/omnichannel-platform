#!/usr/bin/env node
// Refresh FILE_MANIFEST.json for the files staged in the current repo.
//  - staged paths already listed get their bytes/sha256 updated in place (hashes of index blobs);
//  - staged new files under docs/ are appended at the end;
//  - FILE_MANIFEST.json itself is never listed or hashed.
// Output: indent 2, LF line endings, one trailing newline. Run `git add FILE_MANIFEST.json` afterwards.
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const MANIFEST = 'FILE_MANIFEST.json';

function git(args, buffer = false) {
  const r = spawnSync('git', args, { encoding: buffer ? 'buffer' : 'utf8', maxBuffer: 512 * 1024 * 1024, windowsHide: true });
  if (r.status !== 0) {
    process.stderr.write(`git ${args.join(' ')} failed: ${r.stderr}\n`);
    process.exit(1);
  }
  return r.stdout;
}

const top = path.resolve(git(['rev-parse', '--show-toplevel']).trim());
process.chdir(top);

const parts = git(['diff', '--cached', '--name-status', '--no-renames', '-z', '--diff-filter=ACMR'], true)
  .toString('utf8')
  .split('\0')
  .filter(Boolean);
const staged = [];
for (let i = 0; i + 1 < parts.length; i += 2) staged.push({ status: parts[i], path: parts[i + 1] });

const manifestPath = path.join(top, MANIFEST);
if (!fs.existsSync(manifestPath)) {
  process.stderr.write(`${MANIFEST} not found in ${top}\n`);
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
const byPath = new Map(manifest.files.map((f) => [f.path, f]));

let updated = 0;
let appended = 0;
for (const f of staged) {
  if (f.path === MANIFEST) continue;
  const entry = byPath.get(f.path);
  if (!entry && !(f.status === 'A' && f.path.startsWith('docs/'))) continue;
  const blob = git(['show', `:${f.path}`], true);
  const bytes = blob.length;
  const sha256 = createHash('sha256').update(blob).digest('hex');
  if (entry) {
    if (entry.bytes !== bytes || entry.sha256 !== sha256) {
      entry.bytes = bytes;
      entry.sha256 = sha256;
      updated += 1;
    }
  } else {
    const added = { path: f.path, bytes, sha256 };
    manifest.files.push(added);
    byPath.set(f.path, added);
    appended += 1;
  }
}

if (updated + appended === 0) {
  process.stdout.write('FILE_MANIFEST.json: nothing to change for the staged files.\n');
} else {
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  process.stdout.write(`FILE_MANIFEST.json: ${updated} updated, ${appended} appended. Now run: git add ${MANIFEST}\n`);
}
