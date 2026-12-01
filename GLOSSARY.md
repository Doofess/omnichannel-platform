# Gym appointments pilot

The language of the pilot: individual appointments, tours and notifications for the members and staff of one Israeli gym branch, which later grows to several branches and organizations. Each entry gives the canonical English term, the Hebrew word the app shows, the words to avoid and the decision rows (D-rows) that define it.

## Language

### People and roles

**Member** (מתאמן):
A person with a member record at a branch. Anyone the gym has pre-registered by phone is a member, active or inactive.
_Avoid_: Client, subscriber, customer (see Customer)
_Defined in_: D090, D098, D473

**Trainee**:
A member assigned to a trainer, said only relative to that trainer.
_Avoid_: Using it as a general word for a member
_Defined in_: D101, D102, D133

**Customer**:
The organization-wide identity record behind a member, distinct from authentication and staff identity.
_Avoid_: Client, member
_Defined in_: D090, D408

**Client number** (מספר לקוח):
The gym's own member number, typed in by staff, unique within the organization and never shown to members. It keeps the name "client" because the user chose it.
_Avoid_: Member number
_Defined in_: D286, D305

**Staff member** (איש צוות):
A person with a staff role at a branch: trainer, consultant, receptionist or a manager role. One person may hold several roles.
_Avoid_: Employee, team member
_Defined in_: D090, D137, D306

**Provider** (נותן שירות):
A trainer or consultant, the staff who give appointments. It is not a role and never means all staff.
_Avoid_: Staff (for a provider), איש צוות (for a provider)
_Defined in_: D090, D106

**Trainer** (מאמן):
A provider who gives trainer sessions to the members assigned to them, and may book, move and cancel those sessions.
_Defined in_: D090, D101, D102, D103, D104, D124, D136

**Consultant** (יועץ):
A provider who gives consultant meetings and may also book trainer sessions for any trainee.
_Defined in_: D090, D100, D122, D245

**Receptionist** (צוות קבלה):
A staff role that books consultant meetings and gives tours, and approves desk sign-in.
_Defined in_: D090, D100, D382, D378

**Branch manager** (מנהל סניף):
The single manager role that holds the full manager powers in its branch.
_Avoid_: Manager (when only this role is meant)
_Defined in_: D090, D288

**Vice manager** (סגן מנהל):
A branch role that holds the full manager powers in its branch except editing the price list.
_Defined in_: D288, D304, D294

**Fitness manager** (מנהל מקצועי):
A branch role that manages trainers and consultants, with a narrower set of manager powers. The Hebrew is the usual title in Israeli gyms.
_Defined in_: D288, D304

**Area manager** (מנהל אזור):
A role above the branch that works for several assigned branches, one at a time.
_Defined in_: D289, D397, D408

**CEO** (מנכ״ל):
The top role, covering every branch of the organization. The code name stays `chain_admin`.
_Avoid_: Chain admin, HQ
_Defined in_: D289, D397

**Manager roles**:
The family of branch manager, vice manager, fitness manager, area manager and CEO. Where a power covers only some of them, the entry for that power says which.
_Avoid_: Manager (alone, when the family is meant)
_Defined in_: D288, D289, D304

**Acting role** (תפקיד פעיל):
The one role a multi-role person is using now; what they see and may do follows it, never a union of roles.
_Avoid_: Active role
_Defined in_: D137, D380, D407

**Acting branch** (סניף):
The single branch an area manager or higher is currently working in; they see and edit only that branch's data.
_Defined in_: D408, D509

### Organization and branch

**Organization**:
One business running one or more branches. It is never shown to users.
_Avoid_: Company, chain, tenant
_Defined in_: D289, D370, D408

**Branch** (סניף):
One physical gym location of an organization. Branches are isolated from each other. The pilot branch is Landmark TLV.
_Defined in_: D408

**Theme**:
An organization's look (accent colours and logo), set only by the operator. The default GymBro theme shows until an account is linked to a branch.
_Avoid_: Company theme
_Defined in_: D370, D371, D375, D459

**Branch page** (דף הסניף):
The page that shows a branch's information to its members and staff.
_Avoid_: Branch information
_Defined in_: D208, D413, D540

