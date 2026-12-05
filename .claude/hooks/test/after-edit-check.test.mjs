import assert from 'node:assert/strict';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { cleanup, hook, makeRepo, run, write } from './_helpers.mjs';

after(cleanup);

const SCRIPT = hook('after-edit-check.mjs');

const edited = (cwd, file, { tool_name = 'Edit', env } = {}) =>
  run(
    SCRIPT,
    { tool_name, tool_input: { file_path: path.join(cwd, file) }, tool_response: {}, cwd, hook_event_name: 'PostToolUse' },
    { env },
  );

const context = (out) => out.json?.hookSpecificOutput?.additionalContext ?? '';

describe('after-edit-check', () => {
  it('skips a file of another kind', () => {
    const r = makeRepo({ 'docs/a.md': '# a\n' });
    const out = edited(r, 'docs/a.md');
    assert.equal(out.status, 0);
    assert.equal(out.stdout, '');
  });

  // A self-contained package: no `extends` and no @types, so tsc needs nothing from the temp repo's node_modules.
  const tsPackage = () =>
    makeRepo({
      'pkg/tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include: ['src'] }),
      'pkg/src/ok.ts': 'export const n: number = 1;\n',
    });

  it('returns a broken TypeScript file\'s error', () => {
    const r = tsPackage();
    write(r, 'pkg/src/bad.ts', "export const n: number = 1;\nexport const s: number = 'text';\n");
    const out = edited(r, 'pkg/src/bad.ts');
    assert.equal(out.status, 0);
    assert.equal(out.json?.decision, undefined);
    assert.equal(out.json?.hookSpecificOutput?.hookEventName, 'PostToolUse');
    assert.match(context(out), /pkg\/src\/bad\.ts\(2,14\)/);
    assert.match(context(out), /TS2322/);
  });

  it('returns nothing for a clean TypeScript file', () => {
    const r = tsPackage();
    const out = edited(r, 'pkg/src/ok.ts', { tool_name: 'Write' });
    assert.equal(out.status, 0);
    assert.equal(out.stdout, '');
  });

  it('names the other files an edit broke, after the edited file', () => {
    const r = tsPackage();
    write(r, 'pkg/src/user.ts', "import { n } from './ok';\nexport const m: number = n;\n");
    write(r, 'pkg/src/ok.ts', "export const n: string = 'now a string';\n");
    const text = context(edited(r, 'pkg/src/ok.ts'));
    assert.match(text, /Other files in the same project report 1 error/);
    assert.match(text, /pkg\/src\/user\.ts\(2,14\)/);
  });

  // Modelled on the Windows app: three configs in one folder, each including its own part; here two of them share
  // src/shared, so a shared file shows both that every including config runs and that the third does not.
  const tsApp = () => {
    const config = (include) => JSON.stringify({ compilerOptions: { strict: true, noEmit: true, types: [] }, include });
    return makeRepo({
      'app/tsconfig.web.json': config(['src/renderer', 'src/shared']),
      'app/tsconfig.node.json': config(['vitest.config.ts', 'src/main', 'src/shared']),
      'app/tsconfig.e2e.json': config(['e2e']),
      'app/src/renderer/ok.ts': 'export const r = 1;\n',
      'app/src/main/ok.ts': 'export const m = 1;\n',
      'app/e2e/ok.ts': 'export const e = 1;\n',
    });
  };
  const configsRun = (text) => /tsc -p ([^,]+(?:, [^,]+\.json)*), \d/.exec(text)?.[1].split(', ') ?? [];

  it('runs only the tsconfig that includes a renderer file', () => {
    const r = tsApp();
    write(r, 'app/src/renderer/bad.ts', "export const s: number = 'text';\n");
    const text = context(edited(r, 'app/src/renderer/bad.ts'));
    assert.match(text, /app\/src\/renderer\/bad\.ts\(1,14\)/);
    assert.deepEqual(configsRun(text), ['app/tsconfig.web.json']);
  });

  it('runs every tsconfig that includes a shared file, and only those', () => {
    const r = tsApp();
    write(r, 'app/src/shared/bad.ts', "export const s: number = 'text';\n");
    const text = context(edited(r, 'app/src/shared/bad.ts'));
    assert.match(text, /app\/src\/shared\/bad\.ts\(1,14\)/);
    assert.deepEqual(configsRun(text), ['app/tsconfig.node.json', 'app/tsconfig.web.json']);
  });

  it('stops a check at its time budget and says so, without blocking', () => {
    const r = tsPackage();
    write(r, 'pkg/src/bad.ts', "export const s: number = 'text';\n");
    const started = Date.now();
    const out = edited(r, 'pkg/src/bad.ts', { env: { OMNI_AFTER_EDIT_BUDGET_MS: '1' } });
    assert.ok(Date.now() - started < 5000);
    assert.equal(out.status, 0);
    assert.equal(out.json?.decision, undefined);
    assert.match(context(out), /stopped at the 0\.0 s budget/);
  });

  it('returns a broken SQL file\'s error', () => {
    const r = makeRepo({});
    write(r, 'supabase/migrations/20990101000000_x.sql', 'select 1;\ncreate tabel t (id int);\n');
    const out = edited(r, 'supabase/migrations/20990101000000_x.sql');
    assert.equal(out.status, 0);
    assert.match(context(out), /20990101000000_x\.sql:2:1/);
    assert.match(context(out), /syntax error at or near "tabel"/);
  });

  it('returns nothing for a clean SQL file', () => {
    const r = makeRepo({});
    write(r, 'supabase/migrations/20990101000000_x.sql', 'create table t (id int primary key);\nselect id from t;\n');
    const out = edited(r, 'supabase/migrations/20990101000000_x.sql');
    assert.equal(out.status, 0);
    assert.equal(out.stdout, '');
  });

  it('returns a broken Kotlin file\'s error', () => {
    const r = makeRepo({});
    write(r, 'apps/android/app/src/main/java/A.kt', 'class A {\n  fun f() {\n    if (true) {\n  }\n}\n');
    const out = edited(r, 'apps/android/app/src/main/java/A.kt');
    assert.equal(out.status, 0);
    assert.match(context(out), /A\.kt:1:9: '\{' is never closed/);
  });

  it('returns nothing for a clean Kotlin file with brackets inside strings, templates, comments and literals', () => {
    const r = makeRepo({});
    const src = [
      'package a',
      '/* outer /* nested } */ still a comment ( */',
      'class A {',
      '  // a line comment with } and "',
      '  val s = "brace } paren ( and ${mapOf(1 to "x}").size} done \\" quote"',
      '  val raw = """',
      '    multi } line ${listOf("[").first()} ""',
      '  """"',
      "  val c = '}'",
      "  val q = '\\''",
      '  fun `name with ) in it`() = arrayOf(1)[0]',
      '}',
      '',
    ].join('\n');
    write(r, 'apps/android/app/src/main/java/A.kt', src);
    const out = edited(r, 'apps/android/app/src/main/java/A.kt');
    assert.equal(out.status, 0);
    assert.equal(out.stdout, '');
  });

  it('names a closing bracket that does not match its opener', () => {
    const r = makeRepo({});
    write(r, 'apps/android/build.gradle.kts', 'android {\n  defaultConfig(\n    minSdk = 26\n  }\n}\n');
    assert.match(context(edited(r, 'apps/android/build.gradle.kts')), /build\.gradle\.kts:4:3: '\}' does not match '\(' opened at 2:16/);
  });
});
