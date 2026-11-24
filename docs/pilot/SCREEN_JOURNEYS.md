# Pilot screen journeys — Hebrew phone and Electron desktop

Status: **planning proposal for review**. Prepared 2026-10-19 for the Gold's Gym Landmark TLV pilot. Nothing here is built. The screens, copy and tokens below are proposals that put decisions D090–D146 into concrete screens. They are not approved designs. Audit stage 24 in [END_TO_END_AUDIT.md](END_TO_END_AUDIT.md) asks for annotated all-state wireframes, and this document plus the clickable mockup answer that stage.

- Clickable mockup: [mockups/screen-journeys.html](mockups/screen-journeys.html). It is one self-contained file with synthetic data only. Open it in a browser and switch role, device and theme.
- Rules authority: [DECISIONS.md](../DECISIONS.md). If this document and a decision disagree, the decision wins and this document is fixed.
- Data and API authority: [DATA_MODEL_AND_API.md](DATA_MODEL_AND_API.md). Error codes named here (for example `MEMBER_SELF_BOOKING_OVERLAP`) come from its error catalogue.

Annotations are in English. All on-screen copy is Hebrew and is a draft for a native-speaker review. Copy is gendered by the user's profile (D149). The user picks פנייה בלשון זכר / נקבה at sign-up; "prefer not to say" falls back to slash forms such as פנה/י (D152). Strings in this document use slash forms to stand for both variants.

## 1. Clients and devices

| Client | Who | Notes |
|---|---|---|
| iOS / Android app (native: Android now, iOS later; D296) | Everyone: member, trainer, consultant, receptionist, manager | Every feature is available on the phone (D145). One app, and the role decides the tabs. |
| Windows desktop app (Electron) | Staff in any role (D145) | Pilot-only app in its own monorepo folder. It shares the booking domain, API client and Hebrew strings with the phone app. Members cannot sign in to it: after admission a member account sees "האפליקציה הזו מיועדת לצוות בלבד" and a link to the store apps. |
| Public web app | — | None in the pilot (D146). |

A person with several staff roles (D137) sees the union of their tabs. The header shows a role chip only when a screen behaves differently by role, for example the calendar filter.

## 2. Visual direction (D143, D144) — token proposal

Mostly white with black and yellow accents. Dark mode swaps white for a dark charcoal grey, not black (D424), and yellow stays the accent. The theme follows the device by default. Account offers a בהיר / כהה / לפי המכשיר switch (light / dark / match device).

| Token | Light | Dark | Use |
|---|---|---|---|
| `--bg` | `#FFFFFF` | `#1F1F1F` | Page background |
| `--surface` | `#F5F5F3` | `#2A2A2A` | Cards, sheets, calendar cells |
| `--text` | `#111111` | `#F5F5F5` | Body and headings |
| `--muted` | `#595959` | `#A6A6A6` | Secondary text (≥ 4.5:1 on `--bg` and `--surface`) |
| `--border` | `#E3E3E0` | `#3D3D3D` | Dividers and input borders |
| `--accent` | `#FFC800` | `#FFC800` | Primary button fill, active tab marker, selected slot |
| `--on-accent` | `#111111` | `#111111` | Text and icons on yellow |
| `--danger` | `#B42318` | `#FF7A8A` | Delete, blocked states |
| `--success` | `#067647` | `#47CD89` | Published, confirmed |

Rules:
- Yellow is never text on white. In light mode it appears only as a fill under black text, or as a thick marker. In dark mode yellow text on the dark grey is allowed.
- Appointment types keep their catalog color (D099) as a side stripe and always carry a text label, because color never carries meaning alone.
- Hebrew RTL throughout. Phone numbers (E.164), times, dates and counts sit in LTR isolates (`<bdi>`, `dir="ltr"`). Dates use the branch day: `ראשון 25.10`, `09:00–10:00`.
- Focus rings are 2px `--text` plus a 2px `--accent` offset in both themes. Touch targets are at least 44×44.
- The target is WCAG 2.2 AA. Whether IS 5568 applies remains a counsel question ([LAUNCH_READINESS.md](LAUNCH_READINESS.md)). The final palette and typography go through `frontend-design` and a contrast check before build.

