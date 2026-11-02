---
paths:
  - "packages/strings/**"
  - "apps/desktop/src/**/*.tsx"
---

# User-facing copy (Hebrew first, English second)

- Hebrew wording follows D204. When the user knows the form of address, every instruction uses `g(male, female, slash)` in that order (D149, D152). Neutral text uses the impersonal "אפשר / צריך + infinitive" or the past tense ("קיבלת"). Never use plural imperatives.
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
- In new Hebrew copy prefer "ניתן" over "אפשר" (user, 2026-11-03). Whether older strings (59 lines with "אפשר" in `catalog.he.ts`, `errors.ts`, `messages.ts`) should be rewritten is an open question asked on 2026-11-03; until answered, leave them.
- English uses "reception" everywhere.
- Keys in `catalog.en.ts` and `catalog.he.ts` stay in parity. Keep `{placeholders}` identical. Error codes need text in both halves of `errors.ts`.
- Never leave `// draft copy` markers (a test fails on them). Yellow is never text on white (D143).
- Never write Hebrew through Bash heredocs. Use the Edit tool, or a Python script saved with the Write tool.
