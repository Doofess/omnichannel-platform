<div align="center">

# GymBro

**Phone appointments with trainers and consultants, built for Israeli gyms.**

Hebrew first, right to left, on `Asia/Jerusalem` time. Starting with one branch, Gold's Gym Landmark TLV near Sarona Market.

[![CI](https://github.com/Doofess/omnichannel-platform/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/Doofess/omnichannel-platform/actions/workflows/ci.yml)
![Android](https://img.shields.io/badge/Android-Kotlin%20%2B%20Compose-3DDC84?logo=android&logoColor=white)
![Windows](https://img.shields.io/badge/Windows-Electron-47848F?logo=electron&logoColor=white)
[![License: MIT](https://img.shields.io/badge/license-MIT-yellow.svg)](LICENSE)

<sub>GymBro is a working name; the public brand is still open. Repository: `omnichannel-platform`.</sub>

</div>

## Screenshots

All screenshots use synthetic data. Each screen is shown in Hebrew with the light theme and in English with the dark theme.

### Android app (members and every staff role)

<table>
  <tr>
    <th>Week calendar</th>
    <th>Booking a session</th>
    <th>Branch page</th>
    <th>Appointment details</th>
  </tr>
  <tr>
    <td><img src="docs/assets/readme/android-calendar-he-light.png" width="200" alt="Staff week calendar, Hebrew, light theme"></td>
    <td><img src="docs/assets/readme/android-self-booking-he-light.png" width="200" alt="A member choosing a time with their trainer, Hebrew, light theme"></td>
    <td><img src="docs/assets/readme/android-branch-he-light.png" width="200" alt="Branch page with contacts and opening hours, Hebrew, light theme"></td>
    <td><img src="docs/assets/readme/android-appointment-he-light.png" width="200" alt="Appointment details, Hebrew, light theme"></td>
  </tr>
  <tr>
    <td><img src="docs/assets/readme/android-calendar-en-dark.png" width="200" alt="Staff week calendar, English, dark theme"></td>
    <td><img src="docs/assets/readme/android-self-booking-en-dark.png" width="200" alt="A member choosing a time with their trainer, English, dark theme"></td>
    <td><img src="docs/assets/readme/android-branch-en-dark.png" width="200" alt="Branch page with contacts and opening hours, English, dark theme"></td>
    <td><img src="docs/assets/readme/android-appointment-en-dark.png" width="200" alt="Appointment details, English, dark theme"></td>
  </tr>
</table>

### Windows staff app

<table>
  <tr>
    <th></th>
    <th>Hebrew, light</th>
    <th>English, dark</th>
  </tr>
  <tr>
    <td><b>Calendar</b></td>
    <td><img src="docs/assets/readme/windows-calendar-he-light.png" width="400" alt="Staff calendar week view, Hebrew, light theme"></td>
    <td><img src="docs/assets/readme/windows-calendar-en-dark.png" width="400" alt="Staff calendar week view, English, dark theme"></td>
  </tr>
  <tr>
    <td><b>Member page</b></td>
    <td><img src="docs/assets/readme/windows-member-he-light.png" width="400" alt="A member's page with the Active badge and packages, Hebrew, light theme"></td>
    <td><img src="docs/assets/readme/windows-member-en-dark.png" width="400" alt="A member's page with the Active badge and packages, English, dark theme"></td>
  </tr>
  <tr>
    <td><b>Branch page</b></td>
    <td><img src="docs/assets/readme/windows-branch-he-light.png" width="400" alt="Branch page, Hebrew, light theme"></td>
    <td><img src="docs/assets/readme/windows-branch-en-dark.png" width="400" alt="Branch page, English, dark theme"></td>
  </tr>
</table>

## What the first pilot does

The first pilot covers individual appointments and their notifications for one whole branch: all of its staff, and every member with a workout package.

**Members**
- Book their own trainer's published open times while they have workouts left.
- See upcoming and past appointments, workouts left and package expiry.
- See the branch page: hours, contacts, Google Maps and Waze, gallery and team cards.
- Get reminders 24 hours and 2 hours before each appointment, held overnight between 22:00 and 07:00.

**Trainers and consultants**
- Set their availability one week at a time. Trainer weeks lock and publish on the Friday at 12:00 before the week starts.
- Work in day, week, month and list calendars. Trainers book, move and cancel their trainees' sessions, and can hand one to another trainer's open time (for example when sick). Consultants book trainer sessions and manage their own meetings.
- Trainers send a trainee a prepared WhatsApp reminder. Both roles edit their own profile card.

**Reception and managers**
- Reception books, moves and cancels consultant meetings, registers members by phone and client number, and approves at the desk members who cannot receive a WhatsApp code.
- Managers handle packages, membership activity and expiry, client numbers and trainer assignment. Each manager role has its own set of rights ([PERMISSIONS](docs/PERMISSIONS.md)).
- Every manager role except the fitness manager keeps the regular hours, special dates and branch page up to date.

**For everyone**
- Sign in with a phone number and a WhatsApp code; there is no email, password or Google sign-in (D376). The phone stays signed in until 90 days without use (D377). The Windows app asks for a WhatsApp code once per PC and then a 4-digit PIN (D379). Anyone who cannot receive a WhatsApp code is signed in at the desk after an ID check (D378).
- Use the app in Hebrew or English, with a light, dark or system theme.
- Hebrew copy follows each person's form of address, and Israeli holidays appear on the calendars.

Not in the first pilot, but planned for later: group classes, employee shift schedules, QR gate entry, promotions, and POS or payments. The full scope and its rules are in [docs/pilot/README.md](docs/pilot/README.md).

## How it is built

| Part | Technology | Folder |
|---|---|---|
| Android app | Kotlin 2.4, Jetpack Compose | [`apps/android`](apps/android) |
| Windows staff app | Electron 45, electron-vite 6, React 19 | [`apps/desktop`](apps/desktop) |
| API and worker | TypeScript, Hono 4, Zod 4, OpenAPI 3.1 | [`apps/api`](apps/api) |
| Booking rules | Framework-independent TypeScript domain | [`packages/booking-domain`](packages/booking-domain) |
| Shared client code | API contract, API client, Hebrew and English strings | [`packages/`](packages) |
| Database | Supabase PostgreSQL and Auth, Drizzle migrations, row-level security | [`supabase/`](supabase) |
| iOS app | SwiftUI, later, once a Mac is available | — |

Business rules live in the shared booking domain. Every multi-step write runs those rules inside one database transaction, and PostgreSQL constraints are the final guard. That includes exclusion constraints, so a provider can never be double-booked, even across branches. Writes are idempotent and versioned, and notifications leave through a transactional outbox. Tenant, branch, role and field permissions are checked on the server for every request.

## Getting started

You need Node 26 (see `.nvmrc`), pnpm 12.4.1 and Docker Desktop. This repository runs pnpm as `npx -y pnpm@12.4.1`, because Node 26 here has no Corepack; a global pnpm 12.4.1 works too. Commits are scanned for secrets by [gitleaks](https://github.com/gitleaks/gitleaks) (`winget install Gitleaks.Gitleaks`). For Android you also need the Android SDK and a JDK.

```sh
pnpm install
pnpm db:start        # local Supabase stack in Docker
pnpm db:reset        # apply every migration
pnpm typecheck
pnpm test            # booking domain
pnpm test:db         # database invariants
pnpm test:api        # API
pnpm test:desktop    # Windows app (Vitest)
pnpm db:stop
```

Read the local stack's keys from `supabase status` and keep them out of the repository; real secrets live in 1Password.

- **Android:** setup, build-time values and the emulator are covered in [apps/android/README.md](apps/android/README.md). The full Android check is `bash scripts/android-gate.sh`.
- **Windows:** copy `apps/desktop/.env.example` to `apps/desktop/.env.local`, then fill in the publishable key from `supabase status` and the pilot branch's id. Start the local API with `pnpm --filter @omni/api dev` (port 8787). It reads its settings from the environment (`apps/api/src/env.ts`); locally set `VERIFY_MODE=dev`, which accepts the code 123456 and sends no WhatsApp message. Then run `pnpm desktop:dev` for a window with hot reload, or `pnpm --filter @omni/desktop test:e2e` to build and launch the app under Playwright. The `MAIN_VITE_*` values stay in the main process and never reach the renderer. Electron research notes are in [docs/research/DESKTOP_ELECTRON.md](docs/research/DESKTOP_ELECTRON.md).

## Status

The pilot is being built one subsystem plan at a time (D155). Every change reaches `main` through a pull request that passes CI. A staging environment runs on Supabase and Vercel in Frankfurt. Nothing is in production yet: no production deployment, live payments or live member messaging. What is done and what is next is on the pinned road map issue (#250). Release blockers are in [docs/pilot/LAUNCH_READINESS.md](docs/pilot/LAUNCH_READINESS.md).

## Documentation

**Humans and Claude start here:**

1. [AGENTS.md](AGENTS.md) holds the shared instructions; [CLAUDE.md](CLAUDE.md) points to it.
2. Read [DECISIONS](docs/DECISIONS.md) (the D-numbered ledger). Status is on the pinned road map issue (#250), handoffs are in pull request bodies, and the setup and process history is in the agent wiki; [STATUS](docs/STATUS.md), [WORKLOG](docs/WORKLOG.md) and [COLLABORATION](docs/COLLABORATION.md) are frozen history.
3. [docs/pilot/README.md](docs/pilot/README.md) controls the first pilot's scope and rules.

The repository and its GitHub issues are the shared record. Agents don't read each other's chats, so decisions go into the D-rows, and open questions and verification go into the spec issue and its pull request.

| Topic | Where |
|---|---|
| Product, architecture, data | [PROJECT](docs/PROJECT.md), [ARCHITECTURE](docs/ARCHITECTURE.md), [DATABASE](docs/DATABASE.md), [API](docs/API.md), [PERMISSIONS](docs/PERMISSIONS.md) |
| Pilot rules and data model | [Pilot rules](docs/pilot/README.md), [data model and API](docs/pilot/DATA_MODEL_AND_API.md), [authentication](docs/pilot/AUTHENTICATION.md), [WhatsApp setup](docs/pilot/WHATSAPP_SETUP.md), [end-to-end audit](docs/pilot/END_TO_END_AUDIT.md) |
| Screens and flows | [Frontend plan](docs/FRONTEND_PLAN.md), [staff and member flows](docs/STAFF_MEMBER_FLOWS.md), [design draft and sketches](docs/superpowers/specs/2026-10-11-appointments-classes-notifications-design.md) |
| Hosting | [INFRASTRUCTURE](docs/INFRASTRUCTURE.md) |
| Plans and status | Spec issues and their tickets ([issue tracker](docs/agents/issue-tracker.md)); the road map is #250; [old plans](docs/superpowers/plans) are history |
| Later roadmap | [Classes and notifications](docs/CLASSES_AND_NOTIFICATIONS.md), [employee scheduling](docs/EMPLOYEE_SCHEDULING.md), [opening hours and announcements](docs/OPENING_HOURS_AND_ANNOUNCEMENTS.md), [main application: POS, CRM and CTI](docs/MAIN_APPLICATION.md), [research](docs/research/README.md) |
| Branch details | [Branch information](docs/BRANCH_INFORMATION.md) |

**History.** The original planning conversation is preserved word for word in [docs/history/original-chat.md](docs/history/original-chat.md), with the captured data in `docs/history/original-chat.json`. Its limits and provenance are in [HISTORY_COVERAGE](docs/HISTORY_COVERAGE.md). The later planning-session messages are in [docs/history/2026-10-11-planning-session.md](docs/history/2026-10-11-planning-session.md), and the original handoff package's manifest and first document copies are in `docs/history/initial-handoff/`. Historical text is reference only: later decisions in DECISIONS.md take precedence. [docs/VERIFICATION.md](docs/VERIFICATION.md) keeps the original handoff's checks, including the ZIP it describes, as history. The root `FILE_MANIFEST.json` lists the current documents with their hashes; `scripts/update-manifest.mjs` refreshes it for the files staged in each commit.

## License

The code is released under the [MIT License](LICENSE), © 2026 Rotem Grinhut.

The license does not cover the Gold's Gym name and logo (`docs/assets/golds-gym-logo-user-supplied.png`, and its copies clipped to the badge's circle in `apps/android/app/src/main/res/drawable-*/brand_golds_logo.png` and `apps/desktop/src/renderer/ui/brand/golds-logo.png`). They belong to their owner. The apps show the logo under the Gold's theme with the owner's written permission (D375, D540); it is not otherwise licensed for reuse. Third-party packages keep their own licenses, and brand names and logos shown in the apps belong to their owners.
