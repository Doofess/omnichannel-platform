# Authentication phases — controlling pilot update

Updated October 19, 2026. **Building is authorized with one plan per subsystem; the first covers the monorepo scaffold, framework-independent booking domain and PostgreSQL schema/invariants, tested locally (D155). Code lives in this repository under `apps/`, `packages/` and `supabase/` beside `docs/` (D156). Cloud account provisioning and purchasing remain unauthorized.** D090–D098 supersede the earlier approved-email/magic-link and future-only SMS proposals; the historical decisions remain in the ledger. [pilot/AUTHENTICATION.md](pilot/AUTHENTICATION.md) controls the detailed flow.

> **Update 2026-11-07 (D376-D379):** sign-in is now phone number plus WhatsApp code only. Email/password, Google, Apple and Microsoft sign-in are removed (D376); phones stay signed in until 90 days without use (D377); desk approval signs in people without WhatsApp (D378); Windows uses a 4-digit PIN after one WhatsApp code per PC (D379). Sections below that describe the removed methods, or a code at every staff sign-in, are historical; plan R (2026-11-08) removed those routes and the Supabase Auth providers.

## Current pilot access

- History: D091 allowed public account creation through Google or email + password with verification/reset email, Apple later, and dropped magic links; D376 and plan R removed all of it, and sign-in is the WhatsApp code or desk approval only.
- Every user verifies a phone once by six-digit SMS. Admission requires a staff-pre-registered phone; link by verified phone, never names/emails (D092). Unlisted accounts stay pending with re-check (D093; no branch WhatsApp since D456).
- Receptionists and the manager family except the fitness manager register client phones (D466, revising D094); managers other than the fitness manager register staff phones. Managers revoke admission and set manual active/inactive status in the app. First manager is seeded directly; changes are audited (D094). One member per E.164 phone, no shared profiles; international numbers/delivery supported (D095). A phone number is a client's or a staff member's within an organization, never both (D473).
- First sign-in details (D464, revising D149 and D152): every person completes a details form before using the app (names, gender, birth date; staff also email and an optional home address, D505, D507; a photo, required for staff on their first form (D505), optional for members). Gender replaces the chosen form of address, and the form follows it. A reopened form only fills empty fields, and later only staff with permission change names, gender and birth date (D467). See [pilot authentication](pilot/AUTHENTICATION.md).
- Staff SMS on every sign-in, replaceable by a registered passkey (D096); optional passkey enrollment. Lost phone/all credentials requires in-person manager ID verification, audited record update and old-session/passkey revocation (D097). There is no password or reset email (D376).
- Inactive members retain existing appointments/history/notices and a rejoin prompt; no new bookings by anyone until reactivated, no automatic cancellation (D098).

Authentication, admission, activity and staff grants remain distinct. Trainer, consultant, receptionist and manager are the pilot roles (D090). Backend checks enforce current tenant/branch/ownership/field scope throughout login, refresh and protected operations; a provider session alone grants no member records or staff powers.

## Dependencies and future rollout

Verify auth/native SDK fit for all selected routes, bound identity/phone verification and passkeys on Android/iOS plus staff-only Windows Electron (D145; web target revised by D146). SMS supplier/delivery/costs including international numbers are pilot dependencies. Stable RP/domain/native associations, code TTL/resend/attempt limits, safe account linking and recycled-phone handling remain design work. No supplier capability is established by this plan.

Future membership activity uses an authoritative backend. Class/entry eligibility, employee shifts, billing and gates remain deferred. Pilot workout counts and provider availability (D101/D106) support appointments without adding billing/POS.

## Planned acceptance

Every route must respect phone admission; unlisted phones cannot read records. Verify pending/re-check, E.164 uniqueness, cross-tenant isolation, bounded/replay-safe OTP, revocation mid-session, staff SMS/passkey login, audited manager recovery and retained inactive records/notices with booking denial. See [quality scenarios](pilot/QUALITY_PLAN.md). No auth integration, account provisioning, live records or messages have been created; these are not tests already passed.

## Pilot notification boundary — D108–D116

Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; staff-caused change notices are immediate (D109). Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Exact pre-lock reminder lead time, privacy and expiry/retry behavior remain to specify. Inactive members retain notices (D098); inbox and target access stay tenant/account/device scoped. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.
