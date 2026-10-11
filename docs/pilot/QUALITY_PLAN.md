# Pilot product-quality plan — research recommendations

October 11, 2026. Recommendations for human review, **not approved acceptance commitments and not tests already run**. Scope: individual appointments and notifications only, Android/iOS/web. The [pilot index](README.md) is the scope boundary; [research](RESEARCH.md) and [sources](SOURCES.md) contain the supporting evidence.

## Priorities and choices

Latest authentication baseline: [both approved login options, optional passkeys and inactive-member access](AUTHENTICATION.md). Earlier email-only rows must be read with this update.

| Priority | Proposed quality requirement | Why / evidence | Reviewable outcome before implementation |
|---|---|---|---|
| P0 | Staff create/move/cancel on web and native; member lists only | User requirement; Acuity illustrates mobile staff tools | Annotated desktop and phone create/move/cancel/details wireframes |
| P0 | Hebrew RTL, readable type colors and grey past days | User requirement; W3C bidi/color/target guidance | Hebrew-first screens with mixed email/phone/time examples and English variants |
| P0 | Correct booking state, concurrency and rollback | Existing domain baseline; OWASP authorization | Explicit mutation/conflict/retry scenarios and confirmed permissions |
| P0 | Both approved login paths, passkey capability and current-access checks across native/web | User requirement; iOS/Android verified-link docs | Handoff diagram for installed/missing app and expired/revoked access |
| P0 | Honest notices and obsolete-reminder suppression | User requirement; Expo/APNs/FCM docs | Notification state model, payload/privacy choices and expiry/reminder rules |
| P0 | Member data access independent of push consent | Platform behavior; Android/Apple permission docs | Denied-permission screen and account/device isolation cases |
| P1 | Release-like Android/iOS and supported web test matrix | Expo/store guidance | Written device/browser/distribution plan, no provisioning yet |
| P1 | Operator support, bounded retries, recovery | Existing reliability priority | Chosen incident owner, sender/push visibility and measured recovery plan |
| P1 | Optional manual WhatsApp reminder | Existing allowed test mode; official click-to-chat | Contact permission, preview/missing-app states and honest action labels |
| Later | Classes, shifts, hours/broadcast UI, gate, wider hubs | Latest pilot scope excludes them | Keep broader docs without pilot navigation/placeholders |

P0 indicates proposed release-blocking importance, not consent to start implementation. None of the research selects a calendar component, authentication supplier or paid service.

## Proposed end-to-end scenarios

### Staff/member appointment flows

1. Approved member opens their upcoming list on Android, iOS and web; only their records appear. A no-appointment screen explains staff scheduling without Book/Create.
2. Authorized trainer creates an appointment for a specific member/type/time on phone and desktop. Service duration and provider identity are authoritative, not changed through manipulated client fields.
3. Two staff race for the same provider interval: exactly one mutation succeeds; the losing form preserves input and explains the conflict. Different providers can book independently. Cross-branch provider overlap is denied.
4. Moving an appointment shows the old/new local time. A conflicting move fails with the original appointment intact. Repeated taps/retries do not create extra appointments or logical notices.
5. Cancel preserves audit and an explicit cancelled state; one logical cancellation event targets the member. A failed mutation emits no success notice. Member change/cancellation capability remains a business decision.
6. Permission revoked or account/branch changed while a detail form is open: save is denied, private caches cleared and no unrelated record is shown. Manipulated record IDs and staff-private fields do not bypass scope.
7. A network timeout after save cannot lead to blind duplicate creation: recover the idempotent request/result and show the current appointment. Online/offline/loading/error states have distinct text.

### Login, links and reminders

8. Approved email magic link works in app installed/not installed, cold/warm start and browser fallback. Expired/used links, wrong account, unauthorized email and approval revoked between send/verify are handled without exposing the approval list.
9. Android/iOS notifications allowed, denied and later revoked all leave appointment data usable. Test foreground, background, locked/terminated state and multiple registered devices. Do not claim every state must deliver at an exact time.
10. Appointment moved/cancelled before a due reminder: old job invalidated, current notice/reminder correct. Provider-accepted old pushes may still arrive; opening always retrieves authorized current state.
11. Duplicate workers/retries, out-of-order notices and temporary provider outages: stable logical delivery keys; bounded expiry/retries; no promise of device exactly-once. Invalid destinations retired; failed delivery does not roll back a booking.
12. Switch account/logout/remove approval, then open a queued notification: no private record/token leakage. Lock-screen copy omits unnecessary private details; logging/analytics never capture link secrets or full contact text.
13. If manual WhatsApp is included: Hebrew message/phone normalized correctly, user reviews/sends outside our app, missing number/session handled and return refreshes current state. Preparation/opening is not labeled delivery.

