import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { HOOKS, cleanup, tmpDir } from './_helpers.mjs';

after(cleanup);

const skillDir = path.resolve(HOOKS, '..', 'skills', 'kotlin-lsp');
const lsp = await import(pathToFileURL(path.join(skillDir, 'kotlin-lsp.mjs')).href);

const BASE = 'https://download.jetbrains.com/language-server/kotlin-server/271.3588.0/kotlin-server-271.3588.0';

describe('kotlinLspUrls', () => {
  it('has no suffix for AMD64 and X64', () => {
    for (const arch of ['AMD64', 'X64']) {
      assert.deepEqual(lsp.kotlinLspUrls('271.3588.0', arch), {
        zip: `${BASE}.win.zip`,
        sha256: `${BASE}.win.zip.sha256`,
      });
    }
  });
  it('uses the aarch64 build for ARM64', () => {
    assert.deepEqual(lsp.kotlinLspUrls('271.3588.0', 'ARM64'), {
      zip: `${BASE}-aarch64.win.zip`,
      sha256: `${BASE}-aarch64.win.zip.sha256`,
    });
  });
  it('is null for any other architecture', () => {
    assert.equal(lsp.kotlinLspUrls('271.3588.0', 'X86'), null);
  });
});

describe('sha256FromText', () => {
  it('returns the lower-case hash at a line start', () => {
    const hash = 'ABCDEF0123456789'.repeat(4);
    assert.equal(lsp.sha256FromText(`${hash} *file.zip\n`), hash.toLowerCase());
  });
  it('is null when there is no hash', () => {
    assert.equal(lsp.sha256FromText('nothing'), null);
  });
});

describe('installDir and serverCommand', () => {
  it('lives under LOCALAPPDATA\\omni\\kotlin-lsp\\<version>', () => {
    const dir = lsp.installDir({ LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local' });
    assert.ok(dir.endsWith(path.join('omni', 'kotlin-lsp', '271.3588.0')), dir);
    assert.equal(lsp.KOTLIN_LSP_VERSION, '271.3588.0');
  });
  it('runs bin\\intellij-server.exe and passes the launcher arguments through', () => {
    const cmd = lsp.serverCommand('D:\\x');
    assert.equal(cmd.command, path.join('D:\\x', 'bin', 'intellij-server.exe'));
    assert.deepEqual(cmd.args, []);
  });
});

describe('launch.mjs', () => {
  it('exits non-zero at once and names the setup command when nothing is installed', () => {
    const empty = tmpDir('kotlin-lsp-empty-');
    const r = spawnSync(process.execPath, [path.join(skillDir, 'launch.mjs'), '--stdio'], {
      env: { ...process.env, LOCALAPPDATA: empty },
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
    });
    assert.notEqual(r.error?.code, 'ETIMEDOUT');
    assert.ok(r.status !== 0 && r.status !== null, `status ${r.status}`);
    assert.match(r.stderr, /npx -y pnpm@12.4.1 setup:kotlin-lsp/);
  });
});

/** Serves `files` (path -> body) on 127.0.0.1 and returns the base URL and a close function. */
async function serve(files) {
  const server = http.createServer((req, res) => {
    const body = files[req.url];
    if (body === undefined) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'content-length': Buffer.byteLength(body) }).end(body);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => {
    server.close(r);
    server.closeAllConnections(); // fetch's keep-alive socket would hold close() open for seconds
  }) };
}

const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');

describe('installServer (#277)', () => {
  it('refuses a zip whose hash differs from the pinned one, even when the served .sha256 matches it', async () => {
    const swapped = Buffer.from('a swapped archive, not the reviewed build');
    const { base, close } = await serve({
      '/k.win.zip': swapped,
      '/k.win.zip.sha256': `${sha256Hex(swapped)} *k.win.zip\n`,
    });
    const root = tmpDir('klsp-install-');
    const target = path.join(root, '271.3588.0');
    try {
      await assert.rejects(
        lsp.installServer({
          urls: { zip: `${base}/k.win.zip`, sha256: `${base}/k.win.zip.sha256` },
          pinned: lsp.KOTLIN_LSP_SHA256.AMD64,
          target,
          log: () => {},
        }),
        /pinned/,
      );
    } finally {
      await close();
    }
    assert.ok(!fs.existsSync(target), 'nothing is installed');
    assert.deepEqual(fs.readdirSync(root), [], 'no scratch folder is left behind');
  });
});

describe('moveIntoPlace (pre-merge review round 5)', () => {
  it('replaces an incomplete install folder, so a rerun of setup repairs it', () => {
    const root = tmpDir('klsp-move-');
    const stage = path.join(root, 'stage');
    fs.mkdirSync(path.join(stage, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'bin', 'intellij-server.exe'), 'exe');
    const target = path.join(root, '271.3588.0');
    fs.mkdirSync(path.join(target, 'lib'), { recursive: true });
    fs.writeFileSync(path.join(target, 'lib', 'leftover.jar'), 'old');
    lsp.moveIntoPlace(stage, target);
    assert.ok(fs.existsSync(path.join(target, 'bin', 'intellij-server.exe')));
    assert.ok(!fs.existsSync(path.join(target, 'lib', 'leftover.jar')));
    assert.ok(!fs.existsSync(stage));
  });

  it('moves the stage when no install folder exists yet', () => {
    const root = tmpDir('klsp-move-');
    const stage = path.join(root, 'stage');
    fs.mkdirSync(path.join(stage, 'bin'), { recursive: true });
    fs.writeFileSync(path.join(stage, 'bin', 'intellij-server.exe'), 'exe');
    const target = path.join(root, '271.3588.0');
    lsp.moveIntoPlace(stage, target);
    assert.ok(fs.existsSync(path.join(target, 'bin', 'intellij-server.exe')));
  });
});
