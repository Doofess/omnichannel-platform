# History coverage and fidelity report

## Recovered source

Conversation: **Appointment App Cost Estimate**. ID: `6acb8674-30d0-83ed-8b7c-9ebb587e74fa`. Source page: https://chatgpt.com/c/6acb8674-30d0-83ed-8b7c-9ebb587e74fa. Captured October 11, 2026.

The conversation-reading tool initially returned only five recent turns with assistant reference markers and no earlier page cursor. The original chat was then accessed through the user's browser. Overlapping rendered message captures recovered **29 chronological messages: 15 user messages and 14 completed assistant answers**, totaling **83,089 captured text characters** in the selected representations. The first message is the original question about database, domain, and Vercel costs; the last is the request for Markdown files without waiting seven days.

The transcript was assembled from the first 20 recovered messages, an overlapping middle window that includes the detailed booking specification, and the latest seven-message window. Repeated assistant messages were matched by source message IDs; repeated user messages by exact text. Overlap variants are retained in JSON rather than discarded. Chronological roles alternate user/assistant, ending with the last user request.

## What is preserved

- `history/original-chat.md`: each message's exact captured rendered text, including spelling, wording, code, tables as text cells, citation labels, and interactive option labels. Each message is enclosed in a text fence to preserve literal content. Captured link targets are listed separately.
- `history/original-chat.json`: chronological messages, selected text, original captured HTML, available source IDs, direct links, SHA-256 text hashes, and alternate overlapping captures.
- `history/browser-capture-first.json`, `history/browser-capture.json`, `history/browser-capture-latest.json`: original individual capture snapshots, including their per-window ordering and loading state.
- `history/INDEX.md`: a message-by-message navigation index.
- `history/current-handoff-request.md`: the current request and follow-up instruction, separate from original historical messages.

The maintained specifications synthesize the discussion; they are not substitutions for the preserved transcript. No account-wide export was requested or required.

## Limits stated explicitly

This is the recovered **active displayed conversation**, not a byte-for-byte account export or a recovery of every deleted/edited/alternate message branch. Exact original authoring Markdown and per-message timestamps are not guaranteed by rendered DOM capture. Capture HTML preserves markup and available interactive states; diagrams are represented by their rendered labels/markup, not guaranteed standalone visual exports. Text table layout is intentionally retained rather than rewritten in the faithful transcript.

The last assistant answer was interrupted/in progress, with no completed answer available. Its status/preview is not treated as a completed historical answer. Private reasoning is not included. No uploaded attachments were returned by the conversation reader; this does not prove that deleted/hidden attachments never existed. Hidden citation-popover details were not exhaustively captured. Historical prices and legal claims were not newly verified.

Preselected radio choices and rendered assistant checklists are assistant UI/default state, not proof that the user submitted those choices. In particular, proposed booking policy values and “existing terminal/provider” remain unconfirmed. The earlier assistant's statement that memory had been updated is preserved as a statement, not proof of durable synchronization.

## Detail coverage map

| Source messages | Details preserved | Maintained handoff location |
|---|---|---|
| M001–M004 | Initial database/domain/hosting costs, Vercel/Supabase plans, annual totals, single-business scaling, calculator, backups, optional SMS/email/payment costs | COSTS.md; original transcript |
| M005–M006 | 500–1,000 users, user-count ambiguity, storage/auth allowances, pause/backup concerns | PROJECT.md; COSTS.md; DECISIONS.md |
| M007–M010 | Supabase cheapest question; Neon, D1, Turso; Firebase/Firestore versus SQL; AWS/GCP/Azure, realtime/mobile, free tiers, static versus server-rendered hosting | COSTS.md; ARCHITECTURE.md; original transcript |
| M011–M012 | Omnichannel expansion, gyms/studios/spas, memberships/cards/photos/products/prices/barcodes/vendors, shared tenant model, cross-branch resources, Kubernetes versus managed scaling, larger budgets, offline exception | PROJECT.md; ARCHITECTURE.md; DATABASE.md; original transcript |
| M013–M014 | Explicit rollout, Israel, receptionist/area-manager example, role+scope model, raw-card alternatives, tokenization, PCI/EMV/privacy topics, compliance checklist | PERMISSIONS.md; DECISIONS.md; PAYMENTS_AND_COMPLIANCE.md |
| M015–M016 | External EMV choice, terminal/cloud/local adapter, sale/payment workflow, timeout/duplicate protection, internal TypeScript interface, payment records/events, recurring agreements, accounting/receipts, payment tests and open vendor choice | API.md; DATABASE.md; PAYMENTS_AND_COMPLIANCE.md |
| M017–M018 | Move to Codex, repository/docs as durable context, initial broad platform summary | AGENTS.md; README.md; original transcript |
| M019–M020 | Appointment phone/web first; future central-backend channel integration, initial backend needed, mobile/web technology, shared API/identities, early roadmap and class options | PROJECT.md; ARCHITECTURE.md; DECISIONS.md |
| M021–M022 | Trainers/other services; exact detailed v0.3 scope, one-provider domain, all 18 schema tables, exclusion SQL, booking transactions, permission matrix, 13 API endpoints, four contracts/errors, default policies, timezones, refined monorepo, milestones, ten acceptance tests and Task 001 | PROJECT.md; DATABASE.md; API.md; PERMISSIONS.md; ARCHITECTURE.md; CODEX_TASK_001.md |
| M023–M024 | One versus multiple projects, temporary name, monorepo, per-provider deployment projects, environment separation, reasons to split later | README.md; ARCHITECTURE.md; DECISIONS.md |
| M025–M028 | Project/chat import distinctions, preserve full history rather than summary, old export suggestion, history JSON/Markdown, instructions, privacy/private repo, no automatic sync | Original transcript; README.md; AGENTS.md |
| M029 and current request | Create handoff immediately, all requested Markdown files, ZIP, no account export, avoid losing details | This package; current-handoff-request.md |

## Historical conflicts kept visible

Early rough cost headline ($10–$30/month) differed from later paid-stack totals around $46–$47/month. These were estimates with different assumptions, not a single agreed budget. Firebase was discussed for minimizing cost while PostgreSQL/Supabase was preferred for relational maintainability. Early NestJS/Prisma alternatives evolved into Next.js routes/Drizzle for the booking MVP. Group classes appeared in early descriptions but were excluded in the latest assistant specification. Broader platform and payment design is retained even though implementation was narrowed to booking.

`DECISIONS.md` records the remaining uncertainties and distinguishes user statements from assistant-labeled confirmations. A handoff must not silently claim that proposed infrastructure, booking cutoffs, legal determinations, or vendor choices were approved.

## Verification

See `VERIFICATION.md` and `FILE_MANIFEST.json` for generated integrity checks. Those verify captured-source preservation, required files, chronological message roles, essential topic coverage, internal Markdown links, and ZIP byte-for-byte contents. They cannot prove the existence or absence of inaccessible alternate history.
