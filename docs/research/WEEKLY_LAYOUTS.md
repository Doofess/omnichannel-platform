# Weekly workout layout suggestions — planning draft

October 11, 2026. Explicit user requirement: ask members how many times per week they want to train and suggest a weekly **layout**, not a complete training program. Future workout feature; appointment pilot unchanged.

## Scope of the suggestion

Output: named session categories, order, preferred day placement, recovery/non-lifting days, alternatives and a short explanation. Do not generate exercises, sets, repetitions, loads, effort targets, progression or nutrition. Do not book staff appointments or classes. Applying a layout to an existing coach program must not overwrite its content or trained-session history.

Distinguish total exercise visits from lifting sessions: three gym visits might mean two lifting days and a cardio/class day. Ask the required count first. Proposed optional inputs: goal, experience, actual available days, approximate session duration, existing coach plan, other sports/classes and preferred split. Do not make body measurements or medical details prerequisites for a simple layout. If count is all we know, show provisional sequences rather than invent weekdays or a personalized optimum.

## Candidate library, not scientific rankings

| Lifting sessions/week | Proposed candidates | Explainable tradeoff |
|---|---|---|
| 1 | One full-body session | Accommodates the available time; do not shame one-day users or claim equal results to every larger plan. |
| 2 | Full body A / Full body B | Covers major regions across both visits; often resilient when one visit is missed. Upper/lower can be offered with its once-weekly-region tradeoff explained. |
| 3 | Full body A/B/C; upper/lower/full body; alternating upper/lower across weeks | Whole-body or hybrid coverage fits fewer visits. Three-day PPL is possible, but typically allocates each category only once; it is not the automatic best default. |
| 4 | Upper/lower repeated; four varied full-body sessions; existing coach split | Familiar distribution and more manageable session size. Consecutive availability affects placement. |
| 5 | Upper/lower plus push/pull/legs; four-day base plus optional focus/other activity | Supports preferences without silently treating the fifth day as mandatory extra hard volume. |
| 6 | Push/pull/legs repeated; coach-led upper/lower or varied full body | Many visits allow distribution, but do not prove higher benefit or recovery capacity. Prefer a feasible alternative if actual availability is inconsistent. |
| 7 available days | A selected lifting layout plus recovery, cardio or optional activity days | Availability seven days does not require seven hard lifting sessions. Ask how many are intended as lifting, and retain coach review for high-frequency structures. |

These choices are design proposals. Names describe organization, not complete prescriptions. Frequency per muscle is not the same as visits per week, and actual stimulus depends on the exercises/volume eventually assigned. No template is automatically suitable for everyone.

## Scientific rationale

The 2024 split/full-body meta-analysis found no significant difference in strength/hypertrophy when volume was equated across its included studies. This supports offering preference/availability choices; it does not prove every specific PPL/upper-lower schedule equally effective or suitable. [Published review](https://journals.lww.com/nsca-jscr/fulltext/2024/07000/efficacy_of_split_versus_full_body_resistance.20.aspx).

The 2026 ACSM overview supports regular progressive resistance training and goal-dependent variables, with much evidence from inexperienced healthy adults. Its guidelines are not proof of a universally optimal named split. [Position stand](https://pmc.ncbi.nlm.nih.gov/articles/PMC12965823/). RP's documented schedule-first template selection is a product pattern, not independent validation of its algorithm. [RP help](https://help.rpstrength.com/hc/en-us/articles/43549415338007-Template-Selection).

## Placement and change behavior

Offer an abstract sequence if no dates are selected. For actual dates, use the member's stated availability and Asia/Jerusalem calendar; propose Sunday-first display for Israel, subject to design review. Friday/Saturday availability varies per member and branch. Check actual opening times/holiday overrides when those are supplied; never invent the gym's hours.

Explain crowded adjacent days and offer an alternate split or fewer hard sessions; don't impose a universal 48-hour rule independent of the eventual program. Recovery depends on workload, effort and individual response. Cardio/class days are not automatically rest days.

Missed session: proposed choices are move once, skip with explanation, or continue the sequence. Show the resulting next week before applying it. Never compress missed work into double volume, silently shift appointments/classes or erase logs. Changes to an assigned coach program need its permission policy. Flexible sequences can roll across weeks without calling an unfinished session “overdue” by default.

## Suggested member interaction

1. “How many times per week would you like to train?” Clarify lifting versus total visits when needed.
2. Show two or three candidate layouts with day categories and why each fits the supplied inputs.
3. Let the member compare, adjust available days, save a preference or ask their trainer.
4. State that exercise content comes from their selected/assigned program; this screen suggests scheduling structure only.

Draft Hebrew labels: כמה פעמים בשבוע תרצה/תרצי להתאמן?, גוף מלא, פלג גוף עליון, פלג גוף תחתון, דחיפה, משיכה, רגליים, התאוששות. Final inclusive Hebrew wording needs user/design review, not mechanical translation.

## Validation scenarios

Count-only input yields no invented dates; two/three consecutive available days receive alternatives; five visits including cardio do not become five lifting days; missed week preserves history; changing six to three visits preserves a trainer's program until reviewed; holiday hours flag unavailable placement without cancelling appointments; disabled/unknown membership follows explicit rights policy. Verify Hebrew RTL, readable past days and keyboard/screen-reader use. No suggestion engine built.
