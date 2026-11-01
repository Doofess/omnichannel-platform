import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/** SMS-era and step-up names must not survive in shipped source (D200-D202). */
const OLD = /sms|step.?up/i;
const ROOT = resolve(import.meta.dirname, '..', '..', '..');

function srcRoots(): string[] {
  const roots = [join(ROOT, 'apps', 'api', 'src'), join(ROOT, 'apps', 'desktop', 'src')];
  for (const p of readdirSync(join(ROOT, 'packages'))) {
    const s = join(ROOT, 'packages', p, 'src');
    try {
      if (statSync(s).isDirectory()) roots.push(s);
    } catch {
      /* package without src */
    }
  }
  return roots;
}

function walk(dir: string, out: string[]): void {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else out.push(p);
  }
}

describe('source naming guard', () => {
  it('no src path or line names SMS or step-up', () => {
    const files: string[] = [];
    for (const r of srcRoots()) walk(r, files);
    expect(files.length).toBeGreaterThan(20);
    const hits: string[] = [];
    for (const f of files) {
      const rel = relative(ROOT, f);
      if (OLD.test(rel)) hits.push(`path: ${rel}`);
      readFileSync(f, 'utf8')
        .split(/\r?\n/)
        .forEach((line, i) => {
          if (OLD.test(line) && !line.includes('naming-guard: allow')) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
