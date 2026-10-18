# Pilot authentication and membership access — latest design draft

Updated October 19, 2026, Asia/Jerusalem. **Planning only.** D091–D098 supersede the approved-email/magic-link pilot. Classes, gate entry, employee shifts and member hours display/broadcast UI remain deferred; manager booking-hours maintenance is pilot support (D150/D151); D106 provider booking availability is in pilot scope.

## Confirmed user choices — D090–D098

- Anyone may sign up using Google or email + password with verification and reset email; Apple follows once its SDK is set up. Magic-link login is dropped (D091).
- D149: all sign-up routes ask members and staff how they want to be addressed in Hebrew; masculine/feminine copy follows that profile setting. Staff-facing copy about a member uses the member’s preference. Prefer-not-to-say/slash fallback and editing in Account are assumptions pending confirmation. This preference grants no admission, membership or staff permissions.
- Every user verifies a phone once with six-digit SMS. Admission requires staff to have registered that phone; link the account to the member by verified phone, never by name/email (D092).
- Keep an unlisted account on a pending screen with branch WhatsApp and a re-check action (D093). Any staff member may register member phones; managers revoke admission and set active/inactive in the app. Seed the first manager directly and audit changes (D094).
- Store E.164 numbers and support non-Israeli numbers/international delivery. One member per phone; no shared phones or profile switching (D095).
- Staff complete SMS on every sign-in; a registered passkey may replace it (D096). Offer optional passkey enrollment after sign-in; optional enrollment does not remove the product capability.
- Lost phone/all credentials: manager verifies ID in person and updates the record in the app, revokes old sessions/passkeys and audits the recovery. No self-service recovery for that case (D097). Ordinary password-reset email remains part of D091.
- Inactive members retain existing appointments/history and notices, with a rejoin prompt. Nobody may make new bookings for them until reactivated; existing appointments are not auto-cancelled (D098). Pilot activity is manually maintained; later use the authoritative membership backend.

## Identity, admission and grants

Google/email-password/Apple establish an account identity; SMS proves possession of the bound phone. Neither grants activity or staff privileges. Verified phone links to a staff-registered member record; customer identity remains distinct from authentication and organization/branch-scoped staff grants. Roles are trainer, consultant, receptionist and manager (D090).

All routes require the same initial phone/admission checks. Preserve an account with an unlisted phone without exposing member records. Do not auto-merge by matching names/emails or implement Google and SMS as independent logins that switch accounts. Safe method linking/unlinking, conflicting identities and recycled numbers still need technical rules.

## Android/iOS and staff Windows Electron flow — web revised by D146

Sign up/sign in -> Google or verified email/password (Apple when ready) -> bound one-time six-digit phone verification -> registered-phone lookup -> admitted workspace or pending with WhatsApp/re-check. Subsequent staff sign-ins require SMS or a registered passkey (D096). Offer optional passkey setup on the established account. Recheck admission, activity and staff rights on protected operations, including existing sessions.

Inactive users keep existing appointments/history/notices and see rejoin contact information. Unlisted phones, revoked admission and inactive members are distinct states. Unknown/unavailable status is not evidence of inactivity. Member activity must not silently revoke an unrelated staff workspace (trainer, consultant, receptionist or manager); apply its separate current staff grants.

Challenge TTL, resend/attempt limits, recent-authentication rules, stable passkey RP/domain/native associations, additional/removable credentials and detailed provider-session handling still require design. Manager recovery is settled by D097, while its implementation must prove session and credential revocation. Rejoin does not add billing.

## Earlier primary research and proposed-provider fit — not re-verified October 18

