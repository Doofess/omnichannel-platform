// Turns scripts/localities/snapshot.json (downloaded data, parsed only as JSON) into the INSERT for app.localities.
// `node scripts/localities/generate.mjs` prints the SQL. Staff address fields plan, Task 1.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DEFAULT_PATH = fileURLToPath(new URL('./snapshot.json', import.meta.url));

const tidy = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const spaceBracket = (s) => s.replace(/([^ (])\(/g, '$1 (');

function capitalise(s) {
  return s
    .split(/([ -])/)
    .map((run) => {
      if (run === ' ' || run === '-') return run;
      let seen = false;
      let prev = '';
      let out = '';
      for (const ch of run) {
        if (/[A-Za-z]/.test(ch)) {
          out += !seen || prev === '(' ? ch.toUpperCase() : ch.toLowerCase();
          seen = true;
        } else out += ch;
        prev = ch;
      }
      return out;
    })
    .join('');
}

function cleanEnglish(raw) {
  const src = String(raw ?? '').trim();
  if (src === '' || src.length >= 20) return null;
  const spaced = spaceBracket(tidy(src)).replace(/\( +/g, '(');
  return capitalise(spaced);
}

export function clean(records) {
  const seen = new Set();
  const out = [];
  for (const r of records) {
    const codeText = tidy(r.code);
    const code = /^\d+$/.test(codeText) ? Number(codeText) : NaN;
    const name_he = spaceBracket(tidy(r.name_he));
    if (!Number.isInteger(code) || code <= 0 || name_he === '') continue;
    if (seen.has(code)) throw new Error(`duplicate locality code ${code}`);
    seen.add(code);
    out.push({ code, name_he, name_en: cleanEnglish(r.name_en) });
  }
  // An English name that more than one row ends up with is ambiguous: every row that has it shows its Hebrew name instead.
  const counts = new Map();
  for (const r of out) {
    if (r.name_en !== null) counts.set(r.name_en.toLowerCase(), (counts.get(r.name_en.toLowerCase()) ?? 0) + 1);
  }
  for (const r of out) {
    if (r.name_en !== null && counts.get(r.name_en.toLowerCase()) > 1) r.name_en = null;
  }
  return out.sort((a, b) => a.code - b.code);
}

export function load(path = DEFAULT_PATH) {
  return clean(JSON.parse(readFileSync(path, 'utf8')).records);
}

const q = (s) => `'${s.replaceAll("'", "''")}'`;

export function toSql(rows) {
  const lines = [...rows]
    .sort((a, b) => a.code - b.code)
    .map((r) => `(${r.code}, ${q(r.name_he)}, ${r.name_en === null ? 'NULL' : q(r.name_en)})`);
  return `INSERT INTO app.localities (code, name_he, name_en) VALUES\n${lines.join(',\n')};\n`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.stdout.write(toSql(load()));
}
