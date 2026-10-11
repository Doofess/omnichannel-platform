# Authentication phases — earlier detailed flow and controlling update

October 11, 2026. Explicit user requirements, not implemented behavior. Continue planning until the user explicitly says they are ready to build.

## Controlling current requirements

The first pilot offers both approved-email magic links and Google followed by six-digit SMS verification, with optional passkey setup. Admission and manually managed activity are separate; known inactive members can log in with restricted features/rejoin prompt. [pilot/AUTHENTICATION.md](pilot/AUTHENTICATION.md) is the current flow. SMS provider/costs are now pilot planning dependencies for the Google path. Staff login/grants and email-route phone requirements remain open.

## Earlier rules — superseded where the current update differs

- Appointment-only pilot: **specific EMAIL addresses are approved manually**, and users sign in using an **EMAIL MAGIC LINK**, selected in the latest submitted answer.
- Future gym-member app: **SMS OTP with six digits**; the phone number must be linked to a gym member in the database for login to work.
- Israeli SMS packages, costs, and implementation research belong to the future member rollout. No SMS supplier is selected.

Use the same customer web/phone identity and backend authorization model. The phone number links to a business customer/member record; authentication identity and customer/staff membership remain distinct. A salesperson as appointment provider is also distinct from a staff authorization role.

## Earlier proposed access phases — current Google/SMS path supersedes pilot row

| Phase | Source of login eligibility | Dependency |
|---|---|---|
| Appointment pilot | Manually maintained approved EMAIL records, scoped to the pilot organization/branches | Authorized operator approves/revokes individual users; email magic-link sign-in |
| Gym-member rollout | Authoritative phone-to-gym-member association | Identify member database, account mapping, integration rights, and freshness |

The pilot allowlist must not silently become public registration or grant live-gym class/entry rights. Define class eligibility separately if classes are exercised in the pilot. Real membership billing, gate hardware, and full membership management remain deferred.

The user specified a **member-linked phone number**, not the exact paid/active/suspended membership condition for sign-in. Do not automatically deny account access based on a billing assumption. Class signup eligibility, membership lapse behavior, and allowed branches are separate rules to clarify.

## Proposed current pilot sign-in flow

1. Customer submits email; server checks manual approval and permitted pilot organization/context. Define consistent email matching without inventing provider-specific dot/plus-address rewriting.
2. For an approved user, send a provider-managed, single-use magic link. Use a generic response for rejected/unknown addresses as well so the interface does not reveal the private approval list.
3. Link verification authenticates email possession; recheck current approval before granting platform access. Protect every application operation with trusted tenant/customer/branch authorization and prompt revocation, including already-authenticated users.
4. Link redirects/callbacks use a strict allowlist and support the authorized web and native app flows. Define expiry, resend behavior, production-capable email delivery, and account recovery. Test app/browser handoff when implementation is authorized.

Pilot approval is not public signup. Do not keep it as a permanent alternative to member-backed rollout unless the user chooses that later. Do not send messages to real users or create pilot records during planning.

## Proposed FUTURE SMS sign-in flow

1. Customer enters phone number. Normalize it consistently to E.164; support Israeli mobile entry without confusing the local leading zero with the international `+972` form. Exact supported-country policy remains open.
2. Server checks real gym-member association and permitted organization/context. The future member-linked phone-only flow is separate from the current pilot's added Google/SMS path; SMS delivery is now required for that pilot path.
3. For an eligible number, initiate a provider-managed six-digit SMS challenge. Prefer suppressing sending to ineligible numbers while returning a generic outward result; do not reveal whether a number is a gym member.
4. Customer submits the six-digit OTP. The selected authentication provider validates the challenge, expiry, attempt limits, and one-time use. A six-digit format check alone is not verification.
5. Server rechecks eligibility before giving access to the platform. An OTP authenticates possession of the phone, not organization/branch/class entitlement. Preserve leading zeroes in the six-digit value rather than treating it as an integer.
6. Protected API operations use trusted current user-to-customer/organization mapping and applicable booking/eligibility permissions. Changing member association must take effect even if an old auth token is still cryptographically valid.