Google documentation recommends validating ID-token signatures/audience/issuer/expiry and using stable provider `sub` identity rather than email as the account key. It also distinguishes authority over Gmail/Workspace email from third-party email ownership. Our application still needs its own membership/admission link. [Google verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [OIDC identity](https://developers.google.com/identity/openid-connect/reference).

Passkeys need a stable relying-party domain, server challenges and verified credential signatures/origin/RP identity; native apps need domain association. They are not merely “remember this phone” or locally enabling Face ID. Lost-device, synced credential, additional credential and removal/recovery flows need testing. [Passkey guide](https://developers.google.com/identity/passkeys/developer-guides), [server verification](https://developers.google.com/identity/passkeys/developer-guides/server-authentication).

The previously proposed Supabase Auth documents Google and phone sign-in, and now documents passkeys as **experimental with explicit opt-in**. Therefore it is a candidate, not a reliability-approved solution for this whole flow. Its exact React Native/Expo passkey integration, secure Google-to-phone binding and SDK maturity require evaluation. Changing the RP domain after enrollment breaks existing passkeys according to its documentation. Do not assume a browser WebAuthn call supplies native support. [Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [phone](https://supabase.com/docs/guides/auth/phone-login), [experimental passkeys](https://supabase.com/docs/guides/auth/passkeys).

Google's Firebase phone-auth guidance notes that phone possession can transfer between users; this is a useful phone-recycling/recovery risk to test, not a selection of Firebase. SMS abuse/rate limits, consent wording, Israeli delivery and sender costs need current validation before provider selection. D117 now selects planning around Twilio Verify via Supabase's native adapter; request 019/Inforu quotes in parallel and retain the Send SMS hook as the switch path. Country tariffs/native binding remain to validate; no account or live project created. [Phone guidance](https://firebase.google.com/docs/auth/android/phone-auth), [limits](https://firebase.google.com/docs/auth/limits).

Apple App Review 4.8 applies conditions to third-party primary-account login such as Google and lists exceptions. Our app is not automatically exempt merely because a gym is a business. Evaluate the actual login design and equivalent privacy-preserving login requirement before iOS release; don't claim either that Apple login is automatically required or that email links satisfy every condition. Apple is selected for later SDK setup by D091; re-verify release requirements before iOS submission. This older research is not a current policy certification. [Apple review](https://developer.apple.com/app-store/review/guidelines/).

## Required planning/validation additions

Validate all sign-up routes and registered-phone admission, pending/re-check, international E.164 uniqueness, wrong/expired/replayed OTP, bounded resend/attempts and direct-provider endpoint enforcement. Cover staff SMS at every sign-in/passkey replacement, optional enrollment, manager in-person recovery and revocation, inactive retained records/notices and denied new bookings by every actor. Test tenant/account/device isolation and account-link conflicts without automatic name/email merges. These are planned checks, not tests already passed.

D117 selects the Twilio-first SMS planning route, not a proven full authentication stack. D120 settles ownership: Apple Developer, Google Play, Supabase, SMS supplier and domain belong to the user's own business; the gym is a customer. Open: email sender/full auth fit, international quotes/delivery, native SDK/passkey maturity, exact stable RP/domain name and association, challenge limits, recycled phones and safe account-link/unlink conflicts. No resource created; planning is not implementation readiness.

## Pilot notification boundary — D108–D116

Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; drop a held reminder if it would arrive at or after the appointment start (D109/D127). Staff-caused change notices are immediate. Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Trainers and consultants receive the pre-lock reminder Wednesday 18:00 Asia/Jerusalem (D126). Notification privacy and remaining expiry/retry behavior still need specification. Inactive members retain notices (D098); inbox and target access stay tenant/account/device scoped. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.

## Whole-branch onboarding and release — D118–D121

Day one covers all branch staff and all members with packages, through public App Store/Google Play plus staff Windows Electron (D145); earlier public web release revised by D146. D121 imports existing member records, E.164 phones, remaining workouts, package expiry and assigned trainers from the gym system into a validated template before launch; staff fix leftovers manually. Import does not establish phone possession, active status or staff grants: retain bound SMS verification, admission checks and separate role administration. Proposed import review checks duplicate/existing phone collisions, unknown trainers and account-link conflicts without auto-merging by name/email; D140 assigns batch execution to developer/Claude and manager report approval before go-live; correction/merge/retention rules remain open. D137 gives managers staff/role administration with multiple roles. Real data stays out of Git and synthetic staging.

Use [launch readiness](LAUNCH_READINESS.md) for store/reviewer access, ownership, account deletion, privacy/accessibility and operations blockers. Public distribution and business ownership are confirmed directions, not permission to create accounts, integrate or launch.

## D129–D140 planning authority

For pilot booking, credits, availability, staff administration and import, read [pilot rules](README.md) and [model/API questions](DATA_MODEL_AND_API.md#8-decision-questions-resolved-partial-and-open). Staff may book drafts but cannot remove booked time; members reject overlaps; inclusive expiry, funding-preserving moves and confirmed trainer hand-off apply. Managers administer multiple staff roles. Import is an operator-run atomic batch with manager validation-report approval; no in-app import screen. D147/D148 confirm the shared launch-Sunday consultant anchor, older-purchase tie-break and refund-to-source; D150/D151 confirm branch hours as maximum slots and manager-maintained dated exceptions. Remaining gaps and D149/D151 assumptions are listed there. Planning only.

D145–D146 add staff-only Windows Electron and remove the public/member web UI. Every role uses iOS/Android; all four staff roles may use Electron. Validate Electron system-browser OAuth/email callback binding, secure session storage, logout and optional passkey fit separately; browser WebAuthn evidence does not establish packaged Electron support. API/domain and necessary auth callback resources remain; their existence does not restore a public member UI.
