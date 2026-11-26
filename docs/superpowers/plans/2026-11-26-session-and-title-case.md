# "Session" in English and Title Case titles (S12, S13) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** English copy says "session" where it said "workout" (S12), and English titles and headings are written in Title Case by one stated rule (S13), in both apps and in the notices.

**Architecture:** All letter case and wording live in the strings (`packages/strings`, the notice templates in `packages/booking-domain/src/messages.ts`); no code changes case when drawing. A text that is both a button and the title of the window it opens gets its own title key, so the button keeps sentence case. One pure function, `titleCase`, states the rule and three tests hold the strings to it.

**Tech Stack:** TypeScript, Vitest, the Kotlin strings generator (`npx -y pnpm@12.4.1 strings:kotlin`), React DOM (Windows app), Jetpack Compose + Robolectric (phone app).

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md` sections S12 and S13 (main checkout only, untracked), and the user's four answers of 2026-11-26 below. Slice file: `docs/superpowers/plans/2026-11-22-changes-slice-2.md` rows S12 and S13.

## The user's answers (AskUserQuestion, 2026-11-26)

- S12, the free one in English: **"Free session (Recommended)"**.
- S13, which words get a capital: **"Standard Title Case (Recommended)"** (Apple's rule).
- S13, which parts count as titles: **"Titles and headings (Recommended)"**: screen titles, window and dialog titles, card and section headings, tab names and notification titles; buttons, field labels, messages and hints stay.
- S13, titles that are sentences or questions: **"Keep as sentences (Recommended)"**.

## Global Constraints

- Hebrew copy does not change. The only edits to `catalog.he.ts` are the new keys of Task 1, each a verbatim copy of its source key's Hebrew entry.
- Code names, routes, permission names, database names, JSON fields, test ids and docs keep "workout" (`free_workout`, `workoutsEn`, `FreeWorkoutDialog`, `sales.freeWorkouts` as a key). Only English text a user reads changes.
- English says "reception", never "front desk".
- "Session" never means being signed in: sign-in texts say "signed in" / "signed out".
- `{placeholders}` stay identical; brand names keep their case (WhatsApp, GymBro, Gold's); "PIN" stays.
- Titles, labels and buttons take no period (existing rule); question titles keep "?".
- `apps/android/.../strings/Generated.kt` is generated, never edited by hand.
- Every Android change has its Windows counterpart in the same piece of work (D431).
- pnpm runs as `npx -y pnpm@12.4.1`. Workers do not commit; the session owner commits after checking.

## The Title Case rule (D521)

`titleCase(text)` works on the words between spaces:

1. A word that contains `{` is left as it is.
2. A hyphenated word capitalizes every part ("Sign-In", "Hand-Off").
3. The first and the last word are capitalized. A placeholder counts as a word, so in "Membership Expiry of {name}" the "of" is not last.
4. A small word is lowercase: `a an the and but or nor for so yet as at by in of off on per to up via with from into onto over out`. Exception: after its verb in a phrasal verb it is capitalized: `sign` + in/out, `log` + in/out, `turn` + on/off, `hand` + off/over, `handed` + over.
5. Any other word gets a capital first letter; its other letters are not touched ("WhatsApp", "PIN").
6. Punctuation in front of a word is skipped ("(Optional)").

## Review Focus

- A title the lists missed stays in sentence case: Task 1's source scan fails on a `title` prop or `title =` argument whose key is in no list.
- A button turns Title Case because it shares a key with a title: Task 1's pair test keeps each button text and its title text the same words, and Tasks 3 and 4 move only title call sites.
- "Session" read as being signed in: Task 1 asserts `SESSION_REVOKED` in English has no "session".
- A brand name or acronym loses its case ("Whatsapp", "Pin"): Task 0's unit tests.
- A notice title drifts from the in-app titles: Task 2's test renders every notice kind in English and checks the title.

---

### Task 0: `titleCase` (session owner, inline)

**Files:**
- Create: `packages/booking-domain/src/title-case.ts`
- Modify: `packages/booking-domain/src/index.ts` (one `export * from './title-case.js';` line)
- Test: `packages/booking-domain/test/title-case.test.ts`

**Interfaces:**
- Produces: `export function titleCase(text: string): string` from `@omni/booking-domain`. It lives there because `@omni/strings` depends on `@omni/booking-domain`, and both packages' tests use it.

- [ ] **Step 1: the failing test.** `titleCase` returns each of these unchanged, and returns the right side for the left:

```ts
const kept = ['Sign In', 'Sign In with a Phone Number', 'Sign Out of This Branch on All Devices', 'Hand Off to Another Trainer',
  'Session Handed Over to You', 'Tour Taken from You', 'Quick Sign-In', 'Confirm the Hand-Off', 'WhatsApp Verification', 'Enter Your PIN',
  'Membership Expiry of {name}', "Edit {name}'s Details", 'Calendar Colour for {name} and {partner}', 'Remove from the Price List',
  'Time {n}', 'More Details (Optional)', 'Members'];
const changed = [['Book an appointment', 'Book an Appointment'], ['Verify At Reception', 'Verify at Reception'],
  ['whatsApp reminder', 'WhatsApp Reminder'], ['Link as a couple', 'Link as a Couple'], ['', '']];
```

- [ ] **Step 2:** run `npx vitest run --project domain packages/booking-domain/test/title-case`; expected: fails, no such module.
- [ ] **Step 3:** implement by the six rules above.
- [ ] **Step 4:** the same command passes; `npx -y pnpm@12.4.1 typecheck` is clean.
- [ ] **Step 5:** commit with this plan.

### Task 1: the strings package (worker)

**Files:**
- Modify: `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts`, `packages/strings/src/errors.ts`
- Modify: `packages/strings/test/strings.test.ts`
- Create: `packages/strings/test/titles.ts` (the lists), `packages/strings/test/titles.test.ts`
- Regenerate: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`

**Interfaces:**
- Consumes: `titleCase` from `@omni/booking-domain`.
- Produces: the new keys below (Tasks 3 and 4 use them), and from `test/titles.ts`: `TITLE_KEYS: readonly string[]`, `SENTENCE_TITLES: readonly string[]`, `TITLE_PAIRS: readonly (readonly [button: string, title: string])[]`, `TOOLTIP_KEYS: readonly string[]`.

**A. S12 texts in `catalog.en.ts`** (key: new English text; S13 already applied where the key is a title):

| key | new text |
|---|---|
| booking.onlyWithWorkouts | Only trainees with sessions left are listed. |
| booking.partnerNoCouples | Their partner has no couples sessions left. |
| appointments.workoutsLeft | Sessions left: {n} |
| appointments.returnCredit | Return the session credit |
| appointments.credit.override | No session credit (manager approval) |
| appointments.credit.returned | Session credit returned |
| member.couplesLeft | Couples sessions left: {n} |
| member.noPartner | No couples-session link. |
| package.kind.personal | Personal Sessions |
| package.kind.couples | Couples Sessions |
| packages.countPersonal | Number of sessions |
| packages.priceOption | {size} sessions · level {level} · ₪{price} |
| requests.kindFree | Free Session |
| requests.kindFreeCouples | Couples Free Session |
| requests.kindNoCharge | Session Credit Return |
| requests.approveFree | A free session will be added for {name}. |
| requests.approveFreeCouples | A couples free session will be added for {a} and {b}. |
| requests.approveNoCharge | {name}'s session credit will go back to the package. |
| requests.approveNoChargeCouples | The session credits of {a} and {b} will go back to their packages. |
| requests.rejectBody | No session credit will be added or returned. |
| free.give | Free session |
| free.ask | Request a free session |
| free.kindPersonal | Personal session |
| free.kindCouples | Couples session |
| free.confirmTitle | Add a Free Session |
| free.confirmBody | A free session for {name}. |
| free.confirmBodyCouples | A couples free session for {a} and {b}. |
| appointments.askNoCharge | Ask to return the session credit |
| appointments.askNoChargeHelp | The session counts as used until approved. |
| feedback.freeGiven | Free session added |
| sales.freeWorkouts | Free sessions |
| staff.clientMove.body | "{count} workouts are frozen" becomes "{count} sessions are frozen"; the rest unchanged |
| staff.clientMove.bodyOne | "1 workout is frozen" becomes "1 session is frozen"; the rest unchanged |
| purchases.workouts | Sessions |
| purchases.freeCounts | Free sessions: personal {personal} · couples {couples} |
| purchases.freeItem | Free session, {kind} |

The comment on line 760 may keep its wording.

**B. S12 texts in `errors.ts`** (English half only):

| code | new text |
|---|---|
| SESSION_REVOKED | You were signed out. Please sign in again. |
| COUPLE_REQUIRED | Couples sessions are only for members linked as a couple. |
| COUPLE_HAS_FUTURE_SESSIONS | The link cannot be removed while future couples sessions are booked. |
| CREDIT_RETURN_POLICY_UNRESOLVED | The session credit return policy has not been defined yet. |
| PARTNER_INACTIVE | "couples workout" becomes "couples session"; the rest unchanged |
| PARTNER_NO_CREDIT | Your partner has no couples session available for this date. |
| NO_CREDIT | No sessions left. Please contact reception. |
| PARTNER_PACKAGE_EXPIRED | "couples workout" becomes "couples session"; the rest unchanged |

**C. S13: existing keys that are titles, with their new English text** (a key not listed here whose text is one word, or already passes, keeps its text):

| key | new text |
|---|---|
| signIn.title | Sign In |
| phone.title | Verify Your Phone Number |
| deskPending.title | Verify at Reception |
| desk.title | Waiting for Approval |
| crop.title | Crop the Picture |
| branch.choose.title | Choose a Branch |
| hours.title | Opening Hours |
| booking.otherConsultantTitle | Not the Regular Consultant |
| appointments.bookTitle | Book an Appointment |
| memberAdmin.registerTitle | Register a Member |
| memberAdmin.activateTitle | Activate the Membership of {name} |
| memberAdmin.deactivateTitle | Deactivate the Membership of {name} |
| memberAdmin.expiryTitle | Membership Expiry of {name} |
| memberAdmin.fixClientNumberTitle | Correct the Client Number of {name} |
| names.editTitle | Edit the Name of {name} |
| details.title | Your Details |
| details.editTitle | Edit {name}'s Details |
| standing.title | Standing Weekly Times |
| standing.stopTitle | Stop a Standing Time |
| home.nextTitle | Next Appointment |
| home.today | Today at the Branch |
| cardEdit.title | Edit Card |
| visibility.title | Manage Visibility |
| branchEdit.title | Edit Branch Page |
| importApproval.title | Approve Member Import |
| colour.sheetTitle | Appointment Colour |
| colour.typeSheetTitle | Colour for This Appointment Type |
| colour.traineeSheetTitle | Calendar Colour for {name} |
| colour.coupleSheetTitle | Calendar Colour for {name} and {partner} |
| colours.title | Appointment Colours |
| auth.code.title | WhatsApp Verification |
| auth.pin.title | Enter Your PIN |
| auth.remembered.heading | Quick Sign-In |
| requests.approveTitle | Approve the Request |
| requests.rejectTitle | Reject the Request |
| requests.withdrawTitle | Withdraw the Request |
| requests.recent | Recent Decisions |
| prices.addTitle | New Price List Entry |
| prices.changeTitle | Change Price |
| prices.retireTitle | Remove from the Price List |
| staff.addTitle | New Staff Member |
| recovery.title | New Phone Number for {name} |
| update.confirmTitle | Update the App |
| update.startTitle | Updating the App |
| update.requiredTitle | Update Required |
| sales.tabTotals | Monthly Totals |
| sales.tabPrices | Price List |
| member.upcoming | Upcoming Appointments |
| package.kind.counselling | Fitness Counselling |
| package.kind.other | Other Packages |
| account.details | My Details |

One-word and already-correct title keys that also go into `TITLE_KEYS`: `auth.setPin.title`, `team.title`, `settings.title`, `inbox.title`, `branch.title`, `members.title`, `requests.title`, `sales.title`, `staff.title`, `purchases.title`, `certificate.title`, `standing.slotTitle`, `tabs.home`, `tabs.appointments`, `tabs.branch`, `tabs.inbox`, `tabs.settings`, `shell.nav.calendar`, `calendar.view.day`, `calendar.view.week`, `calendar.view.month`, `calendar.view.list`, `appointments.upcoming`, `appointments.history`, `branch.gallery`, `branchEdit.gallery`, `cardEdit.links`, `card.links`, `card.certificates`, `details.certificates`, `appointments.detail`, `tours.label`, `settings.display`, `memberAdmin.section`, `standing.summary`, `desk.approve`, `desk.decline`, `certificate.remove`, `certificate.rename`, `standing.edit`, `sales.from`, `sales.to`, plus every key of tables A (the four Title Case ones: `package.kind.personal`, `package.kind.couples`, `requests.kindFree`, `requests.kindFreeCouples`, `requests.kindNoCharge`, `free.confirmTitle`), C and D's title keys.

**D. New keys** (add each right after its source key in both catalogs; the Hebrew entry is a verbatim copy of the source key's Hebrew entry, `g(...)` forms included):

| new title key | English | source key (the button; its text does not change) |
|---|---|---|
| appointments.cancelTitle | Cancel Appointment | appointments.cancelAction |
| consultant.chooseTitle | Choose a Consultant | booking.chooseConsultant |
| consultant.changeTitle | Change Assigned Consultant | consultant.action |
| duration.title | Change Duration | duration.action |
| handoff.title | Hand Off to Another Trainer | handoff.action |
| appointments.moveTitle | Move Appointment | appointments.moveAction |
| handoff.confirmTitle | Confirm the Hand-Off | handoff.confirm |
| appointments.moveConfirmTitle | Confirm the Move | appointments.moveConfirm |
| certificate.addTitle | Add Certificate | certificate.add |
| branchEdit.locationTitle | Map Location | branchEdit.location |
| branch.location.removeTitle | Remove Pin | branch.location.remove |
| partner.linkTitle | Link as a Couple | partner.link |
| packages.addTitle | Add a Package | packages.add |
| packages.extendTitle | Extend Expiry | packages.extend |
| free.giveTitle | Free Session | free.give |
| free.askTitle | Request a Free Session | free.ask |
| purchases.historyTitle | Purchase History | purchases.open |
| reassign.title | Change Trainer | reassign.action |
| standing.addTitle | Add a Standing Time | standing.add |
| unlink.title | Unlink Partner | unlink.action |
| staff.rolesTitle | Change Roles | staff.changeRoles |
| sessions.revokeTitle | Sign Out of This Branch on All Devices | sessions.revoke |
| tours.cancelTitle | Cancel Tour | tours.cancel |
| tours.newTitle | New Tour | tours.new |
| tours.editTitle | Edit Tour | tours.edit |
| appointments.reminderTitle | WhatsApp Reminder | appointments.reminder |
| standing.startTimeTitle | Start Time | standing.startTime |
| signIn.phoneTitle | Sign In with a Phone Number | signIn.phoneInstead |

| new button key | English | source key (the title; changes by table C) |
|---|---|---|
| appointments.bookAction | Book an appointment | appointments.bookTitle |
| deskPending.action | Verify at reception | deskPending.title |

`TITLE_PAIRS` holds these 30 pairs as `[button, title]`.

**E. Lists in `test/titles.ts`:**
- `SENTENCE_TITLES` (sentences, questions and greetings, kept as written): `pending.title`, `appointments.overlapTitle`, `auth.staffOnly.title`, `idle.title`, `staff.access.confirmTitle`, `staff.clientMove.title`, `staff.discard.title`, `auth.remembered.forgetTitle`, `auth.remembered.forgetPhoneTitle`, `tours.confirmCancel`, `phone.codeSentTo`, `consultant.choose`, `handoff.choose`, `greeting.morning`, `greeting.afternoon`, `greeting.evening`, `greeting.night`, `greeting.named`, `common.loading`.
- `TOOLTIP_KEYS` (a `title` attribute that is a tooltip): `staff.roleLocked`, `update.available`, `appointments.hiddenBefore`, `appointments.hiddenAfter`.

- [ ] **Step 1: failing tests.** In `strings.test.ts`, next to the "never says SMS" test: no English catalog value and no English error text matches `/workout/i` or `/front desk/i`; the English `SESSION_REVOKED` text does not match `/session/i`. In `titles.test.ts`:
  - every key of `TITLE_KEYS`, `SENTENCE_TITLES`, `TOOLTIP_KEYS` and `TITLE_PAIRS` exists in the English catalog, and no key is in both `TITLE_KEYS` and `SENTENCE_TITLES`;
  - for every key of `TITLE_KEYS`: `titleCase(en[key]) === en[key]`;
  - every catalog key matching `/(Title|\.title)$/` is in `TITLE_KEYS` or `SENTENCE_TITLES`;
  - for every pair: `en[title].toLowerCase() === en[button].toLowerCase()`, the Hebrew entries are equal (compare the raw catalog entries, resolving `g(...)` forms the way the existing gendered-forms test does), and `title` is in `TITLE_KEYS` or `SENTENCE_TITLES`;
  - source scan, Windows: in every `.tsx` under `apps/desktop/src/renderer`, each line with `title={` or `<AuthCard title=`: every quoted catalog key on that line is in `TITLE_KEYS`, `SENTENCE_TITLES` or `TOOLTIP_KEYS`;
  - source scan, phone: in every `.kt` under `apps/android/app/src/main/kotlin/dev/omni/pilot` except `strings/`, each line matching `\btitle\s*=\s*(str\()?.*K\.[A-Z0-9_]+`: every `K.NAME` on that line, mapped to its key through `Generated.kt`, is in `TITLE_KEYS` or `SENTENCE_TITLES`. A comment on both scans says they see one-line forms only.

  The two scans fail until Tasks 3 and 4 are done; mark them `it.todo`-free but expect them red at the end of this task, and say so in the report.
- [ ] **Step 2:** run `npx vitest run --project domain packages/strings`; expected: the new tests fail.
- [ ] **Step 3:** apply tables A to D.
- [ ] **Step 4:** `npx -y pnpm@12.4.1 strings:kotlin`, then `npx vitest run --project domain packages/strings`; expected: everything passes except the two source scans. `npx -y pnpm@12.4.1 typecheck` clean.
- [ ] **Step 5:** report the changed files, the test output and the list of keys the two scans still name.

### Task 2: notices, server texts and demo data (worker; parallel with Task 1)

**Files:**
- Modify: `packages/booking-domain/src/messages.ts` (English templates only)
- Modify: `apps/api/src/booking/cancel.ts:120,141`, `apps/api/src/credit-requests/decide.ts:226`, the English validation message in `apps/api/src/standing/series.ts` that says "workout", `apps/api/src/local-seed/write.ts:64-66`
- Test: `packages/booking-domain/test/` (new `notice-titles.test.ts`; existing message tests), `apps/api/test/**`, tests of `packages/client-core`, `packages/api-client`, `packages/member-import` where they assert these English texts

**Interfaces:**
- Consumes: `titleCase` from `./title-case.js`.

**English notice texts** (line numbers of today's file; function and type names keep "workout"):

| line | new text |
|---|---|
| 251 | `'the package needs a check at reception'` |
| 260 | `'no sessions'`, `'1 session'`, `` `${n} sessions` `` |
| 269, 270 | `'session'`, `'Session'` (the meeting words stay) |
| 285 | `' The session credit was returned to your package.'` |
| 286 | `' The session credit was not returned to your package.'` |
| 288 | "no workout was returned" becomes "no session credit was returned" |
| 358 | `free_workout: 'free session'`, `no_charge_cancel: 'session credit return'` |
| 372 | `` `${capEn(a)} Booked` `` |
| 385 | title `'New Session Booked'`; body "booked a session on" |
| 409, 410 | title `'Session Handed Over to You'`; body "'s session on" |
| 422, 423 | title `'Session Handed Over'`; body "'s session on" |
| 440 | `` `${capEn(a)} Length Changed` `` |
| 458 | `` `${capEn(a)} Cancelled` `` |
| 472 | `'One Session Left'` |
| 486, 487 | `'No Sessions Left'`; body "Contact reception to renew it." |
| 499 | `` `${capEn(a)} Reminder` `` |
| 545, 546 | `'New Availability'`; body "You can book a session now." |
| 559 | `'New Availability Published'` |
| 587 | `'Standing Session Not Booked'` |
| 601 | `'Standing Session Outside Opening Hours'` |
| 614 | `'New Trainee'` |
| 626 | `'Trainee Reassigned'` |
| 640, 641 | `'Couples Session Booked'`; body "booked a couples session for you both" |
| 665, 666 | `'No Couples Sessions Left'`; body "Contact reception to renew it." |
| 669 | `'One Couples Session Left'` |
| 693, 697 | `'No Counselling Sessions Left'`, `'One Counselling Session Left'` |
| 711 | `'New Counselling Member'` |
| 725 | `'Consultant Changed'` |
| 738, 739 | `'Couples Link Request'`; body "for couples sessions" |
| 752, 753 | `'Link Request Declined'`; body "for couples sessions" |
| 766, 767 | `'Link Confirmed'`; body "for couples sessions is confirmed. Couples sessions can be booked now." |
| 779, 780 | `'Link Completed'`; body "for couples sessions" |
| 793, 794 | `'Free Session Request'`; body "asked for a free session for" |
| 807, 808 | `'Session Credit Return Request'`; body `` `${a.requester_name} asked to return the credit for ${a.member_name}'s session on ${dtEn(a.starts_at)}, which was cancelled without returning it. You can approve or reject it.` `` |
| 820, 833 | `'Request Approved'`, `'Request Rejected'` |
| 848 | `'Tour Booked for You'` |
| 887 | `'Tour Taken from You'` |

Sentence titles, kept as written apart from the word "session": 396 (`` `Your ${nounEn(a)} was moved` ``), 522 (`` `Your ${nounEn(a)} is coming up` ``), 573, 861, 874, 900.

**Server texts:** `cancel.ts:120` "Not needed: this role returns the session credit itself."; `cancel.ts:141` "Nothing to return: no session credit was used from a package."; `decide.ts:226` "Only a free session takes an expiry date."; the `series.ts` message the same way ("workout" becomes "session"). **Demo data:** `write.ts` type names `'Personal Training'`, `'Fitness Counselling'`, `'Couples Training'`.

- [ ] **Step 1: failing test** `packages/booking-domain/test/notice-titles.test.ts`: render every notice kind in English (reuse the sample-arguments table of the existing message tests; if none covers every kind, build one typed `{ [K in NoticeKind]: … }` so a new kind fails to compile without it). For each: title and body match neither `/workout/i` nor `/front desk/i`; and `titleCase(title) === title` unless the kind is in a `SENTENCE_NOTICE_TITLES` list holding exactly the kinds of lines 396, 522, 573, 861, 874 and 900. Kinds whose title depends on the arguments (meeting or session; one or none left) are rendered for each variant.
- [ ] **Step 2:** `npx vitest run --project domain packages/booking-domain`; expected: the new test fails.
- [ ] **Step 3:** apply the table, the server texts and the demo data.
- [ ] **Step 4:** fix the expectations that fail only because of the new English text, in `packages/booking-domain`, `packages/client-core`, `packages/api-client`, `packages/member-import` and `apps/api/test`. Change English text only: no Hebrew expectation, identifier, route, permission or JSON field changes. Run the packages (`npx -y pnpm@12.4.1 test`, the `domain` project: every `packages/*/test`) and the API suite (`npx -y pnpm@12.4.1 test:api`; `npx supabase db reset` first if it needs a clean database); `npx -y pnpm@12.4.1 typecheck` clean.
- [ ] **Step 5:** report the changed files and the test output.

### Task 3: Windows app (worker; after Task 1)

**Files:** `apps/desktop/src/renderer/**` call sites below; `apps/desktop/test/**` and `apps/desktop/e2e/**` expectations.

**Title call sites that move to the title key** (the button usages of the old key stay):

| file:line | now | becomes |
|---|---|---|
| appointments/CancelDialog.tsx:101 | appointments.cancelAction | appointments.cancelTitle |
| appointments/ConsultantDialog.tsx:103 | booking.chooseConsultant / consultant.action | consultant.chooseTitle / consultant.changeTitle |
| appointments/DurationDialog.tsx:106 | duration.action | duration.title |
| appointments/RescheduleDialog.tsx:173 | handoff.action / appointments.moveAction | handoff.title / appointments.moveTitle |
| appointments/RescheduleDialog.tsx:273 | handoff.confirm / appointments.moveConfirm | handoff.confirmTitle / appointments.moveConfirmTitle (line 285's `confirmLabel` stays) |
| branch/LocationDialog.tsx:102 | branchEdit.location | branchEdit.locationTitle |
| branch/LocationDialog.tsx:170 | branch.location.remove | branch.location.removeTitle (lines 109 and 172 stay) |
| members/AddPackageDialog.tsx:214, LinkPartnerDialog.tsx:114, :136 | partner.link | partner.linkTitle |
| members/AddPackageDialog.tsx:236 | packages.add | packages.addTitle |
| members/ExtendExpiryDialog.tsx:85 | packages.extend | packages.extendTitle |
| members/FreeWorkoutDialog.tsx:101 | free.give / free.ask | free.giveTitle / free.askTitle |
| members/PurchaseHistoryDialog.tsx:30 | purchases.open | purchases.historyTitle |
| members/ReassignDialog.tsx:80 | reassign.action | reassign.title |
| members/SeriesDialog.tsx:221 | standing.add | standing.addTitle (`standing.edit` stays) |
| members/UnlinkDialog.tsx:97 | unlink.action | unlink.title |
| staff/StaffWindow.tsx:184 | staff.changeRoles | staff.rolesTitle |
| staff/SessionsRevokeDialog.tsx:49 | sessions.revoke | sessions.revokeTitle (line 65 stays) |
| tours/CancelTourDialog.tsx:68 | tours.cancel | tours.cancelTitle |
| tours/TourDialog.tsx:61 | tours.edit / tours.new | tours.editTitle / tours.newTitle |

**Button call sites that move to the button key:** `desk/DeskPage.tsx:69` and `members/MemberPane.tsx:318`: `appointments.bookTitle` becomes `appointments.bookAction`; `auth/PhoneSignIn.tsx:179`: `deskPending.title` becomes `deskPending.action`.

- [ ] **Step 1:** make the call-site changes above. No other source change; no CSS.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 --filter @omni/desktop test`; fix the expectations that fail only because of the new English text (session wording, Title Case titles). Where a test finds a button by a text that is now only the title's (or the reverse), use the right text; do not loosen a matcher to case-insensitive. Hebrew expectations do not change.
- [ ] **Step 3:** `npx vitest run --project domain packages/strings/test/titles`: the Windows source scan passes. `npx -y pnpm@12.4.1 typecheck` clean. Search `apps/desktop/e2e` for the changed English texts and update them (they do not run in the gate; say what was changed unrun).
- [ ] **Step 4:** report the changed files, the test output, and any heading or title in English that still shows sentence case and is not in the plan's lists.

### Task 4: phone app (worker; after Task 1)

**Files:** `apps/android/app/src/main/kotlin/dev/omni/pilot/**` call sites below; `apps/android/app/src/test/**` expectations. Constants are `K.<KEY IN UPPER SNAKE CASE>` as `Generated.kt` names them.

**Title call sites that move to the title key** (the button usages of the old key stay):

| file:line | now | becomes |
|---|---|---|
| appointments/detail/CancelDialog.kt:52 | appointments.cancelAction | appointments.cancelTitle |
| members/ConsultantModel.kt:35 (`titleKey`) | booking.chooseConsultant / consultant.action | consultant.chooseTitle / consultant.changeTitle |
| appointments/detail/DurationDialog.kt:57 | duration.action | duration.title |
| appointments/detail/MoveViewModel.kt:54-55 (`MoveMode.title`) | appointments.moveAction / handoff.action | appointments.moveTitle / handoff.title, for the page title only: the doc comment says the key is also the page's button, so give `MoveMode` a second property for the button (`val button: String`, the old keys) and use it where the button is drawn |
| branch/edit/CertificateAddScreen.kt:70 | certificate.add | certificate.addTitle |
| branch/edit/LocationEditScreen.kt:78 | branchEdit.location | branchEdit.locationTitle |
| branch/edit/LocationEditScreen.kt:180 | branch.location.remove | branch.location.removeTitle (167 and 197 stay) |
| members/AddPackageDialog.kt:86, LinkPartnerScreen.kt:55, :85 | partner.link | partner.linkTitle |
| members/AddPackageDialog.kt:98 | packages.add | packages.addTitle |
| members/ExtendExpiryDialog.kt:49 | packages.extend | packages.extendTitle |
| members/FreeWorkoutDialog.kt:72 | free.give / free.ask | free.giveTitle / free.askTitle |
| members/PurchaseHistoryScreen.kt:52 | purchases.open | purchases.historyTitle |
| members/ReassignDialog.kt:15 | reassign.action | reassign.title |
| members/UnlinkDialog.kt:46 | unlink.action | unlink.title |
| staff/StaffViews.kt:445 | staff.changeRoles | staff.rolesTitle |
| accounts/SessionsRevokeDialog.kt:41 | sessions.revoke | sessions.revokeTitle (54 stays) |
| tours/TourDetailScreen.kt:202 | tours.edit | tours.editTitle |
| tours/TourBookScreen.kt:53, home/HomeScreen.kt:118 | tours.new | tours.newTitle (StaffCalendarScreen.kt:160 and :245 stay) |
| the tour cancel dialog's `title =` in tours/TourDetailScreen.kt, if it uses `tours.cancel` | tours.cancel | tours.cancelTitle (112, 149 and 193 stay) |
| appointments/detail/AppointmentDetailScreen.kt:119 | appointments.reminder | appointments.reminderTitle (242 stays) |
| members/TimeField.kt:86 | standing.startTime | standing.startTimeTitle (SeriesFormScreen.kt:192's label stays) |
| onboarding/PhoneScreen.kt:113 (the heading) | signIn.phoneInstead | signIn.phoneTitle (193's button stays) |
| the series form's screen or dialog title, if it uses `standing.add` | standing.add | standing.addTitle |

**Button call sites that move to the button key:** `appointments/member/SelfBookingScreen.kt:149`, `appointments/staff/BookingScreen.kt:251`, `members/MemberPageScreen.kt:121`: `appointments.bookTitle` becomes `appointments.bookAction`; `branch/BranchPage.kt:158`: `branchEdit.title` becomes the existing `branch.edit` (the same text as today, the key the Windows button already uses).

- [ ] **Step 1:** make the call-site changes above. No layout or style change.
- [ ] **Step 2:** run the unit tests (`ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" apps/android/gradlew -p apps/android --no-daemon -q testDebugUnitTest`, or by class while iterating); fix the expectations that fail only because of the new English text. Hebrew expectations do not change.
- [ ] **Step 3:** `npx vitest run --project domain packages/strings/test/titles`: the phone source scan passes.
- [ ] **Step 4:** report the changed files, the test output, what was not paired with Windows and why, and any heading or title in English that still shows sentence case and is not in the plan's lists.

### Task 5: rules and docs (session owner)

- [ ] `.claude/rules/strings.md`: English glossary line ("session" for a trainer session and its credit, never "workout"; "session credit" where returning or missing one; "Free session"; "session" never for being signed in) and the casing line (titles and headings in Title Case by `titleCase`, a button that shares its words with a title has its own key, sentence and question titles stay sentences; lists in `packages/strings/test/titles.ts`).
- [ ] `docs/DECISIONS.md`: rows D520 (S12) and D521 (S13) after D519 with the user's option labels as the source, and one implementation note each with the rulings (below). Correct ruling 4 of the D519 note (numbers and marks at the edges of typed text inside an app sentence take the sentence's direction; issue #209).
- [ ] `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, `docs/WORKLOG.md` (append), slice file rows S12 and S13, `FILE_MANIFEST.json`.
- [ ] Full gate: `npx supabase db reset`, then `GATE_ANDROID=1 ANDROID_HOME="$LOCALAPPDATA/Android/Sdk" bash scripts/gate.sh`.

**Rulings to record for the user's confirmation:**
1. A button that opens a window keeps sentence case and the window's title is Title Case ("Add a package" opens "Add a Package"): 28 texts got a title key, 2 a button key.
2. Phrases that could read as undoing the booking say "session credit": "Return the session credit", "Session credit returned", "No session credit (manager approval)", "Session Credit Return".
3. Package kind names are names and are Title Case wherever shown, the phone's kind picker included ("Personal Sessions", "Couples Sessions").
4. The phone's Home cards are navigation and follow the tab rule ("Waiting for Approval", "New Tour").
5. Greetings ("Good morning, Dana") and "Loading…" are not titles.
6. Small captions above a group of fields or buttons stay as labels: "Home address", "Add photo", "From a photo", "More details (optional)", "Gender", "Start time" as a field label.
7. Notice titles that are sentences stay sentences ("Your session was moved"); the others are Title Case ("Session Cancelled", "Tour Booked for You").
8. "You were signed out. Please sign in again." replaces "Your session ended…".
9. The three notice lines with "front desk" say "reception".
10. Demo type names: "Personal Training", "Fitness Counselling", "Couples Training"; real names are the operator's.
11. The import template's column names, code names, routes and docs keep "workout".
12. The source scans see one-line `title` forms only; a title built over several lines is covered by the key lists, not by the scan.