## 3. Navigation

Phone bottom tabs run right to left in RTL, so the first tab is on the right.

| Role | Tabs |
|---|---|
| Member | בית · התורים שלי · התראות · חשבון |
| Trainer | היום · מתאמנים · זמינות · התראות · חשבון |
| Consultant | פגישות · חברים · זמינות · התראות · חשבון |
| Receptionist | יומן · חברים · זמינות יועצים · התראות · חשבון |
| Manager | יומן · חברים · צוות · ניהול · חשבון (notifications under the header bell) |

Desktop (Electron): a right-hand sidebar holds the same destinations. The main area shows a multi-provider calendar, and a member panel opens on the left. Shortcuts: `Ctrl+K` member search, `N` new appointment, `T` today, `←/→` previous/next week (mirrored for RTL), `Esc` closes the panel. Every shortcut also has a visible control.

## 4. States every screen must show

Each screen in §5 lists its specific states. All screens also handle:
- **Loading:** skeletons, never a blank page.
- **Offline or stale:** cached reads with "עודכן לאחרונה 08:42". Changes are disabled with "אין חיבור — לא ניתן לשמור". Nothing is shown as saved until the server confirms.
- **Error and retry:** a plain Hebrew message, a retry button and a support WhatsApp link.
- **Conflict (409 / stale version):** "התור השתנה בינתיים" with the fresh data and an option to try again.
- **Permission lost:** the session ends or the role changes, cached private data is cleared, and the user is returned to the correct home screen.

## 5. Screen inventory

ID prefixes: `S` shared, `M` member, `T` trainer, `C` consultant, `R` receptionist, `G` manager. "Desktop" marks a different Electron layout. Without it, the desktop shows the same content in a wider layout. Audit stages refer to [END_TO_END_AUDIT.md](END_TO_END_AUDIT.md).

### Shared

| ID | Screen (Hebrew title) | Who | Content and actions | Decisions | States | Audit |
|---|---|---|---|---|---|---|
| S-01 | כניסה | Everyone | Gold's Gym logo. Buttons: המשך עם Google, המשך עם Apple, כניסה עם אימייל וסיסמה, and a הרשמה link. No magic link. | D091 | Apple button hidden until the SDK is set up; wrong password; unverified email | 4–6 |
| S-02 | אימות מספר טלפון | Everyone, once | Phone field with country picker (default +972), then a six-digit code: "שלחנו קוד בן 6 ספרות אל ‎+972 52-…". Actions: שליחה חוזרת (after a countdown), שינוי מספר. The screen always says "אם המספר רשום אצלנו, נשלח אליו קוד. לא קיבלת? ניתן לפנות לקבלה בסניף." (D181 as reworded by D456), because an unregistered number gets no code; שליחה חוזרת works once staff have registered the number. No branch WhatsApp button and no branch page, because before sign-in the app may not know the person's branch (D456). A phone that remembers the last account opens on its card: name, branch and number (D455, D456); for staff the branch is followed by "•" and the role they last worked as (D457). | D092, D095, D181, D455, D456, D457 | Wrong code; too many attempts; number already linked to another account; international number | 5 |
| S-03 | החשבון ממתין לאישור | Users whose phone isn't registered | "המספר שלך עדיין לא רשום בסניף. פנה/י לקבלה כדי להשלים את ההרשמה." Button: בדיקה חוזרת; no branch WhatsApp button and no branch page (D456). The account is kept. | D093, D456 | Re-check still pending; re-check admitted, which leads to M-01 or the staff home | 1, 3 |
| S-04 | אימות כניסה לצוות | Staff, every sign-in | SMS code to the staff member's registered phone, or כניסה עם מפתח גישה if a passkey exists. | D096 | Passkey unavailable on the device; code expired | 2, 7 |
| S-05 | התראות | Everyone | In-app inbox, newest first. Each item links to its appointment or screen. Unread items are marked. | D110, D111 | Empty "אין התראות חדשות"; the linked item no longer exists | 19, 22 |
| S-06 | חשבון | Everyone | Name, verified phone (read-only), linked sign-in methods, מראה: בהיר / כהה / לפי המכשיר, שפה: עברית / English, פנייה: זכר / נקבה / לא לציין (D149), התנתקות, מחיקת חשבון (with a confirmation that explains what is deleted and what the branch keeps). Staff also see role chips. With two or more listed branches: a הסניף row with the branch name and החלפת סניף, which opens S-09 (D509). Trainers also see their WhatsApp opt-in (D104) and minimum notice (T-08). | D144, D104 | Deleting with future appointments warns first | 6, 27 |
| S-08 | איך לפנות אליך? | Everyone, once after S-02 | Choice: לשון זכר · לשון נקבה · מעדיף/ה לא לציין (slash forms). Only used to choose the Hebrew wording, never shown to others. Changeable later in S-06. | D149, D152 | — | 5, 24 |
| S-07 | אפליקציה לצוות בלבד | Member on the desktop app | "האפליקציה הזו מיועדת לצוות בלבד. להזמנת אימונים השתמש/י באפליקציה בטלפון." Store links. | D145, D146 | — | 9 |
| S-09 | בחירת סניף | Everyone listed at two or more branches (Windows: staff branches only) | One row per branch. A usable branch: its name and the roles held there, joined by " • ". A branch a manager signed the person out of: the signed-out line and שליחת קוד בוואטסאפ, which proves a new code and enters that branch. A branch whose access is off: greyed, with the access-off line. Phone: tapping a usable row enters it. Windows: the last-used branch is preselected and המשך enters the picked row. Shown after sign-in when two or more branches are usable (phone: after a WhatsApp code or reception sign-in; Windows: after every PIN or code sign-in), when the branch in use ends and another usable one is left, and from החלפת סניף in S-06. | D509, D502, D499, D408 | One usable branch: not shown, the person goes straight in; a code that cannot be sent shows its error; a refused choice shows its error and ניסיון חוזר (Windows); Back after sign-in leaves the app, Back from Settings keeps the branch (phone) | — |

