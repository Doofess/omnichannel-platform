// Unit tests for the observances generator (plan 22, Task 3). Run by `node --test` through the gate (test:hooks).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { MONTHS, generate, hebrewOf, toSql } from './generate.mjs';

const rows = generate(2026, 2029);
const SCRIPT = fileURLToPath(new URL('./generate.mjs', import.meta.url));

// The plan's verification dates (docs/superpowers/plans/2026-10-27-colours-and-holidays.md, "Fixed values"):
// [key, civil date, shift].
const VERIFIED = [
  ['oct7_memorial', '2026-10-05', 'none'],
  ['oct7_memorial', '2027-10-25', 'none'],
  ['oct7_memorial', '2028-10-15', 'later'],
  ['oct7_memorial', '2029-10-03', 'none'],
  ['rabin_day', '2026-10-22', 'earlier'],
  ['rabin_day', '2027-11-11', 'earlier'],
  ['rabin_day', '2028-11-01', 'none'],
  ['rabin_day', '2029-10-21', 'none'],
  ['yom_hashoah', '2026-04-14', 'none'],
  ['yom_hashoah', '2027-05-04', 'none'],
  ['yom_hashoah', '2028-04-24', 'later'],
  ['yom_hashoah', '2029-04-12', 'none'],
  ['yom_hazikaron', '2026-04-21', 'none'],
  ['yom_hazikaron', '2027-05-11', 'none'],
  ['yom_hazikaron', '2028-05-01', 'later'],
  ['yom_hazikaron', '2029-04-18', 'earlier'],
  ['yom_haatzmaut', '2026-04-22', 'none'],
  ['yom_haatzmaut', '2027-05-12', 'none'],
  ['yom_haatzmaut', '2028-05-02', 'later'],
  ['yom_haatzmaut', '2029-04-19', 'earlier'],
  ['taanit_esther', '2028-03-09', 'earlier'],
  ['tzom_gedaliah', '2028-09-24', 'later'],
  ['tzom_tammuz', '2029-07-01', 'later'],
  ['tisha_bav', '2029-07-22', 'later'],
  ['tisha_bav_eve', '2029-07-21', 'none'], // the eve is derived (the day before the observed fast), not moved by law
  ['tisha_bav_eve', '2026-07-22', 'none'],
  ['tisha_bav', '2026-07-23', 'none'],
  ['tisha_bav', '2027-08-12', 'none'],
  ['tisha_bav', '2028-08-01', 'none'],
  ['asara_betevet', '2026-12-20', 'none'],
  ['asara_betevet', '2028-01-09', 'none'],
  ['asara_betevet', '2028-12-28', 'none'],
  ['asara_betevet', '2029-12-16', 'none'],
];

const find = (key, date) => rows.find((r) => r.key === key && r.startsOn <= date && date <= r.endsOn);

test('every verification date comes out with its key and shift', () => {
  for (const [key, date, shift] of VERIFIED) {
    const r = find(key, date);
    assert.ok(r, `${key} on ${date} is missing`);
    assert.equal(r.startsOn, date, `${key} ${date} starts there`);
    assert.equal(r.shift, shift, `${key} ${date} shift`);
  }
});

test('no key repeats on one start date and every span is ordered', () => {
  const seen = new Set();
  for (const r of rows) {
    const id = `${r.key}|${r.startsOn}`;
    assert.ok(!seen.has(id), `duplicate ${id}`);
    seen.add(id);
    assert.ok(r.endsOn >= r.startsOn);
  }
});

test('there is no Asara BeTevet in 2027', () => {
  assert.deepEqual(rows.filter((r) => r.key === 'asara_betevet' && r.startsOn.startsWith('2027')), []);
});

test('Chanukah 2026 is one span from 2026-12-05 to 2026-12-12', () => {
  assert.deepEqual(
    rows.filter((r) => r.key === 'chanukah' && r.startsOn.startsWith('2026')).map((r) => [r.startsOn, r.endsOn]),
    [['2026-12-05', '2026-12-12']],
  );
});

test('Chanukah of 2027 crosses the civil year as one span', () => {
  assert.deepEqual(
    rows.filter((r) => r.key === 'chanukah' && r.startsOn.startsWith('2027')).map((r) => [r.startsOn, r.endsOn]),
    [['2027-12-25', '2028-01-01']],
  );
});

test('Pesach 2026 starts 2026-04-02; Chol HaMoed and the seventh day follow', () => {
  assert.deepEqual(find('pesach', '2026-04-02'), {
    key: 'pesach', startsOn: '2026-04-02', endsOn: '2026-04-02', shift: 'none', showHebrewDate: false, scope: 'israel',
  });
  assert.equal(find('pesach_chol_hamoed', '2026-04-03')?.endsOn, '2026-04-07');
  assert.equal(find('pesach_seventh', '2026-04-08')?.startsOn, '2026-04-08');
});

test('Sukkot Chol HaMoed runs 16 to 21 Tishrei (Hoshana Rabba included)', () => {
  assert.equal(find('sukkot_chol_hamoed', '2026-09-27')?.endsOn, '2026-10-02');
  assert.equal(find('simchat_torah', '2026-10-03')?.startsOn, '2026-10-03');
});

