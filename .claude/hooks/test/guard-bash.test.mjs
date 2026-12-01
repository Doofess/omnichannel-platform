import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, decisionOf, git, hook, makeRepo, reasonOf, run, shortPathOf, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('guard-bash.mjs');
const APPLIED = 'supabase/migrations/20261019000100_foundation.sql';
const NEW = 'supabase/migrations/20261030000100_new_thing.sql';

let shared;
function repo() {
  if (!shared) {
    shared = makeRepo({ [APPLIED]: 'create table a();\n', '.env.example': 'K=\n' });
    git(shared, 'checkout', '-q', '-b', 'feature');
    write(shared, NEW, 'create table b();\n');
  }
  return shared;
}
const bash = (command, tool_name = 'Bash', cwd = repo()) => run(SCRIPT, { tool_name, tool_input: { command }, cwd });

describe('guard-bash: process kills by name', () => {
  const denied = [
    ['Bash', 'taskkill /IM node.exe /F'],
    ['Bash', 'taskkill //IM node.exe //F'],
    ['PowerShell', 'taskkill /im node.exe /f'],
    ['PowerShell', 'Stop-Process -Name node'],
    ['PowerShell', 'Stop-Process -Name node -Force'],
    ['PowerShell', 'Get-Process node | Stop-Process -Force'],
    ['Bash', 'pkill node'],
    ['Bash', 'killall node'],
    ['PowerShell', 'Stop-Process -ProcessName node'],
    ['PowerShell', 'kill -Name node'],
    ['PowerShell', 'kill -ProcessName node -Force'],
    ['PowerShell', 'spps -Name node'],
    ['Bash', 'cd /tmp && pkill -f vite'],
  ];
  for (const [tool, cmd] of denied) {
    it(`denies ${tool}: ${cmd}`, () => {
      const r = bash(cmd, tool);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /stop the specific PID/i);
    });
  }
  const allowed = [
    ['Bash', 'taskkill /PID 123 /F'],
    ['Bash', 'taskkill //PID 123 //F'],
    ['PowerShell', 'Stop-Process -Id 123'],
    ['PowerShell', 'Stop-Process -Id 123 -Force'],
    ['Bash', 'kill -9 123'],
    ['Bash', 'kill -9 $PID'],
    ['PowerShell', 'Stop-Process -Id 1234'],
    ['PowerShell', 'Get-NetTCPConnection -LocalPort 3000 | % OwningProcess | Stop-Process'],
    ['PowerShell', 'Get-NetTCPConnection -LocalPort 3000 | Select-Object -ExpandProperty OwningProcess | Stop-Process -Force'],
    ['PowerShell', 'Get-NetTCPConnection -LocalPort 3000 | ForEach-Object { Stop-Process -Id $_.OwningProcess }'],
    ['PowerShell', 'Get-NetTCPConnection -LocalPort 3000 | ForEach-Object { Stop-Process -Id $_ }'],
    ['Bash', 'kill 123'],
    ['Bash', 'git commit -m "never pkill node again"'],
    ['Bash', "git commit -m \"$(cat <<'EOF'\nstop using taskkill /IM node.exe\nEOF\n)\""],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd.split('\n')[0]}`, () => {
      assert.equal(decisionOf(bash(cmd, tool)), null);
    });
  }
});

describe('guard-bash: .env reads', () => {
  for (const cmd of [
    'cat .env',
    'cat apps/api/.env.local',
    'type .env.local',
    'Get-Content apps/api/.env',
    'Get-Content -Path .env.staging',
    'head -5 .env',
    'tail .env.staging',
    'less .env',
    'cat .env | grep KEY',
    'cd apps/api && cat .env',
    'cat .env*',
    'type .env*',
    'Get-Content .env*',
    'cat .env.*',
    'cat apps/api/.env.l*',
    'cat apps/api/.env.loca?',
    'cat apps/api/.env{,.local}',
    'grep KEY .env*',
    'grep SECRET .env.local',
  ]) {
    it(`denies: ${cmd}`, () => {
      const r = bash(cmd, /Get-Content/.test(cmd) ? 'PowerShell' : 'Bash');
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /\.env/);
    });
  }
  for (const cmd of ['cat .env.example', 'cat apps/api/.env.op', 'Get-Content .env.staging.example', 'cat *.md', 'cat *', 'cat .env.exam*', 'cat apps/*.ts', 'cat .git*', 'cat README.md', 'ls -a', 'echo .env']) {
    it(`allows: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd)), null);
    });
  }
  // A ( that opens no subshell is part of the word, so the reader and the file stay one command (review fix pass #251, A2).
  for (const cmd of ["Get-Content ('apps/api/.env.local')", 'Get-Content (Join-Path apps/api .env.local)', 'cat (apps/api/.env.local)']) {
    it(`denies a path inside parentheses: ${cmd}`, () => {
      const r = bash(cmd, 'PowerShell');
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /\.env/);
    });
  }
});

