# Shorter Request Cards (S14, S27) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A request card is about half as tall: Approve and Reject are a round ✓ and ✗ beside the member's name, the age is an hourglass with a short count, and a decided request is one tight row that opens the request.

**Architecture:** No server, contract or rule change. The shared card (`RequestCard` in each app) gets the compact layout; a new one-row component (`RequestRow`) draws decided requests in the "Recent decisions" list and opens the existing single-request view (the phone's `RequestScreen`, the Windows `RequestWindow`). One icon and five strings are new.

**Tech Stack:** Kotlin + Jetpack Compose (`apps/android`), React DOM + CSS (`apps/desktop`), `packages/strings`.

**Spec:** slice 2 items S14 and S27 in `docs/superpowers/plans/2026-11-22-changes-slice-2.md`; research in `docs/research/SLICE_2_UX_RESEARCH.md`, sections S14 and S27 (untracked, main checkout only); D327, D278, D313, D314 (requests), D445 (icons), D496 (round buttons), D143/D144 (colours), D519 (typed text), D520/D521 (English copy).

**The user's answers (AskUserQuestion, 2026-11-26):**
- S14, what else an open card drops: **"Merge into one line (Recommended)"**: "Requested by" and, for a session credit return, the session's time share one grey line; the reason stays.
- S14, how a decided request looks under "Recent decisions": **"One tight row (Recommended)"**: kind, member name and the word Approved or Rejected; tapping the row opens the read-only request screen. A new tap in both apps.
- S27 had no question: the slice item asks for an hourglass instead of the word "Open".

## Global Constraints

- The ✓ and ✗ open the same decision window as Approve and Reject do today; the tap decides nothing (D327, D278).
- ✓ and ✗ never show on the viewer's own request; Withdraw shows only on their own open request and stays a quiet text button (D313, D314). The rules (`mayDecide`, `mayWithdraw`, `isOwn`) do not change.
- No visible words and no tooltip on the round buttons (the user's S01 answer); each has a screen-reader name that is unique per card.
- Colours: the ✓ is the accent fill with the icon on it, the ✗ is the outlined round button. No green, no red. Yellow is never text on white (D143). The hourglass is the muted text colour.
- Icons are Phosphor duotone with identical path strings in both apps (D445); `apps/desktop/test/renderer/ui/titleIcon.test.tsx` compares the two files.
- The end of a row is the layout's end (left in Hebrew): `Arrangement`/`Row` on the phone, logical CSS properties on Windows. Never a hard-coded side.
- Typed text keeps its own direction: `dir="auto"` on the Windows reason and note, full-width `Text` on the phone, tags `request-reason` and `request-note` (D519).
- Keep the tags and attributes: phone `request-card`, `request-age`, `request-state`, `request-mine`, `request-approve`, `request-reject`, `request-withdraw`, `requests-section`, `requests-recent`; Windows `data-request`, `data-state`, classes `rq-card`, `rq-age`, `rq-state`.
- Hebrew is written with the Edit tool or a Python script saved with the Write tool, never a Bash heredoc. `Generated.kt` is regenerated with `npx -y pnpm@12.4.1 strings:kotlin`, never edited.
- Load the `frontend-design` skill before the layout and style changes (project rule); it works inside the existing look.
- Run long test suites in the background with output to a file, or one test file or class at a time. Do not commit; do not read `.env` files.

## Texts

New keys, both catalogs (the Hebrew is Claude's draft, D319):

| Key | English | Hebrew |
|---|---|---|
| `requests.ageTodayShort` | Today | היום |
| `requests.ageYesterdayShort` | Yesterday | אתמול |
| `requests.ageDaysShort` | {n} days | {n} ימים |
| `requests.approveFor` | Approve the request for {name} | אישור הבקשה עבור {name} |
| `requests.rejectFor` | Reject the request for {name} | דחיית הבקשה עבור {name} |

`{name}` is the member's name, or both partners joined as the card joins them (`A + B`). The old `requests.ageToday`, `requests.ageYesterday` and `requests.ageDays` stay as the spoken text of the age. No existing text changes.

## Layout

An open card, and any card on the single-request view:

```
| Free Session                     ⌛ 5 days |   kind (bold) ............ age (muted) or the state word
| Dana Levi                        (✓)  (✗) |   name (bold) ............ round buttons when the viewer may decide
| Renewed for a year                         |   reason, in its own direction
| Requested by Noa · Cancelled session: ...  |   one muted line
| Decided by Rotem                           |   only on a decided card
| the note                                   |   only when there is one
| Your request                  [Withdraw]   |   only on the viewer's own open request
```

- The muted line is `requests.by`, and for a request with an appointment it continues with `" · "` and the existing `requests.session` text. Without an appointment it is `requests.by` alone.
- A decided request under "Recent decisions" is one row: `<kind> · <name>` on one line (cut with an ellipsis when too long), the state word at the end. The whole row is one button that opens the request.

## Review Focus

- A long couples name ("A + B") on a 360 dp phone: the name wraps in its own column; the two 48 dp buttons keep their size and stay on the name's row.
- Hebrew: the buttons are at the left end of the name row, ✓ before ✗ in reading order.
- The viewer's own open request: no ✓, no ✗, "Your request" and Withdraw show.
- A session credit return whose appointment is missing (`appointment == null`): the muted line is "Requested by X" alone, with no dangling dot.
- A decided row with a long kind and name: the state word is never cut; the text before it is.
- A withdrawn request in "Recent decisions" shows "Withdrawn" and opens like the others.

---

### Task 1: Strings and the hourglass icon

**Files:**
- Modify: `packages/strings/src/catalog.en.ts`, `packages/strings/src/catalog.he.ts` (after `requests.ageDays`, and after `requests.reject`)
- Regenerate: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`
- Modify: `apps/desktop/src/renderer/ui/icons.ts` (name `'hourglass-medium'`), `apps/android/app/src/main/kotlin/dev/omni/pilot/ui/AppIcons.kt` (`HourglassMedium`)

**Interfaces:**
- Produces: the five keys of the table above (`K.REQUESTS_AGE_TODAY_SHORT`, `K.REQUESTS_AGE_YESTERDAY_SHORT`, `K.REQUESTS_AGE_DAYS_SHORT`, `K.REQUESTS_APPROVE_FOR`, `K.REQUESTS_REJECT_FOR`); the icon `'hourglass-medium'` / `AppIcons.HourglassMedium`.
- Icon paths (Phosphor `hourglass-medium-duotone`): tone `M180.92,88,128,128,74.67,88Z`; line `M200,75.64V40a16,16,0,0,0-16-16H72A16,16,0,0,0,56,40V76a16.07,16.07,0,0,0,6.4,12.8L114.67,128,62.4,167.2A16.07,16.07,0,0,0,56,180v36a16,16,0,0,0,16,16H184a16,16,0,0,0,16-16V180.36a16.09,16.09,0,0,0-6.35-12.77L141.27,128l52.38-39.59A16.09,16.09,0,0,0,200,75.64ZM72,40H184V75.64L178.23,80H77.33L72,76Zm56,78L98.67,96h58.4Zm56,98H72V180l48-36v24a8,8,0,0,0,16,0V144.08l48,36.28Z`.

- [ ] Add the keys to both catalogs; run `npx -y pnpm@12.4.1 strings:kotlin`.
- [ ] Add the icon to both files in the form of its neighbours (`check`, `x`).
- [ ] Run `npx vitest run --project domain packages/strings` and, from `apps/desktop`, `npx vitest run test/renderer/ui/titleIcon.test.tsx`. Expected: pass.

### Task 2: Windows app

**Files:**
- Create: `apps/desktop/src/renderer/ui/IconButton.tsx`, `apps/desktop/src/renderer/requests/RequestRow.tsx`, `apps/desktop/test/renderer/ui/iconButton.test.tsx`
- Modify: `apps/desktop/src/renderer/requests/RequestCard.tsx`, `RequestsPage.tsx`, `requests.css`; `apps/desktop/test/renderer/requests.test.tsx`

**Interfaces:**
- Consumes: Task 1's keys and icon.
- Produces:
  - `IconButton({ icon, label, variant = 'secondary', onClick, disabled, ...rest }: { icon: IconName; label: string; variant?: 'primary' | 'secondary'; onClick: () => void; disabled?: boolean } & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'title' | 'onClick'>)`: a `button.btn.btn-<variant>.btn-round` with `aria-label={label}`, no `title`, the icon drawn as its outline alone (`tone={false}`) at 20 px, as `EditButton` does.
  - `RequestRow({ request, onOpen }: { request: CreditRequest; onOpen: () => void })`: `<button type="button" className="rq-row" data-request={id} data-state={state}>` holding `<span className="rq-row-what">{kind} · {name}</span>` and the existing `rq-state` pill.

- [ ] **Step 1: failing tests** in `requests.test.tsx` (keep its helpers and style) and `iconButton.test.tsx`:
  - an open card the viewer may decide has a button named "Approve the request for <name>" and one named "Reject the request for <name>", both with class `btn-round`, no visible text, no `title`; no button reads "Approve" or "Reject"; pressing each opens the decision window titled as today;
  - a couples request names both partners in the two labels (`A + B`);
  - the age: `.rq-age` has `role="img"` and `aria-label` "Open 5 days" (and the today and yesterday phrases), shows "5 days" / "Today" / "Yesterday", and holds the hourglass icon (`data-testid="request-age-icon"`);
  - the muted line of a session credit return reads `Requested by <name> · Cancelled session: <when>` in one `.rq-meta`; a free-session request, and a credit return with `appointment: null`, read `Requested by <name>` alone;
  - the viewer's own open request: no round buttons, "Your request" and a Withdraw button with visible text;
  - "Recent decisions" holds `.rq-row` buttons, not cards: text `<kind> · <name>` and the state word; pressing one opens the request window (`Dialog` titled "Requests") with that request's full card (its reason, "Decided by", note) and no decide buttons; closing it returns to the page;
  - in Hebrew the same card and row render with the Hebrew texts (one test).
- [ ] **Step 2:** run the file; the new tests fail for the missing elements.
- [ ] **Step 3: implement.** `RequestCard.tsx`: head (kind; open: `<span className="rq-age" role="img" aria-label={long}>` with the 16 px hourglass and the short text, both `aria-hidden`; decided: the state pill); a name row `rq-who` (name, then `rq-decide` with the two `IconButton`s, approve `primary` first); reason; one `rq-meta` line; decided-by; note; the `rq-actions` footer only for "Your request" and Withdraw. `RequestsPage.tsx`: the recent list renders `RequestRow` and holds `openId` state that renders `RequestWindow` (the page already has `branchId`, `role`, `powers`, `ownStaffId`); closing clears it; reload both lists when the window closes. `requests.css`: `rq-who` (flex, `align-items: center`, `justify-content: space-between`, name `min-inline-size: 0`), `rq-decide` (flex, gap, `flex: none`), `rq-age` (inline-flex, gap, centred), `rq-row` (a full-width button with the card's border and surface, flex, space-between, `text-align: start`, visible focus ring as other buttons, hover as other clickable rows in the app), `rq-row-what` (one line, ellipsis, `min-inline-size: 0`). Logical properties only.
- [ ] **Step 4:** run `requests.test.tsx`, `ui/iconButton.test.tsx`, `ui/editButton.test.tsx` and the inbox tests that open a request window (search `RequestWindow` and `rq-card` under `apps/desktop/test`); then the three desktop `tsc` projects (`npx -y pnpm@12.4.1 --filter @omni/desktop typecheck`, or the script `package.json` names). Expected: pass.

### Task 3: Phone app

**Files:**
- Modify: `apps/android/app/src/main/kotlin/dev/omni/pilot/requests/RequestViews.kt`, `home/HomeScreen.kt`, `shell/Tabs.kt` (the `HomeScreen` call site only); tests `apps/android/app/src/test/kotlin/dev/omni/pilot/requests/RequestViewsTest.kt`, `home/HomeScreenTest.kt`

**Interfaces:**
- Consumes: Task 1's keys and `AppIcons.HourglassMedium`; `OmniIconButton` (`ui/Button.kt`), `AppIcons.outline`, `NavController.openRequest(id)` (`shell/Tabs.kt:334`).
- Produces:
  - `RequestsSection(model, scope, modifier, onOpen: (String) -> Unit = {})`: decided rows call `onOpen(request.id)`.
  - `RequestRow(request: CreditRequest, onOpen: () -> Unit, modifier: Modifier = Modifier)`: an `OmniCard(onClick = onOpen)` tagged `request-row`, one `Row`: `"<kind> · <name>"` (`maxLines = 1`, ellipsis, `weight(1f)`) and the state word (bold, tag `request-state`).
  - `HomeScreen(..., onOpenRequest: (String) -> Unit = {})`, passed to `RequestsSection`; `Tabs.kt` passes `{ id -> nav.openRequest(id) }`.

- [ ] **Step 1: failing tests** in `RequestViewsTest.kt` (keep its fixtures and style; Robolectric, so check boxes and semantics, not pixels):
  - a decidable open card: nodes `request-approve` and `request-reject` are 48 dp square, have the content descriptions "Approve the request for <name>" / "Reject the request for <name>" (English) and no text; no node with the text "Approve" or "Reject"; clicking each calls `onAct` with `DecideMode.Approve` / `DecideMode.Reject`;
  - both sit on the name's row (their vertical centre is within the name row's box) and, at `w360dp` with a long couples name, each is still 48 dp wide and inside the card;
  - in Hebrew the approve button is to the right of the reject button and both are left of the name's start; in English the mirror;
  - `request-age` shows "5 days" / "Today" / "Yesterday", its content description is the old phrase ("Open 5 days"), and `request-age-icon` exists beside it;
  - the muted line: a credit return reads `Requested by <name> · Cancelled session: <date time>` in one node (tag `request-meta`); a free-session request, and a credit return with `appointment = null`, read `Requested by <name>`;
  - the viewer's own open request: no `request-approve`, no `request-reject`; `request-mine` and `request-withdraw` (with its text) exist;
  - `RequestsSection` with recent decisions: each is a `request-row` (no `request-card` under `requests-recent`'s rows), shows `<kind> · <name>` and the state word, and a click calls `onOpen` with the request's id; a withdrawn one shows "Withdrawn";
  - `HomeScreenTest`: a click on a recent row reaches `onOpenRequest`.
- [ ] **Step 2:** run the two classes; the new tests fail.
- [ ] **Step 3: implement.** `RequestCard`: head row (kind; open: a `Row` with a 16 dp `Icon(AppIcons.HourglassMedium, contentDescription = null, tint = c.muted)` tagged `request-age-icon` and `MutedText(short, Modifier.testTag("request-age").semantics { contentDescription = long })`; decided: the state word); a name row (`Row`, `verticalAlignment = CenterVertically`, name `weight(1f)` and `FontWeight.SemiBold`, then when `decide` the two `OmniIconButton`s: `AppIcons.Check`, `ButtonVariant.Primary`, tag `request-approve`; `AppIcons.outline(AppIcons.X)`, `ButtonVariant.Secondary`, tag `request-reject`; 8 dp apart); reason; one `MutedText` tagged `request-meta`; decided-by; note; "Your request"; Withdraw as today. `RequestsSection`: the recent loop draws `RequestRow`. Update the doc comments' tag lists.
- [ ] **Step 4:** run `RequestViewsTest`, `HomeScreenTest`, and every test class that mentions `request-card`, `request-approve` or `RequestsSection` (search `apps/android/app/src/test`), one class per Gradle call or in the background with output to a file: `ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" apps/android/gradlew -p apps/android --no-daemon -q testDebugUnitTest --tests "<class>"`. Expected: pass.

### Task 4: Docs and the gate (the main session)

- [ ] `docs/DECISIONS.md`: rows D522 (S14) and D523 (S27) after D521 with the user's option labels as the source, and one implementation note with the rulings below; `docs/FRONTEND_PLAN.md` (the Requests section); `docs/STATUS.md`; the slice table (S14, S27 built); `docs/WORKLOG.md` entry; `FILE_MANIFEST.json`.
- [ ] `npx supabase db reset`, then `GATE_ANDROID=1 ANDROID_HOME="$LOCALAPPDATA/Android/Sdk" bash scripts/gate.sh`; commit, push, pull request, `pre-merge-review`.

## Rulings to record (Claude's, for the user to confirm)

1. The muted line joins two existing texts with a dot: "Requested by Noa · Cancelled session: Mon 24.11, 18:00". The option's preview showed the time alone; the label stays so the time is not read as the time of the request.
2. Screen-reader names "Approve the request for {name}" / "Reject the request for {name}" (new keys, Hebrew drafts). No visible words, no tooltip.
3. Both round icons are drawn as their outline alone: the two-tone ✓ and ✗ carry a square tone that does not sit in a circle.
4. ✓ is the accent-filled round button, ✗ the outlined one; no green or red. ✓ comes first in reading order.
5. Withdraw stays a text button; an ✗ on one's own request would read as Reject.
6. The member's name is semi-bold on the phone too, as it already is on Windows.
7. The age is the hourglass (Phosphor `hourglass-medium`, muted, 16 px) and "Today", "Yesterday" or "{n} days"; a screen reader still hears "Opened today" / "Open 5 days". Two days read "2 ימים", as "פתוחה 2 ימים" does today.
8. Only open requests show the hourglass; a decided request shows its state word.
9. A decided row shows kind, name and state; withdrawn rows too. The request window or screen it opens shows the full compact card, read-only.
10. Windows: the row opens the same window the inbox opens; the phone: the same screen a notice opens, on top of Home, and Back returns to Home.
11. Not paired: the phone's Home placement (Windows has no Home; its list is the Requests page).
