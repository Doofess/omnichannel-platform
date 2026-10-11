# Future workout planner and training-program manager

October 11, 2026. User-requested future planning. The appointment-only pilot does not expand. No product implementation or automatic exercise prescription is authorized. The user's spreadsheet is **one example**, not a universal template; original personal workbook remains outside Git and unchanged.

## Explicit requirements and draft boundaries

Research Coach Platform, RP Hypertrophy and other program/logging tools. Take a sports-science and biomechanics viewpoint. Support varied weekly plans; ask how many times per week the member wants to train and suggest a **weekly layout, not an entire program**. Separate workout self-planning from staff-created appointments: choosing a training day does not book a trainer, class place or gym resource.

Broader builder, assignment, logging, feedback and progression workflows below are planning proposals. Who authors full programs, member editing powers, trainer review and entitlement rules remain open. Nutrition, diagnostics, rehabilitation, automatic billing and AI-generated complete programs are not implied by a workout-planner request.

## Supplied workbook observations

Read-only inspection: one worksheet, five populated headings (day, exercise, set count, repetition target, load), six Push/Pull/Legs-labelled session blocks and 39 exercise rows. The used value region ends at row 45; formatted sheet dimensions extend much farther. It has merged display cells and no formulas, structured tables, validations, hyperlinks or comments. It records a plan, not dated per-set performance history.

Several repetition cells are typed as dates: 27 entries in column D, including D2/D4/D7. Likely Excel auto-conversion of text ranges, but their original intended ranges cannot be established from those dates alone. Flag them for a human-confirmed import; never reverse-convert automatically. Load text mixes kg, paired implement notation, bodyweight and unknown/not-specified values. Missing load is not zero; paired weights need explicit per-hand/total semantics. Session headings occur at block starts and merging does not consistently cover every exercise, so block inference also needs preview.

No personal load list or raw workbook is retained in committed docs. The source file's bytes/hash matched before and after inspection. These observations suggest typed fields, reliable preview/import validation and templates separate from actual logs; they do not establish the program's suitability or expected results.

## Product references

