# Q2: Android flagship-app research Implementation Plan

> **Status, 2026-11-30: done** except Task 8, Step 2 (the PR #233 review and merge). The answers are D545-D556, the research is `docs/research/2026-11-29-android-flagship-apps.md`, and the picks are slice-2 rows Q3-Q12. Task 1, Step 2 set the Q2 row to "in research"; Task 7 then set it to done.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Find how today's Android flagship apps look and behave, and list, screen by screen, where the Kotlin app differs, each with a proposed change for the user to accept or refuse.

**Architecture:** Research only: no code, string, contract or migration change. One read-only inventory of the Kotlin app's screens and shared parts, three web research passes (Google's apps: structure and navigation; Google's apps: parts and feel; big apps on Android), one synthesis into a research file with a change list, and one independent check of every claim against its source and the code. The user then picks the changes to build; each pick becomes a queued item of the slice-2 table.

**Tech Stack:** Markdown in `docs/`. The app under study: Kotlin, Jetpack Compose, Compose BOM `2026.09.00` with `androidx.compose.material3` 1.4.0, Haze 2.0.1 (`apps/android/gradle/libs.versions.toml`).

**Spec:** D534 (`docs/DECISIONS.md`), the Q2 row of `docs/superpowers/plans/2026-11-22-changes-slice-2.md`, and the user's answers of 2026-11-29 (below, recorded as D545).

## The user's answers (2026-11-29)

- Which apps: "Google's own apps (Recommended)" (Gmail, Google Calendar, Messages, Contacts, Photos, Keep, Clock) and "Big apps on Android" (WhatsApp, Outlook, Spotify and others: how apps that also exist on iPhone change their look on Android). Not chosen: Samsung's own apps, booking and fitness apps.
- Pictures: "No more pictures". The research uses public sources only; the Gmail compose button the user showed for S21 (D533) stays the one reference picture.
- Output: "Research + change list (Recommended)": a research file on the patterns and a screen-by-screen list of where the Kotlin app differs, each with a proposed change, including the iPhone-style glass bar and buttons and the Outlook-for-iPhone ideas (D534). The user picks what gets built, one item at a time, as in slice 2.

## Global Constraints

- Everything in the research file is a proposal or evidence, not a decision (AGENTS.md, Authority and history). It opens with a status note that says so and names the slice table and DECISIONS as the authority.
- "Today" means the state on 2026-11-29. Each pattern carries its source and the source's date. A source older than Material 3 Expressive's launch (May 2025) is marked as the older baseline, not as today's look.
- Each pattern says whether it is Material's guidance, what a named app ships (app and the date of the source), or both.
- Windows is not affected by D534. The change list names a Windows counterpart only where a change alters behaviour that the Windows app also has (D431); a look-only change has none.
- Every row that would revise a recorded decision names it (for example D211 glass, D236 centred windows, D238 success windows, D370 operator themes, D143/D144 yellow never text on white, D424 charcoal dark, D496 round yellow pencil, D528 side menu, D533 compose button, D536 the growing pill) and is marked "needs your answer".
- D237 (a technophobic audience, intuitive first) and D415 (words beside icons where the meaning is not plain) weigh against patterns that hide labels.
- Hebrew is the default and right to left. Each row says how the pattern mirrors and whether its font or shape works in Hebrew.
- Each row names the Compose API it would use and that API's status in material3 1.4.0 (stable, experimental, or not there, so the app's own code).
- No user's name, project, path or code goes into a web search or a Context7 query (`.claude/rules/tools.md`).
- Docs keep their line endings; run `node scripts/update-manifest.mjs` after `git add` (`.claude/rules/docs.md`).

## Review Focus

1. A pattern sourced from a 2023-2024 article or a Material 2 page presented as today's look: the checker opens each cited source, reads its date, and moves an older one into "older baseline" (Task 6, Step 2).
2. A Material spec page cited as what Google's apps ship: the checker confirms that each "ships in X" claim has a source that shows app X (Task 6, Step 2).
3. A proposal that quietly reverses a user decision: the checker greps DECISIONS for every screen in the change list and adds any decision a row would revise (Task 6, Step 3).
4. A pattern that breaks in Hebrew (a Latin-only font such as Google Sans Flex, a direction-bound arrow or swipe): every row has a filled RTL cell, and the checker confirms the font claims (Task 6, Step 3).
5. A proposal built on an API that is experimental or missing in material3 1.4.0: the checker confirms each row's API status against the 1.4.0 release notes or Context7 (Task 6, Step 3).

---

### Task 1: Record the answers (D545) and open the Q2 row

