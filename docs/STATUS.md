# Current project status

Updated October 11, 2026, Asia/Jerusalem. Phase: planning and design review.

- Private GitHub repository created: [Doofess/omnichannel-platform](https://github.com/Doofess/omnichannel-platform).
- Local checkout: `C:\dev\omnichannel-platform`. The chat initially opened the nested `apps` directory; shared instructions and docs belong at the parent root.
- Existing project is documentation only. `apps/web` and `apps/mobile` have no implementation. No cloud projects, subscriptions, gate integration, or deployment have been provisioned in this session.
- Initial documentation commit/push: pending verification and publication.
- Confirmed latest scope: customer phone and web apps for appointments, schedules, and gym promotions. Phone additionally displays an entry QR for the gate reader; exit opens automatically. Website has no gate-opening flow.
- Confirmed priority: reliability first; infrastructure budget is flexible. This does not approve purchases or an unlimited budget.
- Both Claude and Codex must maintain shared readable notes. See [COLLABORATION.md](COLLABORATION.md).

## Current proposal

[Customer-channel design draft](superpowers/specs/2026-10-11-customer-channels-design.md) and [infrastructure comparison](INFRASTRUCTURE.md) are ready for discussion. Stack, regions, recovery targets, business policies, login method, and gate implementation are proposals or open questions. The user requested planning with Superpowers; no product implementation is authorized by this draft.

Recommended direction: Next.js customer/staff web and initial API, Expo customer mobile, Supabase PostgreSQL/Auth, managed deployment, one monorepo, and one booking domain. QR entry is a separate access-control integration; gym promotions are a small content surface. Membership billing and POS remain deferred.

## Next useful actions

1. Human reviews the written design and infrastructure options; agents record any changes in `DECISIONS.md`.
2. Obtain gate supplier/model, supported QR protocol, and the existing source of membership/entry eligibility. Do not infer eligibility from an appointment or implement billing to obtain it.
3. Confirm what "schedule" includes, pilot services/policies, languages, customer login, and staff access rules.
4. After written-spec review, prepare the implementation plan and choose its execution method. Gate work needs a vendor capability check before any live-hardware implementation.

Latest handoff: [WORKLOG.md](WORKLOG.md). Original proposal and historical source: [PROJECT.md](PROJECT.md), [HISTORY_COVERAGE.md](HISTORY_COVERAGE.md), and `history/original-chat.md`.
