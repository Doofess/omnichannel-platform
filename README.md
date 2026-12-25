# GymBro

Appointment booking for Israeli gyms. Members book their trainer from the phone. Staff run the calendar on Android and Windows.

[![CI](https://github.com/Doofess/omnichannel-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Doofess/omnichannel-platform/actions/workflows/ci.yml)
![Android](https://img.shields.io/badge/Android-Kotlin%20%2B%20Compose-3DDC84?logo=android&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-Electron-47848F?logo=electron&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

Hebrew first, right to left, on `Asia/Jerusalem` time. The first pilot is one branch: Gold's Gym Landmark TLV.

Note: GymBro is a working name. The public brand is still open.

The Android app, in Hebrew with the Light theme and in English with the Dark theme:

<table>
  <tr>
    <th>Booking a session</th>
    <th>Week calendar</th>
    <th>Branch page</th>
    <th>Appointment details</th>
  </tr>
  <tr>
    <td><img src="docs/assets/readme/android-self-booking-he-light.png" width="200" alt="A member choosing a time with their trainer, Hebrew, Light theme"></td>
    <td><img src="docs/assets/readme/android-calendar-en-dark.png" width="200" alt="Staff week calendar, English, Dark theme"></td>
    <td><img src="docs/assets/readme/android-branch-he-light.png" width="200" alt="Branch page with contacts and branch hours, Hebrew, Light theme"></td>
    <td><img src="docs/assets/readme/android-appointment-en-dark.png" width="200" alt="Appointment details, English, Dark theme"></td>
  </tr>
</table>

The Windows staff app, on the week calendar:

![The Windows staff app in English with the Dark theme: the week calendar with trainer sessions and the Day, Week, Month and List switch](docs/assets/readme/windows-calendar-en-dark.png)

Note: every screenshot uses synthetic data.

## What the first pilot does

- **Self Booking** – a member books their own trainer's published free windows while they have session credits left.
- **Availability Weeks** – trainers and consultants set their availability one week at a time. A trainer's week locks and publishes on the Friday at 12:00 before it starts.
- **Staff Calendars** – day, week, month and list. Trainers book, move and cancel their trainees' sessions, and hand one off to another trainer.
- **Reminders** – 24 hours and 2 hours before each appointment. A reminder due between 22:00 and 07:00 waits until 07:00.
- **Reception and Managers** – reception books consultant meetings and 10-minute tours, and registers members by phone. Managers handle packages, membership status and branch hours. Each role has its own rights: [PERMISSIONS](docs/PERMISSIONS.md).
- **Sign-in by WhatsApp Code** – a phone number and a six-digit code. No email, password or Google sign-in. On Windows: one code per PC, then a 4-digit PIN.
- **Hebrew and English** – Hebrew copy follows each person's form of address. Light, Dark or System theme.

Not in the first pilot: group classes, employee shift schedules, QR gate entry, promotions, POS and payments. The full scope: [docs/pilot/README.md](docs/pilot/README.md).

## How it works

```
Android app, Windows app → /api/v1 → booking domain → PostgreSQL → outbox → worker → notifications
```

- **PostgreSQL is the final guard.** An exclusion constraint stops a provider being double-booked, even across branches.
- **One transaction per write.** Every multi-step write runs the booking domain's rules inside it. Writes are idempotent and versioned.
- **Notifications leave through a transactional outbox.** Delivery never decides whether a booking succeeds.
- **The server checks every request.** Tenant, branch, role and field permissions, with row-level security behind them.
- **Both apps use one contract.** `/api/v1` is OpenAPI 3.1. The Kotlin models are generated from it.

Built with:

- Android App – Kotlin 2.4, Jetpack Compose. [`apps/android`](apps/android)
- Windows Staff App – Electron 45, React 19. [`apps/desktop`](apps/desktop)
- API and Worker – TypeScript 7, Hono 4, Zod 4. [`apps/api`](apps/api)
- Booking Rules – framework-independent TypeScript. [`packages/booking-domain`](packages/booking-domain)
- Database – Supabase PostgreSQL and Auth, 150 SQL migrations. [`supabase/`](supabase)
- iOS App – SwiftUI. Planned, not built.

The full design: [ARCHITECTURE](docs/ARCHITECTURE.md) and the 556 [decisions](docs/DECISIONS.md).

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
pnpm db:stop
```

Note: Node 26 here has no Corepack. Run pnpm as `npx -y pnpm@12.4.1`.

Run the Windows app against the local API:

```sh
pnpm --filter @omni/api dev   # local API on port 8787
pnpm desktop:dev              # the app, with hot reload
```

Copy `apps/desktop/.env.example` to `apps/desktop/.env.local` first. The API reads its settings from `apps/api/src/env.ts`. With `VERIFY_MODE=dev` it accepts the code 123456 and sends no WhatsApp message.

Android: `bash scripts/android-gate.sh` runs the unit tests, lint and a debug build. Setup and the emulator: [apps/android/README.md](apps/android/README.md).

Note: real secrets live in 1Password, never in the repository.

## Tests

- 7,010 Vitest tests: 906 for the booking domain and shared packages, 1,840 for the database, 2,370 for the API, 1,894 for the Windows app.
- 3,523 Android unit tests.
- The database and API tests run against a real local Supabase stack. CI runs every suite on each pull request.

## Status

- In development. No release, and nothing in production.
- A staging environment runs on Supabase and Vercel in Frankfurt.
- Android and Windows only. No iOS app and no member web app.
- What comes next is on the pinned road map issue (#250). Release blockers: [LAUNCH_READINESS](docs/pilot/LAUNCH_READINESS.md).

## Docs

- [AGENTS.md](AGENTS.md): the shared rules for people and coding agents.
- [DECISIONS](docs/DECISIONS.md): the D-numbered ledger of product decisions.
- [docs/pilot/README.md](docs/pilot/README.md): the first pilot's scope and rules.
- [GLOSSARY.md](GLOSSARY.md): the project's words. Member, Provider, Appointment.
- [docs/history](docs/history): the original planning conversation. Reference only: later decisions win.

## License

[MIT](LICENSE), © 2026 Rotem Grinhut.

Note: the license does not cover the Gold's Gym name and logo. They belong to their owner. The apps show the logo with the owner's written permission (D375, D540).
