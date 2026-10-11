# Current project status

Updated October 11, 2026, Asia/Jerusalem. **Planning only until the user explicitly says they are ready to build.**

- Private repo: https://github.com/Doofess/omnichannel-platform. Initial documentation/history commit `f0d8515` was successfully pushed to `main`.
- Local root: `C:\dev\omnichannel-platform`; read shared root instructions even when starting under `apps`.
- No app implementation, scaffold, product dependencies, migrations, cloud projects, deployment, login integration, or SMS account has been created.
- Current scope: appointments for trainers, consultants, salespeople and other services; member gym-class signup from an editable weekly schedule; time-based and action-based phone notifications.
- Customer web shares appointment/class/schedule capabilities. Staff booking/schedule tools are a separate proposed web workspace.
- **Pilot login: manually approved EMAIL addresses, EMAIL MAGIC LINKS.** Future gym-member login: six-digit SMS OTP for member-linked phone numbers; research Israeli packages/costs and implementation later.
- Israel-first throughout. `Asia/Jerusalem` schedules/DST and ILS are the existing baseline; Hebrew/RTL is proposed, exact languages remain open.
- QR entry and gym promotions are preserved for later. Phone displays entry QR for reader scanning; exit is automatic; website has no gate flow. Gate supplier details will follow.
- Reliability first; budget flexible. Managed stack, regions, recovery targets, suppliers, and about $160 core infrastructure estimate remain proposals, not purchases.

## Current planning files

- [Current design and sketches](superpowers/specs/2026-10-11-appointments-classes-notifications-design.md)
- [Class and notification boundaries](CLASSES_AND_NOTIFICATIONS.md)
- [Pilot email and future SMS authentication](AUTH_AND_PILOT.md)
- [Infrastructure options](INFRASTRUCTURE.md)
- [Shared Claude/Codex workflow](COLLABORATION.md), [decisions](DECISIONS.md), and [work log](WORKLOG.md)

The earlier customer-channels draft is marked superseded. The original history and earlier decisions remain available; later explicit requirements control current scope.

## Next planning choices

Identify the existing membership database and class eligibility/account linking; define manual pilot email approval/revocation; choose class capacity/change/cancellation policies, appointment rules, provider/staff access, notification timing/channels/preferences, languages, recovery objectives, and stack/regions. Keep sketching and refining these requirements with the user. Do not transition to implementation without their explicit readiness instruction.