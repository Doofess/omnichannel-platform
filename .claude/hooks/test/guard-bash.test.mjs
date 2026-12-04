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

describe('guard-bash: kills by name inside a wrapper shell', () => {
  const denied = [
    ['Bash', 'powershell -Command "Stop-Process -Name node -Force"'],
    ['Bash', 'powershell.exe -NoProfile -ExecutionPolicy Bypass -Command "Stop-Process -Name node -Force"'],
    ['PowerShell', 'powershell -c Stop-Process -Name node'],
    ['Bash', "pwsh -c 'Stop-Process -Name node'"],
    ['Bash', 'pwsh -NoProfile -Command "Get-Process node | Stop-Process"'],
    ['Bash', 'cmd //c "taskkill /IM node.exe /F"'],
    ['PowerShell', 'cmd /c taskkill /IM node.exe /F'],
    ['PowerShell', 'cmd.exe /C "taskkill /F /IM node.exe"'],
    ['Bash', 'bash -c "taskkill //IM node.exe //F"'],
    ['Bash', "sh -c 'pkill node'"],
    ['Bash', "bash -lc 'killall node'"],
    ['PowerShell', "Start-Process taskkill -ArgumentList '/IM node.exe /F'"],
    ['PowerShell', "Start-Process taskkill '/IM','node.exe','/F' -NoNewWindow -Wait"],
    ['PowerShell', "Start-Process -FilePath powershell -ArgumentList '-Command','Stop-Process -Name node'"],
    ['Bash', `bash -c "powershell -Command 'Stop-Process -Name node'"`],
    ['PowerShell', `pwsh -NoProfile -EncodedCommand ${Buffer.from('Stop-Process -Name node', 'utf16le').toString('base64')}`],
  ];
  for (const [tool, cmd] of denied) {
    it(`denies ${tool}: ${cmd}`, () => {
      const r = bash(cmd, tool);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /stop the specific PID/i);
    });
  }
  const allowed = [
    ['Bash', 'powershell -Command "Stop-Process -Id 1234 -Force"'],
    ['Bash', 'cmd //c "taskkill /PID 1234 /F"'],
    ['PowerShell', 'cmd /c taskkill /PID 1234 /F'],
    ['Bash', "bash -c 'kill -9 1234'"],
    ['PowerShell', "Start-Process taskkill -ArgumentList '/PID 1234 /F'"],
    ['Bash', 'powershell -Command "Get-Process node"'],
    ['Bash', 'echo "powershell -Command Stop-Process -Name node"'],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd, tool)), null);
    });
  }
});

