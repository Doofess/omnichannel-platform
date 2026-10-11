# Pilot authentication and membership access — latest design draft

October 11, 2026, Asia/Jerusalem. **Planning only.** Latest explicit requirements supersede earlier statements that all SMS work is future-only. The appointment-only pilot still excludes classes, gate entry, shifts and hours/broadcast UI.

## Confirmed user choices

- Offer **both** the existing approved-email magic-link option and **Google sign-in followed by SMS OTP verification** in the pilot.
- After successful sign-in, suggest creating a passkey for future logins. This is optional enrollment, not a forced prerequisite.
- Users who are no longer active gym members can still sign in, but most member features are restricted and the app prompts them to rejoin.
- Pilot active-member status is set manually by authorized operators. In the future, it comes from the authoritative membership backend.

Six-digit SMS format carries forward from the user's earlier requirement; final challenge expiry/resend/attempt values remain open. Manually approved pilot admission and manually set active-member status are separate facts. The latest choice adds Google/SMS; it does not automatically admit every Google account or turn social signup into gym membership.

## Separate identity, admission, membership and staff grants

| Fact | What it establishes | What it does not establish |
|---|---|---|
| Google identity | Successfully verified provider account identity | Owns a member phone, pilot approval or paid membership |
| Email magic link | Email possession under the selected admission flow | Membership activity or staff authority |
| SMS OTP | Proof of phone possession for a bound verification attempt | That a phone maps to this member or the member is active/paying |
| Passkey | A server-verified credential for an existing linked platform account | Permanent member/staff rights or current phone possession |
| Pilot approval | Trusted authorization to participate in this pilot | Active membership or provider/manager grants |
| Active membership | Trusted manually maintained pilot flag, later authoritative membership status | Identity proof or staff privileges |
| Staff capabilities | Explicit current booking/contact/admin scope | Granted by Google, department name or member active flag |

The backend must link the verified identity/phone to an existing approved pilot/customer record deliberately. Google email matching or a client-submitted member ID is insufficient as the sole linking rule. Keep account identity and organization-wide business member/customer records distinct. A member's inactive status should not automatically disable an unrelated authorized employee workspace; employment/staff grants require their own policy.

## Proposed flow across Android, iOS and web

```mermaid
flowchart TD
  Start[Sign in] --> Email[Approved email magic link]
  Start --> Google[Google identity verification]
  Google --> SMS[SMS OTP bound to this identity and phone]
  Start --> Key[Previously enrolled passkey]
  Email --> Account[Trusted linked platform account]
  SMS --> Account
  Key --> Account
  Account --> Rights[Current pilot admission and membership check]
  Rights --> Active[Active: authorized appointment features]
  Rights --> Limited[Inactive: restricted member area and rejoin prompt]
  Rights --> Pending[Unlinked or unapproved: restricted pending access]
  Active --> Offer[Optional passkey setup after sign-in]
  Limited --> Offer
```

Pending/unapproved screen behavior and whether it constitutes a limited provider session or platform account need final definition. An inactive **known/admitted** member is distinct from an unknown phone or unapproved Google account. Do not interpret inactive-login allowance as authorization to browse the pilot's records.

Proposed Google sequence: validate the provider response, maintain a bounded pending verification session, collect/normalize the phone, issue/verify its OTP, bind the result to that same account/attempt, then resolve trusted customer/pilot linkage and current rights. Never implement this as two independent sign-in calls that accidentally switch to a different phone-only account. Exactly how the auth provider supports bound phone verification or step-up authentication must be verified before selecting it.

The email option remains available because the user selected both. Whether email-only users must verify/link a phone before particular features or passkey enrollment is still open; do not silently make email a bypass around a required phone-linking policy. All options perform the same backend admission/activity/record-access checks.

Future passkey login is intended to avoid redoing the initial sign-in steps, while current membership access is still checked. Whether SMS is repeated for risky recovery, phone changes or sensitive operations remains open; no requirement to send SMS on every passkey login is inferred. Passkey enrollment requires an established verified account and explicit consent, with recent-authentication checks before account/security changes.

