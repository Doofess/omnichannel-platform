// Unit tests for the localities generator (staff address fields plan, Task 1). Run by `node --test` through the gate (test:hooks).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { clean, load, toSql } from './generate.mjs';

const rows = load();
const MIGRATION = fileURLToPath(
  new URL('../../supabase/migrations/20261123000300_staff_address_fields.sql', import.meta.url),
);

const rec = (code, name_he, name_en = '') => ({ code: String(code), name_he, name_en });
const en = (name_en) => clean([rec(1, 'א', name_en)])[0].name_en;

test('the snapshot loads 1316 rows, 27 without an English name', () => {
  assert.equal(rows.length, 1316);
  assert.equal(rows.filter((r) => r.name_en === null).length, 27);
});

test('no two rows share an English name, ignoring case', () => {
  const seen = new Map();
  for (const r of rows) {
    if (r.name_en === null) continue;
    const key = r.name_en.toLowerCase();
    assert.ok(!seen.has(key), `${r.code} and ${seen.get(key)} share "${r.name_en}"`);
    seen.set(key, r.code);
  }
});

test('the eight codes that shared an English name have none, and keep their Hebrew names', () => {
  for (const code of [44, 1136, 968, 1342, 970, 1346, 986, 1321]) {
    const r = rows.find((x) => x.code === code);
    assert.equal(r.name_en, null, `code ${code}`);
    assert.ok(r.name_he.length > 0, `code ${code}`);
  }
  assert.notEqual(rows.find((x) => x.code === 44).name_he, rows.find((x) => x.code === 1136).name_he);
});

test('rows sharing an English name (any case) lose it; a third row keeps its own', () => {
  const out = clean([rec(1, 'א', 'ZOHAR'), rec(2, 'ב', 'Zohar'), rec(3, 'ג', 'Other')]);
  assert.deepEqual(
    out.map((r) => [r.code, r.name_en]),
    [
      [1, null],
      [2, null],
      [3, 'Other'],
    ],
  );
});

test('known codes', () => {
  const by = (c) => rows.find((r) => r.code === c);
  assert.deepEqual(
    { name_he: by(3000).name_he, name_en: by(3000).name_en },
    { name_he: 'ירושלים', name_en: 'Jerusalem' },
  );
  assert.deepEqual(
    { name_he: by(5000).name_he, name_en: by(5000).name_en },
    { name_he: 'תל אביב - יפו', name_en: 'Tel Aviv - Yafo' },
  );
  assert.ok(by(4000));
});

test('codes are unique positive integers, sorted', () => {
  assert.equal(new Set(rows.map((r) => r.code)).size, rows.length);
  assert.ok(rows.every((r) => Number.isInteger(r.code) && r.code > 0));
  assert.deepEqual(
    rows.map((r) => r.code),
    rows.map((r) => r.code).sort((a, b) => a - b),
  );
});

test('names are clean', () => {
  for (const r of rows) {
    for (const n of [r.name_he, r.name_en]) {
      if (n === null) continue;
      assert.equal(n, n.trim(), `padding in ${r.code}`);
      assert.ok(!n.includes('  '), `double space in ${r.code}`);
      assert.ok(!/[^ (]\(/.test(n), `bracket spacing in ${r.code}`);
    }
    if (r.name_en !== null) {
      // The 20-character cut applies to the source; the space added before a bracket may make one 20 or 21 long.
      assert.ok(r.name_en.length < 20 || / \(/.test(r.name_en), `long English name in ${r.code}`);
      assert.ok(
        r.name_en !== r.name_en.toUpperCase() || !/[A-Za-z]/.test(r.name_en),
        `English name in capitals in ${r.code}`,
      );
    }
  }
});

test('code 0 and a blank Hebrew name are dropped', () => {
  assert.deepEqual(clean([rec(0, 'לא רשום'), rec(7, '   '), rec(8, 'ב', 'B')]).map((r) => r.code), [8]);
});

test('a duplicate code throws', () => {
  assert.throws(() => clean([rec(5, 'א'), rec(5, 'ב')]), Error);
});

test('English names get normal capitals', () => {
  assert.equal(en('TEL AVIV - YAFO'), 'Tel Aviv - Yafo');
  assert.equal(en('KINNERET(QEVUZA)'), 'Kinneret (Qevuza)');
  assert.equal(en("ABU JUWEI'ID"), "Abu Juwei'id");
  assert.equal(en("BEN SHEMEN(K.NO'AR)"), "Ben Shemen (K.no'ar)");
  assert.equal(en("EN HAROD (ME'UHAD)"), "En Harod (Me'uhad)");
  assert.equal(en('   '), null);
  assert.equal(en('ABCDEFGHIJKLMNOPQRST'), null);
});

test('Hebrew bracket spacing', () => {
  assert.equal(clean([rec(1, 'קרית יערים(מוסד)')])[0].name_he, 'קרית יערים (מוסד)');
});

test('toSql quotes and NULLs', () => {
  const sql = toSql([
    { code: 2, name_he: "ג'ת", name_en: null },
    { code: 1, name_he: 'א', name_en: "O'X" },
  ]);
  assert.ok(sql.includes("(2, 'ג''ת', NULL)"));
  assert.ok(sql.includes("(1, 'א', 'O''X')"));
  assert.ok(sql.startsWith('INSERT INTO app.localities (code, name_he, name_en) VALUES\n'));
  assert.ok(sql.indexOf('(1,') < sql.indexOf('(2,'));
  assert.ok(sql.endsWith(';\n'));
});

test('the migration contains the generated insert', { skip: !existsSync(MIGRATION) }, () => {
  assert.ok(readFileSync(MIGRATION, 'utf8').includes(toSql(load())));
});