### Appointments and what they spend

**Appointment** (תור):
A booked time between a provider and a member. A tour is not an appointment.
_Avoid_: Booking, meeting, session (for the general word)
_Defined in_: D099, D100, D101, D102, D103

**Appointment type** (סוג התור):
An editable catalog entry a manager maintains: its names, colour, default duration and whether it is on. English copy may say "type" to users.
_Avoid_: Session type
_Defined in_: D099

**Appointment kind**:
One of the fixed sets in code (trainer session, consultant meeting, couples session) that decides which package pays for an appointment.
_Defined in_: D099, D205, D240, D242

**Trainer session** (אימון):
An appointment of the trainer kind; it uses one session credit from a personal package.
_Avoid_: Workout, personal workout
_Defined in_: D101, D102, D103

**Consultant meeting** (פגישת ייעוץ):
An appointment with a consultant; it uses one counselling session credit. Fitness counselling is the same thing under another name.
_Avoid_: Counselling session, fitness counselling session
_Defined in_: D100, D122, D240, D242, D245

**Couples session** (אימון זוגי):
An appointment for two linked members, paid only from a couples package, never from personal sessions.
_Defined in_: D205, D300, D316, D410

**Couple link** (קישור זוג):
The direct link staff make between two members so they can book couples sessions. The link alone gives no couples credits.
_Avoid_: Partner link
_Defined in_: D315, D321, D323, D410

**Standing appointment** (תור קבוע):
A weekly recurring trainer session, created ahead of time. English copy says "standing time".
_Avoid_: Series
_Defined in_: D188, D189, D190, D191, D219

**Standing time**:
A weekly recurring time of a standing appointment.
_Avoid_: Slot
_Defined in_: D188, D219

**Package** (חבילה):
A purchased count of session credits of one package kind, with an optional expiry.
_Defined in_: D101, D115, D132, D148, D240, D294

**Package kind** (סוג החבילה):
One of the fixed sets in code (personal, couples, counselling) that says which appointments a package pays for. English copy may say "package type" to users.
_Defined in_: D240, D294

**Session credit** (אימון):
The countable unit a package holds; one trainer session uses one. Counselling and couples packages hold their own session credits.
_Avoid_: Workout, credit (alone), balance
_Defined in_: D101, D115, D142, D303, D520

**Free session** (אימון מתנה):
A one-session grant to a member at no charge, given with a manager's approval.
_Defined in_: D293, D303, D308, D309, D520

**Session credit return** (החזרת אימון):
A request to give back the session credit of a cancelled appointment that would otherwise be spent.
_Avoid_: No-charge cancellation
_Defined in_: D291, D292, D301, D311, D312, D313, D314

**Request** (בקשה):
An approval request to a manager: a free session or a session credit return.
_Defined in_: D291, D292, D301

**Package expiry** (תוקף):
The inclusive last date, in Asia/Jerusalem, on which a package can fund a new booking; sessions already booked keep their credit. It is not the member's membership expiry.
_Defined in_: D115, D128, D135, D222

**Move** (הוזז):
Change the time of an appointment.
_Avoid_: Reschedule
_Defined in_: D105, D122, D141

**Hand off** (הועבר ל…):
Give an appointment to another trainer, with confirmation; both trainers are notified. The Hebrew names the new trainer.
_Avoid_: Handover
_Defined in_: D136, D279

**Reassign** (החלפת מאמן):
Change a member's assigned trainer. Sessions already booked with the old trainer stay until changed.
_Avoid_: Change trainer
_Defined in_: D124, D133, D245

**Cancel**:
Remove an appointment.
_Avoid_: Delete
_Defined in_: D105, D141

### Tours

**Tour** (סיור):
A 10-minute visit a receptionist gives a guest, recorded by name and phone only. It has its own rules and is offered by the booking form beside the appointment types, but it is not an appointment.
_Defined in_: D382, D396, D397, D398, D399, D400, D401, D402, D403, D404, D450

**Tour giver** (הסיור עם):
The receptionist who gives a tour.
_Defined in_: D397, D407

**Guest**:
A tour visitor with no account, notices, membership or package; the name and phone are erased 90 days after the tour.
_Defined in_: D382, D398

