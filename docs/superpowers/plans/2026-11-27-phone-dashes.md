# Phone fields: dashes as you type, a stricter reader and an empty sign-in field (S16) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every phone field in both apps shows the dashes while the person types (050-123-4567, 03-555-1234, +972 50-123-4567), reads pasted numbers with hidden marks or Unicode dashes, refuses Israeli numbers of an impossible length, and the sign-in field starts empty with a grey example.

**Architecture:** One TypeScript source in `packages/client-core/src/phone.ts` (the reader, the characters a field keeps, the typing format, the edit seed), ported case for case to Kotlin, with three shared JSON vector files that both test suites read (the existing `phone-vectors.json` pattern). Each app gets one phone field component: on the phone a `VisualTransformation` draws the dashes over the kept characters (the birth date's pattern); on Windows a wrapper around `TextField` shows the formatted text and keeps the caret by counting kept characters. The API stays strict E.164 and does not change.

**Tech Stack:** TypeScript, Vitest, React DOM (Electron renderer), Kotlin, Jetpack Compose, Robolectric.

**Spec:** the S16 row of `docs/superpowers/plans/2026-11-22-changes-slice-2.md`, the S16 section of `docs/research/SLICE_2_UX_RESEARCH.md` (untracked, main checkout, line 1110), and the user's answers below.

**User's answers (2026-11-27, AskUserQuestion):** where it failed: "typed in phone login screen" on the phone app (emulator), and "the point is the text bar didn't put a '-' between the 05x and the rest"; sign-in prefill: "Empty, grey example (Recommended)"; length: "Check length by first digit (Recommended)"; rewrite on leaving the field: "Keep as typed (Recommended)"; which fields show the dashes: "Every phone field, both apps (Recommended)"; a typed country code: "+972 50-123-4567 (Recommended)".

## Global Constraints

- The dashes are display only: a field holds the digits and an optional leading `+`, as typed; nothing typed is replaced (the user's +972 answer). A dash shows only once a digit follows it (no trailing dash).
- Typing format, from the held characters `c` (`formatPhoneTyping`):
  - `c` starts with `0`, second digit `5` or `7`: groups 3-3-rest (`050-123-4567`); second digit `2`, `3`, `4`, `8` or `9`: 2-3-rest (`03-555-1234`); anything else after `0` (`0`, `00…`, `01…`, `06…`): as held.
  - `c` starts with `+972`: `+972`, then, once a digit follows, one space and the rest grouped: rest starting `0` as the national rule above (`+972 050-123-4567`); `5`/`7`: 2-3-rest (`+972 50-123-4567`); `2`/`3`/`4`/`8`/`9`: 1-3-rest (`+972 3-555-1234`); `1`: 1-3-3-rest (`+972 1-700-123-456`); other: as held after the space.
  - Any other `+` number, or digits not starting with `0` (`972…`, `1700…`): as held, no grouping.
  - Digits past the pattern stay in the last group (`050-123-45678`).
- Held characters (`phoneChars`): every ASCII digit, and `+` only when it is the first held character; everything else is dropped (separators, letters, a second `+`, the invisible marks).
- Reader (`normalizePhone`, returns E.164 or null):
  - Drops the invisible marks of `apps/api/src/members/search.ts` (U+00AD, U+061C, U+200B, U+200E, U+200F, U+202A-U+202E, U+2060, U+2066-U+2069, U+FEFF) and the separators: ASCII white space, U+00A0, U+2000-U+200A, U+202F, `-`, U+05BE, U+2010-U+2015, U+2212, `.`, `(`, `)`. Listed by code point (Java's `\s` is ASCII-only).
  - What is left must be an optional `+` then digits, or null.
  - Prefixes: `+972` and `00972` and `972`: the rest, with one leading trunk `0` dropped, is the national number; a leading `0`: the rest is the national number; `00` + other digits: `+` + those digits; another `+` number: kept; anything else: null.
  - An Israeli national number must have 8 digits when it starts with `2`, `3`, `4`, `8` or `9`, 9 when it starts with `5` or `7`, and 10 when it starts with `1`; any other first digit is null. No carrier prefix list.
  - Non-Israeli results must match `^\+[1-9]\d{7,14}$`.
- Edit seed (`phoneForEditing(e164)`): a stored `+972` number whose national number starts with `2`-`9` is seeded as `0` + national number (so it shows `050-123-4567`, D439); any other value is seeded as stored.
- The grey example is the constant `PHONE_EXAMPLE = "050-123-4567"` (digits, no catalog key); every phone field shows it when empty (Android: while focused, as `placeholder` works today).
- Sign-in starts empty (phone app `PhoneScreen.kt:75` keeps `desk.lastPhone`, seeded through `phoneForEditing`; Windows `PhoneSignIn.tsx:39`), and so does the phone app's recovery field (`RecoveryModel.kt:24`).
- Phone fields stay LTR in Hebrew screens (`ltr = true` on Android, `dir="ltr"` on Windows), `KeyboardType.Phone` / `type="tel"`.
- `branchEdit.phoneInvalid`'s example becomes `050-123-4567` in English and in all three Hebrew forms; no other copy changes. Generated `Generated.kt` comes only from `npx -y pnpm@12.4.1 strings:kotlin`.
- Out of scope: the member search box, the member import, the API, bare 1-700/1-80X and `*XXXX` numbers typed without a prefix, Arabic-Indic digits, and showing errors on blur on Android.
- Kotlin and most TS files here are CRLF; keep each file's line endings. Never edit `api/model/**`.

## Review Focus

1. A number pasted from WhatsApp or Contacts, with direction marks, a no-break space or a maqaf (`‎050‑123 4567`), shows `050-123-4567` and is read as `+972501234567`. Pinned by vectors in Task 1 and a paste case in Tasks 2 and 3.
2. Windows: Backspace just after a dash deletes the digit before the dash, and typing in the middle keeps the caret after the typed digit. Pinned in Task 3.
3. An edit form opened on a saved number shows `050-123-4567`, and saving without touching it is not a change. Pinned in Tasks 2 and 3 on the branch edit.
4. In a Hebrew screen the field reads left to right (`050-123-4567`, not reversed). Pinned in Tasks 2 and 3.
5. A saved number with an impossible length from before S16 (`+97250123`) shows as `050-123` in an edit form (the seed rule), counts as changed, and Save shows the field's invalid-number error instead of sending. Pinned in Task 2 (branch edit) and Task 3 (branch dialog).

---

### Task 1: Shared reader, typing format and vectors (TypeScript)

**Files:**
- Modify: `packages/client-core/src/phone.ts` (add the exports below; `formatPhone` stays as it is), the package barrel if `phone.ts` exports are listed there
- Create: `packages/client-core/test/phone-read-vectors.json`, `packages/client-core/test/phone-typing-vectors.json`, `packages/client-core/test/phone-edit-vectors.json`
- Modify: `packages/client-core/test/phone.test.ts`
- Modify: `apps/desktop/src/renderer/auth/support.ts:52-62` (its `normalizePhone` becomes a re-export from `@omni/client-core`, so the seven Windows call sites keep their import)
- Modify: `packages/strings/src/catalog.en.ts:616`, `packages/strings/src/catalog.he.ts:742-746`; regenerate `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`

**Interfaces:**
- Produces (TS, from `@omni/client-core`): `normalizePhone(raw: string): string | null`, `phoneChars(text: string): string`, `formatPhoneTyping(chars: string): string`, `phoneForEditing(e164: string): string`, `PHONE_EXAMPLE: string`.
- Produces (files): `phone-read-vectors.json` entries `{ "input": string, "expected": string | null, "why": string }`; `phone-typing-vectors.json` entries `{ "input": string, "chars": string, "shown": string, "why": string }` where `chars = phoneChars(input)` and `shown = formatPhoneTyping(chars)`; `phone-edit-vectors.json` entries `{ "input": string, "expected": string, "why": string }`. Invisible characters are written as JSON `\uXXXX` escapes.

- [ ] **Step 1: Write the vectors and the failing tests.** At least these cases (more where a constraint line has no case):
  - read: `0501234567`, `050-123-4567`, `050 123 4567`, `(050) 123.4567`, `+972501234567`, `+972 50-123-4567`, `+972 050-123-4567`, `972501234567`, `00972501234567` → `+972501234567`; `03-555-1234` → `+97235551234`; `+972 1-700-123-456` → `+9721700123456`; `+12125551234` and `0012125551234` → `+12125551234`; with U+200E/U+202A/U+2066 marks, U+00A0, U+202F, U+05BE, U+2011, U+2013, U+2212 → read as the clean form; `0123456789`, `+97250123`, `050123456`, `05012345678`, `+9726123456`, `abc`, `050-abc`, `+`, `""`, `++972501234567` → null.
  - typing: the `050` to `050-123-4567` progression one digit at a time, `05012345678` → `050-123-45678`, `03555` → `03-555`, `0355512` → `03-555-12`, `+972` → `+972`, `+9725` → `+972 5`, `+972501` → `+972 50-1`, `+972501234567` → `+972 50-123-4567`, `+9720501234567` → `+972 050-123-4567`, `+9721700123456` → `+972 1-700-123-456`, `+97235551234` → `+972 3-555-1234`, `+12125551234` unchanged, `972501234567` unchanged, `0` and `00972` unchanged, pasted `‎050‑123 4567` (U+200E, U+2011, U+00A0) → chars `0501234567`, shown `050-123-4567`, `05+0` → chars `050`, `+97+2` → `+972`, `""` → `""`.
  - edit: `+972501234567` → `0501234567`, `+97235551234` → `035551234`, `+9721700123456` unchanged, `+12125551234` unchanged, `""` unchanged.
  - `phone.test.ts` gets one `it.each` per file (with a `has_the_shared_cases` count check each, as the existing block does) and asserts `PHONE_EXAMPLE === '050-123-4567'`.
- [ ] **Step 2: Run and see them fail.** `npx vitest run packages/client-core/test/phone.test.ts`. Expected: FAIL (the new functions are not exported).
- [ ] **Step 3: Implement** the five exports in `packages/client-core/src/phone.ts` to the Global Constraints, and the `support.ts` re-export.
- [ ] **Step 4: Run the tests.** `npx vitest run packages/client-core apps/desktop/test/renderer/auth`. Expected: PASS; if an existing Windows case typed a number the new length rule refuses, change the number to a real-length one and say so in the report.
- [ ] **Step 5: The error example.** Change `050-1234567` to `050-123-4567` in `branchEdit.phoneInvalid` (en and the three he forms), run `npx -y pnpm@12.4.1 strings:kotlin` and `npx vitest run packages/strings`. Expected: PASS.

### Task 2: Phone app (Kotlin)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/Phone.kt` (`normalizePhone` to the new rules), `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/PhoneFormat.kt` (add `phoneChars`, `formatPhoneTyping`, `phoneForEditing`, `PHONE_EXAMPLE`)
- Create: `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/PhoneField.kt` (`OmniPhoneField`, the input filter, the transformation and its `OffsetMapping`)
- Modify, the eight phone fields, under `apps/android/app/src/main/kotlin/dev/omni/pilot/`: `onboarding/PhoneScreen.kt:142-149` (and its prefill at :75), `accounts/RecoveryDialog.kt:58` (and `accounts/RecoveryModel.kt:24`), `members/RegisterMemberDialog.kt:126`, `staff/StaffPanel.kt:226`, `staff/StaffViews.kt:460`, `branch/edit/BranchInfoEditScreen.kt:212` (seeded in `branch/edit/BranchInfoEditModel.kt` `draftOf` and `rebase`), `tours/TourBookScreen.kt:102`, `tours/TourDetailScreen.kt:209`; every place one of these is seeded with a stored E.164 goes through `phoneForEditing`
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/PhoneTest.kt`, `.../ui/PhoneFormatTest.kt`, new `.../ui/PhoneFieldTest.kt`, and the existing screen tests the change touches (sign-in, branch edit)

**Interfaces:**
- Consumes: the three vector files from Task 1 (read with the loader `PhoneFormatTest.kt:20-35` already uses).
- Produces: `fun normalizePhone(raw: String): String?`, `fun phoneChars(text: String): String`, `fun formatPhoneTyping(chars: String): String`, `fun phoneForEditing(e164: String): String`, `const val PHONE_EXAMPLE = "050-123-4567"`, and
  `@Composable fun OmniPhoneField(value: String, onValueChange: (String) -> Unit, label: String, modifier: Modifier = Modifier, error: String? = null, enabled: Boolean = true, required: Boolean = false)`, which calls `OmniTextField` with `keyboard = KeyboardType.Phone`, `ltr = true`, `placeholder = PHONE_EXAMPLE`, `inputFilter` = keep `phoneChars` (the cursor at the count of held characters before it, composition dropped; `filterBirthDateInput` is the pattern) and `transformation` = `formatPhoneTyping` with an `OffsetMapping`: original `i` → just after the `i`-th held character in the shown text (0 for 0); shown `j` → the number of held characters in the shown text before `j`.

- [ ] **Step 1: Failing tests.** `PhoneTest` reads `phone-read-vectors.json`, `PhoneFormatTest` reads the typing and edit files (one test per file, listing every wrong case in one failure message, as `everySharedCaseFormatsAsWritten` does). `PhoneFieldTest` (Robolectric, Compose): typing `0501234567` shows `050-123-4567` and sends `0501234567`; pasting `‎050‑123 4567` shows `050-123-4567`; typing `-` or a letter changes nothing; in Hebrew the field's layout direction is LTR and the text reads `050-123-4567`; the `OffsetMapping` maps every offset into range both ways for each typing vector. Sign-in: the field starts empty with `PHONE_EXAMPLE` as its placeholder, and typing `0501234567` then Send sends `+972501234567`. Branch edit: a saved `+972501234567` WhatsApp shows `050-123-4567`, an untouched Save is not a change; a saved `+97250123` shows `050-123` and Save shows the WhatsApp field's invalid-number error and sends nothing.
- [ ] **Step 2: Run them and see them fail**, one class at a time: `ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" apps/android/gradlew -p apps/android --no-daemon -q testDebugUnitTest --tests "<class>"`. Report each failure message.
- [ ] **Step 3: Implement** the functions, `OmniPhoneField`, the eight call sites, the seeds and the empty prefills.
- [ ] **Step 4: Run** the new and touched classes one at a time, then `bash scripts/android-gate.sh`. Expected: all pass; existing cases that asserted a seeded `+972…` text or the `+972` prefill are updated to the new display, each named in the report.

### Task 3: Windows app (React)

**Files:**
- Create: `apps/desktop/src/renderer/ui/PhoneField.tsx`
- Modify, the phone inputs, under `apps/desktop/src/renderer/`: `auth/PhoneSignIn.tsx:170` (and the prefill at :39), `branch/BranchInfoDialog.tsx:148` (seeds at :53-56), `members/RegisterMemberDialog.tsx:317` (state in `members/usePersonForm.ts`), `staff/StaffPanel.tsx:156`, `staff/StaffWindow.tsx:262`, `tours/GuestFields.tsx:49` (seed in `tours/TourDialog.tsx:86`); stored E.164 seeds go through `phoneForEditing`
- Test: new `apps/desktop/test/renderer/ui/phoneField.test.tsx`, and the touched suites (`test/renderer/auth/phone.test.tsx`, `test/renderer/branch/branchEdits.test.tsx`, the register, staff and tour suites)

**Interfaces:**
- Consumes: `phoneChars`, `formatPhoneTyping`, `phoneForEditing`, `PHONE_EXAMPLE` from `@omni/client-core` (Task 1).
- Produces: `export function PhoneField(props: Omit<TextFieldProps, 'value' | 'onChange' | 'type' | 'dir'> & { value: string; onValueChange: (held: string) => void }): JSX.Element` (use the actual props type `ui/TextField.tsx` exports, or export one), rendering `TextField` with `type="tel"`, `dir="ltr"`, `placeholder={PHONE_EXAMPLE}` unless given, and `value={formatPhoneTyping(value)}`.

Caret rule (not determined by the signature):
- On change: `held = phoneChars(raw)`; `before = phoneChars(raw.slice(0, selectionStart)).length`; call `onValueChange(held)`; after the render, put the caret just after the `before`-th held character of the shown text (`useLayoutEffect` on a pending caret ref). When `held` equals the current value (a dash or a letter typed), write the shown text back to the input and restore the caret at once, because no render follows.
- On Backspace with no selection and a space or dash just before the caret: prevent the default and remove the held character before that separator. On Delete with a separator just after the caret: remove the held character after it.

- [ ] **Step 1: Failing tests** in `phoneField.test.tsx`: typing `0501234567` key by key shows `050-123-4567` and the last `onValueChange` gets `0501234567`; the caret after typing `9` between `050-12` and `3` sits after the `9`; Backspace right after the first dash of `050-123-4567` leaves `051-234-567`; Delete right before it does the same with the next digit; a typed `-` or `a` changes neither the text nor the caret; a pasted `‎050‑123 4567` shows `050-123-4567`; the placeholder is `050-123-4567`; `dir` is `ltr` under the Hebrew provider. Sign-in: the field starts empty; typing `0501234567` and Send sends `+972501234567`. Branch dialog: a saved `+972501234567` shows `050-123-4567` and an untouched Save sends no phone change; a saved `+97250123` shows `050-123` and Save shows the invalid-number error and sends nothing.
- [ ] **Step 2: Run them and see them fail.** `cd apps/desktop && npx vitest run test/renderer/ui/phoneField.test.tsx` (and each touched file). Report the failure messages.
- [ ] **Step 3: Implement** `PhoneField`, the call sites, the seeds and the empty sign-in field.
- [ ] **Step 4: Run** `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck` from the repo root. Expected: all pass; existing cases updated for the new display are named in the report.

### Task 4: Docs, gate and pull request (main session)

- [ ] D527 row in `docs/DECISIONS.md` after D526 (the user's answers, verbatim, and that D527 revises D439 for typing fields: the dashes show as you type, the digits stay as typed); the implementation note "Phone fields (S16)" with Claude's rulings; a `FRONTEND_PLAN.md` line; a `STATUS.md` line; the slice row S16; this plan's "Changed during execution"; the WORKLOG entry.
- [ ] `npx supabase db reset`, then `GATE_ANDROID=1 ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" bash scripts/gate.sh`; quote the result.
- [ ] Commit, `node scripts/update-manifest.mjs`, push, PR, pre-merge-review.

## Claude's rulings (to confirm)

1. The dashes are drawn, not stored: a field holds the digits (and a leading `+`); a typed dash, space or letter is dropped as it is typed.
2. The dash appears when the next digit arrives (`050-1`), never trailing, so Backspace never meets a lone dash at the end.
3. Edit forms show a saved Israeli number in the national form (`050-123-4567`), like the lists (D439); 1-700 and foreign numbers show as stored.
4. The grey example shows in every phone field, not only sign-in; the phone app's recovery field starts empty too.
5. The reader drops the same invisible marks as the API's member search, reads `00972` and `00` numbers, and checks length by the first digit; the API, the search and the import keep their own rules.
6. `branchEdit.phoneInvalid` keeps its words; only its example becomes `050-123-4567`.
7. Not in S16: bare 1-700/1-80X and star numbers typed without a prefix, Arabic-Indic digits, and Android errors on blur.

## Changed during execution

- Windows: the tour guest phone (`tours/GuestFields.tsx`) rewrote the number to E.164 when it left the field, so it showed `+972 50-123-4567` after `050-123-4567` was typed. That went against "Keep as typed" and the phone app has no such rewrite (D431), so the rewrite is gone; a new case in `tours.test.tsx` failed first on `+972 50-123-4567`.
- Windows: the branch dialog already turns Save off for a phone that is not valid and shows the error once the field is left, so the saved `+97250123` case asserts that (Save off, the error after leaving the field, nothing sent) instead of an error on Save. An untouched Save still sends the same `whatsapp_phone_e164`, as the dialog sends the whole body.
- Phone: the JSON loader for the shared vector files moved into a test helper (`testing/SharedVectors.kt`) used by `PhoneTest` and `PhoneFormatTest`. `PhoneFormatTest` and `PhoneFieldTest` were written after the code; the main session checked them by mutation (the 3-3 grouping changed to 3-4 and an identity offset mapping): 6 of their 13 cases failed, the shared typing cases and the offset case among them.
- Phone: the staff edit form's seed (`members/EditNamesModel.kt`) used `formatPhone`; it uses `phoneForEditing` now, as Windows' `usePersonForm.ts` does.
- `packages/strings/test/strings.test.ts` pinned the old Hebrew example in three lines; they follow the catalog.
- Review, round 1: Review Focus 5 was reversed. A saved number the length check refuses no longer locks its form: a new `readPhoneField(text, stored)` in both apps reads a field that still shows the saved number as that number; only a changed field is read and checked (ruling 8). The branch edit, tour edit and staff form use it; the cases that pinned the error on an untouched field now pin the saved number going back.
