# Android change list, part 9 (L22-L24, sign-in) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the code screen "send again" gives way to "verify at reception" after the second code (L22); every Hebrew "ניתן ל..." guidance line becomes a direct instruction in the reader's form (L23); a wrong code shows one hint that also covers an unregistered number (L24).

**Architecture:** No API, contract, database or importer change. L22 is client state only: the Android `PhoneViewModel` and the Windows `SignIn` (for both `PhoneSignIn` and the quick code) count the codes sent to the number on this sign-in attempt, and the code screen picks its button from that count. L23 and L24 are copy in `packages/strings` (shared by both apps) and the notice texts in `packages/booking-domain/src/messages.ts`; the Hebrew ships only after the user approves the review list (Task 1).

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (`apps/android`); React DOM, Vitest, jsdom (`apps/desktop`); TypeScript `packages/strings`, `packages/booking-domain`.

**Spec:** rows L22-L24 of [2026-11-11-android-change-list.md](2026-11-11-android-change-list.md); D461 (L22, revises D388), D462 (L23, revises D319's "ניתן" and D204's impersonal infinitive for guidance lines only), D463 (L24, D181 stands) in `docs/DECISIONS.md`. Earlier rules this builds on: D198 (server limits), D201/D378 (reception sign-in), D386 (`DESK_SIGN_IN_REQUIRED`), D412 (Android back, no change-number button), D431 (Windows pairing), D456 (signed-out screens name no branch), D152 (slash form when the form is unknown), D337 (Hebrew approved from a review file).

**Work runs in:** worktree `.claude/worktrees/cl9-signin`, branch `feat/android-change-list-9`, created from `docs/change-list-9-decisions` (which carries D461-D472 and this plan).

## Answered 2026-11-19

1. **The remembered-account code on Windows: plain "wrong code" (D463).** On the two Windows screens where the number is already known to be registered, the quick code of a remembered person (`SignIn.tsx` view `quick`) and the code before choosing a PIN (`SetPin.tsx`), a wrong code (`CHALLENGE_INVALID`, `apps/api/src/routes/desktop-auth.ts:203`) shows only "the code is wrong" (`phone.wrongCode`, kept). Everywhere else (Android, Windows `PhoneSignIn`) the one hint of D463 shows. `CodeEntry` gets a `knownNumber` prop; Task 4 Step 0 builds it unconditionally.

Everything else is settled by D461-D463 or by the rulings below; the Hebrew itself is approved in Task 1.

## Global Constraints

