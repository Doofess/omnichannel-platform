// Israeli observances table generator (plan 22, Task 3, rulings 7-8; D212).
//
// Prints the SQL INSERT for app.observances for a range of civil years:
//   node scripts/observances/generate.mjs 2026 2029 > rows.sql
//
// It uses only Intl's Hebrew calendar (Node's ICU). It walks every civil day of Asia/Jerusalem, reads the Hebrew
// month and day, and applies the Israel (one-day Yom Tov) calendar and the legal shift rules below. No third-party
// calendar code is used or copied (@hebcal/core is GPL and is run only outside the repo as a cross-check).
//
// Shift rules (docs/research/ISRAELI_HOLIDAYS.md, "Generated table 2026-2029"). "dow" is the civil weekday of the
// nominal Hebrew date, 0 = Sunday ... 6 = Saturday.
//   Erev Tisha B'Av 8 Av, but the day before the observed fast: Friday 8 Av (9 Av is Shabbat) -> Shabbat. It is derived
//                  from the fast, not moved by law, so its shift stays 'none'.
//   Fasts          3 Tishrei, 17 Tammuz, 9 Av: Shabbat -> Sunday (later). 13 Adar (Adar II in a leap year): Shabbat
//                  -> the Thursday before (earlier). 10 Tevet never falls on Shabbat.
//   Yom HaShoah    27 Nisan: Friday -> Thursday (earlier); Sunday -> Monday (later).
//   Zikaron and    keyed off the weekday of 5 Iyar: Friday or Saturday -> Independence Day on the Thursday before and
//   Ha'atzmaut     Zikaron the day before it (earlier); Monday -> Zikaron on Monday 5 Iyar and Independence Day on
//                  Tuesday (later).
//   Rabin day      12 Heshvan: Friday or Shabbat -> the Thursday before (earlier). Law of 1997, section 1(b).
//   7 October      24 Tishrei: Shabbat -> Sunday (later). Law of 22.7.2026, section 3(a). 24 Tishrei is only ever a
//                  Monday, Wednesday, Thursday or Shabbat (Rosh Hashana is never a Sunday, Wednesday or Friday), so the
//                  law's "day before the rest day" case is a Thursday, which this generator refuses to guess (it throws;
//                  see "Revisit before generating a year" in docs/research/ISRAELI_HOLIDAYS.md).
// A shifted day keeps its key and carries shift 'later' or 'earlier'; no Hebrew date is shown on it.

import { pathToFileURL } from 'node:url';

const ZONE = 'Asia/Jerusalem';
const HEBREW = new Intl.DateTimeFormat('en-u-ca-hebrew', {
  month: 'long',
  day: 'numeric',
  year: 'numeric',
  timeZone: ZONE,
});

/** The Hebrew month names Node's ICU prints. Pinned by the unit test; an unknown name aborts generation. */
export const MONTHS = [
  'Tishri', 'Heshvan', 'Kislev', 'Tevet', 'Shevat', 'Adar I', 'Adar II', 'Adar',
  'Nisan', 'Iyar', 'Sivan', 'Tamuz', 'Av', 'Elul',
];

const DAY_MS = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

/** A civil date as a UTC-noon instant: the same civil day in Asia/Jerusalem, far from any midnight. */
const noon = (y, m, d) => Date.UTC(y, m - 1, d, 12);

/** Hebrew month, day and year of a civil day (an instant at UTC noon). */
export function hebrewOf(ms) {
  const parts = Object.fromEntries(HEBREW.formatToParts(new Date(ms)).map((p) => [p.type, p.value]));
  if (!MONTHS.includes(parts.month)) throw new Error(`unknown Hebrew month name "${parts.month}" on ${iso(ms)}`);
  return { month: parts.month, day: Number(parts.day), year: Number(parts.year) };
}

/**
 * Observances of one civil day (its nominal Hebrew date): `[key, offsetDays, shift, extraSpanDays, scope]`. The offset
 * moves the nominal date to the observed one; `extraSpanDays` makes a span of that many further consecutive days.
 */