### Member

| ID | Screen | Content and actions | Decisions | States | Audit |
|---|---|---|---|---|---|
| M-01 | בית | Next appointment card (type, trainer, `ראשון 25.10 · 09:00`). Workout balance "נותרו 7 אימונים", with expiry "בתוקף עד 30.11" if set. Primary button קביעת אימון. | D101, D115, D135 | No package: "אין אימונים זמינים — פנה/י לקבלה". Zero left: the button is disabled with an explanation. Expired: "החבילה פגה בתאריך …" and the button is disabled. Inactive: see M-06. | 18 |
| M-02 | קביעת אימון עם {מאמן} | Only the assigned trainer, only in **published** periods. A day strip, then free slots. A slot shows only if it is at least the trainer's minimum notice away. | D102, D114, D129 | Nothing published yet: "המאמן עוד לא פרסם זמינות לשבוע הבא. הזמינות מתפרסמת ביום שישי בשעה 12:00". No slots left. Overlapping a member's other appointment: the slot is **blocked** with "יש לך כבר תור בשעה הזו" (`MEMBER_SELF_BOOKING_OVERLAP`, no override). | 11, 12 |
| M-03 | אישור קביעה | Summary: trainer, date, time, type, "ינוכה אימון אחד (נותרו 6)". Buttons אישור / חזרה. | D101, D132 | Slot taken in the meantime (409), which returns to M-02 with fresh slots; credit hit zero in the meantime | 12, 13 |
| M-04 | התורים שלי | Tabs קרובים / היסטוריה. Cancelled appointments stay, tagged "בוטל". | D107 | Empty; offline cache | 17, 18 |
| M-05 | פרטי תור | Type, provider, time, place. Note: "לשינוי או ביטול יש לפנות למאמן". Button שליחת הודעה למאמן (WhatsApp: the trainer's number if they opted in, else the branch). Consultant meetings show the branch WhatsApp. No move or cancel buttons. | D104 | Cancelled; past | 18, 23 |
| M-06 | Inactive banner (on M-01 and M-04) | "המנוי אינו פעיל. התורים הקיימים נשמרים. לחידוש פנה/י לסניף" plus WhatsApp. Booking is hidden. | D098 | — | 8 |

### Trainer

| ID | Screen | Content and actions | Decisions | States | Audit |
|---|---|---|---|---|---|
| T-01 | היום | Today's sessions as cards. Each card has a תזכורת בוואטסאפ action that opens WhatsApp with a prepared message (opening WhatsApp doesn't mean it was delivered). Switch to the week view. **Desktop:** the trainer's week grid. | D116 | Empty day | 17, 23 |
| T-02 | מתאמנים | My assigned trainees: name, balance, expiry, next session. Search. Members previously assigned show under a separate "תורים קיימים בלבד" header, with only their sessions with me. | D124, D133 | No trainees | 3, 9 |
| T-03 | קביעה למתאמן | Pick trainee, then day, then slot. Draft time for next period is bookable and marked "טיוטה — טרם פורסם". Staff are not bound by the minimum notice. Overlap with the member's other appointment: a warning and "לקבוע בכל זאת" confirmation. Duration editable (D099). Times outside branch hours or on a closed date are never offered, to any role (D153). | D103, D123, D129, D153 | Zero credit: blocked with "אין יתרה — מנהל יכול לאשר חריגה". Expired package: blocked. Inactive member: blocked. Provider double-booking: impossible, because the slot isn't shown. | 11–13 |
| T-04 | הזזת תור | New time on my calendar, **or** העברה למאמן אחר: pick another trainer, then their open **published** slots. Confirmation lists who will be notified (member + both trainers on hand-off). The assigned trainer doesn't change. | D103, D136, D138 | Session already started: locked (D141); moving an inactive or expired-funded session is allowed and keeps its credit | 15 |
| T-05 | מחיקת תור | Confirmation with the record context. Checkbox "להחזיר את האימון למתאמן" **ticked by default**. Member notified. | D105 | Past session: not allowed (D141) | 16 |
| T-06 | הזמינות שלי | Two sections. **ברירת מחדל** (default weekly pattern, which starts as the branch opening hours, Sun–Thu 06:00–23:00, Fri 07:00–17:00, Sat 08:00–13:00 + 17:00–22:00, and is trimmed by the trainer, D139/D150; special dates from G-10 shrink it, D151) and **תקופות** (upcoming weeks, each with a status chip: טיוטה / ננעל ופורסם). Shows the countdown "ננעל ומתפרסם ביום שישי 23.10 בשעה 12:00". Window edges move in 15-minute steps (D187). A manager opening a provider's schedule (D185) gets the same screen with a required reason field (שדה סיבה, 1–500 characters) on save. | D106, D112, D113, D125, D139, D185, D187 | Locked week is read-only; removing time that holds a booking is blocked with "יש תור בשעה הזו"; "ניקית את כל השעות" warning | 10, 11 |
| T-07 | עריכת שבוע | Day columns (one column with a day picker on the phone). Add or remove intervals in 15-minute steps (D187). שמירה saves the draft only. Clear "נשמר כטיוטה" success, never "פורסם". | D106, D129 | Stale version; past lock; booked time (409 with the conflicting times) | 10 |
| T-08 | הגדרת התראה מינימלית | Stepper 6–36 hours: "מתאמנים יוכלו לקבוע עד X שעות מראש". Only the trainer can edit it. | D114 | Out of range | 10 |
| T-09 | שעות קבועות | List the trainer's series; setup for an assigned trainee with weekday + time chips (1–14 slots, :00/:30 starts, duration 15–240 in 15-minute steps). Occurrence list shows booked appointments and skip reasons. Change/stop dialog: לשמור תורים קיימים (default) / לבטל ולהחזיר אימונים. Manager uses the same form in a managed branch with required reason + audit. | D188–D191 | Empty; outside default week; duplicate active series; stale version; skip details; reassigned/stopped. No member, consultant or receptionist access. | 10–13, 16, 19 |

