import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { titleCase } from '@omni/booking-domain';
import { en, he } from '../src/index.js';
import { SENTENCE_TITLES, TITLE_KEYS, TITLE_PAIRS, TOOLTIP_KEYS } from './titles.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const titleOrSentence = new Set([...TITLE_KEYS, ...SENTENCE_TITLES]);
const known = new Set<string>(Object.keys(en));
const text = (key: string) => (en as Record<string, string>)[key]!;
const heRaw = (key: string) => JSON.stringify((he as Record<string, unknown>)[key]);

/** The text of a prop value from `from` on, up to the first top-level `,` or the bracket that closes it. */
function valueFrom(line: string, from: number): string {
  let depth = 0;
  for (let i = from; i < line.length; i++) {
    const ch = line[i]!;
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) {
      if (depth === 0) return line.slice(from, i);
      depth--;
    } else if (ch === ',' && depth === 0) return line.slice(from, i);
  }
  return line.slice(from);
}

function walk(dir: string, ext: string, skip: (p: string) => boolean = () => false): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (skip(p)) continue;
    if (entry.isDirectory()) out.push(...walk(p, ext, skip));
    else if (entry.name.endsWith(ext)) out.push(p);
  }
  return out;
}

describe('English titles are in Title Case (S13, D521)', () => {
  it('every listed key exists, and no key is both a title and a sentence title', () => {
    for (const key of [...TITLE_KEYS, ...SENTENCE_TITLES, ...TOOLTIP_KEYS]) expect(known.has(key), key).toBe(true);
    for (const [button, title] of TITLE_PAIRS) {
      expect(known.has(button), button).toBe(true);
      expect(known.has(title), title).toBe(true);
    }
    for (const key of TITLE_KEYS) expect(SENTENCE_TITLES.includes(key), key).toBe(false);
  });

  it('every title key is already in Title Case', () => {
    for (const key of TITLE_KEYS) expect(titleCase(text(key)), key).toBe(text(key));
  });

  it('every key ending in Title or .title is listed', () => {
    for (const key of Object.keys(en)) {
      if (/(Title|\.title)$/.test(key)) expect(titleOrSentence.has(key), key).toBe(true);
    }
  });

  it('a button and the title of the window it opens say the same words and the same Hebrew', () => {
    for (const [button, title] of TITLE_PAIRS) {
      expect(text(title).toLowerCase(), `${button} / ${title}`).toBe(text(button).toLowerCase());
      expect(heRaw(title), `${button} / ${title} (he)`).toBe(heRaw(button));
      expect(titleOrSentence.has(title), title).toBe(true);
    }
  });

  // The two source scans see one-line forms only: a title written over several lines is not checked.
  it('Windows: every key drawn as a title is a listed title', () => {
    const allowed = new Set([...TITLE_KEYS, ...SENTENCE_TITLES, ...TOOLTIP_KEYS]);
    const bad: string[] = [];
    for (const file of walk(join(ROOT, 'apps/desktop/src/renderer'), '.tsx')) {
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        for (const start of line.matchAll(/\btitle=\{/g)) {
          const value = valueFrom(line, start.index! + start[0].length);
          for (const m of value.matchAll(/['"`]([A-Za-z0-9]+(?:\.[A-Za-z0-9]+)+)['"`]/g)) {
            if (known.has(m[1]!) && !allowed.has(m[1]!)) bad.push(`${file}:${i + 1} ${m[1]}`);
          }
        }
      });
    }
    expect(bad).toEqual([]);
  });

  it('phone: every key drawn as a title is a listed title', () => {
    const generated = readFileSync(join(ROOT, 'apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt'), 'utf8');
    const keyOf = new Map<string, string>();
    for (const m of generated.matchAll(/const val ([A-Z0-9_]+) = "([^"]+)"/g)) keyOf.set(m[1]!, m[2]!);
    const stringsDir = join('dev', 'omni', 'pilot', 'strings');
    const bad: string[] = [];
    for (const file of walk(join(ROOT, 'apps/android/app/src/main/kotlin/dev/omni/pilot'), '.kt', (p) => p.includes(stringsDir))) {
      readFileSync(file, 'utf8').split(/\r?\n/).forEach((line, i) => {
        for (const start of line.matchAll(/\btitle\s*=\s*/g)) {
          const value = valueFrom(line, start.index! + start[0].length);
          for (const m of value.matchAll(/K\.([A-Z0-9_]+)/g)) {
            const key = keyOf.get(m[1]!);
            if (key && !titleOrSentence.has(key)) bad.push(`${file}:${i + 1} ${key}`);
          }
        }
      });
    }
    expect(bad).toEqual([]);
  });
});
