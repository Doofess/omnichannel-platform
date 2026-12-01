# Domain Docs

How the engineering skills consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/DECISIONS.md`**: this repo's ADRs. Each numbered row (D001 onward) is one decision with its source; later rows supersede earlier ones. The file is long: grep it by topic or D-number and read the rows that touch the area you're about to work in.

If `GLOSSARY.md` doesn't exist, **proceed silently**: don't flag its absence or suggest creating it. `/domain-modeling` (reached via `/grill-with-docs` and `/improve-codebase-architecture`) creates it lazily when a term actually gets resolved.

## File structure

Single-context (no `GLOSSARY-MAP.md`; the apps and packages share one gym-appointments language):

```
/
├── GLOSSARY.md
├── docs/DECISIONS.md        ← the ADRs: one D-row per decision
├── apps/                    (android, api, desktop)
└── packages/                (booking-domain, api-contract, client-core, …)
```

There is no `docs/adr/` folder; don't create one.

## Recording a decision

Where a skill says "write an ADR", add the next D-row to `docs/DECISIONS.md` instead, but only for a product decision: what the app does and who may do what. Setup, process and implementation choices get no D-row; they live in the spec issue and the agent wiki. Rows stay in numeric order and each records its source (the user's own words, a recommendation, or an open choice). Implementation notes go under "Implementation notes (not new rules)". `.claude/rules/docs.md` holds the editing rules (line endings, manifest).

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag decision conflicts

If your output contradicts a D-row, surface it explicitly rather than silently overriding:

> _Contradicts D380 (visibility follows the acting role), but worth reopening because…_
