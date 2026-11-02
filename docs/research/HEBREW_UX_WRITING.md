# Hebrew UX writing: research notes (proposals, not decisions)

Date: 2026-11-03. Status: research input for the user; nothing here is approved.

## Evidence quality

- Read in full (primary): Microsoft Hebrew style guide (52 pp., dated Dec 2022 in its text), https://download.microsoft.com/download/a/2/f/a2ff07cc-afca-4db8-9ed7-fd1b706abf1c/heb-isr-StyleGuide.pdf ; Academy of the Hebrew Language punctuation rules, https://hebrew-academy.org.il/topic/hahlatot/punctuation/ .
- Read (secondary, by Israeli practitioners): "מדריך לכתיבה בעברית שוויונית" leaflet (May 2020, from a corporate-responsibility managers' forum; the issuing body's name is garbled in the PDF text), https://law.tau.ac.il/sites/law.tau.ac.il/files/media_server/law_heb/democracy_gard/DIBUR-SHAVE-P.pdf ; Or Segal, אות־אות־אות, 2021, https://alefalefalef.co.il/microcopy/ ; Yehonatan Saadia, 2026, https://yehonatandev.com/he/blog/ux-writing-and-microcopy .
- NOT found: the gov.il / National Digital Agency design-system writing guide (designsystem.gov.il does not resolve, gov.il returns 403), Apple and Google Hebrew localisation guides, and any Academy ruling on slash forms. Nothing below claims what gov.il recommends.
- NOT verified: copy observed in Israeli apps (banks, Gett, Wolt, Pango, health funds). Searches returned no quotable strings and I did not run the apps. The "observed" column is empty on purpose; someone with the apps should screenshot them.

## 1. Register: ניתן / אפשר / יש ל…, imperative vs infinitive

- A guide says (Microsoft §3.1 tips, §4.1.11): conversational but professional; use "אפשר / יש ל / ניתן" + infinitive; for "You can" use "באפשרותך" or "ניתן"; error "Cannot…" maps to "לא ניתן" (§5.5.2, with "אין אפשרות" as an alternative). Microsoft lists ניתן and אפשר as equals, so it supports the user's choice but does not require it.
- Ours: ניתן only, "לא ניתן". Consistent with the guide. Confidence: high that it is acceptable, none that it is "more correct".

## 2. Gender address

