# Android flagship apps: research for the Kotlin app (Q2)

## 1. Status

> **Status, 2026-11-29.** Everything here is proposals and evidence, not decisions. The user picks the changes to build, and each pick becomes its own decision. The slice table in `docs/superpowers/plans/2026-11-22-changes-slice-2.md` and `docs/DECISIONS.md` are the authority. The scope is D545: Google's own apps (Gmail, Google Calendar, Messages, Contacts, Photos, Keep, Clock) and big apps that also live on iPhone (WhatsApp, Telegram, Outlook, Slack, Instagram, Spotify), as they ship on Android, from public sources only. The Gmail compose button the user showed for S21 (D533) stays the one reference picture. The Windows app is not affected (D534); a change below names a Windows counterpart only where it alters behaviour the Windows app also has (D431).

> **Picks, 2026-11-30.** The user picked A25, A01, A06, A07, A14 and A28 (D546), A04, A29 and A05 (D547), A03 (D548), A02 and A08 (D549), A09, A10 and A13 (D550), A16 (D551), A20 (D552, tried on one screen first), A21 (D553), A23 (D554) and A27 (D555); selected items keep the bright accent and the side menu keeps its close X (D546). Not picked: A11, A12 and A24. The keep items stay as they are (D556). The picks are queued as slice-2 rows Q3 to Q12, built before the one hand check (D556).

Code paths in this file are under `apps/android/app/src/main/kotlin/dev/omni/pilot/` unless they start with `apps/`, `res/` or `AndroidManifest`. Source numbers in square brackets point to the list in section 9.

## 2. Method and sources

**Who did what.**

1. An inventory of the Kotlin app (read only, 2026-11-29): every shared part and screen, with file and line, what it is built on, which roles see it, and the decision that set it.
2. Three web passes, each writing evidence with a source and a date:
   - Google's apps, structure and navigation (Material 3 Expressive and after, bars, drawer, top bar and search, floating buttons, Back, edge to edge, tabs, sheets and dialogs, settings, Google Calendar in detail);
   - Google's apps, parts and feel (buttons, chips, switches, menus, text fields, pickers, lists, snackbars, progress, colour, elevation and blur, shape, type and Hebrew, motion, haptics, dark theme);
   - big apps on Android against their iPhone versions, and Apple's Liquid Glass.
3. This synthesis (Claude, 2026-11-29). It re-opened the code wherever the inventory was unclear and corrected four inventory points (below). It also checked a few Compose facts in the unpacked material3 1.4.0 classes [18].
4. Two independent checkers (plan Task 6, Steps 2 and 3, 2026-11-30): one opened every cited source again; the other checked every "Today" against the code, every decision against `docs/DECISIONS.md`, every API status and every right-to-left and font claim. Its corrections are folded into this file; where a correction disagreed with a source, the source was opened again and decided.

**Source rules.**

- "Today" means the state on 2026-11-29. Every claim carries a source number, and the source list gives its date and whether the page was opened ("read") or only seen as a search excerpt ("snippet").
- A source dated before Material 3 Expressive's launch (2025-05-13) is marked **older baseline**. It shows how things were, not today's look.
- "Guidance" is Material's or Android's own guidance. "Ships" is what a named app does, with the date of the report. A pattern says which, or both.
- m3.material.io renders with scripts, so the web passes read its text from a third-party Markdown copy with a snapshot of 2026-05-21 [19]. It is called "M3 copy" below. The independent check could not render the live site either, so those lines stay unconfirmed (see "What could not be confirmed").
- The Compose status of each API was read in the unpacked material3 1.4.0 classes (javap for opt-in annotations, a Kotlin-metadata reader for `internal`) and in the release notes [17][18].

**Corrections to the inventory, made while writing this file.**

- Predictive back is not off. The app targets API 36 (`apps/android/app/build.gradle.kts:19`) and the manifest has no opt-out (`AndroidManifest.xml:15-19`). For an app that targets 36 on Android 16, the system back animations are on by default [57]. Only the in-app page animation is the app's own fade (`shell/Tabs.kt:704-708`).
- The bottom bar does not float. It is a full-width glass row with 16 dp rounded top corners (`ui/glass/GlassNavigationBar.kt:19-26`).
- Cards and rows have no ripple. `Modifier.pressable` turns the indication off and only scales to 0.97 (`ui/Pressable.kt:18-34`). Material buttons keep their ripple and also get the scale (`ui/Button.kt:64,188`).
- Centred windows are not, by themselves, an iPhone pattern. Material's basic dialogs are centred too [19]. What reads as iPhone in `OmniDialog` is the blur behind it and the translucent panel (`ui/glass/OmniDialog.kt:86-107`).

**What could not be confirmed.**

- The live m3.material.io wording (label rule, drawer deprecation, full-screen dialog rule, FAB menu rules) [19].
- A dated list of guidance changes for Android 16 QPR2 and the Android 17 QPRs.
- Gmail today: whether its in-app Compose button still shrinks on scroll (the only source is from 2020 [26]; in June 2025 it was still a worded FAB at the right [132][133]), and whether its bottom bar shows labels in 2026 (labels dropped in 2022 [25]; "unchanged from the short variant" in August 2025 [21]; four tabs with an AI Inbox tab in beta in May 2026, labels not stated [135]).
- Google Calendar: which time picker it uses, the event detail and event form layouts after 2025, whether a one-finger swipe moves the Month view (its help describes only the two-finger screen-reader swipe [131]), how swipes behave in Hebrew.
- Which surface (bottom sheet, centred dialog, menu) Google's apps use for each kind of choice; their predictive back animations; their dark surface colours; their empty states.
- Whether Google's apps show a back arrow in inner screens' top bars in 2026. No source in this research covers it, so no item below questions D412.
- Which font Google's apps use for Hebrew text beside Google Sans Flex, and which Hebrew system font Pixel and Samsung builds ship (AOSP's is Noto Sans Hebrew [138]).
- Whether `HorizontalPager`, the scrollable tab rows and `SwipeToDismissBox` behave as expected in right to left in 1.4.0 (a Google issue reports a tab-row problem; its status needs sign-in). These need an emulator check.
- For the big apps: their pickers, switches, sheets, Back, haptics and fonts on Android (no 2025-2026 source); how Outlook for Android draws month cells on a phone; whether WhatsApp's floating Android bar reaches beta testers and then stable builds (so far it is only in beta code [95][96]).

## 3. Today's Android design language

### 3.1 Timeline

