# Israeli holidays on the appointment calendar: research (2026-10-23)

Legend: **[S]** sourced / observed by me in this session (source named). **[R]** my recommendation or judgement. **[J]** judgement call for the user. "Not found" means I looked and did not find it.
I ran @hebcal/core 6.14.6 locally (`il: true`) and Node 26 `Intl` (ICU 78 / CLDR 48) to produce the dates below. Nothing here was tested on a Hermes device. Not legal advice.

---

## 1. Data source options and licences

### 1.1 @hebcal/core (and @hebcal/hdate)
- **[S] Licence: GPL-2.0-or-later.** npm registry: `@hebcal/core` 6.14.6 (published 2026-10-19) `GPL-2.0-or-later`; `@hebcal/hdate` 0.23.1 `GPL-2.0-or-later`; `@hebcal/noaa` `LGPL-2.1`. The repo LICENSE file is "GNU GENERAL PUBLIC LICENSE Version 2, June 1991"; the built file header says "distributed under GPLv2 or later". Source: github.com/hebcal/hebcal-es6, registry.npmjs.org.
- **[S]** Maintainer on GitHub issue #129 (2022): the repos are GPL "because they derive from GPL-licensed sources. Alas, we can't change the license"; asked whether a non-open-source website may use it, he said he "can't confirm or vouch" and is "not a lawyer". No dual or commercial licence offered (search found none). The sibling packages `@hebcal/rest-api`, `learning`, `leyning`, `geo-sqlite` are BSD-2-Clause, but they depend on `@hebcal/core`, so they don't help.
- **[S] Maintenance:** very active (core published 4 days ago, v6 since Oct 2025, ESM-only, depends on `quick-lru`, `temporal-polyfill`, `@hebcal/noaa`, `@hebcal/hdate`; README says 174KB minified bundle, less if importing individual modules).
- **Implications for a closed-source product:**
  - **[S] FAQ (gnu.org/licenses/gpl-faq):** "You cannot incorporate GPL-covered software in a proprietary system." Linking statically or dynamically makes a combined work. So **shipping `@hebcal/core` inside the Expo app or Electron app = distribution of a combined work** and would require releasing the app's source under GPL-compatible terms. Not acceptable for a proprietary product.
  - **App Store:** [S] Secondary sources (Engadget 2011, InformationWeek) report VLC for iOS was pulled in Jan 2011 over a GPL/App Store terms conflict; primary FSF/Apple text not retrieved. [R] Treat GPL code in the store apps as a hard no.
  - **Server-side use:** [S] FAQ: "The GPL permits anyone to make a modified version and use it without ever distributing it to others." GPLv2 (not AGPL) has no network-use clause, so running it on our own Vercel server and sending only results to clients is not distribution. [R] That is the common reading, but the Vercel build output is a deployment, not a conveyance to third parties, so it is probably fine. Get a lawyer's confirmation if it matters.
  - **Output:** [S] FAQ: "The output of a program is not, in general, covered by the copyright on the code of the program." Dates of holidays are facts. [R] If we write our own Hebrew/English display names (Section 2), no Hebcal text (its `.po` translation strings, `memo` descriptions) is copied either.
  - **[R] Lowest-risk pattern:** use `@hebcal/core` only as an offline generator/verifier (devDependency, never bundled, never deployed) and commit the generated data.

