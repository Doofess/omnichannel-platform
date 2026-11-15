# apps/android

Native Android app (Kotlin, Jetpack Compose) for the pilot: package `dev.omni.pilot` (debug: `dev.omni.pilot.dev`), minSdk 26, JDK 17.

## Run

1. Start the local stack (Supabase and the API), local only, no cloud resources:
   - Database: from the repo root run `pnpm db:start`, then `pnpm db:reset`. Seed one synthetic organization, branch and `app.branch_pilot_settings` row with the pilot branch id (see `seedBranch()` in `tests/integration/db/support/fixtures.ts`). The API login role needs its local-only password, which the DB test global setup sets.
   - API: in `apps/api` set the variables `src/env.ts` requires: `API_DATABASE_URL` (local Postgres as `app_api_authenticator`), `SUPABASE_URL=http://127.0.0.1:54321`, `REQUEST_DIGEST_KEY` (random, 32 characters or more), `PUSH_TOKEN_KEY` and `VERIFY_CODE_KEY` (each the base64 of 32 random bytes; generate your own and never commit one) and `VERIFY_MODE=dev` (nothing is sent; the fixed code `123456` verifies a number that was sent a code). Keep these in an untracked local env file or `op run`, not in the repository.
   - A phone must be registered before a code is issued (D181): record the synthetic number as a staff phone or in the member phone registry of the pilot branch.
