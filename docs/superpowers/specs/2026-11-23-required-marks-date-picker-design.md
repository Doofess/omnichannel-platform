# Required marks, the birth date picker and the revised first-form rules

Status: decided by the user on November 23, 2026 (D503, D504, D505, D506 in `docs/DECISIONS.md`). This file is the working spec for the plans that build them.

## 1. The red star (D503)

- Every form in the phone app and the Windows app shows a red `*` after the label of each required field.
- "Required" means the form cannot be sent with the field empty. A field that always holds a value (a prefilled date or time, a choice with a default) gets no star. A read-only or locked field gets no star.
- One of two is enough (a member's Hebrew or English name; staff editing a person's names): both fields carry the star and the existing hint `names.hint` stays; once one field holds text, the other field's star is not drawn.
- No visible legend. A screen reader says `common.requiredField` for a starred field: he `שדה חובה`, en `Required field`.
- The existing "לא חובה" texts stay as they are (`details.optional`, `register.moreDetails`, `packages.price`, `requests.note`, `tours.note`).
- No star on a screen whose one field is the whole screen: the sign-in phone number, the WhatsApp code, the Windows PIN screens, the reception request reference. A window whose only field is a written reason gets the star.
- `branchEdit.whatsappPhone` becomes he `מספר וואטסאפ`, en `WhatsApp number`.
- The star is drawn in the theme's danger colour, in both themes and both modes.

### Star map

Fields that get the star. Anything not listed gets none.

| Form | Starred fields | Condition |
|---|---|---|
| First-sign-in details, member | Hebrew name, English name (one of two); gender; birth date | not on a locked field |
| First-sign-in details, staff | Hebrew name, English name (both); gender; birth date; email; the photo, while the staff member has none on any card (D505). The home address is optional (D505, D507): the city is starred while the street or house number holds text, the street while the house number holds text, the country never. | not on a locked field |
| Register a member | phone; client number | |
| Edit a person's names and details | Hebrew name, English name (one of two) | |
| Add a staff member | phone; roles | |
| Change a staff member's roles | roles; reason | |
| Change phone (phone app only) | new phone; reason | the "ID checked" tick gets no star |
| Sign out of all devices (phone app only) | reason | |
| Client number | new number; reason | |
| Activity on or off | reason | |
| Membership expiry; extend expiry | reason | the date is prefilled |
| Assign or reassign a trainer; change the consultant | the person chosen; reason | |
| Link a partner | the member chosen | |
| Unlink a partner | reason | |
| Add a package | price-list entry; first trainer (when the member has none); partner (a couples sale without a linked partner); count (counselling) | as each field is shown |
| Free workout | reason | |
| Approve or reject a request | none | |
| Price list add or change | price; reason | retire: reason only |
| New appointment (staff) | type; staff member; member; time | |
| Move; hand-off | time; reason; new trainer (hand-off) | |
| Cancel an appointment; change the length | reason | |
| Series add, change, stop | each slot's day and time; reason only when the form requires it (a manager, or a cancel without the no-charge permission) | |
| Book or edit a tour | guest name; guest phone; tour giver (roles that choose one) | |
| Cancel a tour | the reason choice | |
| Branch information | address in Hebrew; address in English; WhatsApp number | |
| Map location | latitude; longitude | |
| Staff card editor | reason (a manager editing another person's card) | |
| Certificate add; rename | file; name; reason (a manager) | the file's star is on Windows only: the phone app's file chooser has no label of its own to carry it |
| Card visibility | reason | |

Two errors found on the way are fixed with the star: the phone app shows `common.reasonRequired` under an empty tour guest name (book and edit) and shows `details.required` instead; and the first-sign-in form draws a certificate's name one letter per line, because its remove button takes the row's whole width.

## 2. The birth date picker (D504)

- Phone app only; the Windows app keeps its built-in date field.
- The field stays typeable (digits, drawn `DD/MM/YYYY`). A calendar button at the end of the field opens the picker. Its screen-reader name is `common.chooseDate`: he `בחירת תאריך`, en `Choose a date`.
- The picker is one of the app's centred windows (D236) titled `details.birthDate`, with three scroll wheels: day, month (the month's name in the reader's language), year; then `common.cancel` and `common.choose`.
- Range: 1 January 1900 to today in Asia/Jerusalem. The day wheel follows the month and year (29 February only in a leap year); a day that no longer exists moves to the month's last day. A date after today cannot be chosen.
- It opens on the date in the field, or on 1 January 2000 when the field is empty, incomplete or not a real date.
- Choose writes the date into the field as `DD/MM/YYYY` and clears the field's error; Cancel changes nothing.
- It appears in the three places the field is used: the first-sign-in form, registering a member, editing a person's details. A disabled or locked field has no working button.

## 3. The revised first-form rules (D505), built after sections 1 and 2

- Staff home address: optional at the form and clearable in Settings.
- Staff photo: required for every staff role, only for staff who have not finished the form yet. Once set, it can be replaced and not removed, also by a manager editing that card.
- Staff home address as four fields (D507): country (`מדינה` / `Country`, fixed to `ישראל` / `Israel`, not editable), city (`יישוב` / `City`, picked from a list of Israel's localities), street (`רחוב` / `Street`, typed), house number (`מספר בית` / `House number`). Filling a field requires every field above it, in that order; a city alone is allowed. No apartment field.
- Everything else stays as built (D464 for members; certificates optional).

## 4. The database barrier (D506), a separate change after section 3

A database-level barrier so that only the roles that may see a staff member's email and home address can read those two columns, and a test of a client asking for the staff list.
