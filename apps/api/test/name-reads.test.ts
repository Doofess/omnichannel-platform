import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

// L16, Task 5: no SQL in apps/api/src reads `display_name` of app.customers or app.staff_members straight. A person name
// shown to a viewer goes through `app.shown_name(name_he, name_en)`, so it follows the viewer's language. The column
// `display_name` stays a Hebrew-first copy for older code only. Results of functions such as `branch_team` and
// `member_provider_directory` are not bound to those tables, so they are not flagged.

const SRC = join(import.meta.dirname, '..', 'src');

// Explicit and minimal; each entry needs a written reason.
const EXEMPT_FILES: readonly string[] = [
  'local-seed/notices.ts', // synthetic seed data
  'local-seed/write.ts', // synthetic seed data
];
// Task 6 (the worker) reads both names and picks one itself. Emptied, and the constant removed, there.
const PENDING_TASK_6: readonly string[] = ['worker/handlers.ts', 'worker/recipients.ts'];

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.ts') ? [join(dir, e.name)] : [],
  );
}

/** The text of every `sql` template literal in a file, with the line it starts on. Comment lines are blanked first. */
function sqlTemplates(source: string): { line: number; text: string }[] {
  const code = source
    .split('\n')
    .map((l) => (/^\s*(\/\/|\*|\/\*)/.test(l) ? '' : l))
    .join('\n');
  const out: { line: number; text: string }[] = [];
  const start = /\bsql\s*`/g;
  for (let m = start.exec(code); m !== null; m = start.exec(code)) {
    let i = m.index + m[0].length;
    let depth = 0;
    const from = i;
    for (; i < code.length; i++) {
      const ch = code[i];
      if (ch === '\\') i++;
      else if (ch === '$' && code[i + 1] === '{') depth++;
      else if (ch === '}' && depth > 0) depth--;
      else if (ch === '`' && depth === 0) break;
    }
    out.push({ line: code.slice(0, m.index).split('\n').length, text: code.slice(from, i) });
  }
  return out;
}

const NOT_AN_ALIAS = /^(where|join|on|set|for|order|group|limit|left|inner|cross|using|from)$/i;

describe('person names in apps/api/src', () => {
  it('no SQL reads display_name of a customer or staff member straight', () => {
    const hits: string[] = [];
    for (const file of walk(SRC)) {
      const rel = relative(SRC, file).split(sep).join('/');
      if (EXEMPT_FILES.includes(rel) || PENDING_TASK_6.includes(rel)) continue;
      for (const t of sqlTemplates(readFileSync(file, 'utf8'))) {
        if (/^\s*insert\b/i.test(t.text)) continue;
        const aliases = new Set<string>();
        for (const m of t.text.matchAll(/app\.(?:customers|staff_members)\s+(?:as\s+)?(\w+)/g)) {
          const alias = m[1]!;
          if (!NOT_AN_ALIAS.test(alias)) aliases.add(alias);
        }
        const names = /app\.(?:customers|staff_members)\b/.test(t.text);
        for (const a of aliases) {
          if (new RegExp('\\b' + a + '\\.display_name\\b').test(t.text)) hits.push(`${rel}:${String(t.line)}: ${a}.display_name`);
        }
        if (names && aliases.size === 0 && /(^|[^.\w])display_name\b/.test(t.text)) hits.push(`${rel}:${String(t.line)}: display_name`);
      }
    }
    expect(hits).toEqual([]);
  });
});