2. Start the emulator `omni_pixel` (Android Studio Device Manager, or `emulator -avd omni_pixel`). Pictures and certificates come as signed Storage links on the API's `SUPABASE_URL` host (`127.0.0.1:54321` locally), so run `adb reverse tcp:54321 tcp:54321`; the debug build allows plain HTTP to `10.0.2.2` and `127.0.0.1` only. To open the location editor's Google map on the emulator, start it with `-gpu swiftshader_indirect`: on this project's Windows laptop (NVIDIA RTX 5060) the default host-GPU renderer killed the emulator as the map started drawing (2026-11-05). The AVD needs `hw.keyboard=yes` in `%USERPROFILE%\.android\avd\omni_pixel.avd\config.ini`: with `hw.keyboard=no` (what a command-line AVD gets) the emulator has no keyboard device, and the Back, Home and Overview buttons of the emulator's own toolbar do nothing, in every app. Change the line with the emulator closed; the next start is a cold boot (2026-11-11). With a keyboard device Android treats the emulator as having a physical keyboard, and its keyboard app (Gboard) then shows a small floating toolbar in place of the on-screen keys: text fields are typed with the PC's keyboard, and a number-password field such as the sign-in code boxes shows nothing at all until Gboard's own switch is on (Gboard settings, Physical keyboard, "Show keyboard"; set on this PC's AVD on 2026-11-12, after which the code boxes open the number pad). The toolbar's bottom button has "Show keyboard" for the on-screen keys in a text field, one time.
3. Gate: `bash scripts/android-gate.sh` (unit tests, lint, debug APK; it writes `local.properties` and reads the publishable key from `supabase status`).
4. Install: from `apps/android` run `./gradlew installDebug`.

## Run on a phone

`bash scripts/android-device.sh` puts the debug app on a connected phone (or a running emulator), against this PC's local stack.
- It sets up the Landmark branch with a synthetic manager, 050-970-0001, through branch-setup.
- It builds and installs "GymBro (dev)" pointed at `127.0.0.1`, then forwards the phone's ports 8790 (the API) and 54321 (Supabase) to the PC with `adb reverse`.
- It then runs the API with `VERIFY_MODE=dev` until Ctrl+C.

The API port is not the emulator's usual 8787, because `wrangler dev` takes 8787 by default. Set `OMNI_DEVICE_API_PORT` to use another port. The script, and the API runner itself (`apps/api/src/dev.ts`), refuse a port another program holds on `127.0.0.1` or `::1`. On Windows the API could otherwise start beside that program, and the phone would reach the other program.

Before the first run:
1. Start the local stack: `pnpm db:start`.
2. On the phone, turn on USB debugging. On a Samsung: Settings > About phone > Software information, tap Build number 7 times, then Settings > Developer options > USB debugging.
3. Connect the cable and accept the prompt.

To sign in, enter the phone 050-970-0001 and the code 123456 (dev verify mode). Nothing is sent, and no 1Password value is used.

The first local account to verify 050-970-0001 keeps it, and another account verifying it is refused. The script names that account when you run it, so you can sign in with it. To start over with a new account, run `bash scripts/android-device.sh --new-account`. It disables the old local account and frees the number for the next account to verify it.

`adb` drops the port forwarding when the phone reconnects: run the script again. With several devices connected, set `ANDROID_SERIAL`. A phone away from this PC needs a staging build, which waits for WhatsApp codes on staging (Meta Step 2).

Build-time values are environment variables read by `app/build.gradle.kts` into `BuildConfig`:
`OMNI_API_URL`, `OMNI_SUPABASE_URL`, `OMNI_SUPABASE_PUBLISHABLE_KEY`, `OMNI_PILOT_BRANCH_ID`, `OMNI_FIREBASE_API_KEY`, `OMNI_FIREBASE_APP_ID`, `OMNI_FIREBASE_PROJECT_ID`, `OMNI_FIREBASE_SENDER_ID`, `OMNI_GOOGLE_MAPS_API_KEY` (the `password` field of `op://Projects/Google Maps API Key`, through `op run`; without it the location editor offers no map).
The debug build defaults the two URLs to the emulator host (`10.0.2.2`); release defaults them to empty. Both need the publishable key and `OMNI_PILOT_BRANCH_ID` (the branch the staff and members belong to); without the branch id every signed-in account lands on the pending screen.

## Fake data

`npx -y pnpm@12.4.1 seed:local` fills the local Landmark branch with a synthetic gym, so every screen has something to show:
- 8 trainers, 3 consultants, 2 receptionists, a vice manager and a fitness manager, with mostly Hebrew and some English names and mixed forms of address;
- 120 members, each with a personal package and some with fitness counselling; a few are inactive, a few packages have expired and a few have no workouts left;
- each provider's weekly availability, published where its Friday lock has passed (as the worker does) and draft after that;
- about 680 appointments, from two weeks back to two weeks ahead.
- receptionist tours: 1 to 3 a day for each of the two receptionists over the same five weeks, some back to back, past ones marked came, did not come or unmarked (some joined by staff), plus one that ended 100 days ago and is already erased; guests are synthetic (+97250980xxxx). The sign-in receptionist (050-970-0004) stays "invited" until first sign-in, and the database accepts only active givers, so that receptionist's tours are written by the first `seed:local` after that sign-in.
- inbox notices for the five sign-in accounts, so the Inbox tab has every kind of notice the code still produces: the manager (050-970-0001) gets the free-workout and no-charge requests to decide, the trainer (0002), consultant (0003), receptionist (0004) and member (0005) the kinds of their role, read and unread, spread over the last days. They are inbox rows only, with their events already processed, so nothing is sent. To give them something to open, the seed also writes nine credit requests (the no-charge ones on their own cancelled sessions, so approving and rejecting work) and links the member 0005 to a partner.

Run it after `bash scripts/android-device.sh`, which creates the branch; the API does not need to run. It writes only to the local stack: the database addresses are fixed in `apps/api/src/local-seed/cli.ts`. A second run on the same day adds nothing; a run on a later day adds the new days while the members' workouts last. Seeded appointments send no notifications or reminders.

Sign in with the code 123456 while the API runs with `VERIFY_MODE=dev`:

| Phone | Role |
|---|---|
| 050-970-0001 | manager (the device script's) |
| 050-970-0002 | trainer |
| 050-970-0003 | consultant |
| 050-970-0004 | receptionist |
| 050-970-0005 | member, a trainee of 050-970-0002 |
| 050-970-0006 | vice manager |
| 050-970-0007 | fitness manager |
| 050-970-0008 | inactive member |

The sign-in staff (050-970-0002 to 0007) stay "invited" until their first sign-in, and members can book a sign-in trainer only after that trainer has signed in once. To try member self-booking, sign in once as 050-970-0002, then sign in as 050-970-0005. Trainers' booking notice is seeded (6 to 24 h, 12 h for 0002).

`npx supabase db reset`, and so the full gate, wipes the data. After a reset, run the device script again, then `seed:local`.

## Generated files

Never edit by hand; regenerate and commit:

- `pnpm openapi:generate` (openapi.json), `pnpm openapi:kotlin` (`api/model/*.kt`), `pnpm strings:kotlin` (`strings/Generated.kt`) - added by plan 26 tasks 2-4.
- The Kotlin emitter (`scripts/openapi/kotlin.mjs`) reads a tuple of one type as `List<T>`, and a top-level `anyOf` of object schemas with no shared `state` constant as one class carrying every member's fields (non-null only where every member requires it); a mixed tuple fails the generation (plan 28).
- A named string enum in the document (`PackageKind`, `PackageKindInput`, `CoupleRequestAnswer`, `StandingOccurrenceOutcome`, `SeriesBookedFuture`) is a component of its own: an enum class, or a value class when it carries `x-open-enum`. An enum written inline in a property is named after its parent and property instead (plan 28 follow-ups). The response `PackageKind` is open so an unknown kind still decodes; requests use the closed `PackageKindInput`.
- A manifest route with `response: { kind: 'none' }` documents a 204 with no body; the Kotlin client treats it as success with nothing to decode. The appointment and type-colour schemas share one `AppointmentColour` component, so `Appointment.colour` and `TypeColour.colour` are the same Kotlin class (plan 28b).
- `npx tsx scripts/android/calendar-vectors.ts` (`app/src/test/resources/calendar-vectors.json`): the client-core calendar maths over fixed inputs, which the Kotlin calendar port must match (plan 27). The gate runs it with `--check` and fails on drift.

## Look

The glass look (D275) uses Haze (`dev.chrisbanes.haze`): backdrop blur on the bars and the floating button, window blur behind centred pop-ups, a translucent fallback before Android 12 or when the system turns blur off, solid surfaces when contrast is raised.

## Writes and windows

- `ui/ConfirmedWrite.kt` is the one confirm-and-send step of the member-page windows and the length window: one intent, one idempotency key however often the press repeats, a page reload after `VERSION_CONFLICT`, and a busy flag set before the press returns. An instance is one-shot; build a new one per window open.
- `OmniDialog(canDismiss = ...)` is checked when Back or a scrim tap arrives; windows pass `{ !busy }` so a write in flight cannot be orphaned. Booking, self-booking and move requests run in `withContext(NonCancellable)` (the client's 30 s call timeout ends a hung request).
- `Screen(clearNote = true)` pads a screen with bottom actions by the success note's height, so the note never covers them.
- Navigation pops go through `popResumed`, `popEntry` and `popToRoot` in `shell/Tabs.kt`, which act only on a resumed top entry (D283).

## User actions

Create the Firebase project. The app runs without it: Firebase values empty means no push.