### 1.2 Hebcal REST API
- **[S]** hebcal.com/home/195/jewish-calendar-rest-api and /home/developer-apis. `GET https://www.hebcal.com/hebcal?v=1&cfg=json&year=2026&month=x&i=on&maj=on&min=on&mf=on&mod=on&nx=off&ss=off&lg=he`. `i=on` = Israel schedule (default is Diaspora). `maj` major, `min` minor (Tu BiShvat, Lag BaOmer), `mf` minor fasts, `mod` modern holidays (Yom HaShoah, Yom HaAtzma'ut etc.), `nx` Rosh Chodesh, `lg` event title language.
- **[S] Licence:** API content is **CC BY 4.0**; "give appropriate credit to Hebcal.com", even for commercial use. Source code is typically GPL, newer libs BSD.
- **[S] Limits:** no key or registration. Docs say >90 requests in 10 s may get HTTP 429. My live call returned headers `ratelimit-policy: "default";q=150;w=10` (150 per 10 s) and `cache-control: public, max-age=604800`. So the docs and the headers disagree; either way a once-a-year fetch is far below it. For JS apps the page recommends the `@hebcal/core` library over the web API.
- **[S] Observed:** with `i=on&mod=on` the 2026 response had 65 items and the 2027 response 63, including modern holidays (Ben-Gurion Day, Herzl Day, Family Day, Sigd, Yom HaAliyah, Hebrew Language Day, Rabin Memorial Day, and 24 Tishrei "Swords of Iron War Memorial Day" from a 2026 Knesset law). These are more than the user asked for, so filter.
- **[R]** Do not call it at runtime from the apps or the API: a third-party runtime dependency, attribution duty, and no SLA found ("not found"). Fine as an annual cross-check.

### 1.3 Modern-holiday postponement rules (Israel)
- **[S] Source is Hebcal's code** (`modern.js`, comments and logic), plus hebcal.com holiday pages. Primary Israeli law text **not found** in my search (Hebrew search returned only secondary articles). KDE's `holiday_il_he` (2010, copied from Wikipedia) gives the same Independence Day rule but is stale.
  - **Yom HaShoah**: 27 Nisan; if that is Friday, Thursday (26 Nisan); if Sunday, Monday (28 Nisan). Hebcal page: "unless that date would be adjacent to the Sabbath, in which case it is shifted by a day".
  - **Yom HaZikaron**: 4 Iyar; **Yom HaAtzma'ut** the next day. If 5 Iyar would be Friday or Saturday, both move earlier (Zikaron to Wed, Atzma'ut to Thu); if 5 Iyar would be Monday, both move later (Zikaron Mon 5 Iyar, Atzma'ut Tue 6 Iyar). Code keys this off the weekday of 15 Nisan.
  - **Yom Yerushalayim**: 28 Iyar, no postponement (`chul: true` flag only).
  - Fasts: Tzom Gedaliah, 17 Tammuz and 9 Av move to Sunday when on Shabbat; Ta'anit Esther moves to Thursday (11 Adar) when 13 Adar is Shabbat; 10 Tevet cannot be Shabbat.
- **[S] I ran the code for 2026-2040.** Shifts that occur: Ta'anit Esther 2028-03-09, 2031-03-06, 2034-03-02, 2035-03-22, 2037-02-26, 2038-03-18; Yom HaShoah Monday 2028-04-24, 2031-04-21, 2034-04-17, 2035-05-07, 2037-04-13, 2038-05-03; Zikaron/Atzma'ut moved later 2028-05-01/02, 2031-04-28/29, 2034, 2035, 2037, 2038; moved earlier 2029-04-18/19, 2032-04-14/15, 2036-04-30/05-01, 2039-04-27/28; Tzom Gedaliah Sunday 2028-09-24 etc.; 17 Tammuz Sunday 2029-07-01, 2032, 2036, 2039. **9 Av postponed (observed 10 Av) 2029-07-22** (Hebcal calls it "Tish'a B'Av (observed)"). None of these shifts occur in 2026 or 2027.

### 1.4 ICU / `Intl` 'hebrew' calendar
- **[S] Node 26 (ICU 78):** `new Intl.DateTimeFormat('he-u-ca-hebrew',{dateStyle:'long',timeZone:'Asia/Jerusalem'})` prints `ט׳ באב תשפ״ו` for 2026-07-23. With `formatToParts` the parts are `day:"ט׳"`, `literal:" ב"`, `month:"אב"`, `year:"תשפ״ו"`, so `ט׳ באב` can be built by dropping the year. 15 Shvat prints `ט״ו בשבט`; leap-year Purim prints `י״ד באדר ב׳`. **But** `{day:'numeric',month:'long'}` with the same locale prints `9 באב` (Arabic digits), and `numberingSystem:'hebr'` did not change that in Node. Only `dateStyle` gives gematria letters.
- **[S] English:** `en-u-ca-hebrew` prints `9 Av 5786`. Month spellings differ from Hebcal (`Tishri`, `Shevat`, `Iyar`).
- **[S] Independent check:** I compared every curated row (Section 2) against Intl's Hebrew-calendar day-of-month: all matched for 2026 and 2027 (differences only in month-name spelling).
- **Hermes, from reading facebook/hermes source on main [S]:** `Intl.DateTimeFormat` accepts a `calendar` option and passes it to the platform formatter: on iOS `NSDateFormatter.calendar = [[NSCalendar alloc] initWithCalendarIdentifier:...]`, on Android ICU4J. `dateStyle` is supported on iOS and Android (not on Android 7.0-7.1). The Hermes docs list iOS `numberingSystem` as unsupported and say behaviour varies by platform (no bundled ICU). A Hermes commit dated 2026-10-19 titled "Delete the ICU-backed Intl implementation and drop ICU entirely" exists (the C++ ICU backend is being removed; the platform backends remain per the files I read; I did not examine what that commit means for RN 0.88). **Not found:** any statement or test that the Hebrew calendar and gematria output work in Hermes on iOS or Android.
- **[R] Do not depend on Hermes Intl for Hebrew dates.** Store the Hebrew date text in the data table for the few days that need it. This also removes the Android-version/CLDR variance. Electron (Chromium/V8 with full ICU) should behave like Node, but is untested.

### 1.5 Other libraries (permissive)
| Package | Licence | Last release | What it does | Verdict |
|---|---|---|---|---|
| `jewish-date` | MIT | 2.0.29, 2026-08-21 | Gregorian <-> Hebrew date conversion; "2kb alternative to hebcal" | Dates only, no holiday list. |
| `jewish-holidays` | MIT | 2.0.1, 2026-07-28 | `getDateInfo`: Yom Tov, eve, Chol HaMoed, Chanukah, Purim vs Shushan Purim, fasts (with shift info), Israel/diaspora flag, `he`/`en` names | **No modern holidays** (Yom HaShoah/Zikaron/Atzma'ut/Yerushalayim) in its README. Single maintainer. Useful as an independent cross-check for the religious days only. |
| `date-holidays` | ISC AND CC-BY-3.0 | 3.37.0, 2026-09-20 | Worldwide public holidays, `new Holidays('IL')`, Hebrew names | Returns only 31 Israeli entries for 2026: no eves, only the first day of Chol HaMoed and of Chanukah, "מימונה, שביעי של פסח" naming, 9 May "Victory Day". Not suitable as source, but its 2027 dates agreed with Hebcal on every day in my curated set (a useful independent check). CC-BY-3.0 needs attribution. |
| `kosher-zmanim` | LGPL-3.0 | 0.9.0, 2025-03-23 | Zmanim, KosherJava port | Not what we need. |
| `jcal-zmanim` | GPL-3.0-or-later | 1.5.16, 2026-09-25 | Jewish calendar and zmanim | GPL. |
| `hebrew-date` | MIT | 1.0.7, 2025-02-13 | date conversion | Dates only. |

### 1.6 Option: vetted generated per-year table in our DB
- Rows: `(date, key, name_he, name_en, kind, hebrew_date_he nullable, span_id, day_index, span_days, note)`. A year range 2026-2040 is small (about 60-70 rows/year).
- Generation: a script in the repo (devDependency `@hebcal/core`, never bundled) -> JSON/SQL seed. Review the diff by hand. Verify with (a) Node Intl Hebrew day-of-month, (b) `date-holidays('IL')` Gregorian dates, (c) Hebcal REST `i=on` once a year. I did (a) and (b) for 2026-2027 and they agreed.
- Clients get the rows over the API (`/api/v1/calendar/observances?from&to`), cacheable, works offline once cached, identical on iOS, Android and Electron.
- A table lets a manager/operator correct a row if an Israeli law changes a date (e.g. the 2026 Knesset law that Hebcal added as 24 Tishrei) without an app release.

### 1.7 Recommendation [R]
**Generated, reviewed table in our own PostgreSQL, produced offline with `@hebcal/core` (Israel mode) as a dev tool and cross-checked against Node Intl, `date-holidays('IL')` and the Hebcal REST API; clients read it from our API. Our own Hebrew and English display names.**
Reasons: (1) GPL never enters a shipped binary; (2) correct Israel mode (`il: true`: one-day Yom Tov, single Shmini Atzeret/Simchat Torah, Israeli Chol HaMoed for Sukkot VII/Pesach) and modern-holiday shifts are done by the actively maintained engine, with a human diff review; (3) offline and fast; (4) no Hermes Intl dependency; (5) data are facts, with an optional courtesy credit "Hebrew calendar data: Hebcal.com" on an About screen (legally required only if we copy their CC BY API output; cheap either way); (6) one extension task per year (extend 10 years ahead, add a CI check that the next 2 years exist).
Fallback if the user wants zero GPL tooling anywhere: build from `jewish-holidays` (MIT, religious days) + our own 4 modern-day rules from 1.3, still verified against Intl; more of our own code to maintain.

---

## 2. Proposed list (Israel mode, Tel Aviv branch)

Columns: **Hebrew date** = what the Hebrew date rule is. **Show HD?** under the user's rule ("only on days remembered by their Hebrew date"): **NAME** = the day's own name already is the Hebrew date, so the name itself carries it; **YES** = show separately; **no** = Gregorian date only. All names without nikud. Jewish days begin the evening before; the label sits on the civil day it is observed in daytime (eves get their own label).

### 2.1 Core list (the user's stated categories)
| key | Hebrew | English | Hebrew date rule | Span | Show HD? |
|---|---|---|---|---|---|
| erev_rh | ערב ראש השנה | Rosh Hashanah Eve | 29 Elul | 1 | no |
| rh | ראש השנה | Rosh Hashanah | 1-2 Tishrei | 2 days (day 1/2) | no [J] |
| gedaliah | צום גדליה | Fast of Gedaliah | 3 Tishrei; 4 Tishrei if Shabbat | 1 | no [J] |
| erev_yk | ערב יום כיפור | Yom Kippur Eve | 9 Tishrei | 1 | no |
| yk | יום כיפור | Yom Kippur | 10 Tishrei | 1 | no |
| erev_sukkot | ערב סוכות | Sukkot Eve | 14 Tishrei | 1 | no |
| sukkot | סוכות | Sukkot | 15 Tishrei | 1 | no |
| chm_sukkot | חול המועד סוכות | Sukkot, Chol HaMoed | 16-21 Tishrei (21 = הושענא רבה) | 6 days | no |
| shmini | שמיני עצרת – שמחת תורה | Shemini Atzeret / Simchat Torah | 22 Tishrei (one day in Israel) | 1 | no |
| chanukah | חנוכה | Chanukah | 25 Kislev through 2 or 3 Tevet; first candle the evening of 24 Kislev | 8 days (day 1-8) | no [J] |
| tevet10 | עשרה בטבת | Tenth of Tevet (fast) | 10 Tevet | 1 | NAME (י׳ בטבת) |
| purim | פורים | Purim | 14 Adar (Adar II in leap year) | 1 | no |
| esther | תענית אסתר (ערב פורים) | Fast of Esther (Purim Eve) | 13 Adar; Thursday 11 Adar if Shabbat | 1 | no |
| erev_pesach | ערב פסח | Passover Eve | 14 Nisan | 1 | no |
| pesach | פסח | Passover | 15 Nisan | 1 | no |
| chm_pesach | חול המועד פסח | Passover, Chol HaMoed | 16-20 Nisan | 5 days | no |
| pesach7 | שביעי של פסח | Seventh Day of Passover | 21 Nisan | 1 | no |
| shoah | יום השואה והגבורה | Holocaust Remembrance Day | 27 Nisan; Thu if Fri, Mon if Sun | 1 | no [J] |
| zikaron | יום הזיכרון | Memorial Day (Yom HaZikaron) | 4 Iyar; shift per 1.3 | 1 | no |
| atzmaut | יום העצמאות | Independence Day | day after Zikaron (5 Iyar nominal) | 1 | no [J] |
| yerushalayim | יום ירושלים | Jerusalem Day | 28 Iyar | 1 | no |
| erev_shavuot | ערב שבועות | Shavuot Eve | 5 Sivan | 1 | no |
| shavuot | שבועות | Shavuot | 6 Sivan (one day in Israel) | 1 | no |
| tammuz17 | י״ז בתמוז | Seventeenth of Tammuz (fast) | 17 Tammuz; Sunday if Shabbat | 1 | NAME |
| erev_tisha | ערב תשעה באב | Tisha B'Av Eve | 8 Av (9 Av if observed day is postponed) | 1 | no [J, see 2.3] |
| tisha | תשעה באב | Tisha B'Av | 9 Av; Sunday 10 Av if Shabbat ("נדחה") | 1 | **YES: ט׳ באב** (user's own example) |

### 2.2 Extra days [J]: not in the user's list, but their Hebrew date is the name
| key | Hebrew | English | Rule | Show HD? |
|---|---|---|---|---|
| tubishvat | ט״ו בשבט | Tu BiShvat | 15 Shvat | NAME |
| lag | ל״ג בעומר | Lag BaOmer | 18 Iyar (the name is the Omer count, which the user excluded; the day itself is a major Israeli social day) | name only; no separate HD |
| tubav | ט״ו באב | Tu B'Av | 15 Av | NAME |

**[R] Ask the user:** these three are well known in Israel and match "remembered by Hebrew date", but the user's day list did not name them; my default is include. The user's own examples (ט״ו בשבט, ל״ג בעומר) were probably meant as part of the Hebrew-date rule, which suggests they want those days present.

Other Hebcal modern/minor entries I propose to **exclude** by default (not in the user's list): Sigd, Yom HaAliyah (+ school observance), Ben-Gurion Day, Herzl Day, Jabotinsky Day, Rabin Memorial Day, Family Day, Hebrew Language Day, Swords of Iron War Memorial Day (24 Tishrei, new per Hebcal), Pesach Sheni, Purim Katan, Leil Selichot, Tu BiShvat-style "Rosh Hashana LaBehemot", Ta'anit Bechorot, Rosh Chodesh, Omer count. **[J]** Sigd is a state holiday by Israeli law (not verified by me); the user may want it.

### 2.3 Judgement calls for the user
1. **Shushan Purim in Tel Aviv: [R] omit.** [S] Hebcal's page: "Jerusalem is the primary city observing Purim on the 15th"; Hebron, Safed, Tiberias also on both days. [S] Jaffa is listed as a doubtful walled city (custom of an extra Megillah reading on the 15th, per Akhlah/Jewish Link, secondary sources). **Not found:** any source treating Tel Aviv proper (Sarona area is not Jaffa) as observing it; [S] Tel Aviv city is mentioned only for its parade. The generated data can carry a `shushan` row with `scope` so a Jerusalem branch could show it later.
2. **Which Hebrew dates to show.** Minimal reading of the rule: only `tisha` (ט׳ באב) gets a Hebrew date, plus the three days whose name is the date (ט״ו בשבט, י״ז בתמוז, ט״ו באב, עשרה בטבת) which already show it in the name. Optional extras you may want: ג׳ בתשרי (Gedaliah), י״ג באדר (Esther), כ״ה בכסלו (Chanukah day 1), כ״ז בניסן (Shoah), ה׳ באייר (Atzma'ut, but this date is wrong in shifted years), כ״ח באייר. **[R]** keep it minimal.
3. **Shifted days:** when a fast or memorial day is observed on a shifted date, **[R]** do not show the nominal Hebrew date; add "(נדחה)" / "(observed)" to the name (as Hebcal does: "Tish'a B'Av (observed)") and show no separate Hebrew date.
4. **Erev Tisha B'Av** and **Erev Purim** as separate chips: [R] include Erev Tisha B'Av (fast starts that evening, user asked for eves and fasts) and merge Erev Purim into the Esther chip as above (same civil day). **[J]**
5. **Rosh Hashanah, Chanukah, Shoah, Atzma'ut without a Hebrew date:** the user's rule suggests no. **[J]**
6. **Chanukah span** is drawn 25 Kislev to 2/3 Tevet (8 civil days); the first candle is the evening of the civil day before (Hebcal dates "1 Candle" to 24 Kislev). **[R]** Add a subtle "ערב חנוכה" only if the user wants; not in my default list.
7. **Spelling:** "יום כיפור" (common Israeli spelling), not Hebcal's "יום כפור". "יום השואה והגבורה" is the common short form of "יום הזיכרון לשואה ולגבורה" (the form KDE/Wikipedia lists). "יום הזיכרון" is short for "יום הזיכרון לחללי מערכות ישראל ונפגעי פעולות האיבה". **[J]** wording.
8. **Memorial Day/Independence Day evening start:** Zikaron begins at the preceding evening (siren at 20:00). The civil-day label is on the day itself. Display only, no hours effect (per user).
9. **Rosh Hashanah label:** Hebcal appends the year ("ראש השנה 5787"). **[R]** strip it.

### 2.4 Verification dates (Asia/Jerusalem civil days)
Generated with @hebcal/core 6.14.6 `il:true`. Hebrew day-of-month checked against Node Intl `en-u-ca-hebrew` for all rows: all match. `date-holidays('IL')` agreed with every 2026 and 2027 row it carries (it lacks eves and later Chol HaMoed/Chanukah days).

| key | 2026 | 2027 |
|---|---|---|
| tubishvat | Mon 02-02 | Sat 01-23 |
| esther / erev purim | Mon 03-02 | Mon 03-22 |
| purim | Tue 03-03 | Tue 03-23 (Adar II) |
| (shushan purim, excluded) | Wed 03-04 | Wed 03-24 |
| erev_pesach | Wed 04-01 | Wed 04-21 |
| pesach | Thu 04-02 | Thu 04-22 |
| chm_pesach | Fri 04-03 to Tue 04-07 | Fri 04-23 to Tue 04-27 |
| pesach7 | Wed 04-08 | Wed 04-28 |
| shoah | Tue 04-14 | Tue 05-04 |
| zikaron | Tue 04-21 | Tue 05-11 |
| atzmaut | Wed 04-22 | Wed 05-12 |
| lag | Tue 05-05 | Tue 05-25 |
| yerushalayim | Fri 05-15 | Fri 06-04 |
| erev_shavuot | Thu 05-21 | Thu 06-10 |
| shavuot | Fri 05-22 | Fri 06-11 |
| tammuz17 | Thu 07-02 | Thu 07-22 |
| erev_tisha | Wed 07-22 | Wed 08-11 |
| tisha | Thu 07-23 | Thu 08-12 |
| tubav | Wed 07-29 | Wed 08-18 |
| erev_rh | Fri 09-11 | Fri 10-01 |
| rh (2 days) | Sat 09-12, Sun 09-13 | Sat 10-02, Sun 10-03 |
| gedaliah | Mon 09-14 | Mon 10-04 |
| erev_yk | Sun 09-20 | Sun 10-10 |
| yk | Mon 09-21 | Mon 10-11 |
| erev_sukkot | Fri 09-25 | Fri 10-15 |
| sukkot | Sat 09-26 | Sat 10-16 |
| chm_sukkot (6 days, last = הושענא רבה) | Sun 09-27 to Fri 10-02 | Sun 10-17 to Fri 10-22 |
| shmini / simchat torah | Sat 10-03 | Sat 10-23 |
| chanukah (8 days; first candle evening before) | Sat 12-05 to Sat 12-12 | Sat 12-25 to Sat 2028-01-01 |
| tevet10 | Sun 12-20 | none in 2027 (next Sun 2028-01-09 by calculation; not generated) |

Note 2026 dates already past (today is 2026-10-23): everything through the Sukkot rows. Remaining in 2026: Chanukah, 10 Tevet. Hebrew letters for the one required shown date: 2026-07-23 = ט׳ באב; 2027-08-12 = ט׳ באב.

---

## 3. UX patterns

### 3.1 What leading calendars do
- **Google Calendar [S, partial].** Help article "Add or remove holidays on your calendar": holidays come as calendars under "Regional holidays" (choose public holidays only, or include other observances) and "Global religious holidays"; one colour per holiday calendar (cannot recolour individual holidays), individual holidays can be hidden; users can add third-party feeds ("From URL"). **Not found:** whether events are all-day (the page does not say; in practice they are; I did not verify), the exact Israeli holiday names it uses, and whether an Israel calendar exists in that list. Hebrew alternate calendar: Settings > General > Alternate Calendar > Hebrew (Times of Israel/JTA at launch); reported web-only at launch (age unknown, may have changed).
- **Apple Calendar [S, secondary only].** Settings > Calendar > Alternate Calendars > Hebrew shows the Hebrew date alongside the Gregorian date (blogs, iMore 2017); the alternate-calendar setting adds dates, not holidays. Holidays come from subscribed calendars (e.g. Hebcal ICS). **Not found:** Apple's own page on where the secondary date appears in month/day/list views.
- **Outlook [S].** Microsoft doc "Display an alternate calendar": File > Options > Calendar; primary date at top-right of each day cell, alternate at top-left; works in Day, Week, Month; in RTL the week order reverses (first day top-right). **Not found:** built-in Israel holiday list (Hebcal documents ICS subscription; it says that works in Outlook 2021 classic and not new Outlook).
- **Hebcal feeds [S].** Holiday feeds are separate subscriptions: Israel vs Diaspora schedule, modern holidays, minor fasts, Rosh Chodesh, "Hebrew date every day" as separate feed (English, Hebrew, Hebrew with nikud). The power-user model is "toggle sets of days". Event naming (Erev/CH''M) and all-day behaviour not described on that page.
- **Israeli-market apps [S, store listings].** "Yom Yom Cal" (iOS, 1 rating): "Dual calendar view" (Gregorian + Hebrew in each cell), holiday details in the cell, header shows both Hebrew months when a Gregorian month spans two, full Hebrew RTL, light/dark. "Hebrew Calendar - הלוח העברי", "Jewish Calendar and Dates" (diaspora/Israel toggle), F-Droid "Hebrew Calendar" (Hebrew date on lockscreen, Diaspora/Israel modes). **Not found:** any Israeli gym or booking app (Calendly/Square-style) that shows holidays; I did not install anything.
- **Common patterns [R, from the above plus general practice].** All-day strip at the top of day/week for holidays; month cell: label text or small dot; Hebrew date as a secondary small number only when the user enables dual calendars (as in Outlook/Yom Yom); one colour per holiday source; hide/show per source.

### 3.2 Accessibility facts
- **[S] WCAG 2.2:** 1.4.1 "Color is not used as the only visual means of conveying information"; 1.4.3 text contrast at least 4.5:1 (3:1 large text); 1.4.11 non-text contrast at least 3:1 against adjacent colour(s). (2.5.8 target size text was beyond what I could retrieve; I did not quote it.)
- **[S] React Native:** a container marked `accessible` becomes one screen-reader focus target whose label is the concatenation of its Text children, overridable with `accessibilityLabel`; iOS-only `accessibilityLanguage` (BCP 47) sets the reading language for label/value/hint; `accessibilityHint` is read after the label (on Android hints cannot be turned off).

### 3.3 Recommendation for this app [R]
General rules:
- Holiday = a **neutral, text-bearing marker**, never an appointment. Neutral grey/ink tone (not yellow, not the appointment-type colours), so it can't be confused with a booking.
- Text is always present (not colour-only, WCAG 1.4.1). In compact spaces use a short label plus a leading glyph shape, not only a dot.
- **Eve = same style, lighter weight** (italic or regular vs medium). **Multi-day (Chol HaMoed, Chanukah, Rosh Hashanah)**: show the name on every day with "day n of m" in the accessible text only (e.g. "חנוכה, יום 3 מתוך 8"); in grid views draw one continuous bar across the days (week/month) with the label on the first visible day of the window; in list/day views repeat the label per day. Two overlapping holidays on one day (e.g. Erev Purim + Ta'anit Esther is one chip already; Chag + Shabbat is not shown at all since Shabbat is not a holiday here): stack, max two lines, "+n".
- **Hebrew date** only on the flagged days, as secondary text next to the Gregorian date, e.g. "23 · ט׳ באב", in the day header. Where the chip name already is the date (ט״ו בשבט), show it once.
- Never alter slot availability or hours styling because of a holiday (per user). No greyed-out days.

**Phone list (agenda) view:** under each date header, a one-line holiday row above the day's appointments: small neutral chip "חנוכה · יום 3" (he). Dates with no appointments but a holiday still appear as a header row so users see context. Eves and Chol HaMoed use the light style.
**Phone week strip:** under each day number, a 1-line truncated label (10-11sp minimum, ellipsis) only for the day-level label; to avoid clutter keep a dot-plus-text only when there is room, otherwise a small neutral dot and the full name appears in the selected day's header below the strip. Multi-day holidays: a thin continuous neutral underline across the strip, with the name on the first visible day.
**Desktop week/day grid (Electron):** all-day band at the top of each day column (the same place used for any all-day marker), with a continuous bar for spans; day view shows the Hebrew date in the header only for flagged days; hover/tooltip full name with day n of m. A header toggle "הצג חגים" (default on, per user decision) is optional; the user decided all users see them, so I'd skip the toggle for members and offer it only if the staff ask.

**Dark mode:** the marker must keep 4.5:1 text contrast on both themes, e.g. text in the normal secondary text colour on a surface slightly offset from the background, border `1px` for non-text contrast >= 3:1 (WCAG 1.4.11). **Yellow rule:** yellow only as fill/accent behind black text (or as the multi-day bar's accent at the leading edge) and never as text on white, consistent with the brand rule. Use different shape/position than yellow appointment accents (holidays in the header band, appointments in the body).

**Language:** Hebrew UI = Hebrew names; English UI = the English names in Section 2 (e.g. "Rosh Hashanah", "Passover, Chol HaMoed"), because the table stores both. Ship both, keyed by the app language. Screen reader: label combines both date and observance in the current UI language, e.g. "יום חמישי, 23 ביולי, תשעה באב, ט׳ באב"; set `accessibilityLanguage` per label when the app is in Hebrew on iOS so VoiceOver does not read Hebrew with an English voice. Do not rely on Intl for the Hebrew date text.

**RTL:** in Hebrew mode the week strip runs Sunday on the right (as in Outlook's RTL doc, first day at the top-right); the multi-day bar starts at the right edge; use start/end (logical) properties, not left/right, for chip padding and the bar's rounded corners.

### 3.4 Open questions for the user
1. Include the three extra days (ט״ו בשבט, ל״ג בעומר, ט״ו באב)?
2. Show Hebrew date only on ט׳ באב (and where the name is the date), or add the optional extras in 2.3.2?
3. Omit Shushan Purim for the Tel Aviv branch (my default), and treat Jerusalem as a future per-branch setting?
4. Include Sigd or any other modern day (Herzl, Rabin)? Excluded by default.
5. Wording: "יום השואה והגבורה" and "יום הזיכרון" short forms OK?
6. Mark "(נדחה)" on shifted fasts and memorial days?

## Sources
- github.com/hebcal/hebcal-es6 (LICENSE GPL v2; issue #129), registry.npmjs.org (licences and dates for @hebcal/*, jewish-date, jewish-holidays, date-holidays, kosher-zmanim, jcal-zmanim)
- hebcal.com/home/195/jewish-calendar-rest-api, hebcal.com/home/developer-apis, hebcal.com/ical/, hebcal.com holiday pages for Shushan Purim, Yom HaZikaron, Yom HaShoah (2027)
- gnu.org/licenses/gpl-faq.html
- github.com/facebook/hermes (`doc/IntlAPIs.md`, `lib/Platform/Intl/PlatformIntlApple.mm`, `.../java/.../DateTimeFormat.java`)
- support.google.com/calendar/answer/13748345; timesofisrael.com "Google Calendar goes Hebrew"
- support.microsoft.com "Display an alternate calendar"
- imore.com alternate calendar article (2017); apps.apple.com Yom Yom Cal listing
- lxr.kde.org kholidays `holiday_il_he`
- w3.org/TR/WCAG22; reactnative.dev/docs/accessibility
- akhlah.com / jewishlink.news / etzion.org.il via search (Shushan Purim cities; secondary)
- Local computation: @hebcal/core 6.14.6, Node 26.8.2 Intl (ICU 78), date-holidays 3.37.0, scratchpad folder `hc/` and `alt/`.

---

## 4. Generated table 2026-2029 (plan 22, Task 3)

The reviewed per-year table of section 1.6 is `app.observances`, created by `supabase/migrations/20261027000800_observances.sql`. It holds civil dates only: a key, the first and last day of the span, the shift (`none`, `later`, `earlier`), whether a Hebrew date is shown (only `tisha_bav` with `shift = 'none'`) and the scope (`israel`, or `walled_cities` for Shushan Purim, stored and never returned until a branch setting exists). Names live in the strings catalog by key. Display only: nothing here changes hours, availability or booking.

**Command.** The generator uses only `Intl`'s Hebrew calendar and the rules below, no third-party calendar code:

```
node scripts/observances/generate.mjs 2026 2029 > rows.sql
```

It walks every civil day of Asia/Jerusalem, reads the Hebrew month and day with `new Intl.DateTimeFormat('en-u-ca-hebrew', { month: 'long', day: 'numeric', year: 'numeric' }).formatToParts`, applies the Israel (one-day Yom Tov) calendar and the shift rules, and merges consecutive days of one key into one span. `scripts/observances/generate.test.mjs` pins the ICU month names (`Tishri`, `Heshvan`, `Kislev`, `Tevet`, `Shevat`, `Adar I`, `Adar II`, `Adar`, `Nisan`, `Iyar`, `Sivan`, `Tamuz`, `Av`, `Elul`) and every verification date; `tests/integration/db/observances.test.ts` pins the same dates in the database. Regenerate before 2029-06 with a new migration for the later years.

**Legal sources (research of 2026-10-27).**
- Swords of Iron memorial day: the law of 22.7.2026, section 3(a). The day is 24 Tishrei. If it falls on a holiday, a rest day or the day before a rest day, it moves to the first weekday after. The 2024 government decision used the same date, so the law's commencement changes nothing in the table.
- Rabin Memorial Day: the law of 1997, section 1(b). 12 Heshvan; if it is a Friday or Shabbat, the Thursday before.
- Yom HaShoah, Yom HaZikaron and Yom Ha'atzmaut: their laws as amended (the Independence Day law and the Holocaust and Heroism Remembrance Day law).
- Fasts: halakhic custom, as in Hebcal (section 1.3).

**Shift rules** (the weekday is that of the nominal Hebrew date):

| Day | Nominal date | Rule | Shift |
| --- | --- | --- | --- |
| Fast of Gedaliah, 17 Tammuz, Tisha B'Av | 3 Tishrei, 17 Tammuz, 9 Av | Shabbat to Sunday | `later` |
| Erev Tisha B'Av | 8 Av | when 9 Av is Shabbat (8 Av is Friday), the day before the observed fast: Shabbat | `later` |
| Fast of Esther | 13 Adar (Adar II in a leap year) | Shabbat to the Thursday before | `earlier` |
| Asara BeTevet | 10 Tevet | never on Shabbat, no shift | |
| Yom HaShoah | 27 Nisan | Friday to Thursday; Sunday to Monday | `earlier`; `later` |
| Yom HaZikaron and Yom Ha'atzmaut | 4 and 5 Iyar | by the weekday of 5 Iyar: Friday or Saturday, Independence Day on the Thursday before and Zikaron the day before it; Monday, Zikaron on Monday and Independence Day on Tuesday | `earlier`; `later` |
| Rabin Memorial Day | 12 Heshvan | Friday or Shabbat to the Thursday before | `earlier` |
| 7 October memorial day | 24 Tishrei | Shabbat, or the Friday before it, to the Sunday after | `later` |

A shifted day keeps its key, is shown with " (נדחה)" / " (observed)" or " (הוקדם)" / " (observed)", and shows no Hebrew date. Spans: Rosh Hashana 1-2 Tishrei, Sukkot Chol HaMoed 16-21 Tishrei (Hoshana Rabba is the sixth day), Chanukah 25 Kislev for eight days (it ends on 2 or 3 Tevet), Pesach Chol HaMoed 16-20 Nisan.

**Judgement calls.**
- For the 7 October day only Shabbat counts as the "rest day". The law's wording leaves open whether Friday is also one; in 2026-2029 the date falls on Monday, Monday, Shabbat and Wednesday, so the table does not depend on it. Revisit before generating a year where 24 Tishrei falls on a Thursday. The generator throws for such a year (the first is 2045) so it cannot be skipped by accident; the Friday case of the law's wording cannot occur, because 24 Tishrei is only ever a Monday, Wednesday, Thursday or Shabbat.
- Sukkot Chol HaMoed is 16-21 Tishrei, six days, as Hebcal and the research table of section 2.4 have it; the plan text said 16-20.
- Erev Tisha B'Av follows the observed fast (see the table above), as Hebcal does.

**Hebcal cross-check (2026-10-27).** `@hebcal/core` 6.14.6 in Israel mode (`il: true`, modern holidays on), installed in a scratch folder outside the repository and never added to a `package.json`, was run over 2026-2029 and compared day by day with the generated rows for every key it knows: 32 keys, 196 dates, 0 differences. A run over 2026-2045 (980 dates) also has 0 differences. Hebcal knows the new 7 October day and its Shabbat shift (2028-10-15). The one difference found on the first run, Erev Tisha B'Av 2029 (nominal Friday 2029-07-20 against Hebcal's Shabbat 2029-07-21), was settled by adopting Hebcal's rule above. Hebcal days left out on purpose (not in D212): Rosh Chodesh, the Omer, Erev Purim as its own day, Sigd, Yom HaAliyah, Ben-Gurion, Herzl and Jabotinsky days, Family Day, Hebrew Language Day, Pesach Sheni, Purim Katan, Leil Selichot, Rosh Hashana LaBehemot, Ta'anit Bechorot, Chag HaBanot, Birkat Hachamah and the single Chanukah candle days.
