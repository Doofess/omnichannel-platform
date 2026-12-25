# omnichannel-platform

Appointment booking for Israeli gyms. Members book their trainer from the phone. Staff run the calendar on Android and Windows.

[![CI](https://github.com/Doofess/omnichannel-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Doofess/omnichannel-platform/actions/workflows/ci.yml)
![Android](https://img.shields.io/badge/Android-Kotlin%20%2B%20Compose-3DDC84?logo=android&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-Electron-47848F?logo=electron&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

**Two members tap the same time at the same moment.** One gets the session. The other reads "That time was just taken" and keeps their credit. PostgreSQL makes the call. [One test](apps/api/test/book.test.ts) races two members through the API. [Another](tests/integration/db/concurrency.test.ts) forces the collision on two real connections.

**One product, end to end.** Two apps, one API, one contract, one database. I'm [Rotem Grinhut](https://github.com/Doofess), and I decide the architecture, the data model and how the screens work.

Built for a real branch: the first pilot is planned for Gold's Gym Landmark TLV. Hebrew first, right to left, on `Asia/Jerusalem` time.

The Android app, in Hebrew with the Light theme and in English with the Dark theme:

<table>
  <tr>
    <th>Booking a session</th>
    <th>Week calendar</th>
    <th>Appointment details</th>
  </tr>
  <tr>
    <td><img src="docs/assets/readme/android-self-booking-he-light.png" width="200" alt="A member choosing a time with their trainer, Hebrew, Light theme"></td>
    <td><img src="docs/assets/readme/android-calendar-en-dark.png" width="200" alt="Staff week calendar, English, Dark theme"></td>
    <td><img src="docs/assets/readme/android-appointment-en-dark.png" width="200" alt="Appointment details, English, Dark theme"></td>
  </tr>
</table>

The Windows staff app, on the week calendar:

![The Windows staff app in English with the Dark theme: the week calendar with trainer sessions and the Day, Week, Month and List switch](docs/assets/readme/windows-calendar-en-dark.png)

Note: every screenshot uses synthetic data.

## What the first pilot does

- **Self Booking** – a member books their own trainer's published free windows while they have session credits left.
- **Couples Sessions** – two linked members train together. One booking takes one session credit from each, and either partner can book it.
- **Standing Times** – a trainer sets a weekly time once. The worker books each week about 28 days ahead. A week that can't be booked is skipped, no credit is used and the trainer is told.
- **Availability Weeks** – trainers and consultants set their availability one week at a time. A trainer's week locks and publishes on the Friday at 12:00 before it starts.
- **Staff Calendars** – day, week, month and list. Trainers book, move and cancel their trainees' sessions, and hand one off to another trainer.
- **Reminders** – 24 hours and 2 hours before each appointment. A reminder due between 22:00 and 07:00 waits until 07:00.
- **Reception and Managers** – reception books consultant meetings and 10-minute tours, and registers members by phone number. Only a registered number can sign in. Managers handle packages, membership status and branch hours. Each role has its own rights: [PERMISSIONS](docs/PERMISSIONS.md).
- **Sign-in by WhatsApp Code** – a phone number and a six-digit code. No email, password or Google sign-in. On Windows: one code per PC, then a 4-digit PIN.
- **Hebrew and English** – Hebrew copy follows each person's form of address. Light, Dark or System theme.

Not in the first pilot: group classes, employee shift schedules, QR gate entry, promotions, POS and payments. The full scope: [docs/pilot/README.md](docs/pilot/README.md).

## How it works

```
Android app, Windows app → /api/v1 → booking domain → PostgreSQL → outbox → worker → notifications
```

- **No Double-Booked Trainers.** [An exclusion constraint](supabase/migrations/20261019000500_appointments_credits.sql) refuses the second booking, even across branches and even if the TypeScript has a bug.
- **No Half-Finished Bookings.** The appointment, the session credit, the event and the queued notification commit in one transaction, or none of them do.
- **Safe to Retry.** Each booking carries an idempotency key. A phone that loses signal and sends it again gets the first answer back, and uses one session credit.
- **A Failed Push Never Undoes a Booking.** Notifications leave through a transactional outbox. A worker sends them.
- **Two Layers of Permissions.** Eight staff roles, checked in the API. Row-level security on every table backs them up, and [a test](tests/integration/db/rls.test.ts) fails if a table is missing it.
- **One Contract, Two Clients.** `/api/v1` is OpenAPI 3.1, generated from Zod schemas, and the Kotlin models are generated from it. CI fails if either one is out of date.

Built with:

- Android App – Kotlin 2.4, Jetpack Compose. [`apps/android`](apps/android)
- Windows Staff App – Electron 45, React 19. [`apps/desktop`](apps/desktop)
- API and Worker – TypeScript 7, Hono 4, Zod 4. [`apps/api`](apps/api)
- Booking Rules – framework-independent TypeScript. [`packages/booking-domain`](packages/booking-domain)
- Database – Supabase PostgreSQL and Auth, 150 SQL migrations. [`supabase/`](supabase)
- iOS App – SwiftUI. Planned, not built.

The phone app started in Expo. I dropped it for native Kotlin (D253, D296).

Every product decision is logged: 556 rows in [DECISIONS](docs/DECISIONS.md). Start with D183 (availability weeks), D157 (the booking transaction) and D195 (the shared contract).

## Tests

11,792 automated tests, counted from the CI run of December 25, 2026. CI runs all of them on each pull request, Android included.

- 8,269 in Vitest: 1,756 for the booking domain and shared packages, 1,937 for the database, 2,350 for the API, 2,226 for the Windows app.
- 3,523 Android unit tests in Kotlin.
- The database and API tests run against a real local PostgreSQL, not a mocked one.
- Races have their own tests: two members on one time, two bookings on the last credit, a move against a cancel.

## Develop

Needs Node 26, pnpm 12.4.1 and Docker Desktop.

```sh
pnpm install
pnpm db:start        # local Supabase stack in Docker
pnpm db:reset        # apply every migration
pnpm typecheck
pnpm test            # booking domain and shared packages
pnpm test:db         # database invariants
pnpm test:api        # API
pnpm test:desktop    # Windows app
```

Note: Node 26 here has no Corepack. Run pnpm as `npx -y pnpm@12.4.1`.

Run the Windows app against the local API:

```sh
pnpm --filter @omni/api dev   # local API on port 8787
pnpm desktop:dev              # the app, with hot reload
```

Copy `apps/desktop/.env.example` to `apps/desktop/.env.local` first. The API needs the environment variables listed in `apps/api/src/env.ts`. With `VERIFY_MODE=dev` it accepts the code 123456 and sends no WhatsApp message. A new database has no branch and no registered phone: [apps/android/README.md](apps/android/README.md) shows how to add a branch, then `pnpm seed:local` fills it with synthetic data. `pnpm db:stop` stops the database when you are done.

Android: `bash scripts/android-gate.sh` runs the unit tests, lint and a debug build. Setup and the emulator are in the same guide.

Note: real secrets live in 1Password, never in the repository.

## Status

- In development. Not in production, and no real member uses it yet.
- No product name yet. It goes by the repository name, omnichannel-platform.
- A staging environment runs on Supabase and Vercel in Frankfurt.
- WhatsApp codes and Android push are built and tested, but not switched on in staging yet.
- Android and Windows only. No iOS app and no member web app.
- What comes next is on the pinned [road map](https://github.com/Doofess/omnichannel-platform/issues/250). Release blockers: [LAUNCH_READINESS](docs/pilot/LAUNCH_READINESS.md).

## Docs

- [AGENTS.md](AGENTS.md): the shared rules for people and coding agents.
- [DECISIONS](docs/DECISIONS.md): the D-numbered ledger of product decisions.
- [docs/pilot/README.md](docs/pilot/README.md): the first pilot's scope and rules.
- [GLOSSARY.md](GLOSSARY.md): the project's words. Member, Provider, Appointment.
- [docs/history](docs/history): the original planning conversation. Reference only: later decisions win.

## License

[MIT](LICENSE), © 2026 Rotem Grinhut.

Note: the license does not cover the Gold's Gym name and logo. They belong to their owner. The apps show the logo with written permission from the Gold's Gym franchise for Israel (D375).