test('Rosh Hashana is one two-day span', () => {
  const r = find('rosh_hashana', '2026-09-12');
  assert.deepEqual([r?.startsOn, r?.endsOn], ['2026-09-12', '2026-09-13']);
});

test('only an unshifted Tisha BAv carries a Hebrew date', () => {
  const tisha = rows.filter((r) => r.key === 'tisha_bav');
  assert.equal(tisha.length, 4);
  for (const r of tisha) assert.equal(r.showHebrewDate, r.shift === 'none', r.startsOn);
  assert.equal(find('tisha_bav', '2026-07-23').showHebrewDate, true);
  assert.equal(find('tisha_bav', '2029-07-22').showHebrewDate, false);
  assert.deepEqual(rows.filter((r) => r.showHebrewDate && r.key !== 'tisha_bav'), []);
});

test('Shushan Purim is stored only for walled cities', () => {
  const shushan = rows.filter((r) => r.key === 'shushan_purim');
  assert.equal(shushan.length, 4);
  assert.ok(shushan.every((r) => r.scope === 'walled_cities'));
  assert.ok(rows.filter((r) => r.key !== 'shushan_purim').every((r) => r.scope === 'israel'));
});

test('Purim of the leap year 5787 is on 14 Adar II, not on 14 Adar I; 5788 is a plain year', () => {
  assert.equal(find('purim', '2027-03-23')?.startsOn, '2027-03-23');
  assert.equal(find('taanit_esther', '2027-03-22')?.startsOn, '2027-03-22');
  assert.deepEqual(rows.filter((r) => r.startsOn >= '2027-02-01' && r.startsOn <= '2027-03-10' && r.key !== 'tu_bishvat'), []);
  assert.equal(find('purim', '2028-03-12')?.startsOn, '2028-03-12');
});

test('every key is in the allowed list and every key appears', () => {
  const ALLOWED = [
    'rosh_hashana_eve', 'rosh_hashana', 'tzom_gedaliah', 'yom_kippur_eve', 'yom_kippur', 'sukkot_eve', 'sukkot',
    'sukkot_chol_hamoed', 'simchat_torah', 'chanukah', 'asara_betevet', 'tu_bishvat', 'taanit_esther', 'purim',
    'shushan_purim', 'pesach_eve', 'pesach', 'pesach_chol_hamoed', 'pesach_seventh', 'yom_hashoah', 'yom_hazikaron',
    'yom_haatzmaut', 'lag_baomer', 'yom_yerushalayim', 'shavuot_eve', 'shavuot', 'tzom_tammuz', 'tisha_bav_eve',
    'tisha_bav', 'tu_bav', 'rabin_day', 'oct7_memorial',
  ];
  assert.deepEqual([...new Set(rows.map((r) => r.key))].sort(), [...ALLOWED].sort());
});

test('every row lies inside the requested years and the output is sorted', () => {
  for (const r of rows) assert.ok(r.startsOn >= '2026-01-01' && r.endsOn <= '2029-12-31', r.key);
  const sorted = [...rows].sort((a, b) => (a.startsOn + a.key < b.startsOn + b.key ? -1 : 1));
  assert.deepEqual(rows, sorted);
});

test("Node's ICU names the Hebrew months as the generator expects", () => {
  const seen = new Set();
  for (let ms = Date.UTC(2026, 0, 1, 12); ms <= Date.UTC(2029, 11, 31, 12); ms += 86400000) seen.add(hebrewOf(ms).month);
  // 5787 is a leap year (Adar I and Adar II); 5788 and 5789 are plain years (Adar)
  assert.deepEqual([...seen].sort(), [...MONTHS].sort());
  assert.deepEqual(hebrewOf(Date.UTC(2026, 6, 23, 12)), { month: 'Av', day: 9, year: 5786 });
  assert.equal(hebrewOf(Date.UTC(2027, 1, 15, 12)).month, 'Adar I');
  assert.equal(hebrewOf(Date.UTC(2027, 2, 23, 12)).month, 'Adar II');
  assert.equal(hebrewOf(Date.UTC(2028, 2, 12, 12)).month, 'Adar');
});

test('the command prints the INSERT, is deterministic and checks its arguments', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const a = run('2026', '2029');
  assert.equal(a.status, 0, a.stderr);
  assert.equal(a.stdout, run('2026', '2029').stdout);
  assert.equal(a.stdout, toSql(rows));
  assert.match(a.stdout, /^INSERT INTO app\.observances \(key, starts_on, ends_on, shift, show_hebrew_date, scope\) VALUES\n/);
  assert.ok(!a.stdout.includes("'shushan_purim', '2026-03-04', '2026-03-04', 'none', false, 'israel'"));
  assert.ok(a.stdout.includes("('tisha_bav', '2029-07-22', '2029-07-22', 'later', false, 'israel')"));
  assert.equal(run('2029').status, 2);
});

test('a year whose 24 Tishrei is a Thursday is refused, pointing at the doc note', () => {
  // 24 Tishrei can only be Monday, Wednesday, Thursday or Shabbat; the law leaves a Thursday open (2045-10-05 is the first).
  assert.throws(() => generate(2045, 2045), /24 Tishrei.*Thursday.*ISRAELI_HOLIDAYS\.md/s);
  assert.throws(() => generate(2026, 2050), /2045-10-05/);
  assert.doesNotThrow(() => generate(2026, 2029));
});