### Consultant

| ID | Screen | Content and actions | Decisions | States | Audit |
|---|---|---|---|---|---|
| C-01 | פגישות | My meetings, by day or week. Can move or cancel own meetings with confirmation (D122). | D100, D122 | Empty | 17 |
| C-02 | כרטיס חבר | Member record (scoped): phone, active flag, packages with balance and expiry, assigned trainer, appointment list. | D101, D115 | Inactive banner | 3, 9 |
| C-03 | הוספת חבילה | מספר אימונים שנרכשו (count), optional תוקף. On the member's **first-ever** package: שיוך מאמן is required. Then the button קביעת אימון ראשון goes to T-03 in consultant mode. | D101, D115, D121 | First package without a trainer: blocked | 10 |
| C-04 | החלפת מאמן | Pick a new trainer. Info: "תורים קיימים עם המאמן הקודם נשארים עד שישונו". Both trainers notified. | D124, D133 | Same trainer chosen | 3 |
| C-05 | הזמינות שלי (weekly-ahead) | Same as T-06 and T-07, with one-week periods set two weeks ahead (D183) and 15-minute steps (D187). | D106, D125, D183, D187 | As T-06 | 10, 11 |

### Receptionist

| ID | Screen | Content and actions | Decisions | States | Audit |
|---|---|---|---|---|---|
| R-01 | יומן | Consultant meetings calendar for all consultants. **Desktop:** consultant columns × time rows. | D100 | — | 17 |
| R-02 | רישום טלפון | Name + phone (country picker, normalized to E.164 and shown as `‎+972 52-123-4567`). Duplicate check. | D094, D095 | Phone already registered: show that member; invalid number | 1, 3 |
| R-03 | קביעת פגישת יועץ | Member, then consultant, then open slot (including draft time, D129). Overlap warning with confirmation. No times outside branch hours or on closed dates (D153). | D100, D123, D129, D153 | Inactive member: blocked | 12 |
| R-04 | הזזה / ביטול פגישה | Move or cancel a consultant meeting with confirmation. Member notified. | D122 | Past: locked | 15, 16 |
| R-05 | זמינות יועצים | Read-only view of consultants' periods and publication state. | D112 | — | 11 |