function observancesOn({ month, day }, dow, ms) {
  const out = [];
  const add = (key, offset = 0, shift = 'none', span = 0, scope = 'israel') => out.push({ key, offset, shift, span, scope });
  const later = (key, n, span = 0) => add(key, n, 'later', span);
  const earlier = (key, n) => add(key, -n, 'earlier');
  const adar = month === 'Adar' || month === 'Adar II'; // Adar I of a leap year has none of these days

  if (month === 'Elul' && day === 29) add('rosh_hashana_eve');
  if (month === 'Tishri') {
    if (day === 1) add('rosh_hashana', 0, 'none', 1); // 1 and 2 Tishrei
    if (day === 3) (dow === 6 ? later('tzom_gedaliah', 1) : add('tzom_gedaliah'));
    if (day === 9) add('yom_kippur_eve');
    if (day === 10) add('yom_kippur');
    if (day === 14) add('sukkot_eve');
    if (day === 15) add('sukkot');
    if (day === 16) add('sukkot_chol_hamoed', 0, 'none', 5); // 16-21 Tishrei, the last day is Hoshana Rabba
    if (day === 22) add('simchat_torah');
    if (day === 24) {
      // Shabbat -> Sunday (+1). A Thursday (first in 2045) is the open case of the law's wording: stop, do not skip it.
      if (dow === 4) {
        throw new Error(
          `24 Tishrei falls on a Thursday (${iso(ms)}): the shift of the 7 October memorial day is not settled; ` +
            'see "Revisit before generating a year where 24 Tishrei falls on a Thursday" in docs/research/ISRAELI_HOLIDAYS.md',
        );
      }
      if (dow === 6) later('oct7_memorial', 1);
      else add('oct7_memorial');
    }
  }
  if (month === 'Heshvan' && day === 12) {
    if (dow === 5) earlier('rabin_day', 1);
    else if (dow === 6) earlier('rabin_day', 2);
    else add('rabin_day');
  }
  if (month === 'Kislev' && day === 25) add('chanukah', 0, 'none', 7);
  if (month === 'Tevet' && day === 10) add('asara_betevet');
  if (month === 'Shevat' && day === 15) add('tu_bishvat');
  if (adar && day === 13) (dow === 6 ? earlier('taanit_esther', 2) : add('taanit_esther'));
  if (adar && day === 14) add('purim');
  if (adar && day === 15) add('shushan_purim', 0, 'none', 0, 'walled_cities');
  if (month === 'Nisan') {
    if (day === 14) add('pesach_eve');
    if (day === 15) add('pesach');
    if (day === 16) add('pesach_chol_hamoed', 0, 'none', 4); // 16-20 Nisan
    if (day === 21) add('pesach_seventh');
    if (day === 27) {
      if (dow === 5) earlier('yom_hashoah', 1);
      else if (dow === 0) later('yom_hashoah', 1);
      else add('yom_hashoah');
    }
  }
  if (month === 'Iyar') {
    if (day === 5) {
      // Independence Day nominally 5 Iyar, Zikaron the day before
      if (dow === 5 || dow === 6) {
        const back = dow - 4; // Friday -> Thursday (1), Saturday -> Thursday (2)
        earlier('yom_haatzmaut', back);
        add('yom_hazikaron', -(back + 1), 'earlier'); // the day before Independence Day
      } else if (dow === 1) {
        later('yom_haatzmaut', 1); // Tuesday 6 Iyar
        add('yom_hazikaron', 0, 'later'); // Monday 5 Iyar (nominally 4 Iyar, a Sunday)
      } else {
        add('yom_haatzmaut');
        add('yom_hazikaron', -1);
      }
    }
    if (day === 18) add('lag_baomer');
    if (day === 28) add('yom_yerushalayim');
  }
  if (month === 'Sivan') {
    if (day === 5) add('shavuot_eve');
    if (day === 6) add('shavuot');
  }
  if (month === 'Tamuz' && day === 17) (dow === 6 ? later('tzom_tammuz', 1) : add('tzom_tammuz'));
  if (month === 'Av') {
    // the day before the fast: when 9 Av is Shabbat the fast moves to Sunday and the eve to Shabbat
    if (day === 8) add('tisha_bav_eve', dow === 5 ? 1 : 0); // Friday 8 Av: the fast moves to Sunday, the eve to Shabbat
    if (day === 9) (dow === 6 ? later('tisha_bav', 1) : add('tisha_bav'));
    if (day === 15) add('tu_bav');
  }
  return out;
}

/**
 * Rows for the civil years fromYear..toYear inclusive: `{ key, startsOn, endsOn, shift, showHebrewDate, scope }`,
 * one per span, sorted by start date then key.
 */
export function generate(fromYear, toYear) {
  const first = noon(fromYear, 1, 1);
  const last = noon(toYear, 12, 31);
  const days = []; // [civil ms, key, shift, scope] one per observed civil day
  // a week of margin each side so a shifted day whose nominal date is just outside the range is still found
  for (let ms = first - 8 * DAY_MS; ms <= last + 8 * DAY_MS; ms += DAY_MS) {
    const dow = new Date(ms).getUTCDay();
    for (const o of observancesOn(hebrewOf(ms), dow, ms)) {
      for (let i = 0; i <= o.span; i += 1) {
        const at = ms + (o.offset + i) * DAY_MS;
        if (at >= first && at <= last) days.push({ at, key: o.key, shift: o.shift, scope: o.scope });
      }
    }
  }
  days.sort((a, b) => a.at - b.at || (a.key < b.key ? -1 : 1));
  const rows = [];
  for (const d of days) {
    const open = rows.find((r) => r.key === d.key && r.scope === d.scope && r.shift === d.shift && r.end + DAY_MS === d.at);
    if (open) open.end = d.at;
    else rows.push({ key: d.key, start: d.at, end: d.at, shift: d.shift, scope: d.scope });
  }
  return rows
    .map((r) => ({
      key: r.key,
      startsOn: iso(r.start),
      endsOn: iso(r.end),
      shift: r.shift,
      showHebrewDate: r.key === 'tisha_bav' && r.shift === 'none',
      scope: r.scope,
    }))
    .sort((a, b) => (a.startsOn < b.startsOn ? -1 : a.startsOn > b.startsOn ? 1 : a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
}

/** The INSERT statement for the rows. */
export function toSql(rows) {
  const values = rows.map(
    (r) => `  ('${r.key}', '${r.startsOn}', '${r.endsOn}', '${r.shift}', ${r.showHebrewDate}, '${r.scope}')`,
  );
  return (
    'INSERT INTO app.observances (key, starts_on, ends_on, shift, show_hebrew_date, scope) VALUES\n' +
    values.join(',\n') +
    ';\n'
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [from, to] = process.argv.slice(2).map(Number);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) {
    console.error('usage: node scripts/observances/generate.mjs <fromYear> <toYear>');
    process.exit(2);
  }
  process.stdout.write(toSql(generate(from, to)));
}