// #279 fix pass, item 5: a shell fed a heredoc runs its body, so the body is judged as a script.
describe('guard-bash: kills by name in a heredoc fed to a shell', () => {
  const denied = [
    ['Bash', "bash <<'EOF'\ntaskkill //IM node.exe //F\nEOF"],
    ['Bash', "powershell -NoProfile -Command - <<'EOF'\nStop-Process -Name node -Force\nEOF"],
    ['Bash', "timeout 30 sh <<EOF\necho x\npkill node\nEOF"],
    ['Bash', "bash <<'EOF'\nbash -c \"killall node\"\nEOF"],
  ];
  for (const [tool, cmd] of denied) {
    it(`denies ${tool}: ${cmd.replaceAll('\n', ' / ')}`, () => {
      const r = bash(cmd, tool);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /stop the specific PID/i);
    });
  }
  const allowed = [
    ['Bash', "bash <<'EOF'\ntaskkill //PID 1234 //F\nEOF"],
    ['Bash', "git commit -F - <<'EOF'\nstop using taskkill /IM node.exe\nEOF"],
    ['Bash', "cat > notes.txt <<'EOF'\npkill node is refused\nEOF"],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd.replaceAll('\n', ' / ')}`, () => assert.equal(decisionOf(bash(cmd, tool)), null));
  }
});

describe('guard-bash: a selection by name that feeds a kill', () => {
  const denied = [
    ['PowerShell', 'Get-Process node | Stop-Process'],
    ['PowerShell', 'Get-Process -Name node | ForEach-Object { Stop-Process -Id $_.Id }'],
    ['PowerShell', 'Get-Process node | ForEach-Object { Stop-Process -Id $_.Id -Force }'],
    ['PowerShell', 'gps node | % { spps -Id $_.Id }'],
    ['PowerShell', 'Get-Process node | % { $_.Kill() }'],
    ['PowerShell', '(Get-Process node).Kill()'],
    ['PowerShell', '(Get-Process -Name node).Kill()'],
    ['PowerShell', '$p = Get-Process node; Stop-Process -Id $p.Id'],
    ['PowerShell', 'foreach ($p in Get-Process node) { Stop-Process -Id $p.Id }'],
    ['PowerShell', 'Get-Process | Where-Object { $_.ProcessName -eq "node" } | Stop-Process'],
    ['PowerShell', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Invoke-CimMethod -MethodName Terminate"],
    ['PowerShell', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Remove-CimInstance"],
    ['PowerShell', "Get-WmiObject Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.Terminate() }"],
    ['Bash', "wmic process where name='node.exe' delete"],
    ['Bash', 'wmic process where "name=\'node.exe\'" call terminate'],
    ['PowerShell', 'wmic process where name="node.exe" call terminate'],
    ['Bash', 'pgrep node | xargs kill'],
    ['Bash', 'pgrep -f vite | xargs kill -9'],
    ['Bash', 'pidof node | xargs kill'],
    ['Bash', "ps aux | grep node | awk '{print $2}' | xargs kill"],
    ['PowerShell', 'Get-Process node | % Kill'],
    ['Bash', 'cmd //c "for /f \\"tokens=2\\" %p in (\'tasklist ^| findstr node\') do taskkill /PID %p /F"'],
    ['Bash', 'powershell -Command "Get-Process node | ForEach-Object { Stop-Process -Id $_.Id }"'],
    // PR #290 review, item 4: beside a by-name listing, only the shell's own job ($!) or itself ($PID) is exempt.
    ['Bash', 'ps; kill $pid'],
    ['Bash', 'node server.js & sleep 3; ps; kill $! $other'],
    ['Bash', 'PID=$(pgrep -f vite) && ps aux | grep vite && kill $PID'], // Bash's $PID is any variable; its own pid is $$
    // PR #290 review round 2, item 2: a listing inside `$(...)` or backticks hands the kill what it selects.
    ['Bash', 'kill $(pgrep -f vite)'],
    ['Bash', 'kill `pgrep node`'],
    ['Bash', 'kill 1234 `pgrep node`'],
    ['Bash', 'for p in $(pgrep node); do kill $p; done'],
    ['Bash', 'taskkill /F /PID $(tasklist | grep node | cut -c27-35)'],
    ['Bash', 'kill -9 $(pidof node)'],
    ['PowerShell', 'Stop-Process -Id $(Get-Process node).Id'],
  ];
  for (const [tool, cmd] of denied) {
    it(`denies ${tool}: ${cmd}`, () => {
      const r = bash(cmd, tool);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /stop the specific PID/i);
    });
  }
  const allowed = [
    ['PowerShell', 'Get-Process node'],
    ['PowerShell', 'Get-Process node | Select-Object Id, StartTime, Path'],
    ['PowerShell', 'Get-Process node; Stop-Process -Id 1234'],
    ['PowerShell', 'Get-Process -Id 1234 | Stop-Process'],
    ['PowerShell', '(Get-Process -Id 1234).Kill()'],
    ['PowerShell', '$p = Start-Process node -ArgumentList server.js -PassThru; Stop-Process -Id $p.Id'],
    ['PowerShell', '$p = Start-Process node -PassThru; $p.Kill()'],
    ['Bash', "wmic process where processid=1234 delete"],
    ['Bash', "wmic process where name='node.exe' get processid,commandline"],
    ['PowerShell', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Select-Object ProcessId, CommandLine"],
    ['Bash', 'pgrep -fl vite'],
    ['Bash', 'tasklist | findstr node'],
    ['Bash', 'npm run dev & sleep 5; kill $!'],
    // PR #290 review, item 4: `kill $!` and `Stop-Process -Id $PID` name one process even beside a by-name listing.
    ['Bash', 'node server.js & sleep 3; ps; kill $!'],
    ['Bash', 'node server.js & sleep 3; ps; kill -9 $!'],
    ['PowerShell', 'Start-Sleep 1; Get-Process node; Stop-Process -Id $PID'],
    ['Bash', 'git commit -m "(Get-Process node).Kill() is refused now"'],
    // PR #290 review round 2, item 2: a substitution that lists nothing, or a kill of the shell's own job, still passes.
    ['Bash', 'kill $(cat vite.pid)'],
    ['Bash', 'echo $(pgrep node); kill $!'],
  ];
  for (const [tool, cmd] of allowed) {
    it(`allows ${tool}: ${cmd}`, () => {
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
  for (const cmd of ['cat .env.example', 'cat apps/api/.env.op', 'cat apps/desktop/.env.staging.op','Get-Content .env.staging.example', 'cat *.md', 'cat *', 'cat .env.exam*', 'cat apps/*.ts', 'cat .git*', 'cat README.md', 'ls -a', 'echo .env']) {
    it(`allows: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd)), null);
    });
  }
  // #286: a search tool's pattern operand is text to find, not a file it reads; its file operands are still judged.
  const searchDenied = [
    ['Bash', 'rg x .env'],
    ['Bash', 'rg -n KEY apps/api/.env.local'],
    ['Bash', 'rg -A 2 KEY .env'],
    ['Bash', 'rg -e KEY .env'],
    ['Bash', 'rg --regexp=KEY .env'],
    ['Bash', 'grep -n -e KEY -e OTHER .env.staging'],
    ['Bash', 'grep -f .env scripts/x.mjs'],
    ['Bash', 'grep -- KEY .env'],
    ['Bash', "rg KEY --glob '.env*'"],
    ['PowerShell', 'findstr KEY .env'],
    ['PowerShell', 'findstr /c:KEY .env.local'],
    ['PowerShell', 'findstr /g:.env scripts\\x.mjs'],
    ['PowerShell', 'Select-String KEY .env'],
    ['PowerShell', 'Select-String -Pattern KEY -Path .env'],
    ['PowerShell', 'Select-String -Pattern KEY .env.local'],
    ['PowerShell', 'Select-String -Path .env KEY'],
    ['PowerShell', 'sls -Pattern KEY -LiteralPath apps/api/.env'],
  ];
  for (const [tool, cmd] of searchDenied) {
    it(`denies a search that reads a secret file, ${tool}: ${cmd}`, () => {
      const r = bash(cmd, tool);
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /\.env/);
    });
  }
  const searchAllowed = [
    ['Bash', 'rg -n "\\.env" scripts'],
    ['Bash', 'rg .env'],
    ['Bash', 'rg -A 2 .env scripts'],
    ['Bash', 'rg -n --hidden .env.local .claude/hooks'],
    ['Bash', 'grep -rn .env .claude/hooks'],
    ['Bash', 'grep -rn -- .env.local .claude/hooks'],
    ['Bash', "grep -e foo -e '.env' scripts/x.mjs"],
    ['Bash', 'rg --regexp=.env scripts'],
    ['Bash', 'cat README.md | grep .env'],
    ['PowerShell', 'findstr .env README.md'],
    ['PowerShell', 'findstr /s /c:.env *.mjs'],
    ['PowerShell', "Select-String '\\.env' README.md"],
    ['PowerShell', 'Select-String -Pattern .env -Path *.md'],
    ['PowerShell', 'Select-String -Path README.md .env.local'],
    ['PowerShell', 'Get-Content README.md | Select-String .env'],
    ['PowerShell', 'sls -SimpleMatch .env README.md'],
  ];
  for (const [tool, cmd] of searchAllowed) {
    it(`allows a search for the text .env, ${tool}: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd, tool)), null, reasonOf(bash(cmd, tool)));
    });
  }
  // #286: parentheses and quotes around a bare `.env` do not hide it.
  for (const cmd of ["Get-Content (Join-Path $PWD '.env')", 'Get-Content (Join-Path $PWD .env)', "Get-Content ('.env')", 'Get-Content (.env)', "cat '.env'", 'Get-Content (".env")']) {
    it(`denies a bare .env inside parentheses or quotes: ${cmd}`, () => {
      const r = bash(cmd, 'PowerShell');
      assert.equal(decisionOf(r), 'deny');
      assert.match(reasonOf(r), /\.env/);
    });
  }
  for (const cmd of ["Get-Content (Join-Path $PWD '.env.example')", "Get-Content ('apps/api/.env.op')", 'Get-Content (README.md)']) {
    it(`allows a reference or example file inside parentheses: ${cmd}`, () => {
      assert.equal(decisionOf(bash(cmd, 'PowerShell')), null);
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
    // #286: GNU sed's `-i<suffix>` keeps a backup and still edits the file in place.
    `sed -i.bak 's/a/b/' ${APPLIED}`,
    `sed -ibak 's/a/b/' ${APPLIED}`,
    `sed -Ei.orig 's/a/b/' ${APPLIED}`,
    `sed --in-place=.bak 's/a/b/' ${APPLIED}`,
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
    `sed -i.bak 's/b/c/' ${NEW}`,
    `sed -n 's/a/b/p' ${APPLIED}`,
    `sed -e 's/i/x/' ${APPLIED}`,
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