- Microsoft (§3.1, "interim approach", Dec 2022), in priority order: neutral nouns; plural; plural address in help ("לחצו", "תוכלו"); non-gendered personal forms (שלך, באפשרותך, יש ל); passive for named people; gerund on buttons; slash "as a very last resort" and only after a user-name placeholder (e.g. "‹name› כותב/ת"). It also suggests future tense for questions ("האם אוכל" over "אני יכול/ה") and past tense ("שמרת", "שלחת").
- Leaflet (2020): swap imperative for the action noun ("לכניסה" not "היכנס"), address both genders, or use the plural.
- Saadia (2026) uses polite plural imperatives (הזינו, נסו, בדקו); Segal (2021) prefers the noun ("שליחה" over "שלח").
- Academy: no ruling found. Per press quotes (secondary, partisan source: https://www.inn.co.il/news/533913) it said it has "nothing to determine", asked for equality inside standard Hebrew, and suggested doubled, separate or plural forms. Masculine remains its generic (https://www.hamichlol.org.il/עברית_רב-מגדרית, secondary).
- Ours: slash/known-gender via g(); "never plural imperatives"; impersonal "ניתן/צריך". Differences: (a) plural imperative is the most recommended neutral form in these guides, our rule bans it; (b) Microsoft limits slash to name-plus-verb, we use it for every instruction when gender is unknown. Our gender-known approach (D149/D152) goes beyond all guides. Confidence: high that plural/impersonal are mainstream; medium on whether a gym app should sound plural ("בחרו") given D-rules that address one person.

## 3. Error structure and tone

- Microsoft: short, friendly, natural, "not robot-like"; "we" for the product's failures ("נתקלנו בבעיה"); sorry only when the product is at fault; avoid third person "משתמש"; standard phrases "לא ניתן…", "אין אפשרות…", "…נכשלה".
- Saadia: say what went wrong in plain words, how to fix it, don't blame (examples, not research). Segal: do not alarm, do not make the user feel at fault.
- Ours: matches "we" and "לא ניתן". Many errors are passive state statements, which is fine.

## 4. Buttons and labels

- Microsoft §3.1 item 4: gerund on buttons ("שמירה", "הדפסה", not "שמור"); titles in gerund, instruction text "כדי ליצור…". Segal: noun avoids gender. Saadia disagrees (verb + outcome, plural imperative), a style choice rather than error.
- Ours: action noun, no period on titles/buttons. Agrees with Microsoft; Academy also says no period after titles/headings (punctuation rule 1, note). Confirm/cancel pairs: nothing authoritative found; Microsoft's own examples quote 'ביטול' and 'שמירה בשם'. Destructive actions: no source; keep specific nouns ("ביטול התור").

## 5. Push / notifications, dates, numerals

- No authoritative Hebrew guide found for push title/body, dd/MM or 24 h. Microsoft §4.1.9: spell numbers below 10 as words in prose unless attached to a unit (our "אימון אחד" fits).
- Academy rule 32ה: hyphen (maqaf) between a prefix and a digit/Latin run: "ה־12", "ב־DNA". Same logic for "ב-18:00" and "ב-WhatsApp". The Academy prefers the high maqaf (־) but accepts the keyboard hyphen (secondary source: https://www.hamichlol.org.il/מקף). Hebrew word + Hebrew prefix takes no hyphen ("מדנה", not "מ-דנה"). Note our `מ${name}` in credit_request notices breaks for Latin names ("מJohn"); needs "מ-John".

## 6. Punctuation and typography

- Academy: gershayim/geresh are ASCII " and ' in its own text (בי"ס, מס'); no period after abbreviations (ת"ד, not ת.ד.); quotes double or single, "no fixed rule" (rule 26 note); put prefix letters outside quotes (ב"הארץ"); no full stop after titles; period at sentence end. Microsoft: single quotes for UI element names, punctuation outside quotes, every sentence ends with a period, no comma before "ו".
- So: keep ASCII " ' (typed by users, searchable); ״ ׳ are not required. Bidi: no source consulted; use Unicode isolates for names, phone numbers and Latin runs (not researched here).

## 7. Terminology

- Nothing authoritative found for gym/booking terms; I did not verify the terms in any app. Our fixed terms (תור, אימון, מנוי, קבלה) are unchallenged by the sources. Inconsistency found in our own strings: `credit_low_0` says "פנה למזכירות" while the rule fixes "קבלה".

## 8. Brevity

- Guides say: fragments are encouraged ("האם לשמור שינויים ב-…?" instead of the long polite form; Microsoft §4.1.13); microcopy should be "קצר, תמציתי ונוח" (Segal); usually a few words (Saadia). No source gave a character or word count for errors or push; I found none and will not invent one. Platform truncation limits not checked.
- Practical rules from the above: one idea per sentence; state the fact, drop the "ולכן" consequence when the context already shows it; no "אנא", "נשמח", "נתראה"; keep a "what to do" only when it names a place or a person the user cannot guess (קבלה). Omit it for plain retry/refresh (the screen has the button) and where the user cannot act.
- Note: Saadia and Segal say to include the fix; the omit-when-obvious rule is my synthesis, not a source claim.

### Before / after (proposals; ניתן and אימון מתנה kept)

1. MEMBER_INACTIVE
   Before: המנוי אינו פעיל, ולכן לא ניתן לקבוע אימון חדש. פנה לקבלה.
   After: המנוי אינו פעיל. לפרטים בקבלה.
2. PACKAGE_EXPIRED
   Before: תוקף החבילה פג, ולכן לא ניתן לקבוע אימון חדש.
   After: תוקף החבילה פג.
3. PARTNER_INACTIVE (same pattern, also PARTNER_PACKAGE_EXPIRED)
   Before: המנוי של בן/בת הזוג אינו פעיל, ולכן לא ניתן לקבוע אימון זוגי חדש.
   After: המנוי של בן/בת הזוג אינו פעיל.
4. RECENT_AUTH_REQUIRED
   Before: לפעולה הזו צריך להיכנס שוב לחשבון. אחרי הכניסה, נסה שוב.
   After: לפעולה הזו נדרשת כניסה מחדש.
5. LAST_OWN_MANAGER_ROLE
   Before: לא ניתן להסיר ממך את תפקיד ההנהלה האחרון שלך בסניף. בקש ממנהל אחר לעשות זאת.
   After: לא ניתן להסיר את תפקיד ההנהלה האחרון שלך בסניף. ניתן להסיר אותו רק על ידי מנהל אחר.
6. credit_request_free_workout (body)
   Before: התקבלה בקשה מ{requester} לאימון מתנה עבור {member}. ניתן לאשר או לדחות.
   After: בקשה מ-{requester}: אימון מתנה עבור {member}. (title stays "בקשה לאימון מתנה"; the approve/reject buttons carry the action)
7. credit_request_no_charge (body)
   Before: התקבלה בקשה מ{requester} להחזיר את האימון של {member} ב-{date} בשעה {time}, שבוטל בלי להחזיר אותו. ניתן לאשר או לדחות.
   After: בקשה מ-{requester}: להחזיר את האימון של {member} שבוטל ב-{date} בשעה {time}.
8. credit_request_approved (body; the title already says "הבקשה אושרה")
   Before: הבקשה לאימון מתנה עבור {member} אושרה.
   After: אימון מתנה עבור {member} אושר.
9. CREDIT_HE override_reversed (member-facing)
   Before: האימון נרשם כחריגה והחריגה בוטלה, ולא הוחזר אימון לחבילה.
   After: האימון לא הוחזר לחבילה. (the exception bookkeeping is internal; product decision whether the member should hear it)
10. credit_low_0 (body)
    Before: {leftHe} בחבילה. כדי להמשיך להתאמן, פנה למזכירות. (repeats the title; gendered)
    After: להמשך אימונים, לפנות לקבלה. (no gender forms, fixed term קבלה)

## Candidate changes to our rules (for the user to approve)

1. Brevity rule: errors and notices state the fact in one sentence; drop "…, ולכן לא ניתן…" clauses and the "what to do" when it is only retry/refresh; keep it when naming קבלה.
2. Allow plural imperative for neutral instructions, or keep the ban but record that guides recommend it (Microsoft, 2020 leaflet). Decision needed.
3. Hyphen after a prefix before digits or Latin text: "ב-18:00", "מ-John"; none before Hebrew words. Fix `מ${name}` in credit_request notices.
4. Remove "נתראה!" and similar filler from reminders; fix "מזכירות" to "קבלה" in `credit_low_0`.
5. Slash forms only where a name placeholder precedes the verb (Microsoft); elsewhere use impersonal, noun or past/future forms.
6. Keep ASCII quotes and geresh; add "no period in abbreviations (מס', ת"ד)" to the rules.
7. Before relying on "what Israeli apps do", collect screenshots from 4–5 apps; this research verified none.