All staff can also open S-05 and member search (C-02, read-only for receptionists apart from registering phones).

### Manager

The manager can also open every screen above.

| ID | Screen | Content and actions | Decisions | States | Audit |
|---|---|---|---|---|---|
| G-01 | יומן הסניף | All providers. Filters by role, type and provider. **Desktop:** the main working view, a multi-provider week grid with a member panel. Appointments left outside shrunk hours carry a "מחוץ לשעות — לטיפול" flag (D154). | D103, D118, D154 | — | 17 |
| G-02 | צוות והרשאות | Staff list: add staff, give or remove roles (several per person), deactivate. | D137 | Removing the last manager: blocked | 2 |
| G-03 | גישה ופעילות | Per member: admission (revoke), active/inactive toggle with a reason. | D094, D098 | Revoke confirmation | 8 |
| G-04 | שחזור חשבון | In-person recovery: confirm ID was checked, update phone/email, revoke old sessions and passkeys. Audited. | D097 | — | 7 |
| G-05 | סוגי תורים | Type catalog: Hebrew/English name, color, default duration. | D099 | Type in use: can't delete, only deactivate | 10 |
| G-06 | חריגה: קביעה ללא יתרה | From T-03 or C-03 when the balance is zero: "לקבוע בכל זאת (חריגת מנהל)". Cancelling it later adds no workout. | D101, D142 | — | 12 |
| G-07 | הארכת תוקף | Extend a package's expiry date. | D115, D128 | — | 10 |
| G-08 | ביטול תור (מנהל) | Same as T-05 with "להחזיר את האימון" ticked by default. Audited. | D131 | — | 16 |
| G-09 | תיקון תור שעבר | The only path to change a past appointment. A reason is required, and the change is audited. | D141 | — | 15 |
| G-10 | שעות פתיחה | **שעות קבועות** per weekday, allowing more than one window per day (Saturday 08:00–13:00 + 17:00–22:00). **תאריכים מיוחדים**: holiday or other dates with special hours or סגור, for example ערב חג or יום כיפור. Shrinking hours shows the published availability and the booked appointments that fall in the removed time. The appointments stay and are flagged for the provider and managers to move or cancel; nothing is cancelled or refunded automatically (D154). New bookings there are blocked (D153). | D150, D151, D153, D154 | Overlapping windows rejected; a special date inside an already-locked period warns that existing bookings stay | 10, 11 |