- D461: on the code screen "send again" (`phone.resend`) is offered until a second code has been sent to the number. After the second send it is gone, the countdown runs, and when it ends "verify at reception" (`phone.deskInstead`) is the only button in that place. Reception is no longer offered after the first wait. `DESK_SIGN_IN_REQUIRED` still opens reception at once; Windows `deskOnly` still goes straight to reception; server limits (60 s between sends, 5 per hour, 10 failed checks per day) do not change.
- D461 ruling: the count belongs to the number on this sign-in attempt. Going back (Android back, Windows "change number", Windows back to the PIN) and sending to the same number again counts as a send; a different number starts again at one. A send refused with `RATE_LIMITED` (or any failure) is not a send. A new attempt (the Android `PhoneViewModel` is dropped when the gate leaves `PhoneSignIn`, `apps/android/app/src/main/kotlin/dev/omni/pilot/shell/AppRoot.kt:289-292`; the Windows `SignIn` unmounts after sign-in) starts at zero. On Android the count lives in `PhoneViewModel`, which outlives the reception screen and Android back. On Windows it lives in `SignIn`, not in `PhoneSignIn`: `PhoneSignIn` remounts after reception's "Try a WhatsApp code again" (`DeskSignIn` `onUseCode`, `SignIn.tsx:107`) and after back to the remembered photos, and the count must survive both, as it does on Android.
- D461: the Windows PIN screen's code (`SetPin.tsx`, no `onDesk`) keeps "send again" and never offers reception.
- Plan ruling: after the second code the Windows countdown line reads `common.tryAgainIn` (as Android already does), because `auth.code.resendIn` promises a new code that is no longer offered. No new key.
- Plan ruling: after the second code, "expired" and "check failed" texts still say to ask for a new code; the person does that by going back (it counts as a further send). No new copy.
- D462: every Hebrew guidance sentence written "ניתן ל..." becomes a direct instruction: masculine, feminine, slash (`g(m, f, slash)`). "צריך ל..." lines, "לא ניתן" refusals, rule statements ("ניתן ... רק ...") and plain statements stay. English does not change. The scope is the table in Task 1 (catalog, errors and the inbox notices of `messages.ts`), nothing else.
- `.claude/rules/strings.md`: a slash form never uses a word whose masculine form ends in a final letter (ך ם ן ף ץ). Where the direct verb has one (הוסף, לחץ, החלף), the slash form keeps the impersonal "ניתן ל..." or the sentence uses another verb (הקלד for הזן, שנה for עדכן, plain "נסה/י שוב" for "רענן ונסה"). These are marked in the table for the user.
- D463: one text for every wrong code, Hebrew and English below; D181 stands (nothing tells a registered number from an unregistered one). Exception (D463, user answer of 2026-11-19): `CodeEntry` with `knownNumber` set (Windows quick code in `SignIn.tsx` and `SetPin.tsx`, where the number is known to be registered) shows `phone.wrongCode` ("The code is wrong. Check it and try again.") for `CHALLENGE_INVALID` instead. `phone.wrongCode` stays in both catalogs and is not deleted. Android and `PhoneSignIn` never set `knownNumber`.
- New Hebrew ships only after the user approves Task 1's review file (D337 precedent). Strings live in `packages/strings/src/catalog.he.ts`, `catalog.en.ts`, `errors.ts`; Kotlin is regenerated with `npx -y pnpm@12.4.1 strings:kotlin`; `Generated.kt` and every other generated file are never edited by hand. Hebrew is written with the Edit tool or a Python script saved with the Write tool, never through a Bash heredoc.
- No styling or layout change: buttons appear or disappear in their existing places. If a worker finds a layout change necessary, it loads the `frontend-design` skill first and says so.
- Tasks 1-5 need no local Supabase stack or Docker (the gate's `npx supabase status` probe is optional and harmless when the stack is down). Only Task 6 Step 2 (the look by hand against the local API) needs the local stack running in Docker; it uses synthetic data and nobody runs `supabase db reset`. No DB work, so `supabase-postgres-best-practices` does not apply.
- Setup in the new worktree: `npx -y pnpm@12.4.1 install --frozen-lockfile`. Android needs `ANDROID_HOME` = the main checkout's `apps/android/local.properties` `sdk.dir` (`C:/Users/HighL/AppData/Local/Android/Sdk`); the worktree has no `local.properties`.
- Workers do not commit, push or touch `docs/`; the session owner commits after running each task's checks. Docs keep their line endings (byte-preserving Python script); after `git add`, `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`.
- The other change-list-9 plans (L25-L30) also edit `catalog.he.ts`; L25 (D464) replaces the form-of-address screen and may remove `formOfAddress.subtitle`. Whichever branch merges second rebases and re-runs `strings:kotlin`.

## Review Focus

- A person whose WhatsApp never delivers (D201): first code, wait, "send again", second code, wait, then reception, and no tap path shows reception earlier or sends a third code from the code screen (Task 2 `resend is ignored once two codes were sent`; Task 3 `reception_replaces_resend_after_the_second_code_wait`).
- Back and the same number again counts; another number starts over (Task 2 `going back and sending to the same number again counts`, `another number starts the count again`; Task 3 `change_number_and_the_same_number_counts`, `the_count_survives_a_trip_to_reception`).
- The second send refused with `RATE_LIMITED` (the hourly limit): the count stays one and "send again" returns after the server's wait (Task 2 `a rate-limited send does not count`).
- Windows quick code reopened from the PIN screen after two codes: the count survives the remount, and if that send is rate-limited reception still shows rather than a screen with only "back" (Task 3 `the_quick_code_keeps_its_count_across_the_pin_screen`).
- Signed-out screens have no known form: the new copy renders in the slash form there (Task 4 `a wrong code reads the one hint for everyone (D463)` checks the slash form; `common.tryAgainIn` slash asserted in `StringsTest`).
- A wrong code on the two Windows screens with a known number (quick code, `SetPin`) reads the plain "the code is wrong", and on `PhoneSignIn` the one hint; nothing else on those screens changes (Task 4 Step 0: `a_known_number_reads_the_plain_wrong_code`, plus the `pin.test.tsx`, `setpin.test.tsx` and `phone.test.tsx` cases).
- Inbox notices are rendered when read (`apps/api/src/routes/inbox.ts:93`, `render(...)` from `messages.ts`), so the new notice wording also shows on notices already in the inbox; only push texts already delivered keep the old wording (Task 5).

---

### Task 1: Hebrew review file and the user's approval (session owner)

**Files:**
- Create: `docs/superpowers/plans/2026-11-19-android-change-list-9-hebrew-review.md`

- [ ] **Step 1:** Copy the table below into the review file, one row per key, with a "Where it shows" column filled from `rg -n "K\.<KEY_IN_UPPER_SNAKE>" apps/android/app/src/main` and `rg -n "'<key>'" apps/desktop/src` (for errors: the code's call sites in `apps/api/src`; for notices: who receives them). Add the L24 rows (including the unchanged `phone.wrongCode` line for the two known-number Windows screens) and the "kept as is" list below it, and a line for the Windows countdown ruling (reuses `common.tryAgainIn`).
- [ ] **Step 2:** Ask the user with `AskUserQuestion`: "Approve as written (Recommended)" / "I'll mark changes in the file", plus for the four final-letter rows "Keep 'ניתן' in the slash form (Recommended)" / "Use הקש/י (tap) instead of לחץ/י where it fits". Tasks 4 and 5 wait for this answer; Tasks 2 and 3 do not. (The Windows known-number wording is already answered, so it is not asked again.)
- [ ] **Step 3:** Apply any changes the user marks to the review file (byte-preserving Python script); `git add` it, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit.

**Proposed Hebrew, L23 (D462).** m = masculine, f = feminine, s = slash. ★ = slash keeps "ניתן" (final-letter rule).

| Key | Current | m | f | s |
|---|---|---|---|---|
| `common.tryAgainIn` | ניתן לנסות שוב בעוד {seconds} שנ׳ | נסה שוב בעוד {seconds} שנ׳ | נסי שוב בעוד {seconds} שנ׳ | נסה/י שוב בעוד {seconds} שנ׳ |
| `formOfAddress.subtitle` (L25 may remove) | הבחירה קובעת רק את הניסוח בעברית. ניתן לשנות אותה בכל עת במסך "הגדרות". | …בעברית. שנה אותה בכל עת במסך "הגדרות". | …שני אותה… | …שנה/י אותה… |
| `phone.neutral` | אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? ניתן לפנות לקבלה בסניף. | …לא קיבלת? פנה לקבלה בסניף. | …פני לקבלה בסניף. | …פנה/י לקבלה בסניף. |
| `deskPending.declined` | הקבלה דחתה את הבקשה. ניתן לבקש שוב בקבלה. | …בקש שוב בקבלה. | …בקשי שוב בקבלה. | …בקש/י שוב בקבלה. |
| `deskSignIn.expired` | הבקשה בקבלה פגה. ניתן לשלוח בקשה חדשה. | …שלח בקשה חדשה. | …שלחי… | …שלח/י… |
| `media.tooLarge` | הקובץ גדול מדי. ניתן לבחור קובץ קטן יותר. | …בחר קובץ קטן יותר. | …בחרי… | …בחר/י… |
| `media.uploadFailed` | לא הצלחנו להעלות את הקובץ. ניתן לנסות שוב. | …נסה שוב. | …נסי שוב. | …נסה/י שוב. |
| `media.unreadable` | לא הצלחנו לקרוא את התמונה. ניתן לבחור תמונת JPEG או PNG. | …בחר תמונת JPEG או PNG. | …בחרי… | …בחר/י… |
| `crop.hint` | ניתן לגרור ולהגדיל כדי לבחור מה יופיע במסגרת. | גרור והגדל כדי לבחור מה יופיע במסגרת. | גררי והגדילי… | גרור/י והגדל/י… |
| `branch.loadFailed` | לא הצלחנו לטעון את פרטי הסניף. ניתן לנסות שוב. | …נסה שוב. | …נסי שוב. | …נסה/י שוב. |
| `booking.noCounselling` ★ | לא נשארו פגישות ייעוץ בחבילה. ניתן להוסיף חבילה בכרטיס המנוי. | …הוסף חבילה בכרטיס המנוי. | …הוסיפי חבילה… | unchanged |
| `appointments.noTrainer` | עדיין לא שויך אליך מאמן. ניתן לפנות לסניף בוואטסאפ. | …כתוב לנו בוואטסאפ. | …כתבי לנו בוואטסאפ. | …כתוב/י לנו בוואטסאפ. |
| `appointments.rejoin` | המנוי אינו פעיל, ולכן לא ניתן לקבוע תורים חדשים. ניתן לפנות לקבלה כדי לחדש. | …פנה לקבלה כדי לחדש. | …פני… | …פנה/י… |
| `appointments.reminderWho` | ניתן לבחור למי לשלוח את התזכורת. | בחר למי לשלוח את התזכורת. | בחרי… | בחר/י… |
| `appointments.chooseType` | ניתן לבחור סוג אימון. | בחר סוג אימון. | בחרי… | בחר/י… |
| `appointments.chooseDay` | ניתן לבחור יום. | בחר יום. | בחרי יום. | בחר/י יום. |
| `appointments.chooseTime` | ניתן לבחור שעה. | בחר שעה. | בחרי שעה. | בחר/י שעה. |
| `appointments.notFreeNote` | השעה הזו כבר לא פנויה. ניתן לבחור שעה אחרת. | …בחר שעה אחרת. | …בחרי… | …בחר/י… |
| `appointments.chooseMember` | ניתן לבחור מתאמן/ת. | בחר מתאמן/ת. | בחרי מתאמן/ת. | בחר/י מתאמן/ת. |
| `handoff.choose`, `reassign.choose` | ניתן לבחור מאמן. | בחר מאמן. | בחרי מאמן. | בחר/י מאמן. |
| `consultant.choose` | ניתן לבחור יועץ. | בחר יועץ. | בחרי יועץ. | בחר/י יועץ. |
| `partner.choose` | ניתן לבחור בן/בת זוג. | בחר בן/בת זוג. | בחרי… | בחר/י… |
| `certificate.pdfUnreadable` | …ייתכן שהוא פגום או מוגן בסיסמה. ניתן לבחור קובץ אחר. | …בחר קובץ אחר. | …בחרי… | …בחר/י… |
| `visibility.unchanged` ★ | עדיין לא בוצע שינוי. ניתן להחליף מתג ואז ללחוץ על החלה. | …החלף מתג ואז לחץ על החלה. | …החליפי מתג ואז לחצי על החלה. | unchanged |
| `branch.mediaUnavailable` | לא ניתן לשנות תמונות וקבצים כרגע. ניתן לנסות שוב בעוד כמה דקות. | …נסה שוב בעוד כמה דקות. | …נסי… | …נסה/י… |
| `branchEdit.phoneInvalid` | ניתן להזין מספר טלפון תקין, למשל 050-1234567. | הקלד מספר טלפון תקין, למשל 050-1234567. | הקלידי… | הקלד/י… |
| `branch.location.shortLink` | לא ניתן לקרוא קישור מקוצר. ניתן לפתוח אותו ב-Google Maps ולהדביק את הכתובת המלאה מהדפדפן, או להזין קואורדינטות. | …פתח אותו ב-Google Maps והדבק את הכתובת המלאה מהדפדפן, או הקלד קואורדינטות. | …פתחי… והדביקי… או הקלידי… | …פתח/י… והדבק/י… או הקלד/י… |
| `branch.location.unrecognised` | לא נמצא מיקום בטקסט הזה. ניתן להדביק קישור מלא של Google Maps או להזין קו רוחב וקו אורך. | …הדבק קישור מלא של Google Maps או הקלד קו רוחב וקו אורך. | …הדביקי… הקלידי… | …הדבק/י… הקלד/י… |
| `branch.location.dragHint` | ניתן לגרור את הסיכה אל הכניסה המדויקת. | גרור את הסיכה… | גררי… | גרור/י… |
| `branch.location.clickHint` ★ | ניתן ללחוץ על המפה כדי למקם את הסיכה בכניסה המדויקת. מקשי החיצים… | לחץ על המפה כדי… | לחצי על המפה כדי… | unchanged |
| `auth.sessionEnded.revoked` | החיבור לחשבון הסתיים. ניתן להיכנס שוב. | …היכנס שוב. | …היכנסי שוב. | …היכנס/י שוב. |
| `auth.code.resendIn` | ניתן לבקש קוד חדש בעוד {seconds} שנ׳ | בקש קוד חדש בעוד {seconds} שנ׳ | בקשי… | בקש/י… |
| `auth.code.rateLimited` | בוצעו יותר מדי ניסיונות. ניתן לנסות שוב בעוד {count} דק׳. | …נסה שוב בעוד {count} דק׳. | …נסי… | …נסה/י… |
| `auth.pin.locked` | הקוד האישי ננעל. ניתן להיכנס עם קוד אימות בוואטסאפ. | …היכנס עם קוד אימות בוואטסאפ. | …היכנסי… | …היכנס/י… |
| `auth.setPin.body` ★ | בחר… בפעם הבאה במחשב הזה ניתן ללחוץ על התמונה ולהקליד אותן. | …לחץ על התמונה והקלד אותן. | …לחצי על התמונה והקלידי אותן. | unchanged |
| `auth.setPin.mismatch` | שני הקודים שונים. ניתן לנסות שוב. | …נסה שוב. | …נסי שוב. | …נסה/י שוב. |
| `inbox.select` | ניתן לבחור הודעה כדי לקרוא אותה. | בחר הודעה כדי לקרוא אותה. | בחרי… | בחר/י… |
| `inbox.notificationsOff` | ההתראות של האפליקציה כבויות. ניתן להפעיל אותן בהגדרות הטלפון כדי לקבל תזכורות; … | …הפעל אותן בהגדרות הטלפון… | …הפעילי… | …הפעל/י… |
| error `INVALID_CURSOR` | לא הצלחנו לטעון את המשך הרשימה. ניתן לרענן ולנסות שוב. | …נסה שוב. ("רענן" dropped: final letter) | …נסי שוב. | …נסה/י שוב. |
| error `MEDIA_HAS_METADATA` | התמונה לא התקבלה כי היא כוללת מידע נסתר. ניתן לבחור תמונה אחרת. | …בחר תמונה אחרת. | …בחרי… | …בחר/י… |
| error `DESKTOP_DEVICE_UNKNOWN` | המחשב הזה כבר לא זוכר את החשבון. ניתן להיכנס עם מספר הטלפון. | …היכנס עם מספר הטלפון. | …היכנסי… | …היכנס/י… |
| error `ACCOUNT_DISABLED` | החשבון הזה לא פעיל. ניתן לפנות לקבלה. | …פנה לקבלה. | …פני… | …פנה/י… |
| notice `slots_published_consultant` | …ניתן להתחיל לקבוע פגישות. | …קבע פגישות כבר עכשיו. | …קבעי… | …קבע/י… |
| notice `provider_lock_reminder` | …ניתן לעדכן אותה עד אז. | …שנה אותה עד אז. ("עדכן": final letter) | …שני… | …שנה/י… |
| notice `standing_occurrence_skipped` | …ניתן לקבוע מועד אחר דרך הזמינות. | …קבע מועד אחר דרך הזמינות. | …קבעי… | …קבע/י… |
| notice `standing_occurrence_outside_hours` | …הוא עדיין רשום, ניתן להזיז או לבטל אותו. | …הוא עדיין רשום. הזז או בטל אותו. | …הזיזי או בטלי… | …הזז/י או בטל/י… |
| notice `couple_linked` | …אושר. ניתן לקבוע אימוני זוגות. | …קבע אימוני זוגות כבר עכשיו. | …קבעי… | …קבע/י… |
| notices `credit_request_free_workout`, `credit_request_no_charge` | …ניתן לאשר או לדחות. | …אשר או דחה. | …אשרי או דחי. | …אשר/י או דחה/י. |

"…" stands for the unchanged part of the current text. Notices are stored as a template key and arguments and rendered when the inbox is read (`apps/api/src/routes/inbox.ts:93`), so notices already in the inbox also read the new text after the release; only push notifications already delivered keep the old wording. All seven notices have `agreement: 'reader'`, so the form is the reader's.

**Kept as is** (statements, rules or refusals, listed so the user sees them): `booking.counsellingExpired`, `appointments.trainerMissing`, `memberAdmin.activateBody`, `memberAdmin.deactivateBody`, `standing.noProfile`, `cardEdit.mediaNeedsRole`, `auth.staffOnly.body`, `sessions.revokeConfirm` (about another person), `purchases.givenBy` ("נִתַּן", given), `update.failed`, errors `REQUEST_OWN`, `LAST_OWN_MANAGER_ROLE`, `PHONE_CHANGE_NEEDS_RECOVERY`, `AVAILABILITY_HAS_BOOKINGS`, `COUPLE_REQUIRED`, `COUPLE_HAS_FUTURE_SESSIONS`, `COUPLE_MEMBER_INACTIVE`, `CERTIFICATE_LIMIT`, `PARTNER_INACTIVE`, `MEMBER_INACTIVE`, `TRAINER_NOT_ASSIGNED`, `PACKAGE_EXPIRED`, `PARTNER_PACKAGE_EXPIRED`, `TOUR_GIVER_INVALID`.

**L24 (D463), `CHALLENGE_INVALID`:**
- he m: `הקוד שגוי, או שהמספר לא רשום אצלנו. נסה שוב או פנה לקבלה.`
- he f: `הקוד שגוי, או שהמספר לא רשום אצלנו. נסי שוב או פני לקבלה.`
- he s: `הקוד שגוי, או שהמספר לא רשום אצלנו. נסה/י שוב או פנה/י לקבלה.`
- en: `The code is wrong, or the number is not registered with us. Try again or ask at reception.`
- `phone.wrongCode` stays unchanged (he `הקוד שגוי. נסה שוב.` / `נסי שוב.` / `נסה/י שוב.`; en `The code is wrong. Check it and try again.`). It was unused; it is now the text of a wrong code on the two Windows screens where the number is known to be registered (Windows quick code and the code before a PIN; user, 2026-11-19, D463). Listed in the review file so the user sees the existing Hebrew.

---

### Task 2 (Android, worker): two codes, then reception (D461)

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/PhoneViewModel.kt` (`PhoneState` :67-78, `send` :127-151, `resend` :153-154, `deskInstead` :197-202)
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/onboarding/PhoneScreen.kt` (code-step buttons :175-203)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/PhoneViewModelTest.kt`, `apps/android/app/src/test/kotlin/dev/omni/pilot/onboarding/PhoneScreenTest.kt`

**Interfaces (produces):**
```kotlin
data class PhoneState(/* existing fields */, val sends: Int = 0) {
    /** D461: "send again" until a second code went to this number. */
    val resendOffered: Boolean get() = step == PhoneStep.Code && sends < 2
    /** D461 (revises D388): reception only once the second code's wait is over. */
    val deskOffered: Boolean get() = step == PhoneStep.Code && sends >= 2 && countdownSeconds == 0
}
```
`send` on success sets `sends = if (it.phone == e164) it.sends + 1 else 1` in the same `update` that sets `phone`; failures leave it. `changeNumber` keeps `phone` and `sends` (as today it keeps `phone`). `resend` returns without a request unless `resendOffered`. `deskInstead` keeps its `deskOffered` guard. Rule summary for the worker: no API, string or layout change; reception sits where "send again" was; do not commit; no Hebrew is added.

- [ ] **Step 1: ViewModel tests** (`PhoneViewModelTest`, `runTest` with `now` and `testScheduler` as in `the countdown follows the clock and ends` :168; to change an answer, call `env.fake.on` again before the call):
  - `the first wait offers send again, not reception`: send, `now += 91_000`, advance; `resendOffered` true, `deskOffered` false; `deskInstead()` makes no `POST` to the desk route.
  - `after the second code only reception follows its wait`: send, wait, `resend`; `sends == 2`, `resendOffered` false, `deskOffered` false while `countdownSeconds > 0`; after the wait `deskOffered` true; `deskInstead()` posts the desk request with `phone_e164` `+972500009999`.
  - `resend is ignored once two codes were sent`: after two sends and a wait, `resend` leaves `env.fake.requestsTo("POST", challenge).size == 2`.
  - `going back and sending to the same number again counts`: send, wait, `changeNumber()`, `send("0500009999")`; `sends == 2`.
  - `another number starts the count again`: send to 0500009999, wait, `changeNumber()`, send to 0500008888; `sends == 1`, `resendOffered` true.
  - `a rate-limited send does not count`: send, wait, `RATE_LIMITED` with a 120 s retry on `resend`; `sends == 1`; after the 120 s wait `resendOffered` true and `deskOffered` false.
  - Update `the countdown follows the clock and ends` (now `deskOffered` false and `resendOffered` true at the end), replace `desk_instead_only_after_the_wait` (:183) with the second test above, and make `a desk request opened while the screen goes away keeps its ticket` (:351) send twice (resend after the first wait) before waiting for `deskOffered`.
- [ ] **Step 2: Screen tests** (`PhoneScreenTest`; change `private val now` (:60) to `var` so the clock lambda follows it, then `rule.waitUntil(5_000) { … }` for the one-second tick):
  - `the first wait ends with send again and no reception`: send, `now += 91_000`; `resend` enabled, no `desk-instead`.
  - `the second code replaces send again with reception after its wait`: after the first wait click `resend`; no `resend` node, `countdown` shows; `now += 91_000`; `desk-instead` shows and is enabled, still no `resend`.
  - Keep `the desk button is not offered during the wait` (:294) and `the resend button is disabled while the countdown runs and shows tryAgainIn` (:187).
- [ ] **Step 3:** Run `bash "$TEMP/omni-meta/atest.sh" <worktree> 'dev.omni.pilot.onboarding.PhoneViewModelTest' 'dev.omni.pilot.onboarding.PhoneScreenTest'` (with `ANDROID_HOME` set as in Global Constraints). Expected: the new tests FAIL (`sends`/`resendOffered` missing).
- [ ] **Step 4:** Implement the interface above; in `PhoneScreen` show the `resend` button only when `state.resendOffered` and leave the `desk-instead` block on `state.deskOffered`.
- [ ] **Step 5:** Same command; expected all pass, `gradle exit 0`. Then `bash scripts/android-gate.sh`; expected `android: tests ok`, lint clean.

### Task 3 (Windows, worker): the same rule in `CodeEntry` (D461, D431)

**Files:**
- Modify: `apps/desktop/src/renderer/auth/support.ts` (new helper and hook)
- Modify: `apps/desktop/src/renderer/auth/CodeEntry.tsx` (props :21-45, `begin` :56-77, countdown line :142, buttons :147-154)
- Modify: `apps/desktop/src/renderer/auth/PhoneSignIn.tsx` (props :17-31, `send` :44-68, the `CodeEntry` :86-103)
- Modify: `apps/desktop/src/renderer/auth/SignIn.tsx` (quick view :86-100, `PhoneSignIn` :112-132)
- Test: `apps/desktop/test/renderer/auth/code.test.tsx`, `phone.test.tsx`, `pin.test.tsx`, `setpin.test.tsx`, `signin.test.tsx` (all under `apps/desktop/test/renderer/auth/`; fakes in `fakeAuth.ts` there: `installAuth`, `okResult`, `problem`)

**Interfaces (produces):**
```ts
// support.ts
/** D461: "send again" until two codes went to the number; then reception once the wait is over. Without a reception option (SetPin) "send again" always stays. */
export function codeScreenActions(o: { sends: number; waitLeft: number; deskAvailable: boolean }): { resend: boolean; desk: boolean };
// resend = !deskAvailable || sends < 2;  desk = deskAvailable && sends >= 2 && waitLeft <= 0  (no live challenge needed)

/** D461: codes sent per key on this sign-in attempt. `SignIn` owns the one instance, so the count outlives remounts of PhoneSignIn and CodeEntry. */
export type SendCounts = { sendsTo: (key: string) => number; sent: (key: string) => void };
export function useSendCounts(): SendCounts; // useState<Record<string, number>>, `sent` bumps with a functional update
// keys: `phone:${e164}` (PhoneSignIn), `account:${accountId}` (the quick code)

// PhoneSignIn props, added (required)
counts: SendCounts;

// CodeEntry props, added
/** Codes sent so far to this number on this sign-in attempt, including the one this screen opened with (D461). */
sends?: number;            // default 0
/** Called after each code this screen itself starts successfully (mount and "send again"). */
onSent?: (() => void) | undefined;
```
`CodeEntry` renders "send again" only when `resend` (still disabled while busy or `resendLeft > 0`) and "verify at reception" when `onDesk && desk`; the countdown line reads `auth.code.resendIn` while `resend`, otherwise `common.tryAgainIn` (same `{ seconds }`). `SignIn` calls `useSendCounts()` once and passes it to `PhoneSignIn` as `counts`. `PhoneSignIn` calls `counts.sent('phone:' + e164)` after a successful `signInStart` in `send` (a failure, `RATE_LIMITED` included, does not count), and passes its `CodeEntry` `sends={counts.sendsTo('phone:' + phone)}` and `onSent={() => counts.sent('phone:' + phone)}`. The quick view passes `sends={counts.sendsTo('account:' + picked.accountId)}` and `onSent` with the same key, so going back to the PIN screen and choosing the code again keeps the count, and so does the round trip through reception. Today `CodeEntry` shows reception only with a live `challenge`; drop that condition (a quick code reopened after two codes whose start is rate-limited must still offer reception). `SetPin` is not changed in this task (Task 4 Step 0 later passes it `knownNumber`). Do not add `knownNumber` here. No styling change; do not commit.

- [ ] **Step 1: Tests.**
  - Fake timers as `phone.test.tsx` uses today (`vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })`); a `resendAfter` already in the past reads as 60 s (`secondsUntil`), so each later wait is 61 s. For a third answer that differs, use `mockResolvedValueOnce` on the `installAuth` spy.
  - `code.test.tsx`, `describe('codeScreenActions')`: `{1, 30, true}` → `{resend: true, desk: false}`; `{1, 0, true}` → `{true, false}`; `{2, 30, true}` → `{false, false}`; `{2, 0, true}` → `{false, true}`; `{5, 0, false}` → `{true, false}`.
  - `phone.test.tsx`: its `mount` (:20) renders `PhoneSignIn` directly, so wrap it in a small `Harness` component that calls `useSendCounts()` and passes `counts`. Replace `reception_is_offered_after_the_resend_wait` (:53) with `reception_replaces_resend_after_the_second_code_wait` (fake timers as today: after 31 s "Resend code" enabled and no "Didn't get a code? Verify at reception"; click "Resend code"; `signInStart` called twice; no "Resend code" button and the text "You can try again in"; after 61 s the reception button; click; `desk` equals `[[PHONE, 'asked']]`). Add `change_number_and_the_same_number_counts` (send, wait, "Change number", send the same number: no "Resend code"), and `another_number_starts_over` (send, wait, "Change number", type 0509700002, send: "Resend code" shows).
  - `pin.test.tsx` `a_forgotten_or_locked_pin_is_reset_through_reception` (:92): after the first 61 s click "Resend code", advance 61 s again, then reception; assert `quickStart` was called twice. Add `the_quick_code_keeps_its_count_across_the_pin_screen`: forgot PIN, wait, "Resend code", back to the PIN screen, "Forgot your PIN?" again (third `quickStart`, rate-limited with `problem('RATE_LIMITED', 429)`): the reception button shows and no "Resend code".
  - `setpin.test.tsx`: `the_code_before_a_pin_keeps_resend_and_offers_no_reception` (two resends with waits; "Resend code" still there; no reception button).
  - `signin.test.tsx` (`mount([])`, no remembered user): `the_count_survives_a_trip_to_reception` — send, wait 31 s, "Resend code", wait 61 s, "Didn't get a code? Verify at reception", then on the reception screen "Try a WhatsApp code again" (`deskSignIn.test.tsx:91`); type the same number and send: no "Resend code" button, and after 61 s the reception button shows.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 --filter @omni/desktop test -- test/renderer/auth`; expected the new tests FAIL.
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Same command; expected all auth tests pass. Then `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`; expected exit 0.

