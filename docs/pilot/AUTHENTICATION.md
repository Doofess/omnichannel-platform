# Pilot authentication and membership access — latest design draft

Updated October 19, 2026, Asia/Jerusalem. **Planning only.** D091–D098 supersede the approved-email/magic-link pilot. Classes, gate entry, employee shifts and hours/broadcast UI remain deferred; D106 provider booking availability is in pilot scope.

## Confirmed user choices — D090–D098

- Anyone may sign up using Google or email + password with verification and reset email; Apple follows once its SDK is set up. Magic-link login is dropped (D091).
- Every user verifies a phone once with six-digit SMS. Admission requires staff to have registered that phone; link the account to the member by verified phone, never by name/email (D092).
- Keep an unlisted account on a pending screen with branch WhatsApp and a re-check action (D093). Any staff member may register member phones; managers revoke admission and set active/inactive in the app. Seed the first manager directly and audit changes (D094).
- Store E.164 numbers and support non-Israeli numbers/international delivery. One member per phone; no shared phones or profile switching (D095).
- Staff complete SMS on every sign-in; a registered passkey may replace it (D096). Offer optional passkey enrollment after sign-in; optional enrollment does not remove the product capability.
- Lost phone/all credentials: manager verifies ID in person and updates the record in the app, revokes old sessions/passkeys and audits the recovery. No self-service recovery for that case (D097). Ordinary password-reset email remains part of D091.
- Inactive members retain existing appointments/history and notices, with a rejoin prompt. Nobody may make new bookings for them until reactivated; existing appointments are not auto-cancelled (D098). Pilot activity is manually maintained; later use the authoritative membership backend.

## Identity, admission and grants

Google/email-password/Apple establish an account identity; SMS proves possession of the bound phone. Neither grants activity or staff privileges. Verified phone links to a staff-registered member record; customer identity remains distinct from authentication and organization/branch-scoped staff grants. Roles are trainer, consultant, receptionist and manager (D090).

All routes require the same initial phone/admission checks. Preserve an account with an unlisted phone without exposing member records. Do not auto-merge by matching names/emails or implement Google and SMS as independent logins that switch accounts. Safe method linking/unlinking, conflicting identities and recycled numbers still need technical rules.

## Android, iOS and web flow

Sign up/sign in -> Google or verified email/password (Apple when ready) -> bound one-time six-digit phone verification -> registered-phone lookup -> admitted workspace or pending with WhatsApp/re-check. Subsequent staff sign-ins require SMS or a registered passkey (D096). Offer optional passkey setup on the established account. Recheck admission, activity and staff rights on protected operations, including existing sessions.

Inactive users keep existing appointments/history/notices and see rejoin contact information. Unlisted phones, revoked admission and inactive members are distinct states. Unknown/unavailable status is not evidence of inactivity. Member activity must not silently revoke an unrelated employee workspace; apply its separate current staff grants.

Challenge TTL, resend/attempt limits, recent-authentication rules, stable passkey RP/domain/native associations, additional/removable credentials and detailed provider-session handling still require design. Manager recovery is settled by D097, while its implementation must prove session and credential revocation. Rejoin does not add billing.

## Earlier primary research and proposed-provider fit — not re-verified October 18

Google documentation recommends validating ID-token signatures/audience/issuer/expiry and using stable provider `sub` identity rather than email as the account key. It also distinguishes authority over Gmail/Workspace email from third-party email ownership. Our application still needs its own membership/admission link. [Google verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [OIDC identity](https://developers.google.com/identity/openid-connect/reference).

Passkeys need a stable relying-party domain, server challenges and verified credential signatures/origin/RP identity; native apps need domain association. They are not merely “remember this phone” or locally enabling Face ID. Lost-device, synced credential, additional credential and removal/recovery flows need testing. [Passkey guide](https://developers.google.com/identity/passkeys/developer-guides), [server verification](https://developers.google.com/identity/passkeys/developer-guides/server-authentication).

The previously proposed Supabase Auth documents Google and phone sign-in, and now documents passkeys as **experimental with explicit opt-in**. Therefore it is a candidate, not a reliability-approved solution for this whole flow. Its exact React Native/Expo passkey integration, secure Google-to-phone binding and SDK maturity require evaluation. Changing the RP domain after enrollment breaks existing passkeys according to its documentation. Do not assume a browser WebAuthn call supplies native support. [Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [phone](https://supabase.com/docs/guides/auth/phone-login), [experimental passkeys](https://supabase.com/docs/guides/auth/passkeys).

Google's Firebase phone-auth guidance notes that phone possession can transfer between users; this is a useful phone-recycling/recovery risk to test, not a selection of Firebase. SMS abuse/rate limits, consent wording, Israeli delivery and sender costs need current validation before provider selection. No SMS supplier, country tariff or live project selected. [Phone guidance](https://firebase.google.com/docs/auth/android/phone-auth), [limits](https://firebase.google.com/docs/auth/limits).

Apple App Review 4.8 applies conditions to third-party primary-account login such as Google and lists exceptions. Our app is not automatically exempt merely because a gym is a business. Evaluate the actual login design and equivalent privacy-preserving login requirement before iOS release; don't claim either that Apple login is automatically required or that email links satisfy every condition. Apple is selected for later SDK setup by D091; re-verify release requirements before iOS submission. This older research is not a current policy certification. [Apple review](https://developer.apple.com/app-store/review/guidelines/).

## Required planning/validation additions

Validate all sign-up routes and registered-phone admission, pending/re-check, international E.164 uniqueness, wrong/expired/replayed OTP, bounded resend/attempts and direct-provider endpoint enforcement. Cover staff SMS at every sign-in/passkey replacement, optional enrollment, manager in-person recovery and revocation, inactive retained records/notices and denied new bookings by every actor. Test tenant/account/device isolation and account-link conflicts without automatic name/email merges. These are planned checks, not tests already passed.

Open: SMS/email/auth supplier and international delivery/costs, native SDK/passkey maturity, stable RP/domain ownership, challenge limits, recycled phones and safe account-link/unlink conflicts. No provider or resource selected; planning is not implementation readiness.

## Pilot notification boundary — D108–D116

Members receive reminders 24 h and 2 h before an appointment; offsets already passed at booking are skipped (D108). Reminders due 22:00–07:00 Asia/Jerusalem wait until 07:00; staff-caused change notices are immediate (D109). Use push plus an in-app notification inbox; SMS is only for sign-in codes (D110). Notify members when staff book/move/delete and at 1 workout left and 0; notify trainers when trainees self-book, and trainers/consultants before their availability lock (D111). On automatic publication, notify assigned trainees of trainer slots and receptionists of consultant availability (D112). Exact pre-lock reminder lead time, privacy and expiry/retry behavior remain to specify. Inactive members retain notices (D098); inbox and target access stay tenant/account/device scoped. In the pilot, trainers have a per-appointment action opening WhatsApp with a prepared reminder to the trainee (D116). Opening is not sending or delivery; no WhatsApp Business API in the pilot.
