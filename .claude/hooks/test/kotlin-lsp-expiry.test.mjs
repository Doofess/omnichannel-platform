// The Kotlin launcher's expiry marker (#276): runServer passes the server's stdio through and leaves a marker in the
// install folder when the server reports that its build has expired. Fake servers are Node scripts.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { HOOKS, cleanup, tmpDir, write } from './_helpers.mjs';

after(cleanup);

const moduleUrl = pathToFileURL(path.resolve(HOOKS, '..', 'skills', 'kotlin-lsp', 'kotlin-lsp.mjs')).href;
const { expiryMarker } = await import(moduleUrl);

/** Node code that calls runServer as launch.mjs does, on the fake server script `server`, with install folder `dir`. */
const driverFor = (server, dir) => `import { runServer } from ${JSON.stringify(moduleUrl)};
runServer(${JSON.stringify(process.execPath)}, [${JSON.stringify(server)}, '--stdio'], ${JSON.stringify(dir)});`;

/**
 * Runs runServer (as launch.mjs does) on the fake server `source`, with `input` on stdin; returns raw stdout bytes.
 * `marked` puts a marker in the install folder first, as an earlier expired run would have.
 */
function launch(source, input = Buffer.alloc(0), { marked = false } = {}) {
  const dir = tmpDir('klsp-expiry-');
  const server = write(dir, 'fake-server.mjs', source);
  if (marked) fs.writeFileSync(expiryMarker(dir), 'expired\n');
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', driverFor(server, dir)], {
    input,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 15000,
    windowsHide: true,
  });
  assert.ifError(r.error); // a timeout or an overfull buffer, before stdout and stderr are trusted
  return { dir, status: r.status, stdout: r.stdout, stderr: r.stderr.toString('utf8') };
}

describe('runServer: expiry marker', () => {
  it('leaves the marker when the server prints that its build has expired and exits 7', () => {
    const r = launch(`process.stderr.write('This build of kotlin-server has expired. Please update.\\n'); process.exit(7);\n`);
    assert.equal(r.status, 7);
    assert.match(r.stderr, /This build of kotlin-server has expired/);
    assert.ok(fs.existsSync(expiryMarker(r.dir)), 'marker missing');
  });

  it('leaves no marker on exit 7 without the phrase (IntelliJ launchers use 7 for other start-up errors)', () => {
    const r = launch(`process.exit(7);\n`);
    assert.equal(r.status, 7);
    assert.ok(!fs.existsSync(expiryMarker(r.dir)), 'unexpected marker');
  });

  it('leaves the marker when the expiry text arrives split across writes, whatever the exit code', () => {
    const r = launch(
      `process.stderr.write('This build of k'); setTimeout(() => { process.stderr.write('otlin-server has expired.\\n'); process.exit(1); }, 100);\n`,
    );
    assert.equal(r.status, 1);
    assert.ok(fs.existsSync(expiryMarker(r.dir)), 'marker missing');
  });

  it('leaves no marker, and clears an earlier one, when the server prints the phrase but exits 0', () => {
    const r = launch(`process.stderr.write('This build of kotlin-server has expired.\\n'); process.exit(0);\n`, undefined, {
      marked: true,
    });
    assert.equal(r.status, 0);
    assert.ok(!fs.existsSync(expiryMarker(r.dir)), 'marker left after a clean exit');
  });

  it('leaves no marker when a working server logs that something else has expired', () => {
    const r = launch(`process.stderr.write('the session token has expired\\n'); process.exit(0);\n`);
    assert.equal(r.status, 0);
    assert.match(r.stderr, /the session token has expired/);
    assert.ok(!fs.existsSync(expiryMarker(r.dir)), 'unexpected marker');
  });

  it('clears an earlier marker when the server runs and exits 0 without the phrase', () => {
    const r = launch(`process.stderr.write('server log line\\n'); process.exit(0);\n`, undefined, { marked: true });
    assert.equal(r.status, 0);
    assert.ok(!fs.existsSync(expiryMarker(r.dir)), 'stale marker kept');
  });

  it('keeps an earlier marker when the server fails without the phrase', () => {
    const r = launch(`process.exit(3);\n`, undefined, { marked: true });
    assert.equal(r.status, 3);
    assert.ok(fs.existsSync(expiryMarker(r.dir)), 'marker removed');
  });

  it('leaves no marker for another failure', () => {
    const r = launch(`process.stderr.write('could not open the workspace\\n'); process.exit(3);\n`);
    assert.equal(r.status, 3);
    assert.match(r.stderr, /could not open the workspace/);
    assert.ok(!fs.existsSync(expiryMarker(r.dir)), 'unexpected marker');
  });
});

describe('runServer: stdio pass-through', () => {
  it('passes stdin to the server and its stdout back byte for byte, its stderr through, and leaves no marker', () => {
    // An LSP frame, then CRLFs, a NUL and bytes that are not valid UTF-8.
    const body = '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"x":"שלום"}}';
    const frame = Buffer.concat([
      Buffer.from(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`),
      Buffer.from([0x00, 0x0d, 0x0a, 0xff, 0xfe, 0x80, 0x0a]),
    ]);
    const input = Buffer.concat(Array.from({ length: 200 }, () => frame));
    const r = launch(
      `const parts = []; process.stdin.on('data', (c) => parts.push(c)); process.stdin.on('end', () => {
  process.stderr.write('server log line\\n');
  process.stdout.write(Buffer.concat(parts), () => process.exit(0));
});\n`,
      input,
    );
    assert.equal(r.status, 0);
    assert.ok(Buffer.compare(r.stdout, input) === 0, `stdout differs: ${r.stdout.length} bytes, sent ${input.length}`);
    assert.match(r.stderr, /server log line/);
    assert.ok(!fs.existsSync(expiryMarker(r.dir)), 'unexpected marker');
  });

  it('passes a large stderr through whole, in order', () => {
    const r = launch(
      `const line = (i) => 'log ' + String(i).padStart(7, '0') + ' ' + 'x'.repeat(100) + '\\n';
let i = 0;
const more = () => { while (i < 40000) { if (!process.stderr.write(line(i++))) return process.stderr.once('drain', more); }
  process.stdout.write('done', () => process.exit(0)); };
more();\n`,
    );
    assert.equal(r.status, 0);
    assert.equal(r.stdout.toString(), 'done');
    const lines = r.stderr.split('\n').filter(Boolean);
    assert.equal(lines.length, 40000);
    assert.equal(lines.at(-1).slice(0, 11), 'log 0039999');
  });

  it('keeps running and passes stdout through when its own stderr is closed', async () => {
    // The fake server logs 4 MB, far past a pipe's buffer, so the launcher's copies hit the closed pipe.
    const dir = tmpDir('klsp-expiry-');
    const server = write(
      dir,
      'fake-server.mjs',
      `const chunk = 'x'.repeat(65536) + '\\n';
let i = 0;
const more = () => { while (i < 64) { if (!process.stderr.write(chunk)) { i++; return process.stderr.once('drain', more); } i++; }
  process.stdout.write('done', () => process.exit(0)); };
more();\n`,
    );
    const child = spawn(process.execPath, ['--input-type=module', '-e', driverFor(server, dir)], {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    child.stderr.destroy();
    child.stdin.end();
    let out = '';
    child.stdout.on('data', (c) => (out += c));
    let spawnError = null;
    child.on('error', (e) => (spawnError = e));
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, 15000);
    const [code] = await once(child, 'close');
    clearTimeout(timer);
    assert.ifError(spawnError);
    assert.ok(!timedOut, 'launcher timed out');
    assert.equal(out, 'done');
    assert.equal(code, 0);
  });
});