**Files:**
- Modify: `docs/DECISIONS.md` (a D545 row after D544)
- Modify: `docs/superpowers/plans/2026-11-22-changes-slice-2.md` (the Q2 row's state)

- [x] **Step 1: Add the D545 row.** Title: "The Android flagship research studies Google's own apps and big apps on Android, from public sources, and ends in a change list the user picks from (Q2; decided 2026-11-29)". Source: the three answers above, quoted. Rule: the scope and output as above; the picks are recorded as their own decisions when the user makes them.
- [x] **Step 2: Set the Q2 row's state** to "in research (D545, plan `2026-11-29-android-flagship-research.md`)".
- [x] **Step 3: Check line endings and commit.** Run `git diff --stat` and `git diff | grep -c $'\r'` against the files' original endings (both files keep theirs), `git add`, `node scripts/update-manifest.mjs`, commit `docs: Q2 scope, the Android flagship research (D545)`.

### Task 2: Inventory of the Kotlin app

Read only. Output: `<scratch>/q2/inventory.md`.

**Interfaces:**
- Produces: a table per area (navigation and shell, top bars, buttons and FAB, lists and cards, windows and sheets, menus and pickers, text fields and forms, feedback and loading, calendar views, motion and back, colour, shape, type and theme). Each row: the part (screen or shared component), its file and line in `apps/android/app/src/main/kotlin/dev/omni/pilot/`, what it is built on (a material3 component or the app's own code), which roles see it, and the decision that set it.

- [x] **Step 1: List the shared parts** in `ui/` and `ui/glass/` and `ui/theme/` (`Button.kt`, `OmniCard.kt`, `AddFab.kt`, `Segmented.kt`, `OmniDropdown.kt`, `TextField.kt`, `DatePickerDialog.kt`, `Banner.kt`, `Feedback.kt`, `Glass.kt`, `GlassNavigationBar.kt`, `GlassTopBar.kt`, `OmniDialog.kt`, `Tokens.kt`, `Palette.kt`, `Theme.kt` and the rest).
- [x] **Step 2: List every screen by role** from the navigation in `shell/` (member, trainer, consultant, receptionist, the manager family), with the shared parts each uses.
- [x] **Step 3: Note every iPhone-style part** (glass blur, centred windows, iOS-like switches or pickers, the Outlook-for-iPhone pill and search) and the decision behind it.

### Task 3: Google's apps, structure and navigation

Web research. Output: `<scratch>/q2/google-structure.md`.

- [x] **Step 1: Material 3 Expressive and after.** What Google launched in May 2025 and what changed up to November 2026 (Android 16 and 17, Google I/O 2026, later updates to the guidance), with dates.
- [x] **Step 2: Per area, what the guidance says and what Gmail, Google Calendar, Messages, Contacts, Photos, Keep and Clock ship today:** the navigation bar and its labels, the side drawer, the top bar and search bar, the floating buttons (FAB, extended FAB, FAB menu, floating toolbar), Back and predictive back, edge to edge, tabs, bottom sheets against centred dialogs, side sheets, settings screens.
- [x] **Step 3: Google Calendar in detail:** its views, the view switch, the schedule list, the event detail, the event form and the date and time pickers.
- [x] **Step 4: For each pattern,** the Compose API and its status in material3 1.4.0 (Context7 or the release notes), and how it mirrors in right-to-left.

### Task 4: Google's apps, parts and feel

Web research. Output: `<scratch>/q2/google-parts.md`. Same rules as Task 3, Step 4.

- [x] **Step 1: Controls:** buttons (sizes, shapes, button groups, split buttons, toggles), chips, switches, checkboxes, menus, text fields, the date and time pickers.
- [x] **Step 2: Content:** lists, cards, empty states, snackbars against success windows, progress and the loading indicator.
- [x] **Step 3: Feel:** colour roles and tonal surfaces, elevation (tonal against shadow; any blur or glass in Google's apps), shape and shape morphing, type (Google Sans Flex and its Hebrew fallback), motion (springs), haptics, dark theme.

### Task 5: Big apps on Android

Web research. Output: `<scratch>/q2/big-apps.md`.

- [x] **Step 1: Pick five to eight apps** that exist on iPhone and Android and whose Android design is documented (start from WhatsApp, Outlook, Spotify, Instagram, Slack, Teams), with sources dated 2025-2026.
- [x] **Step 2: For each,** what it changes on Android against its iPhone version: navigation, top bar, floating button, Back, sheets and dialogs, pickers, switches, type, glass. Note Apple's Liquid Glass (iOS 26) and whether any of these apps carry blur onto Android.

### Task 6: Synthesis and the change list, then the check

**Files:**
- Create: `docs/research/2026-11-29-android-flagship-apps.md`
- Modify: `docs/research/README.md` (one line in "Further planning")

**Interfaces:**
- Consumes: the four scratch files of Tasks 2 to 5.
- Produces: the research file with these sections: status note; method and sources; the apps; the patterns by area; how big apps adapt to Android; what the app already matches; the change list; suggested groups for building. Change-list columns: `#` (A01 onward), screen or part, today (file and line), the flagship pattern (with sources), the proposal, decisions it would revise, Compose API and its 1.4.0 status, RTL, Windows counterpart, size (S, M, L).

- [x] **Step 1: Write the research file** from the scratch files, with every claim linked to its source.
- [x] **Step 2: Check the sources** (an independent checker): open every cited source, confirm its date and what it shows (Review Focus 1 and 2), correct or drop what does not hold.
- [x] **Step 3: Check the change list** (a second, independent checker): every "today" against the code, every decision a row would revise against DECISIONS, every API status, every RTL and font claim (Review Focus 3 to 5).
- [x] **Step 4: Claude reads the file whole** and fixes what remains; the corrections are folded into the text.

### Task 7: The user's picks

- [x] **Step 1: Present the change list by group** through AskUserQuestion (multi-select per group, at most four questions a call, the recommended changes first).
- [x] **Step 2: Record the picks** as D546 onward (one decision per accepted change or group, the user's words as the source) and add each pick as a queued row (Q3 onward) to the slice-2 table, built later one at a time on Android (D534) with a Windows counterpart only where D431 applies.

### Task 8: Docs, PR and merge

- [x] **Step 1:** STATUS line, WORKLOG entry in the COLLABORATION format, Q2 row "done", manifest, commit.
- [ ] **Step 2:** Push, open the PR, then the `pre-merge-review` skill and the merge it prescribes.
