# Future main application — POS, CRM, appointments and CTI

October 13, 2026, Asia/Jerusalem. Explicit scope clarification; planning only. This does not expand or authorize building the appointment-only pilot.

## Confirmed user direction

- The future main application is the POS and CRM application.
- It also includes all features of the appointment application. The separate pilot's individual appointments/notifications are the first increment, not the complete main-app scope.
- It also acts as a CTI telephony system.
- The gym currently uses **Voicenter**, identified by the user.
- Staff can initiate calls from inside the POS/CRM application. The interface must support this workflow; the actual calling technology is not selected.

CTI means computer–telephony integration. The user supplied the provider name and intended workflow; no Voicenter account, contract, API, license, SDK or existing configuration has been inspected. These notes do not claim any particular provider feature is available in the gym's plan.

## Product and implementation boundaries

Keep the [appointment-only pilot](pilot/README.md) unchanged. Classes, employee schedules, gym-hours/broadcasts, gate entry and training-program features retain their separately recorded phases; inclusion in the future main application does not pull them into pilot acceptance.

The main application's platform remains undecided: do not assume it is a web app, choose a desktop framework, or make a native/member app expose POS/staff controls. Shared business capabilities need deliberate role/channel designs. Future main-app calling is separate from the branch's regular WhatsApp contact action and future WhatsApp Business reminders. Voicenter's telephone numbers are not presumed to be the supplied WhatsApp number.

Preserve organization/branch isolation, customer identity separate from authentication, current staff grants and the future certified external-EMV-terminal direction. CTI does not require a custom payment engine, membership billing in the pilot, or new infrastructure now.

## Proposed architecture direction — not a selected implementation

Reuse the authoritative appointment/customer records and business rules through stable backend contracts rather than maintain unrelated copies in the main app. A telephony integration boundary can translate provider events and call operations into scoped CRM activity. Logged-in staff, telephone agent/extension, organization and branch mapping need explicit authority; matching an incoming phone string alone must not expose a private member card.

Keep call initiation, provider acceptance, ringing, connected, ended and failed distinguishable if supported by the verified integration. A click is not proof that a call connected. Review ambiguous timeouts/retries so a repeated action does not accidentally start multiple calls. Integration details, event models and exact state guarantees remain unchosen.

The call UI, provider transport/media handling and CRM data are separate design concerns. Do not select WebRTC, SIP, an embedded softphone, a local connector or a click-to-call API without checking the chosen client platform, Voicenter's current documentation and the gym's actual account. No secret telephony credentials belong in clients or Git.

## Open for later planning

1. Exact Voicenter account/product, permitted APIs/integration access, administrator and agent/extension setup, existing numbers and branches.
2. What “call from the app” means operationally: conversation/audio inside the app or initiating a call through an existing desk phone/headset/softphone. Both are possible design categories, not claims about this account's capabilities.
3. Incoming-call handling: whether member/lead identification, customer-card popup, call queues, missed-call tasks, transfers or CRM call notes are wanted. These are questions, not confirmed features.
4. Required role and field permissions, shared/family/unknown phone matches, call/contact permissions and number-change handling.
5. Whether call history, recordings, transcription or analytics are required. None is inferred from CTI; define data access/retention and applicable requirements before collecting such data.
6. Main-app platform/devices, branch-network outage behavior, telephone fallback, support ownership and reliability targets.

Next: inspect provider documentation and actual gym setup when researching the CTI design, then describe outbound and any requested inbound journeys. No calls, account access, provider contact, resources, integration or product implementation performed.