### Task 4 (worker, only after Task 1's approval): the app copy (D462, D463)

**Files:**
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/errors.ts` (he `CHALLENGE_INVALID` :31 and the four L23 error codes `INVALID_CURSOR`, `MEDIA_HAS_METADATA`, `DESKTOP_DEVICE_UNKNOWN`, `ACCOUNT_DISABLED`; en `CHALLENGE_INVALID` :148). `phone.wrongCode` (`catalog.en.ts:36`, `catalog.he.ts:53-57`) is kept as is.
- Generated: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt` (only via `strings:kotlin`; `packages/strings/test/generated-kotlin.test.ts` and the gate's `android: strings ok` check it)
- Test: `packages/strings/test/strings.test.ts`, `apps/android/app/src/test/kotlin/dev/omni/pilot/strings/StringsTest.kt` (:43, :60), `apps/desktop/test/renderer/auth/code.test.tsx` (:59)
- Modify (Step 0): `apps/desktop/src/renderer/auth/CodeEntry.tsx`, `SignIn.tsx`, `SetPin.tsx`
- Test (Step 0): `apps/desktop/test/renderer/auth/code.test.tsx`, `pin.test.tsx`, `setpin.test.tsx`, `phone.test.tsx`

**Input:** the approved review file `docs/superpowers/plans/2026-11-19-android-change-list-9-hebrew-review.md`: use its text exactly. A key whose three forms differ becomes `g(m, f, s)`; a ★ key gets `g(m, f, s)` with `s` = its current slash text (for `auth.setPin.body`, already a `g(...)`, keep its current third argument). Write Hebrew with the Edit tool only. Do not change English except `CHALLENGE_INVALID`. Do not touch `packages/booking-domain` (Task 5). Do not commit.

- [ ] **Step 0 (always; run it after Task 3 is in the worktree, since both edit `CodeEntry.tsx` and `SignIn.tsx`):** the plain "wrong code" on the two Windows screens with a known number (D463, user answer 2026-11-19). Keep `phone.wrongCode` in both catalogs. `CodeEntry` gets a prop `/** The number is known to be registered (D463): a wrong code reads "the code is wrong", not the one hint. */ knownNumber?: boolean;`. In `submit` (`CodeEntry.tsx`, the final `else if` chain after the `CODE_UNAVAILABLE` branch), add `else if (c === 'CHALLENGE_INVALID' && knownNumber) { setError(t('phone.wrongCode')); }` before the generic `else { setError(failureText(r)); }`; every other code and failure keeps its text. `SignIn`'s quick-view `CodeEntry` (:88) and `SetPin`'s `CodeEntry` (:81) pass `knownNumber`; `PhoneSignIn`'s does not. Tests first (all required):
  - `code.test.tsx`, `a_known_number_reads_the_plain_wrong_code`: with `knownNumber`, a `CHALLENGE_INVALID` verify shows "The code is wrong. Check it and try again."; without it, the L24 text of Task 1 (English: "The code is wrong, or the number is not registered with us. Try again or ask at reception."). A `RATE_LIMITED` verify still shows the rate-limit text with `knownNumber`.
  - `pin.test.tsx`, `a_wrong_quick_code_reads_the_plain_wrong_code`: forgot PIN, the quick code's verify answers `problem('CHALLENGE_INVALID', 400)`: "The code is wrong. Check it and try again." and not the L24 hint.
  - `setpin.test.tsx`, `a_wrong_code_before_a_pin_reads_the_plain_wrong_code`: the same assertion on `SetPin`'s code.
  - `phone.test.tsx`, `a_wrong_code_on_the_phone_step_reads_the_one_hint`: `PhoneSignIn` shows the L24 text.
  Run `npx -y pnpm@12.4.1 --filter @omni/desktop test -- test/renderer/auth` before (the known-number tests fail) and after (all pass).
- [ ] **Step 1: Tests.**
  - `strings.test.ts`, `describe('direct guidance (D462)')`: `"ניתן ל" appears only in the kept keys` — for every `he` and `heErrors` entry and every form, a match of `/(?<!לא )ניתן ל/` is allowed only for the keys in the review file's "kept as is" list, and for the ★ keys only in the `slash` form. `the approved rows read as approved` — three or four sample rows (`phone.neutral`, `appointments.noTrainer`, `branchEdit.phoneInvalid`, `booking.noCounselling`) equal the file in all three forms.
  - `strings.test.ts`: `a wrong code reads the one hint for everyone (D463)` — `errorMessage('CHALLENGE_INVALID', …)` for he masculine, feminine, slash and en equals Task 1's L24 text; `phone.wrongCode` is still a key in `he` and `en` and its text is unchanged.
  - `StringsTest.kt`: :43 (context `he` is `Form.slash`, :12) expects the slash `common.tryAgainIn` (`נסה/י שוב בעוד 30 שנ׳`); :60 expects the feminine L24 text.
  - `code.test.tsx` :59 (no `knownNumber`) expects the full English L24 text; the `knownNumber` case is Step 0's test.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter @omni/strings test`; expected the new tests FAIL (Step 0's desktop tests were already run).