| Date | What happened | Source |
|---|---|---|
| 2025-05-13 | Google announces Material 3 Expressive (M3E) for Android 16: springy motion, a blurred notification-shade background, updated dynamic colour, emphasised type [1]; a set of 35 shapes with a built-in shape-morph animation [4]. It names Photos, Fitbit and Gmail as coming apps [1]. | [1], [4] |
| 2025-05-14 | Guidance: a shorter "flexible" navigation bar replaces the original one. The navigation drawer is deprecated in favour of the expanded navigation rail, with no phone replacement named. | [2] |
| 2025-05-18 | Guidance: docked and floating toolbars; the bottom app bar is deprecated; no toolbar together with the navigation bar. | [3] |
| 2025-09-03 | Android 16 QPR1 reaches Pixel 6 and later with the M3E redesign ("rolling out starting today"). | [9] |
| 2025-09-24 | Compose material3 1.4.0 goes stable without the Expressive APIs: "All public APIs tagged with ExperimentalMaterial3ExpressiveApi ... have been removed" in 1.4.0-beta01. | [17], [18] |
| 2025-11-17 | Gmail, Calendar, Messages, Contacts, Photos, Keep and Clock are listed as "fully launched" with M3E. | [5] |
| 2025-12-27 | A 9to5Google column: M3E works on the system, but Google's apps are not more consistent with each other ("Material 3.5"). | [6] |
| 2026-05-19 | Google I/O 2026: an expressive layout system, expressive lists, menus and search; "Material Android is Compose-first" (snippet; the page did not render). | [10] |
| 2026-06-16 | Android 17 stable; Android development is "Compose-first". The post says nothing about M3E, blur, predictive back or edge to edge. | [11] |
| 2026 (Android 17) | Blur in system UI only: volume panel, power menu, Quick Settings, shade, home-screen menus and folders. "Blur today is not part of Material 3 Expressive for apps" (9to5Google's reading of leaked Android 17 builds, 2026-01-25, not a Google statement) [13]; blur on the volume panel and power menu confirmed in Android 17 QPR1 Beta 3 (2026-05-19) [14]. | [13], [14], [15] |
| 2026-11-17 | The M3E time picker is redesigned, with a new scrolling variant. | [16] |
| 2026-11-18 | Compose material3 1.5.0 goes stable. Stable in it: floating toolbar, FAB menu, button groups, split buttons, flexible top app bars, the slot-based search bar, the scroll time picker, expressive and segmented list items, expressive theming (the FAB menu graduated earlier, in 1.5.0-alpha19). Still experimental: the loading indicator, `MaterialShapes`, `AppBarWithSearch`, the static bottom sheet. 1.6.0-alpha01 came out the same day. The first Compose BOM with material3 1.5.0 is 2026.11.01 (ui 1.13.0). | [17] |

### 3.2 Which Google apps ship it

| App | M3E status, with dates | Source |
|---|---|---|
| Gmail | Rolled out 2025-08-26; "fully launched" 2025-11-17; emails in their own rounded containers (2025-09-02); settings in rounded cards with expressive switches (limited server-side rollout, 2026-11-13). | [21], [5], [22], [23] |
| Google Calendar | Day, Week, Month and Schedule redesigned from 2025-08-07; event detail, creation and settings "not touched" then; no 2026 redesign of the event screens found. | [31], [32], [5] |
| Messages | Search, new chat, settings and details from 2025-08-19; home and thread later in 2025; a new home with floating Search and Start chat buttons at the bottom is in beta, not widely rolled out (2026-11-07; still beta 2026-11-27). | [44], [5], [45], [134] |
| Contacts | 2025-08-05; pill-shaped action buttons and rounded cards (2025-08-14). | [46], [47] |
| Photos | 2025; a floating pill bottom bar rolling out since July 2026. | [5], [49] |
| Keep | M3E from 2025-07-24, widely by 2025-08-21; a large FAB with a FAB menu, widely rolling out 2026-06-04; a floating note toolbar in an internal test, enabled by Android Authority in beta 5.26.361.01.90, not visible to users (2026-09-09). | [139], [53], [51], [52] |
| Clock | Version 8.1, around 2025-08-22, "now widely rolling out" by 2025-08-27; a shorter bottom bar; big Stop, Reset and Lap buttons; alarm options in a sheet instead of inline controls (its type not stated, 2025-08-27). | [54], [55] |

### 3.3 What this means for the Kotlin app

- The app's material3 is 1.4.0 (Compose BOM 2026.09.00, `apps/android/gradle/libs.versions.toml:4`). On 1.4.0 every Expressive component is absent or internal: it would be the app's own code [17][18]. On 1.5.0 most are stable. Item A27 is that move.
- Google's apps are not uniform [6]: Gmail drops bar labels [25]; Photos uses a floating pill [49]; Calendar, Gmail and Keep still use a drawer although the guidance deprecates it [40][136][53]. So "flagship" below means the common ground of the guidance and the apps, and each disagreement is named.

## 4. Patterns by area

### 4.1 Navigation

- **Guidance.** The short (flexible) bar replaces the taller one: 64 dp against 80 dp in the 1.4.0 tokens [18]. Every item needs a label of one or two words; three to five destinations; the active indicator sits on the active item; the FAB sits above the bar at the end [19]. The modal drawer "is no longer recommended"; the expanded navigation rail replaces it, with no phone replacement named [19][2].
- **Ships.** Clock 8.1 and Contacts use the short bar [54][55][46]; so does Phone by Google (January 2026, snippet) [56]. Gmail's bar dropped its labels (2022, older baseline [25]); it was "unchanged from the short variant" in August 2025 [21]; in 2026 it has Mail, Chat and Meet, plus an AI Inbox tab for AI Ultra subscribers in beta, so four tabs (2026-05-07) [135]; whether it shows labels now is not stated. Photos uses a floating pill since July 2026 [49]. Calendar opens a modal drawer from the Menu icon to choose a view [40]; Gmail's labels are under Menu at the top left (help, undated) [136]; Keep's drawer is reached from the hamburger, "working just as before" (2025-08-21) [53]. Gmail's and Keep's hamburgers moved out of the search pill (2025-11-17) [5]. Messages and Keep have no bottom navigation bar; Keep's phone screen had a bottom toolbar with a FAB menu (2025-08-21) [53], and Messages' 2026 beta adds floating Search and Start chat buttons at the bottom [45].
- **Disagreement.** Gmail drops labels, and WhatsApp's floating bar in development has no text labels under its icons [96]; the guidance and D237/D415 keep them. Three apps keep the drawer the guidance deprecates.
- **Compose 1.4.0.** `ShortNavigationBar` and `ShortNavigationBarItem(iconPosition)` stable, added in 1.4.0 (graduated in 1.4.0-alpha18, 2025-07-16) [77][18][17]. `NavigationBar` stable. `ModalNavigationDrawer` and `ModalDrawerSheet` stable, with predictive back. `ModalWideNavigationRail` stable. A floating pill navigation bar has no Material API [18].
- **Right to left.** Compose mirrors item order and padding; the first tab sits at the right [79]. The drawer comes from the start edge, the right in Hebrew [19].

### 4.2 Top bars and search

- **Guidance.** App bar types: search app bar (for home pages where search is central), small, medium flexible, large flexible; baseline medium and large are no longer recommended; titles start-aligned or centred; flexible bars shrink on scroll; "In RTL languages, the layout of the app bar is mirrored" [19]. The small bar is 64 dp on the surface colour [18]. Search opens full screen on compact windows [19].
- **Ships.** Gmail and Keep: a tall pill search bar with the hamburger at the start and the avatar at the end, both outside the pill [5][6][24]. Calendar: Menu at the top left, then the month name; Search and Jump to today at the top right [40][42]; a Tasks icon (2024, older baseline [39]); the avatar position is not sourced. Messages: logo, search and avatar; the 2026 beta moves search to a floating bottom button [45].
- **Compose 1.4.0.** `TopAppBar`, `CenterAlignedTopAppBar`, `MediumTopAppBar` and `LargeTopAppBar` stable; every `TopAppBarDefaults.*ScrollBehavior()` is `@ExperimentalMaterial3Api`; the flexible bars and the `subtitle` overload are internal; `SearchBar`, `TopSearchBar` and `ExpandedFullScreenSearchBar` are experimental; `AppBarWithSearch` is absent (1.5.0, still experimental) [18][77].
- **Right to left.** The hamburger sits at the right and the avatar at the left; a back arrow must point right (a mirrored icon).

### 4.3 Floating buttons

- **Guidance.** Extended FAB: a label of one or two words, it may shrink to a FAB on scroll and return on scroll up, and it mirrors in right to left [19]. FAB menu: two to six labelled items, opened only from a standard FAB [19]. Floating toolbar: page actions, not with the navigation bar [3][19].
- **Ships.** Gmail's in-app "Compose" FAB still sits at the right with its word; M3E gave it a thicker font and a filled pencil (2025-06-02) [132][133]. It shrank to a circle on scroll in 2020 (older baseline, snippet [26]). 9to5Google said the Compose screen and widget were "unchanged for now" (2025-09-02) [22]; the Gmail widget's button at the top right then became a pill (January 2026) [27]. Calendar: a FAB that opens a menu of Event, Task, Out of office and Birthday [5][33]. Keep: a large FAB with a FAB menu [51]. Messages (beta, not widely rolled out, 2026-11-07): two floating buttons at the bottom; at rest "Start chat" is a worded pill beside a round search button; while scrolling down, "Search" becomes the pill and Start chat shrinks [45]. Clock: a rounded-square FAB at the bottom end [5]. Outlook for Android has a small floating "+" at the bottom of the calendar (side not stated) [114]; WhatsApp's new-chat button at the bottom end is from snippets only [102].
- **Compose 1.4.0.** `FloatingActionButton`, `SmallFloatingActionButton`, `LargeFloatingActionButton` and `ExtendedFloatingActionButton(text, icon, onClick, expanded)` stable [18]. `FloatingActionButtonMenu` and `HorizontalFloatingToolbar` absent (stable in 1.5.0) [17][18].
- **Right to left.** `FabPosition.End` puts the FAB at the bottom left in Hebrew [88]; the extended FAB's icon goes to the right of its label [19].

### 4.4 Back

- **Platform.** For apps that target 36 on Android 16, the system animations (back to home, cross-task, cross-activity) are on by default, and `onBackPressed` is not called [57]. Do not take over Back just to log it [57][58].
- **Guidance.** A modal bottom sheet follows a predictive back swipe [19].
- **Ships.** No source describes the seven apps' predictive back animations.
- **Compose 1.4.0.** Predictive back is built into `ModalBottomSheet`, `ModalNavigationDrawer`, `ModalWideNavigationRail` and the search bars; `PredictiveBackHandler` is in activity-compose [18].
- **Right to left.** The gesture works from both edges; an animation should follow the swipe edge, not the layout direction (a reading of the API, not tested).

### 4.5 Windows, sheets and full-screen forms

- **Guidance.** Basic (centred) dialogs for urgent information, quick choices and confirmations, used sparingly. Full-screen dialogs for tasks with form fields, on compact windows only, with a close X as the only navigation and a clear verb such as Save. Modal bottom sheets are "an alternative to inline menus or simple dialogs on mobile". Side sheets are for medium and expanded windows [19]. A Material dialog is centred, 28 dp corners, on `surfaceContainerHigh` [18].
- **Ships.** Calendar's event form was full screen before M3E (2024 and 2025-05 [37][38], older baseline); the M3E redesign did not change it as of 2025-08 [32]. Clock moved alarm options from inline controls to a sheet (its type not stated) (2025-08-27) [55]. No source surveys which surface the apps use for each kind of choice.
- **Compose 1.4.0.** `AlertDialog` and `DatePickerDialog` stable; `BasicAlertDialog` experimental; `ModalBottomSheet` experimental; no full-screen dialog component (compose-ui `Dialog` plus a `Scaffold` is stable assembly); no side sheet [18].
- **Right to left.** Dialog buttons mirror; a full-screen form's X sits at the right [19].

### 4.6 Menus, chips and segmented controls

- **Guidance.** M3E menus are grouped, with gaps and checkable rows [66]. "Connected button groups replace segmented buttons" [64]. Chips get a shape change on select in 1.5.0 [17].
- **Ships.** Keep shows new filter chips (2025-07-04) [35]. No source names a Google app with button groups, split buttons or the grouped menus.
- **Compose 1.4.0.** `DropdownMenu`, `DropdownMenuItem`, `FilterChip`, `AssistChip`, `InputChip` and `SegmentedButton` with `SingleChoiceSegmentedButtonRow` stable; `ButtonGroup`, `SplitButtonLayout`, `ToggleButton` and the grouped menu absent [18]. `FilterChip` has 8 dp corners and the segmented button's selected fill is `secondaryContainer` in the 1.4.0 tokens [18].
- **Right to left.** Leading icons go right, trailing icons and submenu arrows left; a chip row starts at the right; the first segment sits at the right.

### 4.7 Pickers

- **Guidance.** Date pickers: docked, modal and modal input. On compact windows a full-screen modal date picker is recommended; do not use the modal calendar picker for distant dates [19][70]. Time pickers: dial and input [71]; from 2026-11-17 a scrolling variant, "best placed inline", for scheduling [16].
- **Ships.** No source says Calendar or Clock ships the new time picker [16]. A 2021 source said Calendar had not adopted that year's Material time picker (older baseline) [130].
- **Compose 1.4.0.** `DatePicker`, `DatePickerDialog`, `DateRangePicker` stable; `TimePicker`, `TimeInput` and `TimePickerState` experimental; `TimePickerDialog` stable around experimental content; the scroll time picker absent until 1.5.0 [17][18].
- **Right to left.** The date grid and month arrows mirror. Whether the time dial and the hour:minute input stay left to right in Hebrew was not checked.

### 4.8 Text fields and forms

- **Guidance.** 1.5.0 lists expressive filled and outlined text fields [17]. The live text-field page could not be read, so the current advice on filled against outlined is not confirmed.
- **Ships.** Not confirmed. Contacts' create form (2024, older baseline) turned most fields into pill buttons [48]; Calendar's event form was not redesigned in 2025 [32].
- **Compose 1.4.0.** `TextField`, `OutlinedTextField` and `SecureTextField` stable; `TextFieldLabelPosition.Above` carries no opt-in [18].
- **Right to left.** Labels, cursor and icons mirror; a phone number or code inside a Hebrew field needs a left-to-right value.
- No item below: there is no app evidence to set against today's outlined fields (D503).

### 4.9 Lists and cards

- **Guidance.** Segmented list items in 1.5.0: separate rounded containers with a small gap, larger outer corners on the first and last item [72].
- **Ships.** Android 16 Settings groups similar settings in shared containers [36]. Gmail puts each email in its own container, with more curvature on the first and last [22]. Contacts' rows are rounded cards [47]. Messages puts conversations in containers [5]. Gmail's settings are rounded cards with larger touch targets (2026-11-13, server-side, limited rollout) [23]. WhatsApp is building rounded settings groups "based on" M3E (2026-10-27, not yet in beta) [97].
- **Agreement.** The guidance and the apps agree here.
- **Compose 1.4.0.** Only the flat `ListItem` and the `Card` family [18]; segmented groups are the app's own code until 1.5.0 [72].
- **Right to left.** Rows stack vertically; inside a row, leading content goes right and a trailing switch or chevron goes left.

### 4.10 Feedback and loading

- **Guidance.** A snackbar "provides feedback about an operation or action without interrupting the user", and "upon successfully submitting a form or updating settings, a snackbar notes that the change has saved successfully" [69]. The loading indicator is for waits under about five seconds and replaces most indeterminate circular indicators [67].
- **Ships.** Gmail's swipe actions get a pill-shaped animation (2025-08-26 [21]; 2025-06-02 [132]); its help lists them under a "New settings experience" [29]; undo after a swipe is not confirmed. Photos' pull to refresh shows cycling shapes, and a wavy bar shows backup progress [5]. No source shows a Google app using a dialog to confirm a finished action.
- **Compose 1.4.0.** `SnackbarHost`, `SnackbarHostState` and `Snackbar` stable; a snackbar is drawn on the inverse surface with 4 dp corners; `SnackbarHost` lengthens the time on screen through the system's accessibility timeout (`AccessibilityManager.calculateRecommendedTimeoutMillis`, in `SnackbarHostKt`) [18]. `SnackbarHost` has no built-in swipe to dismiss; that needs `SwipeToDismissBox` around the `Snackbar` (stable in 1.4.0, no opt-in) [18]. `LoadingIndicator` is still experimental even in 1.5.0; the wavy indicators are 1.5.0 [17].
- **Right to left.** The snackbar's action sits at the left in Hebrew.

### 4.11 Calendar

- **Views and switch.** Google Calendar offers Schedule, Day, 3 Day, Week and Month (2015 list, older baseline [43]); the views are chosen from the drawer [40]. Since about February 2025 a tap on a date in Month opens Day (2025-03-17, older baseline) [34].
- **Top.** Menu at the top left, then the month name; a tap on the month name opens a month picker; Search and Jump to today at the top right [40][42]; a Tasks icon (2024, older baseline [39]); the avatar position is not sourced.
- **Month grid.** Since August 2025 each day sits in its own rounded rectangle; 9to5Google found it more modern but "heavier to browse" [31]; Android Police noted grey dots where the lines meet and a contrast boost that may help readability [32]. Event chips are rounder [33]. The grid takes much more dynamic colour than before [31][32].
- **Swipes.** Google Calendar moves Day, Week and Month sideways: its screen-reader help gives "Two-finger swipe left or right" for the previous or next period in each view (undated) [131]; its help does not describe the one-finger swipe in Month. The month picker that drops down from the title also swipes left or right [40]. No source says how this flips in Hebrew.
- **Create.** A FAB menu with Event, Task, Out of office and Birthday [5][33]. The event form was full screen before M3E [37][38] (older baseline) and was not changed by the redesign as of 2025-08 [32].
- **Outlook for Android.** A plain view icon in the top bar beside search opens Agenda, Day, 3 Day and Month (Microsoft's help, for Android and iOS alike, puts the view switcher at the top right; undated) [112]. A Pixel user could not find Month; an advisor answered that "the button is hidden next to the search button" (2026-03-26) [113]. A small floating "+" at the bottom makes a new event (side not stated) [114]. No source shows a pill or a growing menu on Android.
- **Compose 1.4.0.** No calendar component; grids and the schedule list are the app's own code; the FAB menu is absent [18].

### 4.12 Colour, elevation and glass

- **Guidance.** Tonal surfaces: colours come from tonal palettes; use role tokens, not hard-coded values. A static brand scheme is supported ("assign your brand's primary color"), and a static fallback is advised even with dynamic colour [78].
- **Ships.** Calendar "uses much more Dynamic Color than before" (2025-08) [31][32]; Gmail makes "bolder use of system colors" (2025-07-04) [35]. No Google app on Android was found with blur or glass; Photos' floating bar on Android is solid, and only the iPhone version took Liquid Glass (2026-09-26) [50]. Blur is a system-surface effect on Android 16 and 17 [4][13][14].
- **Big apps.** WhatsApp [95] and Spotify [107, secondary] took Liquid Glass on iPhone, and their sources say Android did not get it; Slack's iOS 26 redesign post does not mention Android [104]; Instagram's solid Android test bar is from a forum snippet only [110]. Telegram brought transparent bars to Android in February 2026; reactions were mixed, with some users unhappy about iPhone-style design on Android [93]; 9to5Google described transparent elements, mostly visible in light mode [91].
- **Compose 1.4.0.** `ColorScheme` with every `surfaceContainer*` role, `dynamicLightColorScheme` and `lightColorScheme` stable; no blur API in material3 (blur stays with Haze or `Modifier.blur`) [18].
- **Right to left.** Not affected.

### 4.13 Shape

- **Guidance.** Corner scale in the 1.4.0 tokens: 4, 8, 12, 16, 20, 28, 32 and 48 dp and full; the three larger steps are internal in 1.4.0 [18]. M3E adds 35 shapes with morphing [4], and 1.5.0 buttons change shape on press [62][75]; `MaterialShapes` stays experimental in 1.5.0 [17].
- **Ships.** Clock's FAB is a rounded square [5]; the Gmail widget's FAB became a pill (snippet) [27]; Contacts' action buttons became pills [47].
- **Right to left.** Symmetric shapes need nothing; one-sided corners use start and end.

### 4.14 Type and Hebrew

- **Fonts.** Google Sans Flex (OFL) has no Hebrew subset on Google Fonts [80][82]; Google Sans on Google Fonts is OFL and is served as a variable font (weight 400-700, with grade and optical-size axes) with a Hebrew subset [80][137][140]; Roboto Flex has no Hebrew [80][85]. Android's Hebrew fallback in AOSP is Noto Sans Hebrew at 400 and 700 only [138] (the older `fonts.xml` [83] says the same but now calls itself deprecated). OEM system fonts may differ; check on a Pixel and a Samsung device.
- **Ships.** Calendar's teardown showed Google Sans Flex (not confirmed live) [35]; Clock 8.1 has a new font [5]. Which font these apps use for Hebrew is not known.
- **Compose 1.4.0.** The 15 baseline styles stable; the emphasised styles internal; `Typography` has no `fontFamily` parameter in 1.4.0 (its constructors take the styles only, checked in the classes [18]); whether 1.5.0 adds one is unconfirmed [74].
- **Right to left.** A Latin-only font makes Hebrew fall back, so weights and widths may not match.

### 4.15 Motion and haptics

- **Guidance.** Spatial springs (M3E) [4]. "The expressive scheme is ... for prominent UI elements and hero interactions"; the standard scheme for utilitarian elements [73]. No Material 3 haptics page; Material 2 (older baseline) said to use haptics thoughtfully [87].
- **Ships.** Dismissing a notification gives a haptic rumble (system) [4].
- **Compose 1.4.0.** Components use `MotionScheme`, but `standard()` and `expressive()` are internal [18]. Compose animation `spring()` is stable. Haptics come from compose-ui `HapticFeedbackType` (`ToggleOn`, `ToggleOff`, `Confirm`, `Reject`, `SegmentTick`, added in ui 1.8.0) [76]; BOM 2026.09.00 maps compose ui to 1.12.1, so they are available today; material3 1.4.0 calls none [18].
- **Right to left.** Slides use start and end so they flip in Hebrew.

### 4.16 Dark theme

- **Guidance.** Material's dark surface is neutral tone 6 (`#141218`), with containers at tones 4 to 24 [18]. Material 2 (older baseline) preferred dark grey to black [86].
- **Ships.** No source gives a named Google app's dark surface colour. WhatsApp's Android dark mode was one shade darker than iPhone's (2024, older baseline) [100].
- **The app.** D424's charcoal `#1F1F1F` is lighter than tone 6 and in the same family. No item below changes it.

## 5. How big apps adapt to Android

Common rules from WhatsApp, Telegram, Outlook, Slack, Instagram and Spotify:

1. **Bottom tab bars stay on both platforms.** On Android they are Material-style bars: WhatsApp (2024 [100][101], older baseline), Outlook [117] (2022, older baseline), Slack [106] (older baseline), Spotify [108]. Telegram replaced its Android drawer with a bottom bar in February 2026 [91][92].
2. **The glass stays on iPhone.** WhatsApp took Liquid Glass on iPhone from May 2026 [98][99]. WhatsApp is building a floating, rounded Android bar, found in beta code but not yet visible to beta testers; WABetaInfo says this "does not mean that WhatsApp will also add the same translucent effect" on Android, because "Android follows its own guidelines" (2026-09-25) [95]. Slack's iOS 26 redesign post does not mention Android [104]. Spotify added glass on iPhone, and its (secondary) source says there is "no Android equivalent" [107]. Instagram's Android test bar is "solid rather than blurred" (forum, snippet) [110]. Telegram is the exception: it brought transparent bars to Android, and reactions were mixed, some users unhappy about iPhone-style design on Android [91][93].
3. **The shape travels, not the surface.** A floating, rounded bar that shrinks on scroll appears on Android in beta code and tests: WhatsApp's shrinks to a pill while scrolling and has no text labels under its icons (2026-10-21) [96], not yet visible to beta testers [95][96]; Instagram's test bar (forum snippet) [110]. Neither WhatsApp post says the bar is solid, only that it may not get the iOS translucency [95].
4. **A floating "new" button at the bottom.** Outlook for Android has a small floating "+" at the bottom of the calendar (side not stated) [114]; WhatsApp's new-chat button at the bottom end is from snippets only [102].
5. **Material 3 Expressive shows up in content first.** WhatsApp's rounded settings groups (2026-10-27) [97].
6. **Android guidance agrees with points 2 and 3.** System bars are transparent with a gradient scrim, not blur [60][61]; blur is for system surfaces [13][14].
7. **Microsoft keeps one design on both.** Outlook's differences are small (a week view only in landscape, where search sits) [113][118][121].

For the Outlook ideas in the app (D536-D539): Outlook on Android uses a top bar with icon buttons (search, view switcher), a bottom tab bar and a floating "+" [112][113][114]. The pill that grows into a menu with search inside is documented only from Outlook for iPhone (the user's pictures, D423, D536).

## 6. What the Kotlin app already matches

These follow today's Android practice. Nobody should change them in the name of D534.

- **Bottom bar with labels, three destinations** (`shell/Tabs.kt:673-697`; D528, D237). Labels are required by the guidance [19]; three is within three to five.
- **Side menu as a modal drawer from the start edge** (`shell/SideMenu.kt:74`; `shell/Tabs.kt:650-666`; D528). Calendar, Gmail and Keep ship this on phones [40][136][53], even though the guidance deprecates it [19].
- **The add button is a Material FAB at the bottom end**, 56 dp with 16 dp corners (`ui/AddFab.kt:19-31`; D533). That is the baseline FAB shape in the 1.4.0 tokens (`FabBaselineTokens`, corner large) [18], and it sits at the bottom left in Hebrew as `FabPosition.End` does [88].
- **Back rules** (D283 tab tap pops to root, D414 Back returns to the opener, D535 calendar Back). They follow Android's rule that Back undoes in reverse order (D535's own research note).
- **Edge to edge** (`MainActivity.kt:13`, `enableEdgeToEdge()`), which Android 15 and 16 enforce [59][57].
- **Period swipes in Day and Week** (`calendar/PeriodPager.kt:69-161`; D422). Google Calendar moves Day, Week and Month sideways (its screen-reader help) [131]. The Month direction differs; see A16.
- **Material parts used as Material**: `Switch`, `Checkbox`, `RadioButton`, `PullToRefreshBox` (`activity/ActivityScreen.kt:162`), the date picker for Sales dates (`ui/DatePickerDialog.kt:51-128`; D518), the dropdown (`ui/OmniDropdown.kt:55-158`), outlined text fields (`ui/TextField.kt:58-155`), `BadgedBox` on Activity (`activity/ActivityScreen.kt:80-117`; D529).
- **A fixed brand theme** (`ui/theme/Tokens.kt:32-56`; D370, D143). The guidance supports a static brand scheme [78]. See A26.
- **Dark grey, not black** (`ui/theme/Tokens.kt:40-46`; D424), the same family as Material's dark tones [18][86].
- **Words beside icons where the meaning is not plain** (D237, D415): the bottom bar keeps labels and the main buttons keep words; the pencil, ✓/✗, the menu button and the plus are icon-only by the user's choice (D496, D522, D528, D533). The guidance requires labels on bar items and FAB menu items [19].
- **Spinners**: `CircularProgressIndicator` (`ui/Button.kt:68`). The loading indicator that replaces it is experimental even in 1.5.0 [17], so no item proposes it.
- **No swipe-to-act on rows.** Gmail has swipe actions [5][29], but they are hidden gestures (D237); no item proposes them.

## 7. The change list

### 7.1 Summary

Sizes: S is a day or less of building, M a few days, L a week or more. "Keep" items record a reason not to change; they need no build.

| # | Title | Area | Size | Decisions it would revise | Compose status (1.4.0) |
|---|---|---|---|---|---|
| A01 | Solid bars and windows, no glass | Colour, elevation and glass | M | D211 (Android only), D275: needs your answer; D424's glass tint and D540's "glass title bar" lapse with it | Own code (Haze removed) |
| A02 | Words on the floating add button | Floating buttons | S | D533: needs your answer | `ExtendedFloatingActionButton` stable |
| A03 | The success note as an Android snackbar | Feedback | M | D238: needs your answer; D525 constrains | `SnackbarHost`, `Snackbar`, `SwipeToDismissBox` stable |
| A04 | Ripple on press instead of shrinking | Motion and touch | S | D211 (press animation): needs your answer | `ripple()` stable |
| A05 | Switches show a check or a cross | Controls | S | none | `Switch(thumbContent)` stable |
| A06 | The bottom bar as Material's short bar | Navigation | S | none if the indicator keeps the accent; the soft-tone option revises D533: needs your answer | `ShortNavigationBar` stable |
| A07 | The title bar as Material's small top bar | Top bars | M | D528 (round menu button): needs your answer | Own code; scroll behaviours experimental, not used |
| A08 | Long forms open as full pages | Windows and forms | M | D525, D236, D412 (the Back step): needs your answer; D466 constrains | Own code from stable parts |
| A09 | Grouped rounded sections | Lists | M | none | Own code; `SegmentedListItem` is 1.5.0 |
| A10 | List rows in rounded containers without borders | Lists | M | none | Own code; `SegmentedListItem` is 1.5.0 |
| A11 | Material segmented buttons | Segmented controls | S | none if the selected segment keeps the accent; the soft tone revises D533: needs your answer | `SegmentedButton` stable |
| A12 | One Material filter chip everywhere | Chips | S | none if the chosen chip keeps the accent; the soft tone revises D533: needs your answer; D514 constrains | `FilterChip` stable |
| A13 | Search fields shaped like Android's search bar | Search | S | none | `TextField` stable; `SearchBar` experimental, not used |
| A14 | Centred windows in Material's dialog look | Windows | S | none | Own code (`Dialog`) with M3 shape and role |
| A15 | Keep centred windows rather than bottom sheets | Windows | S (keep) | none | `ModalBottomSheet` experimental |
| A16 | Month swipes sideways, as Google Calendar | Calendar | S | D422: needs your answer (its short-screen ruling kept) | `HorizontalPager` stable (foundation) |
| A17 | Keep the calendar pill with search and people | Calendar (Outlook idea) | S (keep) | none | Own code |
| A18 | Keep the big month title and Today | Calendar (Outlook idea) | S (keep) | none | Own code |
| A19 | Keep the month grid's thin lines | Calendar (Outlook idea) | S (keep) | none | Own code |
| A20 | Page motion: a short slide, and Back that follows the finger | Motion and Back | M | D414 (the motion remark): needs your answer | navigation-compose transitions stable |
| A21 | Birth date in Material's date picker, not wheels | Pickers | S | D504: needs your answer | `DatePicker` stable |
| A22 | Keep the time list and the tour steppers | Pickers | S (keep) | none | `TimePicker` experimental; scroll picker 1.5.0 |
| A23 | One app font with Hebrew in three weights | Type | M | none (D374 may hold it) | compose-ui `FontFamily` stable |
| A24 | Haptics on toggles and confirmed writes | Haptics | S | none | compose-ui `HapticFeedbackType` |
| A25 | Theme base: every Material colour role from our tokens | Colour and shape | M | none | `ColorScheme` roles stable |
| A26 | Keep the operator themes, no dynamic colour | Colour | S (keep) | none (adopting it would revise D370: needs your answer) | `dynamicLightColorScheme` stable |
| A27 | Move to material3 1.5.0 | Platform | M | none | 1.5.0 stable (2026-11-18); first in BOM 2026.11.01 |
| A28 | Side menu rows as Material drawer items | Navigation | S | none (D528 contents unchanged); the close X: needs your answer (D237); the selected fill follows the D533 answer | `NavigationDrawerItem` stable |
| A29 | Flat buttons and cards, as Material 3 | Colour, elevation and glass | S | D211 (light shadow on buttons and cards), Android only: needs your answer | `ButtonDefaults.buttonElevation`, `Surface` stable |
| A30 | Keep the round pencil and the round ✓/✗ | Buttons | S (keep) | none while kept (D496, D522, D541) | `FilledIconButton`, `FilledTonalIconButton` stable (not needed) |

### 7.2 The items

### A01: Solid bars and windows, no glass

- **Today:** the title bar, the bottom bar and the round menu button blur the page under them with Haze (24 dp blur, 72% tint) (`ui/glass/Glass.kt:30-53`; `ui/glass/GlassTopBar.kt:80`; `ui/glass/GlassNavigationBar.kt:21`; `shell/MenuButton.kt:38`). In Blur mode (API 31+, cross-window blur on) every centred window blurs the screen behind it and its panel is 82% `c.raised`; otherwise the panel is opaque (`ui/glass/OmniDialog.kt:86-96,107`). The mode is chosen per device: blur, translucent, or solid only in high contrast (`ui/glass/GlassMode.kt:19-25`). The page is marked as the blur source (`ui/Screen.kt:100,111,137`; `shell/Tabs.kt:705`).
- **Flagship pattern:** no Google app on Android was found with blur or glass; "Blur today is not part of Material 3 Expressive for apps" (9to5Google's reading of leaked Android 17 builds, 2026-01-25) [13]; blur on the volume panel and power menu was confirmed in Android 17 QPR1 Beta 3 (2026-05-19) [14]. Blur on Android is system UI only (Android 16 and 17) [4][13][14]. Photos' Android bar is solid; only its iPhone version took Liquid Glass (2026-09-26) [50]. WhatsApp [95] and Spotify [107, secondary] took Liquid Glass on iPhone, and their sources say Android did not get it; Slack's iOS 26 redesign post does not mention Android [104]; Instagram's solid Android test bar is from a forum snippet only [110]. Telegram brought transparent bars to Android in February 2026; reactions were mixed, with some users unhappy about iPhone-style design on Android [93]; 9to5Google described transparent elements, mostly visible in light mode [91].
- **Proposal:** for every role, make the solid look the only look. The title bar, bottom bar and menu button draw opaque (the colours of A06 and A07). Centred windows keep the 40% scrim but lose the blur behind and the translucent panel. Once nothing uses them, remove `GlassMode.Blur` and `GlassMode.Translucent`; the Haze libraries (`apps/android/gradle/libs.versions.toml:23,48,52` and `apps/android/app/build.gradle.kts:87-88`, `implementation(libs.haze)` and `implementation(libs.haze.blur)`); `LocalHazeState`, `rememberHazeState` and the `hazeSource` marks (`ui/Screen.kt:47-53,100,111,137,167,186`; `shell/Tabs.kt:48-49,128,648-649,705`). Keep `motionEnabled()` (reduce motion, `ui/glass/GlassMode.kt:27-29`), which `ui/Pressable.kt:16,25` and A20 rely on: move it to `ui/Pressable.kt` or `ui/theme` before `GlassMode.kt` goes. Update the unit tests that reference glass and haze (for example `shell/AppRootTest.kt`, `shell/TabStackNavigationTest.kt`, `members/ChoiceChipTest.kt`). The future SwiftUI app keeps iOS's own glass (D534).
- **Decisions it would revise:** D211 for Android only (glass on floating parts, a blur fallback on Android; the iPhone keeps Liquid Glass, Windows is untouched) and D275 (the Android glass look): needs your answer. D424's glass-tint clause ("the glass tint follows the page") and D540's "glass title bar" wording lapse with it. The opaque window panel matches D236's built note ("the panel is opaque on Android"). D143 is unaffected.
- **Compose:** own code; plain `background` on the existing composables. Haze is a third-party library, not material3.
- **Right to left:** nothing direction-bound.
- **Windows:** none, look only (D534).
- **Size:** M (small code change, many screenshot and glass-mode tests).
- **Risk:** low. Opaque bars give text more contrast than a blur over moving content. The page no longer shows through the bars, which some people may miss at first.

### A02: Words on the floating add button

- **Today:** the calendar's add button is a 56 dp rounded square with a plus and no words; its name is only for a screen reader (`ui/AddFab.kt:19-31`; `appointments/staff/StaffCalendarScreen.kt:187-193`). D533 chose it after the user's Gmail picture.
- **Flagship pattern:** Gmail's in-app "Compose" FAB still sits at the right with its word; M3E gave it a thicker font and a filled pencil (Android Police and Android Authority, 2025-06-02) [132][133]. It shrank to the icon on scroll in 2020 (older baseline, snippet [26]). 9to5Google said the Compose screen and widget were "unchanged for now" (2025-09-02) [22]. Messages (beta, not widely rolled out, 2026-11-07): two floating buttons at the bottom; at rest "Start chat" is a worded pill beside a round search button; while scrolling down, "Search" becomes the pill and Start chat shrinks [45]. Guidance: an extended FAB has a one- or two-word label, may shrink on scroll and returns on scroll up [19].
- **Proposal:** for staff who may book on the calendar on show (the roles that see the plus today, D420), the plus becomes an extended FAB with the plus and the words of the action it opens. Visible label: `calendar.newAppointment` ("תור חדש" / "New appointment"), replacing today's screen-reader name `appointments.addBooking` ("הוספת תור" / "Add an appointment", `appointments/staff/StaffCalendarScreen.kt:195`), so the button reads like Home's card and Windows (D530); on a tours entry `tours.new` ("סיור חדש" / "New tour"), as today (`StaffCalendarScreen.kt:189`; D420). In the Day and List views it shows the words and shrinks to the plus while the list scrolls down, growing back on scroll up. In the Week and Month views, where the grid fills the screen (D533), it stays the plus so it covers no more cells than today. Shape, colour (soft tone, D533) and corner stay.
- **Decisions it would revise:** D533 (the plus as a 56 dp rounded square): needs your answer. D533 records the user's own words with the Gmail picture: "i want the button to be the same shape but a square plus button and not rectangle", so this item goes against an explicit choice and is listed only because Gmail's own button has its word. D420 and D415 are unchanged; D237 supports the words.
- **Compose:** `ExtendedFloatingActionButton(text, icon, onClick, expanded)`, stable in 1.4.0 [18]; the app drives `expanded` from its list or scroll state.
- **Right to left:** the button stays at the bottom left in Hebrew; the plus sits to the right of the words, by the button's own row [19].
- **Windows:** none, look only (Windows already has a worded "New appointment" button in its calendar header).
- **Size:** S.
- **Risk:** a button that changes width as the list scrolls may surprise some people; keep the change slow and only in List and Day. A Hebrew label is longer and covers more of the Day timeline's lower left.

### A03: The success note as an Android snackbar

- **Today:** after a finished action the app shows a success banner for four seconds at the bottom, in the Scaffold's snackbar slot, with no action and no way to swipe it away (`ui/Feedback.kt:79-105`; `shell/Tabs.kt:671`; `ui/Banner.kt:21-36`). D238 says a centred window that closes only with a large "סגירה" button. No decision revises D238 for the phone. Windows still follows D238 (`apps/desktop/src/renderer/ui/FeedbackDialog.tsx:10-16`).
- **Flagship pattern:** Material: a snackbar gives feedback "without interrupting the user", and after "successfully submitting a form or updating settings, a snackbar notes that the change has saved" (developer.android.com, undated) [69]. No source shows a Google app confirming a finished action in a dialog. A Material snackbar is the inverse surface with 4 dp corners, and Compose lengthens its time through the system's accessibility timeout [18].
- **Proposal:** (1) the user decides whether the phone's bottom note replaces D238's window for good. (2) If yes, draw it as Material's `Snackbar` through `SnackbarHostState`: near-black on light pages, near-white on dark, the same words and extra lines, four seconds or longer as the accessibility timeout asks, and swipe to dismiss. Where the app stays on a page that does not already show what the action created (a booking for another provider than the one the calendar shows; a calendar booking returns to the booked day, `shell/Tabs.kt:944-949`), add one action, "הצגה" / "View" (a new string), that opens it; where the app already opens it (D530), add none. Errors stay as inline red banners. Keep `Feedback.heightPx` fed from the snackbar's measured height, so the pinned Save bar (D525) and the calendar's add button keep rising above it (`ui/Feedback.kt:45-56`; `appointments/staff/StaffCalendarScreen.kt:184-196`): Material's `SnackbarHost` moves only a FAB in the Scaffold's slot, and the app's FAB is not there. The one danger note (`appointments/detail/ExternalLinks.kt:37`, `common.linkUnavailable`, `BannerTone.Danger`) either stays a snackbar in the same inverse look with the same words, or becomes an inline banner on its page; D548 keeps it a snackbar. Every role sees it.
- **Decisions it would revise:** D238 (the centred success window with "סגירה"): needs your answer. D525 (Save rises above the note, note 6): constrains. D246's "no feedback window after a colour pick" stays.
- **Compose:** `SnackbarHost`, `SnackbarHostState.showSnackbar`, `Snackbar`, stable in 1.4.0 [18]; with an action, `showSnackbar` defaults to `SnackbarDuration.Indefinite`, so pass the duration explicitly; `SnackbarHost` has no built-in swipe, so swipe to dismiss wraps the `Snackbar` in `SwipeToDismissBox` (stable in 1.4.0, no opt-in) [18].
- **Right to left:** the action sits at the left of the note in Hebrew.
- **Windows:** none proposed. Windows keeps D238's window, and D534 does not cover Windows. If the user also wants the window gone on Windows, that is a separate question.
- **Size:** M (the `Feedback` object is used across many screens and tests).
- **Risk:** a note that goes away by itself can be missed; D238 chose the window for this audience (D237). The accessibility timeout helps only people who set it.

### A04: Ripple on press instead of shrinking

- **Today:** tappable cards and rows (Home cards, appointment rows, the member page, the staff panel, the menu button) show no ripple and shrink to 97% while pressed (`ui/Pressable.kt:18-34`; `ui/OmniCard.kt:18`). Material buttons get the shrink on top of their ripple (`ui/Button.kt:64,188`).
- **Flagship pattern:** Material's press feedback is the ripple: material3 1.4.0 draws a bounded ripple by default on its own components [18]. M3E adds a shape change on press for buttons (1.5.0) [62][75]. The 0.97 shrink is an iPhone press depth (inventory, section 13).
- **Proposal:** every role. `Modifier.pressable` uses Material's `ripple()` and drops the scale; `pressDepth` leaves `OmniButton` (`ui/Button.kt:64`), `RoundButton` (`ui/Button.kt:188`; the base of `OmniIconButton`, `EditButton` and `OmniMarkButton`) and `WhatsAppButton` (`ui/Button.kt:242`), which keep their ripple (their resting shadow is A29). The shape change on press waits for A27.
- **Decisions it would revise:** D211 names "a press animation" on buttons and cards: a ripple still is one, but the look changes: needs your answer.
- **Compose:** `androidx.compose.material3.ripple()`, stable in 1.4.0 [18].
- **Right to left:** the ripple starts where the finger is; nothing to mirror.
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** none known; the press is shown where the finger is, as in every other Android app.

### A05: Switches show a check or a cross

- **Today:** every switch is a plain Material `Switch` with an accent track (`members/RegisterMemberDialog.kt:57`; `appointments/detail/CancelDialog.kt:72,91`; `staff/StaffPanel.kt:344`; `branch/edit/VisibilityScreen.kt:97`; `members/ExpiryField.kt:63`; `branch/edit/CardEditScreen.kt:201`).
- **Flagship pattern:** Android 16 Settings' toggles show a check when on and an X when off (QPR1 beta, 2025-07-04 [36]; stable QPR1 from 2025-09-03 [9]); Calendar and Clock toggles show "more visual distinction" between states [35]; Gmail's settings use expressive switches (2026-11-13) [23] (server-side, limited rollout). The Compose sample shows a check in the thumb [68].
- **Proposal:** one shared switch for every role: the Phosphor check (on) and X (off) in the thumb (D445), the same colours. All seven places above use it.
- **Decisions it would revise:** none.
- **Compose:** `Switch(thumbContent = ...)` and `SwitchDefaults.IconSize`, stable in 1.4.0 [18].
- **Right to left:** on is at the end, so the thumb sits at the left when on in Hebrew; the check and X are symmetric.
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** low; it makes on and off clearer without relying on colour.

### A06: The bottom bar as Material's short bar

- **Today:** a full-width glass row with 16 dp rounded top corners holds three `NavigationBarItem`s; the indicator is the theme's accent (Gold's yellow; GymBro black, near-white in dark) under the `onAccent` icon (`shell/Tabs.kt:690-696`; `ui/theme/Tokens.kt:49-50`), and labels always show (`ui/glass/GlassNavigationBar.kt:19-26`; `shell/Tabs.kt:673-697`).
- **Flagship pattern:** the short bar replaces the taller one (guidance, 2025-05-14) [2][19]; Contacts, Clock and Phone ship it [46][54][56]. Material's bar is flat, on `surfaceContainer`, with the indicator on `secondaryContainer` [18]. Labels are required [19].
- **Proposal:** every role keeps Home, Appointments and Activity (D528) with their labels, the today-date icon and the red count. The bar becomes `ShortNavigationBar` with three `ShortNavigationBarItem`s: flat top edge, solid surface colour (A25), and the indicator either keeps the theme's accent with `onAccent` or takes the soft tone with the soft tone's text colour (the user's choice).
- **Decisions it would revise:** none if the indicator keeps the accent (D528's contents stay; D211 and D275 belong to A01). The soft-tone option revises D533's "marks keep the bright accent" (the selected view is a mark): needs your answer.
- **Compose:** `ShortNavigationBar` and `ShortNavigationBarItem(iconPosition)`, stable, added in 1.4.0 [77][18].
- **Right to left:** Home at the right in Hebrew, as today.
- **Windows:** none (phone navigation, D431).
- **Size:** S.
- **Risk:** low; the places and words stay. A soft-tone indicator would be a little less loud than the full accent.

### A07: The title bar as Material's small top bar

- **Today:** the app's own glass title bar is 56 dp with 16 dp rounded bottom corners (`ui/glass/GlassTopBar.kt:38,80`). On tab roots a round 48 dp glass button with the List icon opens the side menu (`shell/MenuButton.kt:34-43`).
- **Flagship pattern:** Material's small app bar is 64 dp, flat, on the surface colour [18]. Its scroll behaviours, which change the bar as content scrolls under it, are experimental in 1.4.0 [18]. Gmail, Keep and Calendar put a plain hamburger at the start, outside any container [5][24][40].
- **Proposal:** keep the app's own bar (D540's wrapping subtitle needs it: Material's subtitle bar is internal in 1.4.0 [18]), but make it flat (no rounded corners), at least 64 dp, the page colour at rest and the surface colour once the page has scrolled under it (read from the page's own scroll state, no experimental opt-in). The menu button becomes a plain 48 dp icon button with the List icon (no circle). The calendar's top row (`calendar/CalendarTopBar.kt:99-193`) gets the same plain menu button.
- **Decisions it would revise:** D528 ("a round button at the start corner"): needs your answer. D539's hamburger stays.
- **Compose:** own code; `IconButton` stable. `TopAppBarDefaults.*ScrollBehavior()` is experimental and not used [18].
- **Right to left:** the menu button stays at the right in Hebrew; the bar mirrors [19].
- **Windows:** none, look only.
- **Size:** M (every page uses the bar; D540's growing bar must keep its rules).
- **Risk:** a button without a circle is less obvious to some people; the 48 dp touch area stays.

### A08: Long forms open as full pages

- **Today:** registering a member is a centred window with many fields that scroll, with its buttons kept at the bottom of the window (`members/RegisterMemberDialog.kt:85`; D525). Adding a staff member and changing their roles is a window (`StaffDialog`, `staff/StaffViews.kt:438-448`; Add and Roles modes, with `staff-next`, `staff-summary` and `staff-back` steps); a staff member's details are edited in the expanding card (D512). Other long workflows are already full pages with a pinned Save (D277, D525).
- **Flagship pattern:** guidance: full-screen dialogs are for tasks with form fields, on compact windows, with a close X and a clear verb such as Save [19]. Calendar's event form was full screen before M3E (2024 and 2025-05 [37][38], older baseline); the M3E redesign did not change it as of 2025-08 [32].
- **Proposal:** for receptionists and the managers who register members (D466) and the managers who add staff: Register member and Add staff become full pages like the standing-sessions form, with the pinned Save bar (D525) and Android's Back to leave (D412). On a full page, Android Back from the summary step returns to the fields, as today's `staff-back` does. Whether Change roles (a short edit) stays a centred window is to decide. A page with unsaved input asks before leaving, as the staff card does (`staff/StaffViews.kt:377`). Short edits and confirmations stay centred windows (D236, D277). Registering still needs only the phone (D466).
- **Decisions it would revise:** D525 ("the register member window keeps its buttons at the bottom of the window") and D236 (every pop-up is a centred window): needs your answer. D412 (the add-staff and register-member windows keep their Back step; on a full page Android Back from the summary step returns to the fields): needs your answer. D466 (only the phone is required) constrains. D277 supports it (long workflows are full screens).
- **Compose:** own code from stable parts (the existing `Screen` and navigation).
- **Right to left:** as every page.
- **Windows:** none (Windows keeps its windows; the change is phone layout).
- **Size:** M.
- **Risk:** low; a full page gives the fields more room. Staff who expect a window must find Back to leave.

### A09: Grouped rounded sections

- **Today:** Settings uses section headings over cards (`account/SettingsScreen.kt:99,143,170,193,218`). The appointment detail is in grouped sections (D532; `appointments/detail/AppointmentDetailScreen.kt:96`). The member page uses the app's own rows (`members/MemberPageScreen.kt:90`). The side menu is not a settings section and is covered by A28.
- **Flagship pattern:** Android 16 Settings puts similar settings in shared containers (2025-07-04) [36]; Gmail's settings use rounded cards (2026-11-13) [23] (server-side, limited rollout); WhatsApp is building the same "based on" M3E (2026-10-27) [97]. Guidance (1.5.0): segmented list items, separate rounded containers with a small gap and larger outer corners [72].
- **Proposal:** for every role: each row of a section (Settings' rows, the appointment detail's people and package rows, the member page's sections) sits in its own rounded container, 2 dp apart, the first and last with larger outer corners, on the surface colour (A25). Headings stay. Content and order do not change.
- **Decisions it would revise:** none (D426 and D532 keep their content and order).
- **Compose:** own code on 1.4.0 (a `Column` of `Surface`s with per-index `RoundedCornerShape`); `SegmentedListItem` after A27 [72].
- **Right to left:** rows stack; switches and chevrons sit at the left of each row.
- **Windows:** none, look only.
- **Size:** M.
- **Risk:** low; it groups more clearly. In light mode the surface colour is close to white, so the containers need the existing border tone or a hairline to stay visible for low vision.

### A10: List rows in rounded containers without borders

- **Today:** member cards and member search rows are 12 dp surfaces with a 2 dp border, 8 dp apart (`members/MemberCard.kt:60-105`; `appointments/staff/MemberSearch.kt:92-101`; `members/MembersScreen.kt:55-56`). Activity rows are the app's own surfaces (`activity/ActivityScreen.kt:286`, `NoticeRow`, and the request row).
- **Flagship pattern:** Gmail puts each email in its own container with a small gap, the first and last more rounded (2025-09-02) [22]; Contacts' rows are rounded cards (2025-08-14) [47]; Messages' conversations sit in containers (2025-11-17) [5].
- **Proposal:** for staff (Members list, booking member search) and every role (Activity): rows lose the 2 dp border and become filled rounded containers 2 dp apart, the first and last with larger corners, as in A09. Row content (D471, D529) does not change.
- **Decisions it would revise:** none.
- **Compose:** own code; `SegmentedListItem` after A27 [72].
- **Right to left:** the photo stays on its side (D471); nothing else to mirror.
- **Windows:** none, look only.
- **Size:** M.
- **Risk:** the 2 dp border is a strong edge today; a pale fill on white is weaker (see A09). Check contrast before building.

### A11: Material segmented buttons

- **Today:** the app's own segmented control: a 12 dp bordered row with an accent fill (`ui/Segmented.kt:30-62`). It is used for Upcoming and History (members), self-booking, the Sales tabs, and the package kind in Add package (`appointments/member/MemberAppointmentsScreen.kt:308`; `appointments/member/SelfBookingScreen.kt:67`; `sales/SalesScreen.kt:50`; `members/AddPackageDialog.kt:105`). The selected segment is the accent (`ui/Segmented.kt:55`).
- **Flagship pattern:** Material's segmented button: fully rounded ends, selected segment on `secondaryContainer`, a check on the selected one [18]. In M3E, connected button groups replace segmented buttons (1.5.0) [64].
- **Proposal:** members, the staff who add packages and the Sales roles: `Segmented` draws with `SingleChoiceSegmentedButtonRow` and `SegmentedButton`, words kept; the selected segment keeps `c.accent` with `c.onAccent`, or takes the soft tone with its text colour (A25), the user's choice. After A27 it can become a connected button group.
- **Decisions it would revise:** none if the selected segment keeps the accent (D328's tabs stay). The soft tone revises D533 (marks, chosen chips and the selected view keep the bright accent): needs your answer.
- **Compose:** `SingleChoiceSegmentedButtonRow` and `SegmentedButton`, stable in 1.4.0 [18].
- **Right to left:** the first segment sits at the right.
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** low; the check mark adds a cue beyond colour.

### A12: One Material filter chip everywhere

- **Today:** two chip looks. The app's own `ChoiceChip` (24 dp corners, 2 dp border, check) is used for gender, trainer, price, kind and weekday picks and the Activity filter (`members/ChoiceChip.kt:30-61`; for example `onboarding/DetailsFormScreen.kt:145`, `members/AddPackageDialog.kt:144`, `activity/ActivityScreen.kt:257`). Settings uses Material's `FilterChip` (`account/SettingsScreen.kt:73`). Both fill the chosen chip with the accent (`members/ChoiceChip.kt:38`; `account/SettingsScreen.kt:87`). `ChoiceChip` is a single-choice pick with `Role.RadioButton` and can show the check and a leading role icon together (`members/ChoiceChip.kt:34,44-54`; D514).
- **Flagship pattern:** Material's filter chip has 8 dp corners and a leading check when selected [18]; Keep shows the new filter chips (2025-07-04) [35].
- **Proposal:** every role: `ChoiceChip` becomes a wrapper over `FilterChip` with at least 48 dp of touch height, so all chips look alike. The chosen chip keeps `c.accent` with `c.onAccent`, or takes the soft tone (A25), the user's choice. Keep radio semantics (`Modifier.semantics { role = Role.RadioButton }` on each chip, `selectableGroup()` on the row), since `FilterChip` is toggleable and a screen reader would otherwise hear checkboxes. `FilterChip` has one `leadingIcon` slot: show the check there when selected and the role icon otherwise, or the role icon only with the selected fill as the cue; decide before building (D514's role icons stay before the role word).
- **Decisions it would revise:** none if the chosen chip keeps the accent. The soft tone revises D533 (marks, chosen chips and the selected view keep the bright accent): needs your answer. D514 (role icons before the role word in the role chips) constrains.
- **Compose:** `FilterChip`, stable in 1.4.0 [18].
- **Right to left:** the check goes to the right of the word; a chip row starts at the right.
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** low; the chips get a little smaller-looking, so keep the touch height.

### A13: Search fields shaped like Android's search bar

- **Today:** the members search and the booking member search are outlined text fields (`appointments/staff/MemberSearch.kt:76-78`; `members/MembersScreen.kt:71`); the appointment search page uses the same field (`appointments/search/AppointmentSearchPage.kt:147-158`).
- **Flagship pattern:** Gmail and Keep use a tall pill-shaped search bar (2025) [5][6][24]; Material's search bar opens full screen on phones [19].
- **Proposal:** staff (members search, booking search) and every role (appointment search): the search field becomes a filled pill, at least 56 dp tall, with the magnifier at the start and a clear X at the end, no outline. Behaviour (D538, D539, D470) does not change.
- **Decisions it would revise:** none.
- **Compose:** `TextField` with a `CircleShape` and filled colours, stable [18]; `SearchBar` and `TopSearchBar` are experimental and not used.
- **Right to left:** the magnifier sits at the right in Hebrew; a typed phone number keeps a left-to-right value.
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** low; a pill reads as search at once.

### A14: Centred windows in Material's dialog look

- **Today:** `OmniDialog` is centred, at most 480 dp wide, with 16 dp corners, a 1 dp border, the raised colour, a title, a close X and full-width 48 dp buttons (`ui/glass/OmniDialog.kt:56-135`).
- **Flagship pattern:** Material's centred dialog has 28 dp corners on `surfaceContainerHigh` with no border [18]; centred dialogs are for confirmations and quick choices [19].
- **Proposal:** every role: keep the centred window, the close X and the full-width 48 dp buttons (D236, D237: large targets, rather than Material's small text buttons). Change the corners to 28 dp, drop the border, use `surfaceContainerHigh` (A25). The blur goes with A01.
- **Decisions it would revise:** none.
- **Compose:** own code on compose-ui `Dialog`, stable, with `MaterialTheme.shapes.extraLarge`.
- **Right to left:** the close X stays at the end (the left in Hebrew).
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** none known; in dark mode the window still stands apart by tone (D424's raised step).

### A15: Keep centred windows rather than bottom sheets

- **Today:** no bottom sheet exists; every pop-up is a centred window (D236; `ui/glass/OmniDialog.kt:56-135`).
- **Flagship pattern:** guidance lists modal bottom sheets as "an alternative to inline menus or simple dialogs on mobile" [19]; Clock moved alarm options from inline controls to a sheet (its type not stated) (2025-08-27) [55]. Centred dialogs are Material too [19].
- **Proposal:** keep. Reasons: D236 is the user's explicit preference; centred dialogs are within Material; `ModalBottomSheet` is experimental in 1.4.0 [18], and 1.5.0 changes its anchors [17]. Revisit only if the user asks.
- **Decisions it would revise:** none.
- **Compose:** nothing to build.
- **Right to left:** not affected.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none.

### A16: Month swipes sideways, as Google Calendar

- **Today:** in the Month view a swipe up or down moves one month (`calendar/PeriodPager.kt:157`, `VerticalPager`); Day and Week move sideways (`calendar/PeriodPager.kt:159`). D422 chose vertical months "the same way its done in outlook ios".
- **Flagship pattern:** Google Calendar moves Day, Week and Month sideways (screen-reader help, "Two-finger swipe left or right", undated, read) [131]; its help does not describe the one-finger swipe in Month. Its month picker under the title also swipes left or right [40]. Outlook for Android: you swipe between months, direction not stated [112]. The Hebrew direction is still unconfirmed.
- **Proposal:** every role, staff calendar and a member's own calendar: the Month view pages sideways like Day and Week, in reading order (in Hebrew the next month comes from the left). Up and down scrolls a month that does not fit the screen (D422's 64 dp rule); otherwise it does nothing.
- **Decisions it would revise:** D422 (one month per vertical swipe): needs your answer. D422's short-screen ruling (the month scrolls first when its 64 dp weeks do not fit) is kept.
- **Compose:** foundation `HorizontalPager`, stable, already used for Day and Week.
- **Right to left:** the pager follows the reading direction (`calendar/PeriodPager.kt:56-57`); check on an emulator.
- **Windows:** none (swipe paging is phone-only, D431).
- **Size:** S.
- **Risk:** people who learned the vertical swipe need to relearn it. One direction for all three views is simpler.

### A17: Keep the calendar pill with search and people (Outlook idea)

- **Today:** a neutral pill with search, people and the view on show grows into a rounded panel (`calendar/CalendarViewPill.kt:123-314`; D536-D539).
- **Flagship pattern:** Outlook for Android uses a plain view icon beside search in the top bar [112], and a user could not find the Month view until an advisor pointed to it (2026-03-26) [113]. Calendar chooses views from its drawer [40]. Pill shapes do appear on Android: Photos' floating pill bar (2026-07) [49], Messages' search pill (beta, 2026-11) [45], the Gmail widget's pill (2026-01, snippet) [27]. Material has no pill switcher.
- **Proposal:** keep the pill, the search in it and the people menu. Reasons: the user chose them on 2026-11-28; a worded, visible pill is easier to find than Outlook's bare icon; the shape is not foreign to Android in 2026. Only follow-on change: the panel takes its colour from the surface role (A25); it has no glass today (opaque surface, 3 dp shadow, 0.5 dp border, `calendar/CalendarViewPill.kt:296-298`).
- **Decisions it would revise:** none.
- **Compose:** own code, as today.
- **Right to left:** the panel anchors at the pill's top-end corner, as built.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none new.

### A18: Keep the big month title and Today (Outlook idea)

- **Today:** a big bold month title on the leading side, a round 48 dp Today button in the soft tone with a calendar mark and today's day number, its word only for a screen reader (`calendar/CalendarTopBar.kt:157-166`), and the pill (`calendar/CalendarTopBar.kt:99-203`; D423, D533, D418, D539).
- **Flagship pattern:** Google Calendar puts the month name right after the Menu icon at the top left and "Jump to today" at the top right [40][42]. Material's large top app bars carry a large title (baseline `LargeTopAppBar`, stable; the flexible large bar, internal in 1.4.0) [18][19].
- **Proposal:** keep. A large title is part of Android's own bar types, and the order (menu, month, then actions at the end) matches Calendar. The round Today button (a calendar mark with today's day number, soft tone, D423, D533) stays. Its word is only for a screen reader; it has no visible word.
- **Decisions it would revise:** none.
- **Compose:** own code, as today.
- **Right to left:** as built.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none new.

### A19: Keep the month grid's thin lines (Outlook idea)

- **Today:** a continuous month grid with thin lines, first-name chips and "+N" (`calendar/MonthGrid.kt:141`; D421, D423, D533).
- **Flagship pattern:** since August 2025 Google Calendar draws each day in its own rounded rectangle; 9to5Google found it "heavier to browse" (2025-08-07) [31], and Android Police noted grey dots where the lines meet and a contrast boost that may help readability (2025-08-08) [32]. Outlook for Android has a month view that swipes between months; its cell content on a phone is not documented [112].
- **Proposal:** keep. The user chose this grid; one review found Google's rounded cells heavier to browse [31], another found the stronger contrast may help readability [32]. Rounded cells would also take width from the first names.
- **Decisions it would revise:** none.
- **Compose:** own code, as today.
- **Right to left:** Sunday at the right, as built.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none new.

### A20: Page motion: a short slide, and Back that follows the finger

- **Today:** pages cross-fade; a predictive back swipe fades the page over 700 ms, chosen over the library's shrink to 70% (`shell/Tabs.kt:704-708`). The user said on 2026-11-11 that the old motion looked like closing the app (D414). The system's own back animations are on for this app (target 36 on Android 16 [57]; `apps/android/app/build.gradle.kts:19`).
- **Flagship pattern:** M3E motion is spatial springs [4]; Material's standard motion scheme is for everyday elements [73]. No source describes the seven apps' page animations. This proposal is Claude's reading of the guidance, not a documented app pattern.
- **Proposal:** every role. Opening a page slides it in a short way from the end edge with a fade, on a spring without bounce (damping ratio 1) that settles in about 300 ms; Back reverses it. During a predictive back swipe the page moves with the finger from whichever edge the swipe started, so it reads as "going back", not as the app closing. With animations off (D211) pages switch at once.
- **Decisions it would revise:** D414 (the user's remark that the motion looked like closing the app): needs your answer, and a check on the emulator before building more than one screen.
- **Compose:** navigation-compose `enterTransition`, `popEnterTransition` and the predictive-pop transitions with `slideIntoContainer(SlideDirection.Start)`, stable; `spring()` stable.
- **Right to left:** open and plain Back use `SlideDirection.Start` and `End` (enter from the end edge: the left in Hebrew). A back swipe starts from either physical edge, which is not tied to the layout direction, so during a predictive back swipe use the `swipeEdge` argument of `predictivePopEnterTransition` and `predictivePopExitTransition` (navigation-compose 2.10.2, `BackEventCompat.EDGE_LEFT` or `EDGE_RIGHT`, physical edges) so the page moves with the finger from either edge.
- **Windows:** none.
- **Size:** M.
- **Risk:** motion can confuse or look buggy (D414's own complaint). Keep it short and test it with the user first.

### A21: Birth date in Material's date picker, not wheels

- **Today:** the birth date can be typed as DD/MM/YYYY, and a calendar button opens three scroll wheels for day, month and year (`ui/BirthDatePicker.kt:100-221`; `ui/BirthDateField.kt:149`; D504). Everyone completing their details sees it, and staff editing a person.
- **Flagship pattern:** guidance: three date-picker types (docked, modal, modal input); do not use the modal calendar picker for distant dates [19][70]. For a birth date that points to typing, which the field already allows. Wheels are an iPhone picker (inventory, section 13).
- **Proposal:** the calendar button opens the app's existing Material date picker window (`ui/DatePickerDialog.kt:51-128`, already used for Sales, D518) in place of the wheels, with years 1900 to this year and no date after today, today counted in Asia/Jerusalem (D504's rules; the picker works in UTC milliseconds), opening on the field's date or 1 January 2000. The typed field stays as the main way. Claude leans to keeping the wheels, because reaching a year decades back takes more taps in Material's picker; the item is here because the wheels are an iPhone pattern.
- **Decisions it would revise:** D504 (three wheels): needs your answer.
- **Compose:** `OmniDatePickerDialog` (`ui/DatePickerDialog.kt`) is `OmniDialog` with material3's `DatePicker` inside, not material3's `DatePickerDialog`. It uses the millis-based `rememberDatePickerState(initialSelectedDateMillis, yearRange, selectableDates)`, stable in 1.4.0; the overloads that take dates as objects (`DatePicker_jvmKt`) are experimental in 1.4.0 and not used, though the file carries an `@OptIn` (`ui/DatePickerDialog.kt:49`) [18]. Min 1900-01-01, max today.
- **Right to left:** the grid and month arrows mirror; he-IL and en-IL month names as in the Sales picker.
- **Windows:** none (Windows keeps its built-in date field, D504).
- **Size:** S.
- **Risk:** high for older members: more steps to reach a distant year. Ask before building.

### A22: Keep the time list and the tour steppers

- **Today:** a standing session's start is picked from a centred list of half-hours (`members/TimeField.kt:61-86`; D278, D169). A tour's time uses earlier, later and now steppers in five-minute steps (`tours/TourFields.kt:47-87`). The booking forms use time chips (`appointments/TimeChips.kt:38-79`).
- **Flagship pattern:** Material's dial and input pickers are experimental in 1.4.0 [18]. The new scroll time picker (2026-11-17) is "best placed inline" and suits scheduling [16]; it is in 1.5.0 [17]. No source says Calendar or Clock ships it [16].
- **Proposal:** keep all three for now. They show only valid times (D169), which a free dial would not. After A27, look again at the scroll time picker for the standing-session time.
- **Decisions it would revise:** none.
- **Compose:** nothing to build now.
- **Right to left:** not affected.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none.

### A23: One app font with Hebrew in three weights

- **Today:** Material's default type scale with no font (`ui/theme/Theme.kt:49`), so the device font draws the text. On AOSP the Hebrew fallback is Noto Sans Hebrew at 400 and 700 only [138] (OEM system fonts may differ; check on a Pixel and a Samsung device), so Hebrew in Material's medium (500) styles (titles, labels, buttons) is drawn at one of those weights (not checked on a device).
- **Flagship pattern:** Google's apps move to Google Sans Flex (Calendar teardown, 2025) [35], which has no Hebrew subset (OFL) [80][82][85]. Google Sans on Google Fonts (OFL; variable weight 400-700 with a Hebrew subset) [80][137][140] covers Hebrew. Which font Google's apps use for Hebrew is not known.
- **Proposal:** every role. Bundle one family that has Hebrew and Latin at 400, 500 and 700 and set it on all 15 type styles. First choice: Google Sans from Google Fonts (SIL OFL 1.1, Hebrew and Latin, variable weight 400-700) [137][140]. Bundle the variable file and declare `Font(R.font.google_sans, weight = FontWeight.W400/W500/W700, variationSettings = FontVariation.Settings(FontVariation.weight(n)))`, which works on minSdk 26 (`apps/android/app/build.gradle.kts:18`). Second choice: Noto Sans Hebrew with the device font for Latin. Bundling an OFL font in an app is normally allowed; confirm the OFL terms before shipping (the Flex repository uses the same licence [84]). Compare on the emulator in Hebrew and English at the large font size.
- **Decisions it would revise:** none. D374 asks that UI/UX design work be done as one bundle, so the user may want this held for it.
- **Compose:** compose-ui `FontFamily(Font(...))` with `FontVariation.Settings`, stable; `Typography` copies each style with the font, because 1.4.0's `Typography` takes styles only [18] (a `fontFamily` parameter in 1.5.0 is unconfirmed [74]).
- **Right to left:** one family for both scripts keeps weights equal in mixed lines.
- **Windows:** none, look only (Windows could match later).
- **Size:** M.
- **Risk:** line heights change, so wrapping bars (D540) and tight rows need a check; the app grows by the font files.

### A24: Haptics on toggles and confirmed writes

- **Today:** the app calls no haptic feedback (no use of `HapticFeedback` in the app's code).
- **Flagship pattern:** Android 16 gives a haptic on notification dismiss [4]. Material 2 (older baseline) advised haptics "thoughtfully" [87]. No current Material haptics page was found.
- **Proposal:** every role. A small helper: `ToggleOn` and `ToggleOff` on every switch (A05); `Confirm` when a write the person confirmed succeeds (booking, move, cancel, a tour saved, a request decided); `Reject` when it fails; `SegmentTick` when the calendar settles on a new period. Nothing else.
- **Decisions it would revise:** none.
- **Compose:** compose-ui `LocalHapticFeedback` with `HapticFeedbackType`; the types need ui 1.8.0 [76], and BOM 2026.09.00 maps compose ui to 1.12.1, so they are available today; the system's haptics setting applies.
- **Right to left:** not affected.
- **Windows:** none.
- **Size:** S.
- **Risk:** a buzz with no clear meaning can startle; keep the list short.

### A25: Theme base: every Material colour role from our tokens

- **Today:** `toColorScheme` sets only primary, background, surface, the on-colours, outline and error (`ui/theme/Tokens.kt:58-72`). Every other role (`surfaceContainer*`, `secondaryContainer`, `inverseSurface`, `primaryContainer`) keeps Material's baseline default, so each Material part is coloured by hand (`shell/SideMenu.kt:74`; `ui/OmniDropdown.kt:130-135`; `ui/DatePickerDialog.kt:74`), and a part that is not, such as the pull-to-refresh indicator (`activity/ActivityScreen.kt:162`), takes Material's defaults. Corner sizes are literal per part; no `Shapes` theme is set (`ui/OmniCard.kt:17`; `ui/AddFab.kt:24`; `ui/glass/OmniDialog.kt:106`).
- **Flagship pattern:** guidance: use colour roles, not hard-coded values; a static brand scheme is fine [78]. Material parts read these roles: the bar on `surfaceContainer`, the indicator and selected segment on `secondaryContainer`, dialogs on `surfaceContainerHigh`, snackbars on `inverseSurface` [18].
- **Proposal:** fill every role from the existing tokens of the acting theme (Gold's, GymBro; light and dark): the `surfaceContainer*` steps from bg, surface and raised; `secondaryContainer` and `primaryContainer` from the soft tone with its text colour; `inverseSurface` from the text colour with the page colour on it; `inversePrimary` from the opposite mode's accent: light themes use the dark tokens' accent (Gold's `#FFC800`, GymBro `#F5F5F5`), dark themes the light tokens' accent; an `inversePrimary` from the same mode's accent would be near-black on near-black under GymBro light (`ui/theme/Tokens.kt:49-50`). Gold's accent is `#FFC800` in both modes (`ui/theme/Tokens.kt:35,42`), so under Gold's dark theme the light inverse surface would carry yellow text, which D143 forbids: there `inversePrimary` takes the inverse text colour. Check the contrast on `inverseSurface` per theme. Use `MaterialTheme.shapes` (the 1.4.0 defaults are 4, 8, 12, 16 and 28 dp) in the app's own parts instead of literals. Parts that still take a default role change with it, such as the pull-to-refresh indicator (`activity/ActivityScreen.kt:162`) and the switches' disabled colours, so check them on screen; A01, A06, A07, A11, A12 and A14 then use the roles, except that the bar's indicator and the drawer's selected row are set explicitly to the accent and its on-colour (D546), because Material's defaults read `secondaryContainer`.
- **Decisions it would revise:** none (D143: yellow never text on white; D370: the operator's theme still sets the colours; D424: the dark steps stay).
- **Compose:** `ColorScheme` roles and `Shapes`, stable in 1.4.0 [18].
- **Right to left:** not affected.
- **Windows:** none.
- **Size:** M.
- **Risk:** low; the parts that take a default role change tone, and the mapping needs a contrast check per theme.

### A26: Keep the operator themes, no dynamic colour

- **Today:** the colours come from the operator's theme (Gold's or GymBro), never from the wallpaper (`ui/theme/Brand.kt:8-17`; `ui/theme/Tokens.kt:53-56`; D370, D452, D459).
- **Flagship pattern:** Calendar "uses much more Dynamic Color than before" (2025-08) [31][32]; Gmail makes "bolder use of system colors" (2025-07-04) [35]. The guidance supports a static brand scheme and advises a static fallback even with dynamic colour [78]. Big apps such as WhatsApp keep their own palette on Android (2024, older baseline) [100].
- **Proposal:** keep. A gym's members should see the gym's look on every phone (D370), and yellow rules (D143) cannot be guaranteed on wallpaper colours.
- **Decisions it would revise:** none while kept. Adopting dynamic colour would revise D370 (and touch D143 and D452): needs your answer.
- **Compose:** nothing to build (`dynamicLightColorScheme` would be stable on API 31+ [18]).
- **Right to left:** not affected.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none.

### A27: Move to material3 1.5.0

- **Today:** Compose BOM 2026.09.00 with material3 1.4.0 (`apps/android/gradle/libs.versions.toml:4`).
- **Flagship pattern:** material3 1.5.0 went stable on 2026-11-18 with the FAB menu, floating toolbar, button groups, split buttons, flexible top bars, the slot search bar, the scroll time picker, segmented list items and expressive theming [17]. It has breaking changes (slider state, bottom sheet anchors, the `SecureTextField` default, top app bar scroll behaviour) [17].
- **Proposal:** move to the first BOM that carries material3 1.5.0, which is 2026.11.01 (ui 1.13.0; from Google Maven), or pin material3 1.5.0, fix what breaks and run the Android gate. No look change in this item. Afterwards A09 and A10 can use `SegmentedListItem`, A11 a connected button group, A04 the shape change on press, and A22 the scroll time picker.
- **Decisions it would revise:** none.
- **Compose:** 1.5.0 stable; the loading indicator, `MaterialShapes` and `AppBarWithSearch` stay experimental there [17].
- **Right to left:** check the changed components on the emulator.
- **Windows:** none.
- **Size:** M.
- **Risk:** regressions that tests may not catch; members see nothing if the gate passes.

### A28: Side menu rows as Material drawer items

- **Today:** the side menu is a `ModalDrawerSheet` (`shell/SideMenu.kt:74`) with a round 48 dp bordered close X at the top (`shell/SideMenu.kt:78-86`: `Surface(onClick = onClose)`, `CircleShape`, a 0.5 dp border, `AppIcons.X`) and the app's own `MenuItem` text rows with no selected state (`shell/SideMenu.kt:97-118`).
- **Flagship pattern:** guidance: a modal drawer's items carry a full-pill indicator on the place on show, and the drawer closes by the scrim, a swipe or Back [19]. Calendar's and Gmail's drawers are reached from Menu and list views or labels [40][136]; the checker's reading that their rows are Material drawer items with no close button comes from the apps' look, not from a cited source. The app already closes its menu by Back, a tap on the dimmed page and a drag (D528 note 3).
- **Proposal:** every role. `MenuItem` becomes `NavigationDrawerItem`: the label, the Phosphor icon (D445) and `selected` = the place on show, filled with the accent or the soft tone per the D533 answer (A06, A11, A12). The WhatsApp logo row is unchanged (D460, D531). The round close X either goes (Back, the scrim and a swipe close the menu, D528 note 3) or stays for D237: needs your answer.
- **Decisions it would revise:** none for the menu's contents (D528 unchanged). The close X: needs your answer (D237 weighs for keeping a visible way out). The selected fill follows the D533 answer.
- **Compose:** `NavigationDrawerItem`, public and stable in 1.4.0 (no `ExperimentalMaterial3Api`) [18].
- **Right to left:** the drawer opens from the right in Hebrew, as built; the icon sits at the right of the label.
- **Windows:** none (phone navigation, D431).
- **Size:** S.
- **Risk:** without the X some people may not see how to close the menu; Back and a tap outside still work.

### A29: Flat buttons and cards, as Material 3

- **Today:** every `OmniButton`, round button and WhatsApp button rests at a 2 dp elevation (`ui/Button.kt:96,110,197,245`: `buttonElevation(defaultElevation = 2.dp, pressedElevation = 1.dp, ...)`), and `OmniCard` and the remembered-account card draw a 2 dp shadow (`ui/OmniCard.kt:19`; `onboarding/RememberedCard.kt:92`). This is D211's "subtle depth: a soft highlight, a light shadow".
- **Flagship pattern:** Material 3's filled and tonal buttons and filled cards rest at 0 dp; tone, not shadow, separates them [18].
- **Proposal:** every role. `ButtonDefaults.buttonElevation(defaultElevation = 0.dp)` (or the Material default) for `OmniButton`, `RoundButton` and `WhatsAppButton`, and `OmniCard` without `shadow(2.dp)`, separated by the surface tone (A25) or a hairline. The FAB keeps its resting shadow (D533, the user's Gmail picture). Group with A04.
- **Decisions it would revise:** D211 (buttons and cards with a light shadow), Android only: needs your answer.
- **Compose:** `ButtonDefaults.buttonElevation`, `Card` or `Surface`, stable [18].
- **Right to left:** not affected.
- **Windows:** none, look only.
- **Size:** S.
- **Risk:** on white pages a flat card needs a visible tone or hairline (see A09 and A10).

### A30: Keep the round pencil and the round ✓/✗

- **Today:** the pencil (`EditButton`, `ui/Button.kt:162`) and the ✓/✗ request buttons are the app's own `RoundButton`, 48 dp and round (`ui/Button.kt:178-188`; D496, D522, D541).
- **Flagship pattern:** Material has the same shape as `FilledIconButton` and `FilledTonalIconButton`, stable in 1.4.0 [18]; round icon-only buttons are within Material.
- **Proposal:** keep. Only the shadow (A29) and the press (A04) change.
- **Decisions it would revise:** none while kept (D496, D522, D541).
- **Compose:** nothing to build.
- **Right to left:** symmetric; not affected.
- **Windows:** none.
- **Size:** S (keep).
- **Risk:** none.

## 8. Suggested groups for building

Each group is one plan-sized piece of work. The order is a suggestion; D556 replaced it with the build order of the slice-2 rows Q3 to Q12 (D555's material3 1.5.0 first, then D546).

| Order | Group | Items | Why together | Needs your answer first |
|---|---|---|---|---|
| 1 | Solid Android surfaces | A25, A01, A06, A07, A14, A28 | One theme base, then every bar, window and the side menu drawn solid from it; the same files (`ui/glass/`, `ui/theme/`, `shell/`) | A01 (D211, D275), A06 and A28 (D533 fill), A07 (D528), A28 (the close X) |
| 2 | Touch and controls | A04, A29, A05, A24, A11, A12 | Small, look-level changes to shared controls; A24's toggle haptics sit on A05's switch | A04 and A29 (D211), A11 and A12 (D533 fill) |
| 3 | Feedback after an action | A03 | One shared `Feedback` path used by every write | A03 (D238) |
| 4 | Add button and long forms | A02, A08 | Both change how staff start and fill a booking or a registration | A02 (D533), A08 (D525, D236, D412) |
| 5 | Lists and search | A09, A10, A13 | One rounded-container component for sections, rows and search | none |
| 6 | Page motion | A20 | Touches the shell's navigation only; needs an emulator check with the user | A20 (D414) |
| 7 | Calendar | A16 (and the keep items A17, A18, A19) | The only build is the month swipe; the keeps are recorded in the same pick | A16 (D422) |
| 8 | Pickers | A21 (and the keep item A22) | Both are picker choices for the same forms | A21 (D504) |
| 9 | Type | A23 | Changes every screen's text metrics; may wait for the D374 bundle | none |
| 10 | Platform | A27, then A26 (keep) | The 1.5.0 move unlocks the Expressive parts named in A04, A09-A11 and A22 | none |
| — | Keeps with no build | A15, A17, A18, A19, A22, A26, A30 | Recorded so the question is closed | none |

## 9. Sources

Dates are the source's own date; "undated" means the page shows none. "Read" means the page was opened; "snippet" means only a search excerpt was seen. Where a web pass recorded a source by outlet and date without its full address, the entry says "URL not kept". The check did not recover those 14 addresses, so a claim that rests on one of them alone counts as unconfirmed.

1. https://blog.google/products/android/material-3-expressive-android-wearos-launch/ (2025-05-13, read)
2. https://9to5google.com/2025/05/14/material-3-expressive-navigation/ (2025-05-14, read)
3. https://9to5google.com/2025/05/18/material-3-expressive-toolbars/ (2025-05-18, read)
4. https://9to5google.com/2025/05/13/android-16-material-3-expressive-redesign/ (2025-05-13, read)
5. https://9to5google.com/2025/11/17/google-material-3-expressive-redesign/ (2025-11-17, read)
6. https://9to5google.com/2025/12/27/recap-material-3-expressive/ (2025-12-27, read)
7. https://9to5google.com/guides/material-3-expressive/ (a dated headline list, read as a list)
8. https://9to5google.com/2025/05/20/android-16-qpr1-beta-1-pixel (2025-05-20, snippet)
9. https://9to5google.com/2025/09/03/android-16-qpr1-pixel (2025-09-03, read)
10. https://m3.material.io/blog/whats-new-at-io26 (2026-05-19, snippet; the page did not render)
11. https://android-developers.googleblog.com/2026/06/Android-17.html (2026-06-16, read)
12. https://techcabal.com/2026/06/16/android-17-features (2026-06-16, snippet)
13. https://9to5google.com/2026/01/25/android-17-blur/ (2026-01-25, read)
14. https://9to5google.com/2026/05/19/android-17-beta-1-blur/ (2026-05-19, read; about Android 17 QPR1 Beta 3, despite the slug)
15. https://gadgets.beebom.com/news/android-17-qpr1-stable-update-rolls-out-to-eligible-googe-pixel-phones (2026-09, snippet)
16. https://9to5google.com/2026/11/17/material-3-expressive-scrolling-time-picker/ (2026-11-17, read)
17. https://developer.android.com/jetpack/androidx/releases/compose-material3 (1.4.0 2025-09-24; 1.4.0-beta01 2025-07-30; 1.5.0 2026-11-18; read in parts through a summarizer)
18. material3 1.4.0 classes, unpacked and checked with javap and a Kotlin-metadata reader, plus androidx `compose/material3/material3/api/1.4.0-beta03.txt` (checked 2026-11-29 and 2026-11-30, read)
19. https://github.com/Glavo/md3-reference-hub (a Markdown copy of m3.material.io, snapshot 2026-05-21, read)
20. https://m3.material.io/blog/compose-material-3-is-stable (2026-11-18, snippet)
21. https://9to5google.com/2025/08/26/gmail-material-3-expressive-redesign/ (2025-08-26, read)
22. https://9to5google.com/2025/09/02/gmail-material-3-expressive-containers/ (2025-09-02, read)
23. https://www.androidauthority.com/gmail-material-3-expressive-settings-redesign-rollout-3734964/ (2026-11-13, read)
24. Android Authority, Gmail teardown (2025-06-30, read; URL not kept)
25. https://9to5google.com/2022/09/07/gmail-bottom-bar-label/ (2022-09-07, read, older baseline)
26. 9to5Google, Gmail compose button shrinks on scroll (2020-06-04, snippet, older baseline; URL not kept)
27. https://9to5google.com/2026/01/14/gmail-widget-material-3-expressive/ (2026-01-14, read; covers only the widget, whose FAB at the top right "is now a pill"); also Ubergizmo on the same widget (2026-01, snippet; URL not kept)
28. SammyGuru, Gmail floating Gemini panel in 2026.10.26 (2026, snippet; URL not kept)
29. https://support.google.com/mail/answer/2819492 (undated, read; swipe actions under "New settings experience")
30. A search summary of Gmail swipe coverage; outlet not identified; candidates https://www.phonearena.com/news/gmail-is-getting-a-visual-makeover-that-might-finally-make-swiping-fun-again_id170981 and https://9to5google.com/2025/06/02/gmail-android-material-3-expressive-update-start/ (2025, snippet, weak; undo after a swipe not confirmed, no longer cited)
31. https://9to5google.com/2025/08/07/google-calendar-material-3-expressive-redesign/ (2025-08-07, read)
32. https://www.androidpolice.com/google-calendar-redesign-enable/ (2025-08-08, read)
33. Android Police, Google Calendar teardown (2025-05-16, read; URL not kept)
34. Android Police, Calendar month tap opens Day (2025-03-17, read, older baseline; URL not kept); a candidate: https://www.androidheadlines.com/2025/03/google-calendar-change.html (2025-03, snippet)
35. https://www.androidpolice.com/google-apps-with-material-3-expressive/ (2025-07-04, read)
36. https://www.androidpolice.com/android-16-material-3-settings-redesign/ (2025-07-04, read)
37. https://9to5google.com/2024/03/12/google-calendar-event-task/ (2024-03-12, read, older baseline)
38. https://9to5google.com/2025/05/04/google-calendar-event-creation-event-update/ (2025-05-04, read in a search excerpt, older baseline)
39. 9to5Google, Calendar Tasks icon (2024-11-24, read, older baseline; URL not kept)
40. https://support.google.com/calendar/answer/6110849?hl=en&co=GENIE.Platform%3DAndroid (undated, read; its swipe sentence is about the month picker under the title)
41. https://support.google.com/calendar/answer/72143 (undated, read)
42. https://support.google.com/calendar/answer/37176 (undated, read)
43. Google Workspace Updates blog, Calendar views (2015-02, snippet, older baseline; URL not kept)
44. https://9to5google.com/2025/08/19/google-messages-material-3-expressive-redesign/ (2025-08-19, snippet)
45. https://9to5google.com/2026/11/07/google-messages-pinned-chats-redesign/ (2026-11-07, read)
46. Android Authority, Contacts M3E v4.61.27 (2025-08-05, read; URL not kept)
47. https://9to5google.com/2025/08/14/google-contacts-material-3-expressive/ (2025-08-14, read)
48. https://www.androidauthority.com/google-contacts-new-contact-redesign-3482007/ (2024, snippet, older baseline)
49. https://9to5google.com/2026/07/17/google-photos-floating-bottom-bar-android/ (2026-07-08, updated 2026-07-17, read)
50. https://9to5google.com/2026/09/26/material-3-liquid-glass/ (2026-09-26, read)
51. https://9to5google.com/2026/06/04/google-keep-large-fab/ (2026-06-04, read)
52. Android Authority, Keep floating note toolbar, an internal test (2026-09-09, snippet); candidate URL https://www.androidauthority.com/google-keep-new-toolbar-ui-test-3709067/
53. https://www.androidpolice.com/google-keep-on-android-now-fully-supports-the-material-3-expressive-look/ (2025-08-21, read)
54. 9to5Google, Clock 8.1 (2025-08-22, snippet; URL not kept)
55. https://9to5google.com/2025/08/27/google-clock-material-3-expressive-redesign/ (2025-08-27, read)
56. https://9to5google.com/2026/01/19/google-phone-m3-expressive-bottom-bar/ (2026-01-19, snippet)
57. https://developer.android.com/about/versions/16/behavior-changes-16 (undated, read)
58. https://developer.android.com/guide/navigation/custom-back/predictive-back-gesture (undated, read)
59. https://developer.android.com/develop/ui/views/layout/edge-to-edge (undated, read)
60. https://developer.android.com/design/ui/mobile/guides/foundations/system-bars (undated, read 2026-11-29)
61. https://developer.android.com/develop/ui/compose/system/system-bars (undated, read 2026-11-29)
62. https://developer.android.com/develop/ui/compose/components/button.md.txt (undated, describes 1.5.0, read)
63. https://developer.android.com/develop/ui/compose/components/icon-button.md.txt (undated, read)
64. https://developer.android.com/develop/ui/compose/components/button-group.md.txt (undated, read)
65. https://developer.android.com/develop/ui/compose/components/split-button.md.txt (undated, read)
66. https://developer.android.com/develop/ui/compose/components/menu.md.txt (undated, read)
67. https://developer.android.com/develop/ui/compose/components/loading-indicator.md.txt (undated, read)
68. https://developer.android.com/develop/ui/compose/components/switch.md.txt (undated, read)
69. https://developer.android.com/develop/ui/compose/components/snackbar.md.txt (undated, read)
70. https://developer.android.com/develop/ui/compose/components/datepickers.md.txt (undated, read)
71. https://developer.android.com/develop/ui/compose/components/time-pickers.md.txt (undated, read)
72. https://developer.android.com/reference/kotlin/androidx/compose/material3/SegmentedListItem.composable ("Added in 1.5.0", read)
73. https://developer.android.com/reference/kotlin/androidx/compose/material3/MotionScheme ("Added in 1.5.0", read)
74. https://developer.android.com/reference/kotlin/androidx/compose/material3/Typography (emphasised styles "Added in 1.5.0", read)
75. https://developer.android.com/reference/kotlin/androidx/compose/material3/ButtonDefaults (shapes "Added in 1.5.0", read)
76. https://developer.android.com/reference/kotlin/androidx/compose/ui/hapticfeedback/HapticFeedbackType (types added in ui 1.8.0 and 1.9.0, read)
77. developer.android.com references for `ShortNavigationBar`, `WideNavigationRail`, `MediumFlexibleTopAppBar`, `MaterialExpressiveTheme`, `FloatingActionButtonMenu`, `AppBarWithSearch` (read)
78. https://developer.android.com/design/ui/mobile/guides/styles/color (undated, read)
79. https://kotlinlang.org/docs/multiplatform/compose-rtl.html (2026-02-20, read)
80. https://fonts.googleapis.com/css2?family=Google+Sans+Flex, and the same for Google Sans (served `/* hebrew */` at 400, 500 and 700 from one variable file), Roboto Flex and Noto Sans Hebrew (fetched 2026-11-29 and 2026-11-30, read)
81. https://design.google/library/google-sans-flex-font (2025, read)
82. https://9to5google.com/2025/11/18/google-sans-flex-font-available/ (2025-11-18, read)
83. https://android.googlesource.com/platform/frameworks/base/+/refs/heads/main/data/fonts/fonts.xml (fetched 2026-11-29, read; its header says it is "DEPRECATED" and no longer the source of installed fonts)
84. https://github.com/googlefonts/googlesans-flex (undated, read)
85. https://fontsource.org/fonts/google-sans-flex/about (v26, 2026-09-24, read)
86. https://m2.material.io/design/color/dark-theme (Material 2, snippet, older baseline)
87. https://m2.material.io/design/platform-guidance/android-haptics.html (Material 2, snippet, older baseline)
88. Compose reference through Context7 (composables.com material3 reference; `FabPosition.End`, `WindowInsetsSides.End`: "If LayoutDirection.Rtl, End is the left side") (current reference, read)
89. https://www.apple.com/newsroom/2025/06/apple-introduces-a-delightful-and-elegant-new-software-design/ (2025-06-09, read)
90. https://techcrunch.com/2025/09/15/apples-ios-26-with-the-new-liquid-glass-design-is-now-available-to-everyone/ (2025-09-15, snippet)
91. https://9to5google.com/2026/02/07/telegram-for-android-redesign-goes-all-in-on-liquid-glass-rolling-out-now/ (2026-02-07, read)
92. https://telegram.org/blog/crafting-android-design-and-more (2026-02-09, read)
93. https://www.androidheadlines.com/2026/02/telegram-for-android-embraces-liquid-glass-design-but-receives-mixed-reactions.html (2026-02-09, read)
94. https://bugs.telegram.org/c/59054 (2026-02, snippet)
95. https://wabetainfo.com/whatsapp-tests-a-redesigned-bottom-navigation-bar-on-android/ (2026-09-25, read)
96. https://wabetainfo.com/whatsapp-is-testing-a-dynamic-bottom-navigation-bar-on-android/ (2026-10-21, read)
97. https://wabetainfo.com/whatsapp-is-testing-a-new-settings-design-on-android/ (2026-10-27, read)
98. https://wabetainfo.com/whatsapp-is-widely-rolling-out-the-full-liquid-glass-experience/ (2026-09-10, read)
99. https://9to5mac.com/2026/05/15/whatsapp-finally-starts-rolling-out-liquid-glass-more-broadly-on-ios/ (2026-05-15, read)
100. https://www.meta.com/design-at-meta/blog/whatsapp-user-interface-update/ (2024-05-09, read, older baseline)
101. https://9to5google.com/2024/03/29/whatsapp-improved-bottom-navbar/ (2024-03-29, read, older baseline)
102. https://wabetainfo.com/whatsapp-is-rolling-out-a-meta-ai-tab-as-a-central-hub-on-android/ and https://wabetainfo.com/whatsapp-beta-for-android-2-25-5-22-whats-new/ (2024-12 to 2026, dates in the snippets inconsistent, snippet)
103. https://www.phonearena.com/news/whatsapp-design-tweaks-on-android-look-more-like-ios_id148314 (2023, snippet, older baseline)
104. https://slack.com/blog/news/redesigning-slack-ios26 (2025-11-18, read)
105. https://its.umich.edu/communication/collaboration/slack/update/u-m-slack-january-2026-new-feature-summary (2026-01, snippet)
106. https://slack.com/blog/simpler-more-organized-slack-mobile-app (before 2025, snippet, older baseline)
107. https://liquidglassdesign.com/blog/spotify-liquid-glass (2026-11-15, read; secondary)
108. https://www.androidcentral.com/apps-software/spotify/spotify-looks-brand-new-on-tablets-with-a-design-rework-that-makes-total-sense and https://www.ubergizmo.com/2026/01/spotify-android-tablet-ui/ (2026-01 and 2026-04, snippet)
109. https://www.androidauthority.com/spotify-wear-os-app-redesign-rollout-3649744/ (2026-03-17, read)
110. https://r2.community.samsung.com/t5/Galaxy-S/Instagram-New-Update/m-p/23089105 (date unclear), https://www.threads.com/@sarah.roizman/post/DSYb31GiO4- (2025-12), https://www.threads.com/@theiosguy101/post/DZSHmBZCq7k and https://github.com/maciasdav/igglass (2026-06) (all snippet)
111. https://about.fb.com/news/2025/09/in-india-instagram-debuts-a-reels-first-experience-for-its-mobile-app/ and https://techcrunch.com/2025/09/29/instagram-is-testing-a-reels-first-ui-in-india-and-south-korea (2025-09, snippet)
112. https://support.microsoft.com/en-us/outlook/how-do-i-switch-to-month-view (undated, read)
113. https://learn.microsoft.com/en-us/answers/questions/5837974/new-google-pixel-10-pro-xl-has-an-outlook-365-app (2026-03-26, read)
114. https://learn.microsoft.com/en-us/answers/a/12572402 (2026-01-24 to 2026-02-24, read)
115. https://learn.microsoft.com/officeupdates/release-notes-outlook-mobile (updated 2026-11-24, read)
116. https://mc.merill.net/message/RM568789 (2026-08-06, read)
117. https://techcommunity.microsoft.com/blog/outlook/navigating-outlook-for-android-and-ios/3651696 (2022-10-13, read, older baseline)
118. https://support.microsoft.com/en-us/outlook/outlook-for-ios-and-android-quick-start (undated, content looks outdated, read)
119. https://learn.microsoft.com/en-us/answers/questions/4715232/set-month-view-as-the-default-in-outlook-calendar (2025, snippet)
120. https://office-watch.com/2026/outlook-copilot-search-canceled/ (2026, snippet)
121. https://learn.microsoft.com/en-us/answers/questions/4693212/week-view-outlook-android-app (date unclear, snippet)
122. https://learn.microsoft.com/en-us/answers/questions/5817237/how-to-show-detailed-events-on-a-monthly-calendar (2026-03-11, Windows Outlook, read)
123. https://winfuture.de/news,134046.html (2023-01-15, read, older baseline)
124. https://m365admin.handsontek.net/microsoft-outlook-chat-with-copilot-in-outlook-mobile/ and https://d365hub.com/Posts/Details/ffe027b9-9f0d-48e3-bda0-581e8d6d765a/outlook-mobile-copilot-chat-overlay-coming-to-ios-and-android (2024 and 2025, snippet)
125. https://mc.merill.net/message/MC1467357 (2026, updated 2026-11-03, snippet)
126. https://github.com/bennybar/LuliReddit/issues/297 (date unclear, snippet)
127. Android Headlines, Contacts settings not updated (2025-08, snippet; URL not kept)
128. 9to5Google, Fitbit removes its floating toolbar (2026-03-12, snippet; URL not kept)
129. 9to5Google and Beebom, Clock timer presets in 9.1 (2026-09-03, snippet; URL not kept)
130. 9to5Google, Calendar and the Material time picker (2021-08-09, snippet, older baseline; URL not kept)
131. https://support.google.com/calendar/answer/6101541?hl=en&co=GENIE.Platform%3DAndroid (undated, ©2026, read; TalkBack gestures: Day, Week and Month "Two-finger swipe left or right")
132. https://www.androidpolice.com/google-rolling-out-android-16-material-3-expressive-to-gmail/ (2025-06-02, read)
133. https://www.androidauthority.com/gmail-material-3-expressive-better-look-3563125/ (2025-06-02, read)
134. https://9to5google.com/2026/11/27/new-google-messages-features/ (2026-11-27, snippet)
135. https://9to5google.com/2026/05/07/gmail-ai-inbox-android-ios/ (2026-05-07, read)
136. https://support.google.com/mail/answer/118708?hl=en&co=GENIE.Platform%3DAndroid (undated, ©2026, read)
137. https://raw.githubusercontent.com/google/fonts/main/ofl/googlesans/METADATA.pb and .../ofl/googlesansflex/METADATA.pb (fetched 2026-11-30, read; Google Sans: OFL, Hebrew subset, weight axis 400-700; Flex: OFL, no Hebrew)
138. https://android.googlesource.com/platform/external/noto-fonts/+/refs/heads/main/notosanshebrew/font_config.json (fetched 2026-11-30, read; und-Hebr, NotoSansHebrew-Regular 400 and NotoSansHebrew-Bold 700)
139. https://9to5google.com/2025/07/24/google-keep-material-3-expressive/ (2025-07-24, snippet)
140. https://fontsource.org/fonts/google-sans/about (read 2026-11-30; OFL-1.1, Hebrew, variable wght 400-700, opsz, GRAD)

Not every source above is cited in the text. These were used by the three web passes as background and are kept for the checker: [7]-[8], [12], [20], [28], [41], [63], [65], [82], [89]-[90], [103], [105], [109], [111], [115]-[116], [119]-[120], [122]-[129]. No longer cited after the check: [30] (undo after a swipe not confirmed) and [94] (a bug-tracker snippet).
