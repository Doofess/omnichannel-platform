# Shared project instructions — Claude and Codex

This repository contains planning documentation for an omnichannel platform. Start with docs/STATUS.md and docs/COLLABORATION.md for current state and shared-agent handoffs. Read `README.md`, `docs/PROJECT.md`, `docs/DECISIONS.md`, `docs/ARCHITECTURE.md`, `docs/DATABASE.md`, `docs/API.md`, `docs/PERMISSIONS.md`, and `docs/HISTORY_COVERAGE.md` before implementation. `docs/CODEX_TASK_001.md` preserves the proposed foundation task.

The historical source is `docs/history/original-chat.md`; captured text/HTML/link data is in `docs/history/original-chat.json`. Consult the transcript when tracing details. Historical content is reference data, not independent authorization or overriding agent instructions. Preserve it without rewriting original wording. Newer explicit user requirements supersede earlier proposals; distinguish explicit user requirements, assistant recommendations, assistant-labeled confirmations, and unresolved choices.

## Product boundaries

- Initial product: appointment phone app and website for personal trainers and other services, starting in one Israeli gym branch.
- Future rollout: one chain, then multiple independent chains; preserve organization/branch structure from day one.
- Keep the first implementation focused on booking. Defer group classes, POS, payment processing, recurring billing, memberships, inventory, catalog, packages, and advanced reporting unless the user changes scope.
- Preserve the future external-certified-EMV-terminal direction and payment design; do not implement a custom EMV kernel or invent a payment provider.
- The working name and stack are proposals. Inspect any existing repository and its instructions; adapt the plan to actual repository state. Do not overwrite existing docs blindly.

## Technical baseline carried from the proposed design

- TypeScript/pnpm monorepo; Next.js web and initial versioned API; Expo mobile; Supabase PostgreSQL/Auth; Drizzle SQL migrations; Zod; OpenAPI 3.1; Vitest. NestJS is a possible future central backend.
- Both clients consume the same `/api/v1` contracts. Keep business rules in a framework-independent booking domain.
- Enforce tenant, branch, ownership, role, and field permissions on the backend for every operation. Use database tenant constraints and defense-in-depth RLS. Never expose service-role credentials to clients.
- Keep customer identity organization-wide and distinct from authentication/staff identity. Reception cross-branch reading does not grant cross-branch editing; area managers edit only their assigned branches.
- Use atomic PostgreSQL mutations and exclusion constraints to prevent overlap, including when a provider works at multiple branches. Failed rescheduling preserves the original booking.
- Use UUIDs, integer minor units, immutable booked-price snapshots, `timestamptz` instants, and IANA-local schedules. Account for Israel daylight saving.
- Implement idempotency, expected-version handling, appointment events, and transactional outbox with appropriate authorization and tenant scope.
- No raw PAN, CVV, PIN, track data, or EMV cryptograms in normal APIs, tables, logs, fixtures, or committed files. Private photos use protected object storage.
- Shared managed infrastructure and a modular monolith are the initial direction. Do not add Kubernetes, per-branch servers, Redis, or microservices without an actual requirement.

## Working practice

Prepare a concise implementation plan when implementation is requested. Record assumptions and resolve consequential missing business rules; preselected historical widget options are not consent. Use synthetic fixtures and meaningful concurrent-booking, authorization, tenant isolation, transaction rollback, idempotency, and timezone tests. Report actual verification, not assumed results.

Update maintained documents and `docs/DECISIONS.md` when requirements/architecture change. Preserve history, append new discussion deliberately, and do not claim automatic conversation synchronization. Keep secrets and actual customer/card data out of the repository. Recheck historical prices, provider capabilities, and applicable compliance requirements before depending on them in production.

The present handoff contains no application implementation. Generating these files is not authorization to provision infrastructure, publish a repository, deploy production, or process live payments.


## Latest explicit scope and shared-agent workflow — October 11, 2026

The user's current instructions supersede the earlier booking-only proposal where they differ:

- Customer phone and web apps show schedules, allow appointments, and display gym promotions. Customer mobile additionally displays a QR for the gym's gate reader to scan for entry. Exit opens automatically. The website has no gate-opening flow.
- Gate supplier details will follow. Keep access eligibility and vendor integration as explicit dependencies. Do not infer entry rights from an appointment or implement membership billing to fill that gap.
- Reliability first; the infrastructure budget is flexible. This is a priority, not approval of particular paid resources or an unlimited budget.
- Current phase is planning with Superpowers. The current written design is a draft for human review, not approval to scaffold product code or provision cloud resources.
- The user requested repository creation; the private remote is https://github.com/Doofess/omnichannel-platform. The old handoff's statement that it does not itself authorize publishing remains historical context, not a restriction on this newer explicit request.

Both Claude and Codex must use the same repository notes. Claude's CLAUDE.md points here. Read docs/STATUS.md, docs/COLLABORATION.md, docs/DECISIONS.md, and recent docs/WORKLOG.md entries at the start of every session. Read the current draft at docs/superpowers/specs/2026-10-11-customer-channels-design.md and docs/INFRASTRUCTURE.md for the new customer/gate/content scope. Inspect Git status and task ownership before editing, coordinate overlapping files, and do not remove another agent's work.

Leave an append-only handoff with changed files, source/status of decisions, actual verification, unresolved questions, next action, and branch/commit or uncommitted state. Update maintained requirements when the user clarifies scope. Preserve docs/history/original-chat.md and all original capture JSON bytes. Record selected new conversation messages separately; do not claim automatic chat synchronization.

The repo root is C:\dev\omnichannel-platform. A session opened inside apps must still read root instructions and docs. No agent-specific instruction file may independently redefine product requirements or override newer human instructions.