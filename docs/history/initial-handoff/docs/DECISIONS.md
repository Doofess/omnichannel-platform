# Decisions and unresolved choices

This ledger distinguishes explicit user statements from assistant proposals and assistant-labeled confirmations. Message references link through `history/INDEX.md`. Newer scope supersedes earlier scope without deleting the transcript.

| ID | Topic | Status and provenance | Reason / effect |
|---|---|---|---|
| D001 | Market and rollout | Explicit user M013: Israel, one branch → one chain → different chains | Prepare tenant/branch structure from the outset |
| D002 | Cross-branch customer sharing | Explicit user M013 | Reception cross-branch read; editing limited by branch/managed area |
| D003 | External EMV terminal | Explicit user M015 | POS controls terminal; no custom EMV kernel is requested |
| D004 | Booking first, phone + web | Explicit user M019 | Begin a booking channel that later joins the central platform |
| D005 | Personal trainers and other services | Explicit user M021 | One-to-one appointment domain is the latest proposed implementation |
| D006 | Preserve detailed history and downloadable handoff | Explicit user M013, M027, M029 and current request | Preserve wording and design evolution, no account export required |
| D007 | Group classes excluded initially | M022 assistant-labeled confirmed; no separate explicit rejection captured | M020 class mention is superseded by the latest narrow MVP; clarify if scope changes |
| D008 | No per-branch server / no initial Kubernetes | Assistant direction M012, M016, M022; M022 calls it confirmed direction | Shared managed infrastructure; no branch-count threshold mandates Kubernetes |
| D009 | Modular monolith | Assistant proposal M012/M022 | Stable modules; defer independent services until justified |
| D010 | Proposed stack | Assistant M022 | Expo, Next.js routes, Supabase Postgres/Auth, Drizzle, Zod, OpenAPI 3.1, Vitest, pnpm, Vercel |
| D011 | NestJS/Prisma evolution | Earlier assistant M012: NestJS and Prisma or Drizzle; later M020/M022: Next.js API initially, Drizzle | Do not scaffold two backends merely to satisfy old alternatives |
| D012 | Organization tenant, branches as scope | User sharing/rollout requirement with assistant model M012–M022 | Organization-wide customers and services; tenant consistency and branch authorization |
| D013 | Reservation exclusion constraint | Assistant proposal M022 | Transactional final protection against overlapping provider bookings across branches |
| D014 | Versioned shared API/domain separation | Assistant proposal M020/M022 | Reuse mobile/web contracts when central backend changes |
| D015 | No raw card data | Assistant design principle M014/M016/M018, carried forward | Terminal/provider handles sensitive card interaction; tokens for permitted recurring billing |
| D016 | Payment adapter/orchestrator | Assistant proposal M014/M016 | Provider independence, auditing, retries, reconciliation |
| D017 | Booking-only initial implementation | User M019 with assistant scoped MVP M020/M022 | Defer POS/payments/memberships/inventory/catalog/packages/advanced reporting |
| D018 | One monorepo, neutral working name | Assistant recommendation M024 | `omnichannel-platform`; final brand and actual repository creation not confirmed |
| D019 | 15-minute interval, 30-day window, 2-hour notice, 24-hour cancellation | Assistant proposed widget defaults M022 | Configurable proposals; never interpret preselected options as user approval |
| D020 | Development/staging/production separation | Assistant recommendation M024 | Separate environments before real customer operation |
| D021 | Foundation before UI | Assistant roadmap and Task 001 M022 | Verify database/authorization/booking engine before web/mobile pilot |

## Still unresolved

- Meaning of the early 500–1,000-user estimate; concurrency, expected booking volume, availability objectives, production budget, and traffic profile.
- Final product brand, repository existence/name, stack approval, runtime versions, deployment region, production tier, backups, recovery and data retention.
- Real branch/service catalog, providers, duration/buffers, calendar policy, exception kinds, overnight hours, holidays, ambiguous/nonexistent DST times, and travel time between branches.
- Automatic provider assignment creation contract; appointment lifecycle beyond confirmed/cancelled examples; completion/no-show flow; allowed overrides and price behavior on reschedule.
- Exact customer edit-scope predicate, sensitive-field grants, customer self-edit fields, trainer access, role administration, and prompt revocation strategy.
- Customer onboarding/login method, anonymous browsing boundaries, duplicate customer identity handling, notifications and delivery channels.
- List schemas/pagination, idempotency namespace/retention/concurrency, version semantics, transaction implementation, error body schema, and outbox delivery behavior.
- Selected Israeli acquirer/provider, merchant configuration and existing terminal model; cloud API versus local connector. A preselected “existing terminals” widget is not a submitted user answer.
- Provider sandbox/SDK, lookup when a transaction reference is missing, refund/cancel semantics, partial refunds, tokenization from terminal charges, recurring billing consent and cancellation terms.
- Invoicing provider, actual accounting obligations, PCI scope, acquirer integration approvals, privacy obligations/security classification, and contracts.
- Offline operation and synchronization, later class/capacity model, membership entitlements, inventory costing and cross-branch transfers.

## Historical changes retained

Early conversation explored single-business cost and competing databases. M011 expanded to omnichannel operations; M013 fixed the staged rollout and permission example; M015 chose external-terminal control; M019 narrowed immediate delivery to appointment mobile/web; M021 selected personal trainers and other services; M022 supplied the detailed booking design; M024 recommended one monorepo and a temporary name. M025–M029 focused on preserving the history. The current handoff request supersedes the old suggestion to wait for an account export.

Legal statements and prices are archived, not recertified. Update this file when a real decision changes; retain old reasoning and point to the superseding decision.