Exact challenge duration, resend delay, verification attempts, limits, logout/refresh behavior, and revocation freshness are design choices, not approved constants. Protect against SMS bombing, brute force, number enumeration, and replay; use provider and application controls rather than an unbounded public SMS endpoint.

## Provider boundary to verify before selection

Supabase Auth is the current stack proposal. Verify pilot magic-link creation/repeated login/redirect/refresh controls against approved emails; future SMS configuration must produce six-digit challenges and permit the required member-linked eligibility enforcement. Do not claim a hook or vendor capability without checking its current documentation and sandbox.

Mobile/browser calls can be reproduced outside the app. A pre-send check in the UI, or a server wrapper around an otherwise permissive public provider endpoint, is insufficient by itself. Verify direct auth endpoints, new-user creation, existing-user login, and resend/verify paths against the pilot/member restrictions. Disable undesired public registration, control creation of approved auth identities, and enforce eligibility on the protected application API regardless of auth endpoint behavior.

Clarify whether the requirement forbids issuing any auth-provider session to an ineligible number or forbids gaining platform access. The final design must meet the required boundary and account for revocation; a valid provider session does not automatically satisfy gym authorization.

No real approved-email list, customer numbers, magic-link secrets, OTP values, SMS credentials, or live tokens belong in Git. Store operational approval/member data in the chosen database after implementation, with appropriate admin capability and audit history. Challenge generation/verification should stay with the selected auth provider where possible; do not casually add a custom auth service. Do not route OTP values or magic-link secrets through the ordinary booking notification outbox.

## Earlier operational choices — SMS deferral/cost exclusion superseded

Current: pilot email approval owner/process, email matching, auth-provider controls, production email sender, callback/deep-link handling, staff sign-in, link expiry/resend/revocation, and account recovery. Future: SMS supplier/Israeli coverage, packages/prices, country support, six-digit configuration, member phone linking across chains, phone changes/recycling/shared numbers, and SMS abuse controls. SMS costs are excluded from the current email-based pilot; email delivery costs still need a supplier quote.

## Planned acceptance cases

- Approved pilot email can use a magic link; unapproved email cannot access the platform through any request path.
- Member-linked number can access the appropriate organization; an unrelated number cannot self-create membership/approval.
- An email approved in one pilot organization has no rights in another.
- Magic links expire and cannot be reused; invalid redirects, old/revoked approvals, new-user creation, and repeated login cannot bypass admission controls.
- Wrong, expired, reused, or brute-forced OTP is rejected; retries/resends do not bypass limits.
- Local Israeli and international normalized formats map consistently without duplicate identities.
- Approval/member association revoked between send and verify is denied; already signed-in clients lose application access according to the agreed policy.
- Public auth APIs, client-created users, refresh, and resend cannot grant platform rights outside the allowlist/member rules.
- Account changes and mobile notification registration maintain customer/device/tenant isolation.

These are planning scenarios, not passing tests. No login implementation, email/SMS account, auth project, or approval records have been created.


## Latest appointment-only pilot scope

The user now explicitly limits first-pilot testing to individual appointments and notifications; class signup and gate entry are excluded. Approved-email magic links remain the selected login. Staff admission and booking/contact capabilities remain separate unresolved grants. Native Android/iOS and web callbacks require an explicitly tested handoff; see [pilot research](pilot/RESEARCH.md) and [quality plan](pilot/QUALITY_PLAN.md). Future SMS costs and member-backed class/gate eligibility remain later research.

## Latest authentication update — October 11, 2026

The user explicitly selected **both** approved-email magic links and Google sign-in followed by SMS OTP for the appointment-only pilot. Offer optional passkey setup after successful sign-in. Known inactive members can log in with most member features restricted and a rejoin prompt. Pilot activity is managed manually; future activity comes from the authoritative membership backend. Identity, pilot admission, activity and staff permissions remain distinct.

Read [the controlling pilot authentication draft](pilot/AUTHENTICATION.md). Earlier email-only/future-only-SMS statements are superseded for this added pilot flow. Exact inactive feature rights, email-route phone verification, account linking, recovery and SMS supplier/costs remain unresolved. Current Supabase passkey support is experimental; provider/native fit is a research finding, not a selection or production approval. No authentication integration or SMS resource created.