Import approval (D140) is not an app screen. The operator gives the manager a validation report (counts, rejected rows, phone collisions) and the manager signs off before go-live.

## 6. Cross-role journeys

Each step names the actor, the device and the screen.

**J1 — New member gets in**
1. Receptionist (desktop) R-02 registers `‎+972 52-123-4567`.
2. Member (phone) S-01 signs up with Google, then S-02 verifies the SMS code and S-08 picks the form of address. The phone matches the record, so the member is admitted and lands on M-01 (no package yet).
3. Variant: the phone wasn't registered, so the member sees S-03 and messages the branch. Reception registers the phone, the member taps בדיקה חוזרת and is admitted.

**J2 — First package and first session**
1. Receptionist R-03 books a consultant meeting.
2. Consultant (phone) C-02 → C-03 enters 10 workouts and an expiry of 31.01, and assigns trainer "דנה". Then קביעת אימון ראשון (T-03 in consultant mode) books Sunday 09:00 in Dana's **draft** week (D129).
3. Member gets a notice in S-05. M-01 shows the session and "נותרו 9 אימונים".
4. After Friday 12:00 publication the member books more sessions on M-02 → M-03. Dana gets a self-booking notice (D111).

**J3 — Weekly availability cycle (trainer)**
1. Wednesday 18:00 reminder (D126). Trainer T-06 sees next week as טיוטה from the default.
2. T-07 removes Tuesday evening. Saved as a draft.
3. Friday 12:00: the week locks and publishes (D112/D125). Trainees get "המאמן פרסם זמינות לשבוע הבא". T-06 shows ננעל ופורסם.

**J4 — Trainer is sick (hand-off)**
1. Trainer T-01, then a session, then T-04 העברה למאמן אחר. Picks "יואב", then his published open slot at the same time.
2. Confirmation names the member and both trainers. The member's assigned trainer stays Dana (D136).

**J5 — Trainer deletes a session**
1. T-01, then a session, then T-05. The return-workout box is ticked, and the trainer confirms. The balance goes back up by 1 and the member is notified.

**J6 — Reassignment**
1. Consultant C-04 changes the member from Dana to Yoav.
2. Dana's T-02 now lists the member under תורים קיימים בלבד. Future sessions with Dana remain until moved (D124/D133).

**J7 — Edge cases**
1. Member tries to book over a consultant meeting on M-02. The slot is blocked (D130).
2. A manager makes the member inactive (G-03). M-06 shows the banner, existing sessions stay, and staff can still move them (D138), but nobody can book new ones (D098).
3. The package reaches its expiry date. A session on that date is still bookable (D135). From the next day booking is blocked until a manager extends it (G-07).
4. Zero balance: the trainer is blocked on T-03, and the manager uses G-06.

**J8 — Standing appointments**
1. Trainer (phone or desktop) T-09 selects a current trainee and adds Monday 19:00 and Thursday 17:00, 60 minutes each, inside the default week. Saving books eligible future occurrences in existing weeks, uses credits and sends ordinary member booking notices.
2. The worker books new weeks as they are created. A week with no credit shows a skip reason in T-09 and sends only the trainer a push/inbox notice. The trainee receives no skip notice; the trainer resolves it manually.
3. Trainer changes a time or stops the series in T-09 and chooses keep (default) or cancel with credit return. Keep preserves bookings; cancel affects only future confirmed sessions still with that trainer. Handed-off sessions remain. A manager doing this supplies a reason; the action is audited.

## 7. Open design points

- Typography (Hebrew and Latin pairing) and the final palette go through `frontend-design` and contrast checks.
- Where the branch map and address appear (FRONTEND_PLAN, still open).
- Hebrew copy needs a native-speaker review, with masculine and feminine variants per D149.