- [ ] **Step 3:** Rewrite the strings; `npx -y pnpm@12.4.1 strings:kotlin`.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 --filter @omni/strings test`, `npx -y pnpm@12.4.1 test:desktop`, `npx -y pnpm@12.4.1 typecheck`; expected exit 0. Then `bash scripts/android-gate.sh` (`ANDROID_HOME` set, Java 17); expected `android: tests ok`, lint clean, `android: strings ok`.

### Task 5 (worker, only after Task 1's approval): the inbox notices (D462)

Independent of Task 4 (different files); the two may run in parallel.

**Files:**
- Modify: `packages/booking-domain/src/messages.ts`: the seven `he: allForms((a) => ...)` templates `slots_published_consultant` (:547), `provider_lock_reminder` (:560), `standing_occurrence_skipped` (:573), `standing_occurrence_outside_hours` (:586), `couple_linked` (:750), `credit_request_free_workout` (:776), `credit_request_no_charge` (:789). Replace `allForms(...)` with `{ masculine, feminine, slash }`, as `trainee_self_booked` (:374) does. Keep `agreement: 'reader'`, the titles, the arguments and the English.
- Test: `packages/booking-domain/test/messages.test.ts`

**Input:** the notice rows of the approved review file; use the text exactly. Write Hebrew with the Edit tool only. Do not touch `packages/strings`. Do not commit.

- [ ] **Step 1: Tests** (`messages.test.ts`): `notice guidance is direct (D462)` — the seven templates rendered with `render(...)` in he masculine, feminine and slash contain no `ניתן ל`, and one of them (`provider_lock_reminder`) equals the approved text in all three forms; update the exact-copy asserts at :67, :358 and :368 to the approved text.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 test -- packages/booking-domain/test/messages.test.ts`; expected the new test FAILS.
- [ ] **Step 3:** Rewrite the seven templates.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 test` (domain project: every `packages/*/test`) and `npx -y pnpm@12.4.1 typecheck`; expected exit 0.

### Task 6: checks, a look by hand, documents (session owner)

- [ ] **Step 1:** Re-run Task 4 Step 4, Task 5 Step 4 and `npx -y pnpm@12.4.1 test:desktop` on the branch head and quote the outputs.
- [ ] **Step 2:** Emulator `omni_pixel`, dev build, local API: a number with the code withheld (synthetic, no live WhatsApp): first wait shows only "שליחה חוזרת"; after the second code the countdown, then only "לא קיבלת קוד? אימות בקבלה"; a wrong code shows the L24 text in the slash form (on the Windows quick code and the code before a PIN, the plain "the code is wrong"); one member screen and one staff screen with the new direct copy in Hebrew masculine/feminine. Windows dev app: the same on the phone sign-in and the quick code. Screenshots for the user.
- [ ] **Step 3:** Documents (byte-preserving script): `docs/DECISIONS.md` implementation notes under D461-D463 (the user's approval of the Hebrew with its date and answer, the Windows countdown ruling, the answer on the two known-number Windows screens: plain "wrong code"); `docs/pilot/AUTHENTICATION.md:28` ("after the code wait … (D388)" → after the second code's wait (D461, revising D388)); `.claude/rules/strings.md` (guidance lines are direct `g(m, f, s)` instructions, D462; "ניתן" stays for statements, rules and refusals; ★ slash forms keep "ניתן"); `docs/FRONTEND_PLAN.md` a bullet in "Android change list (2026-11-11)" for D461-D463 on both apps; rows L22-L24 of `2026-11-11-android-change-list.md` marked built; one `docs/STATUS.md` line; a `docs/WORKLOG.md` entry in the `docs/COLLABORATION.md` format naming what was not paired (Windows `SetPin` keeps "send again" by D461; the Android remembered card has no Windows twin, D379). `git add`, `node scripts/update-manifest.mjs`, `git add FILE_MANIFEST.json`, commit; PR with the pre-merge review.