### Calendar and localization

14. Asia/Jerusalem DST boundaries, midnight/date rollover and device timezone different from gym timezone: displayed day/time and grey past-day style stay consistent. No importing foreign default week/hours policies.
15. Long Hebrew names mixed with Latin titles, email and international phone fields remain legible. Locale switching changes presentation rather than booking instant or permission.
16. Keyboard-only web, VoiceOver, TalkBack, large text, reduced motion and one-handed phone: complete creation/move/cancel without drag, color discrimination or precision tapping. Past records remain readable after days become grey.
17. Dense overlapping events for different providers, empty days and long lists do not freeze navigation or hide current filters. Measure actual pilot volume before selecting complex resource views.

These will require meaningful domain/database and end-to-end tests when implementation is authorized. For planning, first walk the scenarios through synthetic annotated wireframes; do not write implementation-mirroring tests or claim a library passes them.

## Proposed measurement plan

| Metric | Proposed interpretation / target | Limit |
|---|---|---|
| Correctness/security | Zero known duplicate-booking, lost-original-reschedule or cross-user/tenant leaks in acceptance suite | Passing tests is not proof every production case is covered |
| Human task success | Representative members understand their next appointment; staff complete core tasks unaided | Set numeric success/time thresholds after first observations, not from competitor marketing |
| Web responsiveness | Reference p75 LCP <=2.5s, INP <=200ms, CLS <=0.1 | Web field metrics; small pilot sampling may need lab/device checks too; not native metrics |
| Native quality | Record cold/warm startup, navigation jank, crash/hang rates by OS/device/build | Set budgets from actual devices; do not assert universal 60fps/crash-free performance |
| Notice pipeline | Event-to-job and job-to-provider timing, overdue jobs, provider rejection rate | Provider acceptance is not human receipt; separate OS-disabled cases |
| Usability friction | Wrong date/member/provider selections, repeated save attempts, login recovery failures | Use privacy-preserving counts; avoid raw user/session recording by default |
| Support/recovery | Staff can diagnose failed notice vs failed booking; chosen restore drill succeeds | Recovery objectives/incident owner still need selection |

Sources for performance reference: [web.dev thresholds](https://web.dev/articles/defining-core-web-vitals-thresholds), [React Native performance](https://reactnative.dev/docs/performance.md). Notification evidence: [Expo receipts](https://docs.expo.dev/push-notifications/sending-notifications/), [FCM lifetime](https://firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan).

## Planned human research and launch preparation

Proposed initial participants: staff who actually arrange trainer/consultant appointments, a manager/admission operator and members using both Android and iPhone; include varied Hebrew/English confidence and accessibility needs. This is a sampling recommendation, not a fixed statistical study or people already contacted.

Observe: staff booking on behalf of a member while conversing; move to another day; failed move; member login from email; next-appointment lookup; notification permission denial; stale reminder; optional manual WhatsApp. Ask participants to explain what changed, what they believe is confirmed and whom to contact. Record synthetic-task completion/errors/time and anonymized feedback with consent. Avoid leading questions such as “Was that easy?”

Before a real pilot: confirm staff admission/contact scope, service rules, cancellation policy, reminder timing, exact branch calendar constraints, distribution ownership, reviewer access, current store/privacy requirements, chosen infrastructure and support owner. Do not activate accounts, provision services, contact users or send messages during this planning phase.

## Added authentication scenarios for later validation

- Both approved login paths reach the same intended identity; unknown/unapproved identities do not gain admission or staff privileges.
- Google-to-SMS challenge cannot be replayed or reassigned; wrong account/phone, expired code, retries and resend limits have explicit recovery.
- Passkey setup can be declined; challenge/origin/RP verification, multiple credentials, lost-device recovery and credential revocation are planned.
- Membership deactivation is enforced on fresh login and protected requests, including existing sessions; an unavailable membership backend is not automatically interpreted as inactive.
- Known inactive users see permitted account/rejoin flows. Resolve access to existing appointments/history/notifications without automatically deleting bookings.
- Research real Israeli SMS sender/delivery/cost constraints, selected auth/native fit and applicable Apple sign-in requirements before integration.


[End-to-end audit](END_TO_END_AUDIT.md) adds admission/record administration, trusted identity linking, inactive notices, member-overlap policy, provider/service deactivation with future bookings, same-appointment overlapping moves, account/data lifecycle and launch ownership to planning coverage. Final policies and measurable release gates remain unchosen; these cases are not tests already passed.
