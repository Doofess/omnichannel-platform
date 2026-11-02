import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// Plan 30, Task 4: no role name is written as a string literal in apps/api/src, in TypeScript or in SQL text. A role
// check goes through `can()`, `isManagerFamily()` or a constant from roles.ts (`ROLE.trainer`); a provider kind goes
// through `PROVIDER_KIND`.

const SRC = join(import.meta.dirname, '..', 'src');
const ROLE_NAMES = ['trainer', 'consultant', 'receptionist', 'manager', 'vice_manager', 'fitness_manager', 'area_manager', 'chain_admin'];
const LITERAL = new RegExp('([\'"\\u0060])(' + ROLE_NAMES.join('|') + ')\\1');

// Explicit and minimal; each entry needs a written reason. Nothing is exempt: auth/actor.ts derives its list from
// STAFF_ROLES and db/client.ts derives ActingRole from StaffRole.
const EXEMPT_FILES: readonly string[] = [];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  );
}

describe('role literals in apps/api/src', () => {
  it('there are none outside the explicit exemptions', () => {
    const hits: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file).split(sep).join('/');
      if (EXEMPT_FILES.includes(rel)) continue;
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (/^\s*(\/\/|\*|\/\*)/.test(line)) return; // comments may name roles
          if (LITERAL.test(line.replace(/\s\/\/.*$/, ''))) hits.push(rel + ':' + String(i + 1) + ': ' + line.trim());
        });
    }
    expect(hits).toEqual([]);
  });
});