| Reference | Evidence | Useful design lesson / limit |
|---|---|---|
| [Coach Platform](https://www.coach-platform.com/) | Hebrew vendor page describes coach program building, exercise media, member logs, check-ins and automations with approval/activity controls. | Local coach/member language and review workflow. AI savings/retention claims are marketing, not measured evidence for us. No copying media or proprietary algorithms. |
| [RP Hypertrophy](https://rpstrength.com/pages/hypertrophy-app) | Vendor describes templates/custom blocks, progression and feedback on workload/pump/soreness. | Explainable block/feedback workflow for hypertrophy; subjective pump/soreness are not direct growth measurements. Public page has inconsistent template counts/platform rollout text: do not infer actual Israeli native support. |
| [RP template selection](https://help.rpstrength.com/hc/en-us/articles/43549415338007-Template-Selection) | Official help starts with sustainable days/week and distinguishes template types. | Schedule-first onboarding; offer alternatives rather than claim one split is universally best. |
| [ABC Trainerize progression](https://help.trainerize.com/hc/en-us/articles/212130826-Progressing-Regressing-Workouts-with-the-Progressions-Spreadsheet) | Scheduled instances can vary targets; moving/unscheduling can remove progressions. | Distinguish templates, assigned targets and performed results. Preview changes and preserve history; don't copy destructive rescheduling behavior. |
| [Trainerize schedule modes](https://help.trainerize.com/hc/en-us/articles/208688956-Ways-To-Manage-Client-Training-Phase-Schedules) | Structured dates, member-chosen dates and on-demand libraries. | Fixed-calendar and flexible sequence are distinct modes; skipped logging is not proof someone did not train. |
| [Everfit builder](https://help.everfit.io/en/articles/4620515-workout-builder-overview) | Exercise/section library, arrangement, scheduled context and history. | Desktop overview and focused phone editing; regular, timed and circuit formats instead of assuming all activity is kg/reps. |
| [Hevy logging](https://www.hevyapp.com/features/track-workouts/) | Reusable routines versus live sessions, set types, previous values, rest timer and RPE logging. | Fast phone log with previous performance clearly distinguished from new input. Warm-ups are distinct from working sets. |
| [Strong workout help](https://help.strongapp.io/article/229-my-first-workout) | Empty/template session, ordered exercises, set completion, notes/timer/history. | A quiet workout screen with a visible saved state; precise typed fields matter more than a complicated dashboard. |

None installed/tested; product docs establish capabilities, not usable Hebrew or scientific effectiveness. Native/web parity and exports require later validation. Use [sports-science notes](TRAINING_SCIENCE.md) and [weekly layouts](WEEKLY_LAYOUTS.md), not competitor marketing, as the recommendation rationale.

## Proposed flexible domain

```mermaid
flowchart LR
  Library[Exercise definitions and variants] --> Template[Reusable program template]
  Template --> Version[Member assignment and version]
  Layout[Weekly layout or flexible sequence] --> Planned[Planned session]
  Version --> Planned
  Planned --> Actual[Performed session and individual sets]
  Actual --> Review[Member feedback and trainer review]
  Review --> New[New version or explained suggestion]
```

Keep the exact prescription snapshot used by each performed session. Trainer edits affect future assignments according to a reviewed policy, not past logs. Separate completion, partial completion, skipped, moved, abandoned and unlogged states. New sessions can depart from a plan with a reason without silently modifying the reusable template.

Exercise definitions should have Hebrew/English aliases, variant/equipment identity, movement/joints, relevant muscles, unilateral/bilateral, permitted tracking fields, setup/ROM cues and source-reviewed media. Record machine identity/settings where comparisons depend on them. A cable stack number does not imply equivalent joint loading across machines. Program structure supports phases, ordered sessions, sets, rep ranges, duration/distance, rest and optional coach effort/tempo targets without requiring every field.

Performed sets store actual reps/load/time, side when relevant, effort feedback if supplied, warm-up/work/drop/failure tags and notes separately from targets. Bodyweight, assisted and added load need distinct fields. Avoid inventing a user's body mass to calculate volume. Preserve kilograms/seconds/metres as typed values with clear display units, conversion and source semantics.

## Frontend proposals

Member phone: next planned session, clear summary, start/resume, current exercise with optional demonstration, target beside actual entries, previous comparable result, simple completion/rest timer, saved/sync state, finish review. Allow correction/undo and paused sessions; app interruption must not lose work. Desktop: program overview, layout and readable history; staff desktop builder can compare weeks while phone staff uses focused sections with equivalent authorized actions.

Hebrew first with English aliases and mixed-number input. No gesture-only reorder/delete; use explicit actions. Grey past calendar days without muting results. A plan is visible even if reminders are denied. Timers need foreground/background semantics and must not promise precise background notification timing.

Offline set logging is a future proposal requiring encrypted scoped cache, durable queued edits, identity isolation, idempotency and conflict handling. Log capture can be offline; changing memberships, server permissions or publishing a trainer program cannot be assumed offline-authoritative. A second device or trainer edit must not overwrite unsynced personal results.

## Science, privacy and automation boundaries

Use goal/experience/equipment/time preferences to help a coach choose structure. Record evidence and explain which inputs support a recommendation. Workout adherence, pump, soreness, estimated 1RM and tonnage are different signals; none is a direct measure of hypertrophy. Avoid increasing volume indefinitely or treating missing logs as fatigue/misconduct.

Personal performance/feedback/photos are not visible to sales staff or every employee by default. Coach assignment, member consent, branch/tenant scope, access revocation, export and media retention need explicit policy. Training videos require asset rights and controlled storage; do not scrape competitor libraries. Health notes and pain reports need a restricted review workflow rather than automatic diagnosis or progression advice.

Automatic full-program generation is outside the current layout feature. Later suggestions should show their rule, inputs, uncertainty and changes for coach/member review. Stop a progression suggestion when required inputs are missing; offer correction or qualified review rather than a fabricated precision score.

## Future validation

Test novice two-day, busy three-day, trained four/six-day, short sessions, mixed cardio, travel equipment, assisted/bodyweight, unilateral, circuits/timed tasks, missing/ambiguous import, swapped equipment, missed day and interrupted/offline logging. Test shared templates with distinct assigned versions, coach reassignment, inactive-member policy, tenant leakage and member export. Compare completion time/error rate with the existing workflow using synthetic scenarios. No product tests or user study have yet occurred.
