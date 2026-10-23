import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, decisionOf, git, hook, makeRepo, reasonOf, run, write } from './_helpers.mjs';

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
    'grep SECRET .env.local',
  ]) {
    it(`denies: ${cmd}`, () => {
      const r = bash(cmd, /Get-Content/.test(cmd) ? 'PowerShell' : 'Bash');
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /\.env/);
    });
  }
  for (const cmd of ['cat .env.example', 'cat apps/api/.env.op', 'Get-Content .env.staging.example', 'cat README.md', 'ls -a', 'echo .env']) {
    it(`allows: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd)), null);
    });
  }
});

describe('guard-bash: applied migrations', () => {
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
  it('denies an absolute path outside cwd', () => {
    assert.equal(decisionOf(bash(`rm ${path.join(repo(), APPLIED).replaceAll('\\', '/')}`, 'Bash', process.cwd())), 'deny');
  });
  for (const cmd of [
    `sed -i 's/b/c/' ${NEW}`,
    `echo "-- x" >> ${NEW}`,
    `rm ${NEW}`,
    `cat ${APPLIED}`,
    `grep -n table ${APPLIED}`,
    `cp ${APPLIED} ${NEW}.bak`,
  ]) {
    it(`allows: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd)), null);
    });
  }
});
