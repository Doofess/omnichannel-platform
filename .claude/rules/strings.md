---
paths:
  - "packages/strings/**"
  - "apps/desktop/src/**/*.tsx"
---

# User-facing copy (Hebrew first, English second)

- Hebrew wording follows D204. When the user knows the form of address, every instruction uses `g(male, female, slash)` in that order (D149, D152). Neutral text uses the impersonal "ניתן / צריך + infinitive" or the past tense ("קיבלת"). Never use plural imperatives.
- Guidance lines are direct instructions in the reader's form, `g(male, female, slash)` (D462, 2026-11-19, revising D319 and D204 for guidance lines): "בחר שעה", not "ניתן לבחור שעה". "ניתן" stays in statements, rules ("ניתן ... רק ...") and refusals ("לא ניתן"); "צריך ל..." lines stay. Where the direct verb's masculine form ends in a final letter (הוסף, לחץ, החלף), the slash form keeps "ניתן ל..." (user, 2026-11-19).
- Slash forms skip words whose masculine form ends in a final letter (המתן/י, רענן/י). Use an impersonal phrase there instead.
- Buttons use the action noun (gerund): ניסיון חוזר, שליחה חוזרת, אישור. Titles, labels and buttons take no period. Sentences end with one.
- Fixed terms:
  - קבלה (reception, never "desk")
  - קוד אימות
  - מזהה בקשה (the 6-character desk reference, not "מספר")
  - תור (generic appointment)
  - אימון (trainer session and credit)
  - מנוי
  - וואטסאפ
  - "we" for our failures (לא הצלחנו ל…)
  - אימון מתנה (a free workout; never "אימון חינם"), user 2026-11-03
- Use "ניתן" instead of "אפשר" ("אי אפשר" becomes "לא ניתן"), in new and existing Hebrew copy (user decision, 2026-11-03; all existing texts were rewritten on branch `chore/hebrew-nitan`).
- Error messages, notices and other messages are short and simple (user, 2026-11-03, D319): one idea per sentence, no explanatory "…, ולכן …" clauses or polite filler. Detailed rules wait: the research in `docs/research/HEBREW_UX_WRITING.md` is proposals, and the user will look at real Israeli apps and correct the Hebrew later (D319). Don't reword existing copy on your own.
- English uses "reception" everywhere.
- English says "session" for a trainer session and its credit, never "workout" (D520): "Sessions left", "Free session", and "session credit" where one is returned or missing ("Return the session credit"). "Session" never means being signed in ("You were signed out"). Code names keep "workout". A test fails on "workout" or "front desk" in English copy.
- English titles and headings are in Title Case (D521): screen, window and dialog titles, card and section headings, tab names and notice titles. The rule is `titleCase` in `packages/booking-domain/src/title-case.ts` (small words lowercase unless first, last or part of a verb such as "Sign In"). Buttons, field labels, messages and hints stay in sentence case. A button that shares its words with the window it opens has its own key (`packages.add` "Add a package", `packages.addTitle` "Add a Package"). Titles that are sentences or questions stay as written. Every title key is listed in `packages/strings/test/titles.ts` (`TITLE_KEYS`, or `SENTENCE_TITLES`); a button and title pair goes into `TITLE_PAIRS`.
- Keys in `catalog.en.ts` and `catalog.he.ts` stay in parity. Keep `{placeholders}` identical. Error codes need text in both halves of `errors.ts`.
- Never leave `// draft copy` markers (a test fails on them). Yellow is never text on white (D143).
- Never write Hebrew through Bash heredocs. Use the Edit tool, or a Python script saved with the Write tool.