### Availability and hours

**Availability week**:
One week, Sunday to Saturday, in which a provider sets the times members may book.
_Avoid_: Period
_Defined in_: D106, D113, D183, D186

**Default availability**:
A provider's repeating week, which starts from branch hours.
_Defined in_: D139

**Draft** (טיוטה) and **published**:
The two states of an availability week. Staff may book draft time; members book only published time.
_Defined in_: D112, D129, D102

**Lock**:
The Friday 12:00 Asia/Jerusalem moment, nine days ahead for consultants, when an availability week stops being editable and publishes.
_Defined in_: D125, D183

**Free window** (פנוי):
Open, bookable time in a provider's published availability.
_Avoid_: Slot, window
_Defined in_: D106, D274

**Offered start**:
A start time a member can pick inside a free window.
_Avoid_: Slot
_Defined in_: D274

**Booking notice**:
The minimum time before a session, 6 to 36 hours, that a trainer sets for members' self-booking; only that trainer can change it.
_Avoid_: Notice (alone), minimum notice
_Defined in_: D114

**Branch hours** (שעות פעילות):
The hours in which a branch is open, regular by weekday with per-date overrides. No role books, moves or hands off outside the effective hours.
_Avoid_: Opening hours (for the concept)
_Defined in_: D150, D153, D154

**Special date** (שעות מיוחדות):
A date whose hours replace the regular ones, or that closes the branch (סגור). A holiday label alone closes nothing.
_Avoid_: Holiday hours
_Defined in_: D151, D212

### Membership and admission

**Membership status** (פעיל / לא פעיל):
Whether a member can be booked new appointments: active or inactive. A manager sets it by hand, with an optional inclusive expiry date. Inactive members keep their appointments, history and notices.
_Avoid_: Activity (that word names a tab)
_Defined in_: D098, D206, D213, D220, D221, D223

**Admission**:
Staff pre-registering a phone number so its owner can have an account. An unlisted number is not admitted and is sent to reception.
_Avoid_: Sign-up
_Defined in_: D092, D093, D094, D095, D346, D500

**Phone registration** (רישום מתאמן):
Staff entering a new member's phone and details; the member starts inactive.
_Avoid_: Pre-registration
_Defined in_: D094, D220, D466

**Desk approval** (אימות בקבלה):
The in-person ID check by a receptionist or manager that signs in someone who cannot receive a WhatsApp code, using a short reference code (מזהה הבקשה).
_Avoid_: Desk verification
_Defined in_: D201, D203, D378, D383, D388

**WhatsApp code** (קוד אימות בוואטסאפ):
The six-digit code sent by WhatsApp that, with the phone number, signs a person in.
_Defined in_: D200, D376

**PIN** (קוד אישי):
The 4-digit code a person uses per Windows PC after one WhatsApp code on that PC.
_Defined in_: D379, D391

**Profile card**:
A trainer's or consultant's own card.
_Avoid_: Client card
_Defined in_: D207

**Member card**:
A member's card as members and staff see it.
_Avoid_: Client card
_Defined in_: D471

### Notifications

**Notification** (התראה):
A message sent to a person by push and shown in the Activity tab.
_Avoid_: Notice
_Defined in_: D108, D109, D110, D111, D172, D173, D174

**Activity** (פעילות):
The tab that lists notifications and requests in one list.
_Avoid_: Inbox
_Defined in_: D110, D529

**Appointment reminder** (תזכורת):
The automatic reminder to a member 24 hours and 2 hours before an appointment. Reminders due between 22:00 and 07:00 are held until 07:00.
_Defined in_: D108, D109, D127, D174

**WhatsApp reminder** (תזכורת בוואטסאפ):
The trainer's manual per-appointment reminder, opened in WhatsApp with a prepared text. Opening WhatsApp is not delivery.
_Avoid_: Reminder (alone)
_Defined in_: D116, D399, D476

**Lock reminder**:
The reminder to a provider, on Wednesday at 18:00, before an availability week locks.
_Defined in_: D126

### Colour

**Calendar colour**:
A person's own colour for an appointment type or a trainee in their calendar. It is separate from the theme.
_Defined in_: D210, D246, D469