## Inactive access and rejoining

Confirmed: inactive members can authenticate, most features do not work and a rejoin prompt appears. Exact feature matrix is unresolved. Proposed retained access: account/security settings, support/contact/rejoin information and clearly defined permitted history. Appointment list/detail/change access and notifications for existing future appointments need an explicit policy; do not erase bookings, history or push destinations as a side effect of flipping the membership flag.

Membership-dependent APIs check trusted current status on every operation, including after email, Google/SMS or passkey login and after a status change during an existing session. Do not trust cached token claims or a frontend boolean as the final authority. Operator changes are tenant-scoped, audited and versioned. Backend status unavailable/unknown is not the same as inactive; show a verification-unavailable state and safely restrict dependent actions without falsely claiming membership ended.

Rejoin prompt is a user requirement, not approval for payments/membership billing. Proposed pilot action: contact the gym/authorized operator. A future integrated renewal flow can be decided when billing work is requested. Account deletion/security revocation and membership lapse are distinct lifecycles.

## Primary research findings and proposed-provider fit

Google documentation recommends validating ID-token signatures/audience/issuer/expiry and using stable provider `sub` identity rather than email as the account key. It also distinguishes authority over Gmail/Workspace email from third-party email ownership. Our application still needs its own membership/admission link. [Google verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [OIDC identity](https://developers.google.com/identity/openid-connect/reference).

Passkeys need a stable relying-party domain, server challenges and verified credential signatures/origin/RP identity; native apps need domain association. They are not merely “remember this phone” or locally enabling Face ID. Lost-device, synced credential, additional credential and removal/recovery flows need testing. [Passkey guide](https://developers.google.com/identity/passkeys/developer-guides), [server verification](https://developers.google.com/identity/passkeys/developer-guides/server-authentication).

The previously proposed Supabase Auth documents Google and phone sign-in, and now documents passkeys as **experimental with explicit opt-in**. Therefore it is a candidate, not a reliability-approved solution for this whole flow. Its exact React Native/Expo passkey integration, secure Google-to-phone binding and SDK maturity require evaluation. Changing the RP domain after enrollment breaks existing passkeys according to its documentation. Do not assume a browser WebAuthn call supplies native support. [Google](https://supabase.com/docs/guides/auth/social-login/auth-google), [phone](https://supabase.com/docs/guides/auth/phone-login), [experimental passkeys](https://supabase.com/docs/guides/auth/passkeys).

Google's Firebase phone-auth guidance notes that phone possession can transfer between users; this is a useful phone-recycling/recovery risk to test, not a selection of Firebase. SMS abuse/rate limits, consent wording, Israeli delivery and sender costs need current validation before provider selection. No SMS supplier, country tariff or live project selected. [Phone guidance](https://firebase.google.com/docs/auth/android/phone-auth), [limits](https://firebase.google.com/docs/auth/limits).

Apple App Review 4.8 applies conditions to third-party primary-account login such as Google and lists exceptions. Our app is not automatically exempt merely because a gym is a business. Evaluate the actual login design and equivalent privacy-preserving login requirement before iOS release; don't claim either that Apple login is automatically required or that email links satisfy every condition. No extra login method is selected through this note. [Apple review](https://developer.apple.com/app-store/review/guidelines/).

## Required planning/validation additions

Test identity linking across existing email and new Google accounts without duplicate members or account takeover; Google cancellation/wrong account; wrong/expired/replayed OTP; resend/attempt limits and phone changes; completion on a different device; passkey enrolment dismissed/failed, wrong origin/challenge, synced/new device and recovery; inactive login and active-to-inactive mid-session; manual operator activity changes; unknown source state; staff/member separation; all platforms and Apple login-policy classification. These are planned checks, not tests already passed.

Open: exact inactive-feature/notification policy, staff authentication, phone requirement on the email route, Google/phone/member linking authority, repeat-SMS policy, rejoin destination, passkey recovery/removal, RP domain and supplier/SDK maturity. Keep this design draft distinct from implementation readiness.