describe('guard-bash: applied migrations', () => {
  it('denies rm of an applied migration written by its Windows short path', (t) => {
    const short = shortPathOf(repo());
    if (!short) return t.skip('no 8.3 short names here');
    const r = bash(`rm ${short.replaceAll('\\', '/')}/${APPLIED}`);
    assert.equal(decisionOf(r), 'deny');
    assert.match(reasonOf(r), /add a new migration/i);
  });

  it('allows rm of a new migration written by its Windows short path', (t) => {
    const short = shortPathOf(repo());
    if (!short) return t.skip('no 8.3 short names here');
    const r = bash(`rm ${short.replaceAll('\\', '/')}/${NEW}`);
    assert.notEqual(decisionOf(r), 'deny');
  });

  for (const cmd of [
    `sed -i 's/a/b/' ${APPLIED}`,
    `sed --in-place -e 's/a/b/' ${APPLIED}`,
    `echo "-- x" >> ${APPLIED}`,
    `echo x > ${APPLIED}`,
    `cat foo > "${APPLIED}"`,
    `rm ${APPLIED}`,
    `rm -f ./${APPLIED}`,
    `mv ${APPLIED} /tmp/x.sql`,
    `cd supabase && rm migrations/20261019000100_foundation.sql`,
    `tee ${APPLIED} < /dev/null`,
    `perl -pi -e 's/a/b/' ${APPLIED}`,
  ]) {
    it(`denies: ${cmd}`, () => {
      const r = bash(cmd);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /add a new migration/i);
    });
  }
  for (const [tool, cmd] of [
    ['PowerShell', `Remove-Item ${APPLIED}`],
    ['PowerShell', `Add-Content ${APPLIED} "-- x"`],
    ['PowerShell', `Set-Content -Path ${APPLIED} -Value x`],
  ]) {
    it(`denies ${tool}: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd, tool)), 'deny');
    });
  }
  for (const [tool, cmd] of [
    ['Bash', `cp ${NEW} ${APPLIED}`],
    ['Bash', `cp -f ${NEW} ./${APPLIED}`],
    ['Bash', 'cp /tmp/20261019000100_foundation.sql supabase/migrations/'],
    ['Bash', `mv ${NEW} ${APPLIED}`],
    ['Bash', `cp -t supabase/migrations ${APPLIED}`],
    ['PowerShell', `copy ${NEW} ${APPLIED}`],
    ['PowerShell', `Copy-Item ${NEW} ${APPLIED}`],
    ['PowerShell', `Copy-Item -Path ${NEW} -Destination ${APPLIED} -Force`],
    ['PowerShell', `cpi ${NEW} ${APPLIED}`],
    ['PowerShell', `Move-Item ${NEW} ${APPLIED} -Force`],
    ['PowerShell', `move ${NEW} ${APPLIED}`],
    ['PowerShell', `mi ${NEW} ${APPLIED}`],
    ['PowerShell', `ren ${NEW} 20261019000100_foundation.sql`],
    ['PowerShell', `Rename-Item ${NEW} 20261019000100_foundation.sql`],
    ['PowerShell', `Rename-Item -Path ${NEW} -NewName 20261019000100_foundation.sql`],
    ['PowerShell', `ren ${APPLIED} other.sql`],
  ]) {
    it(`denies ${tool} (copy/move/rename onto or off an applied migration): ${cmd}`, () => {
      const r = bash(cmd, tool);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /add a new migration/i);
    });
  }
  it('denies an absolute path outside cwd', () => {
    assert.equal(decisionOf(bash(`rm "${path.join(repo(), APPLIED).replaceAll('\\', '/')}"`, 'Bash', process.cwd())), 'deny');
  });
  for (const cmd of [
    `sed -i 's/b/c/' ${NEW}`,
    `echo "-- x" >> ${NEW}`,
    `rm ${NEW}`,
    `cat ${APPLIED}`,
    `grep -n table ${APPLIED}`,
    `cp ${APPLIED} ${NEW}`,
    `cp ${APPLIED} /tmp/`,
    `copy ${APPLIED} ${NEW}`,
    `cp -t /tmp ${APPLIED}`,
    `mv ${NEW} ${NEW}.bak`,
    `ren ${NEW} other.sql`,
    `cp ${APPLIED} ${NEW}.bak`,
  ]) {
    it(`allows: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd)), null);
    });
  }
});
