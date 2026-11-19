# Trainee colours (L26) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Trainee colours are a trainer-only feature (D469). A trainer, acting as trainer, gives each trainee a private colour on the trainee's page (Android member page, Windows member pane), and each couple of their trainees a private couple colour, set in the partner section of either partner's page. In that trainer's calendars on both apps, acting as trainer, the trainee's personal sessions show the trainee colour and the couple's couples sessions show the couple colour, in place of the type colour. Every other role, and the same person acting in another role, keeps today's type and per-appointment colours. The colour pickers grow from six colours to eleven.

**Architecture:**
- New table `app.user_member_colours` with the key `(account_id, member_id)`, and new table `app.user_couple_colours` with the key `(account_id, member_a, member_b)` (the couple as its canonical member pair, `member_a < member_b`, as in `app.couples`). Both carry organization and branch columns. Row security limits each to the owning account, acting as trainer, in the acting branch. A write needs `app.actor_trains_member` for the member (for a couple: both members, and a live `app.couples` link of that pair).
- The appointment read returns, for a viewer acting as trainer who gives the session, the viewer's trainee colour for the member and couple colour for the pair. A pure domain function picks the layer: a personal session takes the trainee colour, a couples session takes the couple colour (never a partner's trainee colour). `resolveColour` gains this layer, ordered appointment > trainee or couple > type > default, with the sources `trainee` and `couple`.
- The wire colour gains `inherited`, the colour shown without the viewer's own pick for this appointment. Both apps then stop reading `/me/colours` to label "default".
- The single-member body gains `trainee_colour` and `couple_colour`, present only when the viewer acts as trainer and is the member's current trainer (`couple_colour` only while the member has a live couple). The routes `PUT /branches/{branch_id}/members/{id}/my-colour` and `PUT /branches/{branch_id}/couples/{id}/my-colour` write them.
- One palette list (`COLOUR_KEYS`, eleven keys) and one token table feed every picker. A unit test recomputes contrast and colour-blind separation from the tokens.

**Tech Stack:** Postgres 17 (Supabase migrations, RLS), Hono + Drizzle `sql`, Zod/OpenAPI 3.1 with generated Kotlin models, Kotlin/Compose, React/Electron, Vitest, JUnit/Robolectric, `npx -y pnpm@12.4.1`.

**Spec:** D469 in `docs/DECISIONS.md` (L26). It builds on these rows:
- D210: personal colours are private, change no version and send no notice; an appointment's own colour wins.
- D214: curated swatches with light and dark values, no yellow or red, no free wheel.
- D246, D281: "default" first, applied at once, and `null` clears. D246 also approved the six existing Hebrew colour names. D281 describes the Android window as "default" plus the colours as radio rows; the two-column layout below is a Claude ruling within that.
- D380: visibility follows the acting role.
- D133, D124: an old trainer keeps read-only history.
- D205, D224, D315, D322 (D241 is superseded by D315): couples. Staff link two members of the branch directly; a member has at most one partner; both partners have the same current trainer. A link is a row of `app.couples` (`member_a < member_b`); unlinking keeps the row as immutable history, and linking again writes a new row with a new id. A couples session stores `couple_id`, `member_id = member_a` and `partner_member_id = member_b` (`appointments_couple_fk`, migration `20261025000100_couples.sql`).
- D424: the dark grounds are #1F1F1F, #2A2A2A and #303030.
- D431: Android is paired with Windows.
- D408: branch isolation.

The method for checking the colours is `docs/research/APPOINTMENT_COLOURS.md` §4.3.

**Work in:** worktree `.claude/worktrees/trainee-colours` on branch `feat/trainee-colours`, which branches off `docs/change-list-9-decisions`. The session owner creates both before Task 1:

```bash
git worktree add .claude/worktrees/trainee-colours -b feat/trainee-colours docs/change-list-9-decisions
npx -y pnpm@12.4.1 install
```

## Answered 2026-11-19

- **Trainer-only (D469).** Only staff acting as trainer set and see trainee and couple colours. Every other role, including a multi-role person acting as manager or consultant (D137, D380), keeps today's per-type and per-appointment colours.
- **Couples sessions (D469).** Trainers set a colour per unique couple of their trainees, and a couples session of that couple takes it; without one it takes the type colour. There is no "package holder" rule and no partner fallback: the plan reads nothing from `app.package_sales`.
- **Palette (D469).** Eleven colours ("Eleven is fine"); no twelfth (burgundy) colour.

## Review list for the user (approve before merge, as D337)

**Palette.** The order is the picker order. The six existing values are unchanged.

| Key | Light | Dark | Hebrew | English |
|---|---|---|---|---|
| blue | #2B8FD0 | #8FD0F5 | כחול (existing) | Blue |
| navy | #1F2C66 | #6F86E8 | **כחול כהה** (new) | **Navy** |
| petrol | #0B5563 | #9EE3EE | **פטרול** (new) | **Petrol** |
| teal | #00856A | #2FC9A0 | טורקיז (existing) | Teal |
| green | #22611E | #9BE58A | **ירוק** (new) | **Green** |
| brown | #9A6A44 | #C49A78 | **חום** (new) | **Brown** |
| orange | #D55E00 | #F08A4B | כתום (existing) | Orange |
| pink | #D6457A | #C94F86 | **ורוד** (new) | **Pink** |
| berry | #8E3A7E | #D38BC6 | פטל (existing) | Berry |
| violet | #6A4BB5 | #B39CF0 | סגול (existing) | Violet |
| graphite | #5F6368 | #A8ADB3 | אפור פחם (existing) | Graphite |

The six existing Hebrew names were approved in D246 (which settled D214's open items); they are listed for reference only and do not change. Only the five new names are up for approval.

**Contrast of the bar against the page background:**
- Lowest in light mode: blue 3.24 on #F5F5F3.
- Lowest in dark mode: pink 3.11 on #303030.
- All other colours are 3.85 or higher.

**Text on the 16% tinted fill:** 13.9 or higher in light mode and 10.1 or higher in dark mode.

**Closest pair of colours (ΔE00, Machado 2009 simulation at full severity):**

| Mode | Normal | Protan | Deutan | Tritan |
|---|---|---|---|---|
| Light | 14.4 (orange / brown) | 6.3 (graphite / pink) | 7.5 (berry / petrol) | 4.7 (green / petrol) |
| Dark | 10.1 (blue / petrol) | 7.4 (violet / berry) | 7.5 (blue / petrol) | 4.1 (blue / petrol) |

These floors are lower than the ~7 that the six-colour research aimed for. With eleven colours some pairs are bound to be closer. The colour is never the only cue (D210): the name is in the picker, and the type and member name are text on the block. Tritan deficiency is very rare.

Every colour is at least ΔE00 17.6 from the danger colour and 23.7 from the accent #FFC800.

**New copy:**

| Key | Hebrew | English |
|---|---|---|
| `colour.traineeRow` | צבע ביומן | Calendar colour |
| `colour.traineeSheetTitle` | צבע ביומן ל{name} | Calendar colour for {name} |
| `colour.traineeDefault` | לפי סוג האימון | By session type |
| `colour.traineeHint` | הצבע נראה רק לך. | Only you see this colour. |
| `colour.coupleRow` | צבע הזוג ביומן | Couple's calendar colour |
| `colour.coupleSheetTitle` | צבע ביומן ל{name} ול{partner} | Calendar colour for {name} and {partner} |

Reused copy: `colour.row`, `common.retry`, and `colour.traineeDefault` and `colour.traineeHint` on the couple row. There is no other new copy.

## Rulings for the user to overrule (Claude, 2026-11-19)

- **Which sessions take the colour:** only when the viewer acts as trainer (D469), and only on sessions the viewer gives (the provider is the viewer's own staff record).
  - A trainer who is also a manager sees trainee and couple colours only while acting as trainer. Acting as manager, even their own sessions show the type colour.
  - Tours and consultant meetings never take it.
- **Who can write:** only the member's current trainer, acting as trainer; for a couple, the current trainer of both partners (D224, D322), acting as trainer, while the couple is linked.
  - After a reassignment, the old trainer's colours stay on their retained history (D133), but they can no longer change or clear them.
  - The new trainer starts with no colour.
- **What identifies a couple:** the unordered member pair, stored in canonical order (`member_a < member_b`, as `app.couples` and a couples session store it), not the link row's id.
  - One setting per pair: it shows in the partner section of both partners' pages, and setting it on either page changes it for both.
  - After an unlink, the colour stays on the couple's sessions (they keep the old pair), but nobody can change or clear it while the pair is unlinked; the pages no longer show the row.
  - If staff link the same two members again (a new `app.couples` row, D315), the trainer's colour for them comes back. A new partner is a new pair and starts with no colour.
  - The route names the live link id (`/couples/{id}/my-colour`), so a page that is stale after an unlink or relink is refused instead of colouring another couple.
- **Storage:** a second table `app.user_couple_colours` rather than a nullable couple column in `app.user_member_colours`, so each table has a plain primary key and its own write check.
- **Member list:** the list does not carry the colour, because D470/L28 is cutting the list's server cost. A dot on the cards can come with L29.
- **Picker layout:** hue order; on Android, "default" on a full-width row with the colours in two columns below it.

## Global Constraints

- **Rules files:** AGENTS.md and `.claude/rules/*.md` bind every task (`environment.md`, `migrations.md`, `strings.md`, `android.md`, `docs.md`).
- **Colour behaviour (D210, D246, D281):** a colour write bumps no version, writes no outbox event and sends no notice. It takes no Idempotency-Key and no expected version, and the last write wins. `null` clears.
- **Trainer-only (D469):** trainee and couple colours exist only for an account acting as trainer. Row security hides both tables in every other acting role, the reads apply them only when the acting role is `trainer`, the member body carries them only then, and both PUT routes answer NOT_FOUND in any other role.
- **Precedence:** the appointment's own colour, then the trainee colour (personal session) or the couple colour (couples session), then the viewer's type colour, then the kind default. A couples session never takes a partner's trainee colour. A cancelled block keeps its neutral dashed bar. Tours stay violet.
- **Couple key:** a couple colour belongs to the member pair `(member_a, member_b)` with `member_a < member_b`, never to an `app.couples` id. Nothing reads `app.package_sales` for colours.
- **Keys:** the wire carries keys and the apps hold the hex values. An unknown key draws as graphite on Android (`Palette.swatch`). The OpenAPI document keeps the key and source as open enums (`openString`).
- **Generated files** are never edited by hand: `packages/api-contract/openapi.json`, `apps/android/.../api/model/**` and `.../strings/Generated.kt`. Regenerate them with:
  - `npx -y pnpm@12.4.1 openapi:generate`
  - `npx -y pnpm@12.4.1 openapi:kotlin`
  - `npx -y pnpm@12.4.1 strings:kotlin`

  Then verify with `npx -y pnpm@12.4.1 openapi:check`.
- **Kotlin enum names:** `scripts/openapi/kotlin.mjs` (a hand-written generator, not a generated file) names an inline open enum after its property. Today `AppointmentColour.key` is the only open enum on a property called `key`, so it becomes the value class `Key`, used all over the Android app (`Key.BLUE`, `ColourWindow`, `Palette`). A second open enum on `key` (`TraineeColour.key`) would rename both to `AppointmentColourKey` and `TraineeColourKey`, and `inherited` would become a new class `Inherited`. Task 4a therefore adds `NAME_OVERRIDES` entries so all three share `Key`. After every `openapi:kotlin` run, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/` must still have `Key.kt` and no `AppointmentColourKey.kt`, `TraineeColourKey.kt` or `Inherited.kt`.
- **manifest.ts:** never open the whole of `packages/api-contract/src/openapi/manifest.ts`. Find entries with Grep (`setAppointmentColour`, `const AppointmentColour`, `schema: Member`) and edit next to them.
- **Hebrew:** written only with the Edit tool, never through a Bash heredoc. Both catalogs keep the same keys and the same placeholders.
- **Skills:**
  - Load `frontend-design` before any styling or layout change (Tasks 2, 5a, 5b, 6a and 6b).
  - Load `supabase-postgres-best-practices` before the migration (Task 3). Where it conflicts, the project's conventions win.
- **Shared local database:** Tasks 3 and 4b need the local Supabase stack. Tasks 1, 2, 4a, 5a, 5b, 6a and 6b do not.
  - Run `npx supabase status` first, and never stop the stack.
  - Apply the migration with `npx supabase migration up`.
  - Only the session owner runs `npx supabase db reset`, once, in Task 7, after asking the user (it wipes the emulator's sign-in data).
- **Android gate:** worktrees have no `apps/android/local.properties`. Before any Gradle run:
  1. Read `sdk.dir` from `C:/dev/omnichannel-platform/apps/android/local.properties`.
  2. Unescape `\:` and `\\`.
  3. Export it as `ANDROID_HOME`.

  Then run single test classes with `bash "$TEMP/omni-meta/atest.sh" <worktree> '<filter>'`, and the full gate with `bash scripts/android-gate.sh`.
- **Workers** do not commit, push or edit `docs/`. The session owner reviews each task, runs its checks and commits.
- **Data:** synthetic only.

## Review Focus

1. **Trainer-only (D469).** A consultant, receptionist or manager, and a person with trainer and manager roles (D137) acting as manager, never reads, writes or is shown a trainee or couple colour; the same person acting as trainer sees their own sessions coloured.
   - Task 3: `non_trainer_role_cannot_read_or_write`.
   - Task 4b: `put_by_a_non_trainer_role_is_not_found`, `multi_role_viewer_sees_colours_only_acting_as_trainer`, `member_body_carries_colours_only_for_the_trainer`.
2. **Couple identity, unlink and relink (D315, D322).** The colour keys on the member pair. After an unlink the couple's sessions keep it and nobody can change it; linking the same pair again brings it back; a new partner starts with none. A couples session never takes a partner's trainee colour.
   - Task 1: `couples session takes the couple key, never a partner's trainee key`.
   - Task 3: `couple_colour_needs_a_live_couple_of_own_trainees`, `couple_colour_survives_unlink_and_relink`.
   - Task 4b: `unlink_keeps_colour_on_history_and_refuses_change`, `relink_same_pair_restores_colour`, `new_partner_starts_without_colour`, `couples_session_without_couple_colour_takes_type_colour`.
3. **Reassignment (D124, D133).** The old trainer's history keeps the colour, and their PUT is NOT_FOUND. The new trainer's body has `trainee_colour: { key: null }`.
   - Task 3: `ex_trainer_keeps_row_but_cannot_change_it`.
   - Task 4b: `reassigned_trainer_gets_not_found_and_history_keeps_colour`.
4. **Branch and tenant isolation (D408).** A colour row of either table is invisible from another branch context of the same account and from another organisation, even for an area manager.
   - Task 3: `other_branch_and_org_contexts_see_nothing`.
   - Task 4b: `put_through_another_branch_is_not_found`.
5. **Concurrency.** Two PUTs for the same trainee, or for the same couple from both partners' pages at once, both answer 204 and leave one of the two values, with no unique-violation error.
   - Task 4b: `concurrent_puts_both_succeed_and_one_wins`.
6. **An older or newer peer on the wire.** An Android build that meets `source: "trainee"`, `source: "couple"` or an unknown key decodes it and draws graphite. The picker with "default" plus eleven colours fits a 360 dp screen at 1.3 font scale.
   - Task 5a: `ColourWireTest`.
   - Task 5a: `ColourWindowTest.elevenFitAtLargeFont`.
7. **Generated Kotlin names.** `Key` stays the one colour-key class (see Global Constraints).
   - Task 4a: the `kotlin.test.mjs` case and the file check after `openapi:kotlin`.

---

### Task 1 (worker): domain colour rules

**Files:**
- Modify: `packages/booking-domain/src/colours.ts`
- Test: `packages/booking-domain/test/colours.test.ts`

**Interfaces (produces):**
```ts
export const COLOUR_KEYS = ['blue', 'navy', 'petrol', 'teal', 'green', 'brown', 'orange', 'pink', 'berry', 'violet', 'graphite'] as const;
export type TraineeSource = 'trainee' | 'couple';
export type ColourSource = 'appointment' | TraineeSource | 'type' | 'default';
export type TraineeLayer = { key: ColourKey; source: TraineeSource };
// trainee is optional so existing callers keep compiling; omitted = null
export function resolveColour(args: { appointmentKey: ColourKey | null; trainee?: TraineeLayer | null; typeKey: ColourKey | null; kind: string }): { key: ColourKey; source: ColourSource };
/** The trainer-only layer for one appointment, or null (D469). */
export function traineeColour(args: {
  kind: string; viewerGivesIt: boolean; memberKey: ColourKey | null; coupleKey: ColourKey | null;
}): TraineeLayer | null;
```
`viewerGivesIt` is true only when the viewer acts as trainer and the session's provider is the viewer's own staff record (the API computes it; see Task 4b). `traineeColour` works as follows:
- It returns null unless `viewerGivesIt` is true.
- For `trainer_session` it returns `{ key: memberKey, source: 'trainee' }`, or null when `memberKey` is null.
- For `couples_session` it returns `{ key: coupleKey, source: 'couple' }`, or null when `coupleKey` is null. It never uses `memberKey` for a couples session.
- Every other kind gives null.

- [ ] **Step 1: Write the failing tests in `colours.test.ts`.** Keep the existing cases and update any that pin six keys.
  - `palette has eleven keys in picker order and keeps the first six names`
  - `appointment beats trainee beats type beats default`: appointment `pink`, trainee `{green, trainee}` and type `navy` give `{pink, appointment}`. Removing the layers one at a time gives `{green, trainee}`, then `{navy, type}`, then `{blue, default}` for `trainer_session`.
  - `the couple layer reports source couple`: `trainee: {petrol, couple}` with type `navy` on `couples_session` gives `{petrol, couple}`; with appointment `pink` it gives `{pink, appointment}`.
  - `omitted trainee keeps the old order`
  - `trainee colour only on sessions the viewer gives`: `viewerGivesIt` false gives null for both kinds.
  - `consultant meetings and tours take no trainee colour`
  - `personal session takes the member key and ignores the couple key`
  - `couples session takes the couple key, never a partner's trainee key`: `memberKey` `green` and `coupleKey` `petrol` give `{petrol, couple}`; `memberKey` `green` and `coupleKey` null give null.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test packages/booking-domain/test/colours.test.ts`. Expected: FAIL (`traineeColour` is not exported, and the key list differs).
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 test packages/booking-domain`. Expected: all pass. Do not run the full typecheck or the other packages' tests here: `theme.ts` (`Record<ColourKey, string>`) and the strings test need the five new keys, which Task 2 adds. Task 1 and Task 2 are committed together.

### Task 2 (session owner): palette tokens, the colour check, and the copy

**Files:**
- Modify: `packages/client-core/src/theme.ts` (the `palette` of `tokens.light` and `tokens.dark`; the comment "six" becomes "the appointment colours")
- Modify: `packages/strings/src/catalog.he.ts`, `packages/strings/src/catalog.en.ts`
- Regenerated: `apps/android/app/src/main/kotlin/dev/omni/pilot/strings/Generated.kt`; also `packages/api-contract/openapi.json` and `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/{Key,ColourKey}.kt`, because the manifest's colour enums come from `COLOUR_KEYS` and the commit must not leave the drift check red
- Create: `packages/client-core/test/colourMath.ts` (a helper; vitest only collects `*.test.ts`), `packages/client-core/test/palette.test.ts`
- Check: `packages/client-core/test/theme.test.ts` for anything that pins the six palette entries

**Interfaces (produces):**
- Palette hex values exactly as in the Review list table.
- Catalog keys `colour.name.{navy,petrol,green,brown,pink}`, `colour.traineeRow`, `colour.traineeSheetTitle` (`{name}`), `colour.traineeDefault`, `colour.traineeHint`, `colour.coupleRow` and `colour.coupleSheetTitle` (`{name}`, `{partner}`), with the text from the Review list.
- In `colourMath.ts`:
  - `contrast(a: string, b: string): number` (WCAG 2.x)
  - `composite(fg: string, bg: string, alpha: number): string`
  - `deltaE2000(a: string, b: string, vision: 'normal' | 'protan' | 'deutan' | 'tritan'): number`

  Port them from `C:/Users/HighL/AppData/Local/Temp/omni-meta/l26pal/pal.py`. That file holds:
  - the sRGB linearisation (threshold 0.04045, exponent 2.4)
  - the Machado 2009 severity-1.0 matrices, applied in linear RGB
  - sRGB to XYZ (D65) to CIELAB
  - CIEDE2000

- [ ] **Step 1:** Load `frontend-design`. Write `palette.test.ts` with these cases:
  - `CIEDE2000 matches Sharma pair 1`: Lab (50, 2.6772, -79.7751) against (50, 0, -82.7485) gives 2.0425 ± 1e-4. Export a Lab-level helper for this case.
  - `#767676 on white is 4.54`
  - `both modes hold exactly COLOUR_KEYS`
  - `bar is at least 3:1 on every page ground`:
    - light mode, against #FFFFFF and #F5F5F3
    - dark mode, against #1F1F1F, #2A2A2A and #303030
  - `text on the 16% fill is at least 7:1`:
    - light: #111111 on `composite(key, '#FFFFFF', 0.16)`
    - dark: #F5F5F5 on `composite(key, '#1F1F1F', 0.16)`
  - `closest pair floors`: in both modes, every pair is at least normal 10, protan 6, deutan 7 and tritan 4.
  - `no swatch near danger or accent`: under normal vision, ΔE00 is at least 15 from the mode's `danger` token and from `accent` #FFC800.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test packages/client-core/test/palette.test.ts`. Expected: FAIL (the palette has six keys).
- [ ] **Step 3:** Set the eleven light and dark values in `theme.ts`. Add the eleven catalog keys in both catalogs next to the existing `colour.*` keys (`catalog.he.ts` near line 646), using the Edit tool. Run `npx -y pnpm@12.4.1 strings:kotlin`, then `npx -y pnpm@12.4.1 openapi:generate`, `npx -y pnpm@12.4.1 openapi:kotlin` and `npx -y pnpm@12.4.1 openapi:check`. Expected: the only model changes are the five new constants in `Key.kt` and five new entries in `ColourKey.kt`.
- [ ] **Step 4:** Run these and expect them all to pass:
  - `npx -y pnpm@12.4.1 test packages/client-core packages/strings packages/booking-domain`. The strings test already demands a name for every `COLOUR_KEYS` entry.
  - `npx -y pnpm@12.4.1 typecheck`. Desktop `ColourDialog` and `tokens.css.ts` pick up the new keys with no code change.
- [ ] **Step 5:** Commit Tasks 1 and 2 with the message `feat(colours): eleven-colour palette and the trainee and couple colour rule (L26, D469)`.

### Task 3 (worker, needs the local stack): migration and DB tests

**Files:**
- Create: `supabase/migrations/20261119000500_trainee_colours.sql`. Renumber it after the last file in `supabase/migrations/` if another migration has landed on the base branch since.
- Create: `tests/integration/db/trainee-colours.test.ts`
- Modify: `tests/integration/db/rls.test.ts`, `tests/integration/db/review-fixes.test.ts`, `tests/integration/db/personal-colours.test.ts` (only if it pins the six keys)

**Interfaces (DDL, in this order):**

1. Widen both existing checks to the eleven `COLOUR_KEYS`:
   - `ALTER TABLE app.user_type_colours DROP CONSTRAINT user_type_colours_colour_key_check, ADD CONSTRAINT user_type_colours_colour_key_check CHECK (colour_key IN (...))`
   - the same for `app.user_appointment_colours`
2. Create the trainee table:
   ```sql
   CREATE TABLE app.user_member_colours (
     account_id uuid NOT NULL REFERENCES app.app_accounts (id),
     organization_id uuid NOT NULL,
     branch_id uuid NOT NULL,
     member_id uuid NOT NULL,
     colour_key text NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (account_id, member_id),
     CONSTRAINT user_member_colours_member_fk FOREIGN KEY (organization_id, branch_id, member_id)
       REFERENCES app.member_records (organization_id, branch_id, id) ON DELETE CASCADE,
     CONSTRAINT user_member_colours_colour_key_check CHECK (colour_key IN (...eleven...))
   );
   ```
   - Add the index `user_member_colours_member_idx ON (organization_id, branch_id, member_id)` for the foreign key.
   - The table has no triggers.
3. Create the couple table. The couple is its canonical member pair (D469 ruling, see Rulings): no reference to an `app.couples` id, so the colour survives an unlink and a relink of the same two members.
   ```sql
   CREATE TABLE app.user_couple_colours (
     account_id uuid NOT NULL REFERENCES app.app_accounts (id),
     organization_id uuid NOT NULL,
     branch_id uuid NOT NULL,
     member_a uuid NOT NULL,
     member_b uuid NOT NULL,
     colour_key text NOT NULL,
     updated_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (account_id, member_a, member_b),
     CONSTRAINT user_couple_colours_member_a_fk FOREIGN KEY (organization_id, branch_id, member_a)
       REFERENCES app.member_records (organization_id, branch_id, id) ON DELETE CASCADE,
     CONSTRAINT user_couple_colours_member_b_fk FOREIGN KEY (organization_id, branch_id, member_b)
       REFERENCES app.member_records (organization_id, branch_id, id) ON DELETE CASCADE,
     -- the same canonical order as app.couples (couples_member_order_check)
     CONSTRAINT user_couple_colours_member_order_check CHECK (member_a < member_b),
     CONSTRAINT user_couple_colours_colour_key_check CHECK (colour_key IN (...eleven...))
   );
   ```
   - Add the indexes `user_couple_colours_member_a_idx ON (organization_id, branch_id, member_a)` and `user_couple_colours_member_b_idx ON (organization_id, branch_id, member_b)` for the foreign keys.
   - The table has no triggers.
4. On both new tables turn on `ENABLE` and `FORCE ROW LEVEL SECURITY`. Grant `SELECT, INSERT, UPDATE, DELETE ... TO app_api` and nothing to `app_worker`.
5. Policies, all `TO app_api`. Let `own` be `account_id = (SELECT app.ctx_account()) AND organization_id = (SELECT app.ctx_org()) AND branch_id = (SELECT app.ctx_branch()) AND (SELECT app.ctx_role()) = 'trainer'`. The role term makes the feature trainer-only (D469): in any other acting role, the same account reads and writes nothing.
   - `user_member_colours`:
     - `_select`: USING `own`
     - `_insert`: WITH CHECK `own AND app.actor_trains_member(member_id)`
     - `_update`: USING and WITH CHECK `own AND app.actor_trains_member(member_id)`
     - `_delete`: USING `own AND app.actor_trains_member(member_id)`
   - `user_couple_colours`: let `live_pair` be `EXISTS (SELECT 1 FROM app.couples c WHERE c.organization_id = user_couple_colours.organization_id AND c.branch_id = user_couple_colours.branch_id AND c.member_a = user_couple_colours.member_a AND c.member_b = user_couple_colours.member_b AND c.unlinked_at IS NULL)` (staff read every couple of the branch through `couples_select`).
     - `_select`: USING `own`
     - `_insert`: WITH CHECK `own AND app.actor_trains_member(member_a) AND app.actor_trains_member(member_b) AND live_pair`
     - `_update`: USING and WITH CHECK the same as `_insert`
     - `_delete`: USING the same as `_insert`
6. Add a header comment that cites D469 and D210, says the feature is trainer-only, says a couple is keyed on its canonical pair and why (unlink keeps the colour on history; relinking the same pair restores it; a new partner is a new pair), and gives the reason for the organization and branch columns: D408 isolation, and the tenant constraint (D157).

**Steps:**
- [ ] Load `supabase-postgres-best-practices`. Write the failing tests in `trainee-colours.test.ts`. Model the world on `personal-colours.test.ts` and use `seedStaffActor`, `seedMemberActor`, `seedBranch`, `seedBranchIn` and `linkCouple` (all in `tests/integration/db/support/fixtures.ts`), `asApi` and `owner` (`support/db.ts`). `asApi(ctx, …)` sets the acting role from `ctx.actor.role`.
  - Give members A and B (and C for the new-partner case) a current trainer assignment to trainer T with `assignTrainer(b, memberId, trainerStaffId)` (`fixtures.ts`, near line 351) before `linkCouple(b, A, B)` (its deferred check needs the same trainer on both). `linkCouple` returns `{ coupleId, memberA, memberB }` in canonical order; use `memberA`/`memberB` for couple rows.
  - End an assignment for the ex-trainer case with an owner `update app.trainer_assignments set valid_until = now()`.
  - Unlink in one owner transaction: set both members' `couple_id` to null and the couple's `unlinked_at = now()`, `unlinked_by_staff_id` (a staff id of the branch) and `unlink_reason = 'test'`. Relink the same pair with `linkCouple(b, A, B)` again (a new couple id).
  - For a second role on T's own staff record, insert a `manager` row into `app.staff_role_grants` for T's `staffId` as `seedStaffActor` does, then use `{ ...T, role: 'manager' }`.
  - For the second branch use `seedBranchIn(b.orgId)` and a staff grant for the same account there; for another organisation use `seedBranch()` and a trainer seeded there.
  - `app.actor_trains_member` (migration `20261019001500_actor_rls_fix.sql`) checks the staff record, not the acting role; the policies' `ctx_role` term adds the role.

  Tests:
  - `trainer_sets_and_reads_own_trainee_colour`
  - `another_account_reads_nothing`: a consultant, a second trainer and the member read zero rows of either table.
  - `trainer_cannot_colour_a_non_trainee`: insert is 42501.
  - `non_trainer_role_cannot_read_or_write`: T writes a member and a couple row acting as trainer; `{ ...T, role: 'manager' }` reads zero rows of either table, and its inserts, updates and deletes are 42501 or change 0 rows. A consultant's insert for the same member is 42501.
  - `ex_trainer_keeps_row_but_cannot_change_it`: end the assignment. The select still returns the row, while update and delete change 0 rows.
  - `couple_colour_needs_a_live_couple_of_own_trainees`: T inserts a row for the linked pair. A pair of T's trainees that is not linked is 42501. A linked pair of another trainer's trainees is 42501. A row with `member_a > member_b` is 23514 (`user_couple_colours_member_order_check`).
  - `couple_colour_survives_unlink_and_relink`: after the unlink, T still selects the row, while update and delete change 0 rows. After linking the same pair again, T's update changes 1 row.
  - `other_branch_and_org_contexts_see_nothing`: the same account with a ctx of a second branch in the same organisation reads zero rows of either table; a trainer of another organisation reads zero rows, and its insert naming the first organisation's member or pair is 42501.
  - `colour_outside_palette_violates_check`: `'red'` gives 23514 in both new tables.
  - `new_keys_accepted_in_all_four_tables`: `'petrol'` is accepted in the type, appointment, member and couple tables.
  - `write_changes_no_member_version_and_no_outbox`: neither member's `version` nor the couple's `version` changes, and no outbox row is written.
  - `worker_has_no_privilege`: on both new tables.
- [ ] In `rls.test.ts`:
  - Add `'user_member_colours'` and `'user_couple_colours'` to `CONFIG_DELETABLE` (lines 103-112, after the two plan 22 colour tables, with a comment citing D469).
  - Add a scope class `SCOPE_ACCOUNT_IN_BRANCH = ['user_couple_colours', 'user_member_colours'] as const` next to `SCOPE_ACCOUNT` (near line 124). Its policies must mention `ctx_account`, `ctx_org`, `ctx_branch` and `ctx_role`, and nothing is forbidden: in `scopeOf` (near line 352) return `[['ctx_account', 'ctx_org', 'ctx_branch', 'ctx_role'], []]` for it, before the final default. Spread it into the coverage list next to `...SCOPE_ACCOUNT` (near line 333).

  In `review-fixes.test.ts`, add `'user_couple_colours'` and `'user_member_colours'` to the DELETE list in sorted order.
- [ ] Run `npx supabase status`, then `npx -y pnpm@12.4.1 test:db -- trainee-colours rls review-fixes personal-colours`. Expected: FAIL (the tables are missing).
- [ ] Write the migration. Apply it with `npx supabase migration up`, never `db reset`.
- [ ] Run `npx -y pnpm@12.4.1 test:db`. Expected: all pass. Then run `npx -y pnpm@12.4.1 test:api -- colours`. Expected: it passes against the old API code, because the migration is backward compatible.

### Task 4a (worker, no database): contract, manifest, client and regenerated files

**Files:**
- Modify: `packages/api-contract/src/colours.ts`, `packages/api-contract/src/members.ts` (`export const Member` near line 34), `packages/api-contract/src/openapi/manifest.ts` (edit by Grep only)
- Modify: `scripts/openapi/kotlin.mjs` (`NAME_OVERRIDES`, near line 71)
- Modify: `packages/api-client/src/client.ts` (next to `setAppointmentColour`, near line 361)
- Regenerated: `packages/api-contract/openapi.json`, `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/**`
- Test: `packages/api-contract/test/openapi.test.ts` (next to `colour PUTs have no acting role…`, near line 185), `packages/api-client/test/client.test.ts` (next to the `setAppointmentColour` cases, near line 138), `scripts/openapi/kotlin.test.mjs`

**Interfaces:**
- Consumes: `COLOUR_KEYS` (Task 1).
- Produces:
  - **Contract (zod):**
    - `AppointmentColourSchema = z.object({ key: ColourKeySchema, source: z.enum(['appointment','trainee','couple','type','default']), inherited: ColourKeySchema.optional() })`
    - `TraineeColourSchema = z.object({ key: ColourKeySchema.nullable() })`, exported with its type `TraineeColour`. It is the shape of both private colours on the member body.
    - `Member` gains `trainee_colour: TraineeColourSchema.optional()` and then `couple_colour: TraineeColourSchema.optional()`, declared last (after `name_en`) so the generated Kotlin constructor keeps its order. Document them: present only when the viewer acts as trainer and is the member's current trainer (D469); `couple_colour` only while the member has a live couple (`couple_id` not null), and it is the colour of that pair, the same on both partners' bodies.
  - **Manifest:**
    - `const AppointmentColour` (near line 200): `source` becomes `openString(['appointment', 'trainee', 'couple', 'type', 'default'] as const)`, plus `inherited: openString(COLOUR_KEYS).optional()`.
    - A new `const TraineeColour = z.object({ key: openString(COLOUR_KEYS).nullable() })` beside it, registered in the component map next to `AppointmentColour,` (near line 305) so it becomes a `$ref` component named `TraineeColour`.
    - `const MemberDocument = Member.extend({ trainee_colour: TraineeColour.optional(), couple_colour: TraineeColour.optional() })`. In the component map change `Member,` (near line 319) to `Member: MemberDocument,`, and change every `schema: Member }` / `schema: Member,` response (Grep `schema: Member\b`; eight today) to `MemberDocument`, as `AppointmentDocument` does for appointments.
    - A preset `const branchPrivateWrite = { auth: 'bearer', actingRole: true, idempotent: false } as const;` next to `meWrite` (near line 445).
    - Two routes next to `setAppointmentColour`:
      - `{ method: 'PUT', path: '/branches/{branch_id}/members/{id}/my-colour', operationId: 'setMemberColour', summary: 'Set or clear my colour for one of my trainees (trainer only)', ...branchPrivateWrite, pathParams: ['branch_id','id'], body: SetColourBody, response: { kind: 'none' } }`
      - `{ method: 'PUT', path: '/branches/{branch_id}/couples/{id}/my-colour', operationId: 'setCoupleColour', summary: 'Set or clear my colour for a couple of my trainees (trainer only)', ...branchPrivateWrite, pathParams: ['branch_id','id'], body: SetColourBody, response: { kind: 'none' } }`. `{id}` is the live couple's id (`Member.couple_id`).
  - **Kotlin names:** add `['AppointmentColour|inherited', 'Key']` and `['TraineeColour|key', 'Key']` to `NAME_OVERRIDES` in `scripts/openapi/kotlin.mjs`. `emitEnum` accepts a second emit of `Key` because the values and openness are identical. Result: `AppointmentColour.inherited: Key? = null`, `TraineeColour(val key: Key?)`, `Member.trainee_colour: TraineeColour? = null`, `Member.couple_colour: TraineeColour? = null`, and `AppointmentColourSource.TRAINEE` and `.COUPLE`.
  - **Client:** `setMemberColour(branchId: string, memberId: string, key: ColourKeyWire | null, role: ActingRole): Promise<void>` uses `call('PUT', \`/branches/${e(branchId)}/members/${e(memberId)}/my-colour\`, z.unknown(), { body: { colour_key: key }, role })`, and `setCoupleColour(branchId: string, coupleId: string, key: ColourKeyWire | null, role: ActingRole): Promise<void>` the same with `/couples/${e(coupleId)}/my-colour`: an acting-role header, and no Idempotency-Key (not `write`, which adds one).

**Steps:**
- [ ] **Step 1: Write the failing tests.**
  - `openapi.test.ts`: `private colour PUTs have an acting role, no idempotency key and a 204`: both `/branches/{branch_id}/members/{id}/my-colour` and `/branches/{branch_id}/couples/{id}/my-colour` `put` have `XActingRole`, no `IdempotencyKey`, `responses['204']` and the `SetColourBody` body. Also `AppointmentColour has inherited and the trainee and couple sources` and `Member.trainee_colour and Member.couple_colour refer to TraineeColour`.
  - `client.test.ts`: `setMemberColour sends PUT with the acting role and colour_key null` and `setCoupleColour sends PUT to the couple with the acting role` (the URL, the `x-acting-role` header, no `idempotency-key` header, the body), and a 404 case for each like the `setAppointmentColour` one.
  - `kotlin.test.mjs`: `two open key enums under NAME_OVERRIDES share Key`: a spec with components `AppointmentColour { key, inherited }` and `TraineeColour { key: anyOf[open enum, null] }` emits one `Key.kt`, and the three properties are typed `Key`, `Key?` and `Key?`.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test packages/api-contract packages/api-client` and `npx -y pnpm@12.4.1 test:hooks`. Expected: the new cases FAIL.
- [ ] **Step 3:** Implement the interfaces above.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 openapi:generate`, then `npx -y pnpm@12.4.1 openapi:kotlin`, then `npx -y pnpm@12.4.1 openapi:check`. Expected: clean. Then check the model folder: `ls apps/android/app/src/main/kotlin/dev/omni/pilot/api/model | grep -E '^(Key|TraineeColour|AppointmentColourKey|TraineeColourKey|Inherited)\.kt$'` prints exactly `Key.kt` and `TraineeColour.kt`. `git diff --stat -- apps/android/app/src/main/kotlin/dev/omni/pilot/api/model` touches only `AppointmentColour.kt`, `AppointmentColourSource.kt`, `Member.kt` and the new `TraineeColour.kt`.
- [ ] **Step 5:** Run Step 2's commands again. Expected: all pass. Run `npx -y pnpm@12.4.1 typecheck`; note any desktop error from the new `source` values for Task 6a (Grep `colour.source` in `apps/desktop/src`), and report it rather than fixing desktop code.

### Task 4b (worker, needs the local stack): API reads and the two private colour routes

**Files:**
- Modify: `apps/api/src/booking/load.ts` (`AppointmentRow` from line 547, its colour fields near line 584; `appointmentSelect` from line 600, the colour joins near lines 643-646), `apps/api/src/booking/project.ts` (the `colour:` line, 46-47)
- Modify: `apps/api/src/colours/colours.ts`, `apps/api/src/routes/colours.ts`, `apps/api/src/members/project.ts` (`loadMemberView`, near line 257)
- Test: `apps/api/test/trainee-colours.test.ts` (new), `apps/api/test/colours.test.ts` (adjust only what pins six keys or three sources)

**Interfaces:**
- Consumes: `traineeColour`, `resolveColour` and `COLOUR_KEYS` (Task 1), `app.user_member_colours` and `app.user_couple_colours` (Task 3), the contract and route entries (Task 4a).
- Produces:
  - **Wire:** every appointment's `colour.inherited` is `resolveColour` without the appointment key. On the single-member body (and every body built by `loadMemberView`), `trainee_colour` is present only when the acting role is `trainer` and `app.actor_trains_member(m.id)` is true; `couple_colour` only when, in addition, the member has a live couple (`m.couple_id` not null), and it is the viewer's row for that couple's pair. `key` is null when nothing is set. `loadMemberViews` (the list) stays unchanged.
  - **API**, in `apps/api/src/colours/colours.ts`. Unlike the account-level writes there, neither loops over `contextsOf`: each runs once in the request's branch actor (`withActor(db, actor, …)`). A 42501 is NOT_FOUND, through `guarded`. No version bump, no outbox, no idempotency.
    - `saveMemberColour(db: Db, actor: ActorContext, memberId: string, key: ColourKey | null): Promise<void>`: raises NOT_FOUND unless `select app.ctx_role() = 'trainer' and app.actor_trains_member(${memberId}::uuid)` is true, then upserts (`on conflict (account_id, member_id) do update set colour_key = excluded.colour_key, updated_at = now()`) or deletes, writing `organization_id = app.ctx_org()` and `branch_id = app.ctx_branch()`.
    - `saveCoupleColour(db: Db, actor: ActorContext, coupleId: string, key: ColourKey | null): Promise<void>`: reads `select c.member_a, c.member_b from app.couples c where c.id = ${coupleId}::uuid and c.unlinked_at is null` (row security limits it to the acting branch), and raises NOT_FOUND when there is no row or unless `app.ctx_role() = 'trainer' and app.actor_trains_member(c.member_a) and app.actor_trains_member(c.member_b)`. It then upserts by the pair (`on conflict (account_id, member_a, member_b) do update set colour_key = excluded.colour_key, updated_at = now()`) or deletes that pair's row. The couple id is used only to find the live pair; the row stores the pair.
  - **Routes:** `routes.put('/branches/:branch_id/members/:id/my-colour', …)` and `routes.put('/branches/:branch_id/couples/:id/my-colour', …)` in `colourRoutes` (`apps/api/src/routes/colours.ts`), parsing `SetColourBodySchema` as the two existing PUTs do and answering 204 like them. The branch actor already comes from the global middleware: `actingRoleMiddleware` (`apps/api/src/auth/actor.ts`, `BRANCH_ROUTE`) builds it for every `/api/v1/branches/:branch_id/...` path, so `c.get('actor')` carries the org, branch and acting role.
  - **SQL in `appointmentSelect`** (the existing colour joins `uac` and `utc` are near lines 643-646):
    - Join `left join app.user_member_colours umc on umc.account_id = app.ctx_account() and umc.member_id = a.member_id`, and `left join app.user_couple_colours ucc on ucc.account_id = app.ctx_account() and ucc.member_a = a.member_id and ucc.member_b = a.partner_member_id`. A couples session stores `member_id = member_a` and `partner_member_id = member_b` (`appointments_couple_fk`), so the pair matches exactly; for other kinds `partner_member_id` is null and `ucc` is null. Row security already limits both to the acting branch and to the `trainer` acting role.
    - New columns, with matching `AppointmentRow` fields:
      - `umc.colour_key as my_member_colour`
      - `ucc.colour_key as my_couple_colour`
      - `coalesce(app.ctx_role() = 'trainer' and a.provider_staff_id = app.actor_staff_id(), false) as viewer_gives`
    - Nothing reads `app.package_sales` or a partner's trainee colour.
  - **Projection (`apps/api/src/booking/project.ts`):** compute `trainee = traineeColour({ kind: row.kind, viewerGivesIt: row.viewer_gives, memberKey: row.my_member_colour, coupleKey: row.my_couple_colour })`, then `colour = { ...resolveColour({ appointmentKey, trainee, typeKey, kind }), inherited: resolveColour({ appointmentKey: null, trainee, typeKey, kind }).key }`.

**Steps:**
- [ ] **Step 1: Write the failing tests** in `trainee-colours.test.ts`. Copy the HTTP setup of `apps/api/test/colours.test.ts`. For couples, follow `apps/api/test/book-couples.test.ts`: link the pair with `linkDirect` (`apps/api/test/support/couples.ts`), fund it as that file does, and book the couples session as it does. Unlink with `POST /branches/:b/couples/:id/unlink` and `{ reason, expected_version }` as `apps/api/test/contract-responses.test.ts` (near line 387) does; relink with `linkDirect` again. For a second role on T's own staff record, insert a `manager` row into `app.staff_role_grants` for T's staff id (as `seedStaffActor` in `tests/integration/db/support/fixtures.ts` does) and call with `X-Acting-Role: manager`. Every colour write and read for T below acts as `trainer` unless the test says otherwise.
  - `trainee_colour_replaces_type_colour_on_own_sessions`: `{key:'green', source:'trainee', inherited:'green'}`, in both the list and the single read.
  - `trainee_colour_beats_own_type_colour`
  - `appointment_colour_still_wins_and_inherited_is_trainee`: `{key:'pink', source:'appointment', inherited:'green'}`.
  - `other_viewers_never_see_it`: the consultant, the manager, the member and another trainer get `source` other than `trainee` and `couple`.
  - `multi_role_viewer_sees_colours_only_acting_as_trainer`: one account is trainer T and manager. Acting as trainer, T's own session is green. Acting as manager, the same session and a colleague's session with the same member show the type colour (`blue`, `default`), and the member body has no `trainee_colour` or `couple_colour`.
  - `couples_session_takes_couple_colour`: A is `green`, B is `pink` and the couple is `petrol`; the couples session is `{key:'petrol', source:'couple', inherited:'petrol'}`, and A's personal session stays green.
  - `couples_session_without_couple_colour_takes_type_colour`: A `green` and B `pink`, no couple colour; the couples session is `{teal, default}` (never green or pink).
  - `appointment_colour_beats_couple_colour`: `{key:'pink', source:'appointment', inherited:'petrol'}`.
  - `couple_colour_shows_on_both_partners_pages`: a PUT through the couple id from A's body; A's and B's bodies both carry `couple_colour: {key:'petrol'}`.
  - `unlink_keeps_colour_on_history_and_refuses_change`: after the unlink the couples session still reads `petrol`, a PUT on the old couple id is 404, and A's body has no `couple_colour`.
  - `relink_same_pair_restores_colour`: link A and B again (a new couple id); A's body carries `couple_colour: {key:'petrol'}`, and a PUT on the new id answers 204.
  - `new_partner_starts_without_colour`: unlink A and B, link A with C (same trainer); A's body carries `couple_colour: {key:null}`.
  - `tour_and_consultant_meeting_unaffected`
  - `put_on_non_trainee_is_not_found`: the member route for another trainer's trainee, and the couple route for another trainer's couple.
  - `put_by_a_non_trainer_role_is_not_found`: on both routes, the consultant, the manager, the receptionist and T's own account acting as manager each get 404, and no row is written or changed.
  - `put_acting_as_member_is_not_found`: the member's own account with `X-Acting-Role: member`, on both routes.
  - `put_through_another_branch_is_not_found`: trainer T's account with a trainer grant in a second branch of the same organisation, `PUT /branches/{second}/members/{T's trainee in the first}/my-colour` and `PUT /branches/{second}/couples/{the first branch's couple}/my-colour` are 404, and the first branch's rows are unchanged.
  - `reassigned_trainer_gets_not_found_and_history_keeps_colour`: for the trainee and for the couple (reassigning a linked member's trainer moves the partner in the same write, `apps/api/src/members/assignments.ts`, D224).
  - `null_clears`: on both routes.
  - `invalid_key_is_invalid_request`
  - `concurrent_puts_both_succeed_and_one_wins`: two PUTs for the same trainee (`green`, `pink`) in `Promise.all` both answer 204, and the trainee's next read shows one of the two; and two PUTs on the same couple id (`petrol` and `navy`, as from both partners' pages at once) both answer 204, and A's and B's bodies show the same one of the two (no unique-violation error from either upsert).
  - `new_key_petrol_accepted_for_type_and_appointment_colours`
  - `member_body_carries_colours_only_for_the_trainer`: for a linked trainee the trainer gets `trainee_colour: {key:null}` and `couple_colour: {key:null}`, then `{key:'green'}` and `{key:'petrol'}`; for an unlinked trainee no `couple_colour`; the consultant and the member viewer get neither field.
  - `colour_write_changes_no_member_version_and_no_outbox`: on both routes; neither member's version nor the couple's version changes.
- [ ] **Step 2:** Run `npx supabase status`, then `npx -y pnpm@12.4.1 test:api -- trainee-colours`. Expected: FAIL (404 on the routes, no `inherited`).
- [ ] **Step 3: Implement the interfaces.** In `loadMemberView`, when the acting role is `trainer`, one query reads `app.actor_trains_member(m.id)`, the viewer's own `user_member_colours` row and, through `app.couples c on c.id = m.couple_id and c.unlinked_at is null`, the viewer's own `user_couple_colours` row for `(c.member_a, c.member_b)`; set `trainee_colour` only when trains is true, and `couple_colour` only when trains is true and the live couple exists.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 test:api`, `npx -y pnpm@12.4.1 test packages` and `npx -y pnpm@12.4.1 openapi:check`. Expected: all pass and no drift (4b changes no contract). Run `npx -y pnpm@12.4.1 typecheck`; it may still fail only in desktop code Task 6a changes.

### Task 5a (Android, worker): palette, picker and the appointment detail

**Files:**
- Modify (under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
  - `ui/theme/Palette.kt` (the light and dark maps, lines 10-17)
  - `appointments/Colours.kt` (`COLOUR_CHOICES` line 8, `colourNameKey` line 22)
  - `appointments/ColourWindow.kt`
  - `tours/TourBlock.kt` (`KNOWN_KEYS`, line 46)
  - `appointments/detail/AppointmentDetailViewModel.kt` (`openColour`, lines 360-378)
- Test (under `apps/android/app/src/test/kotlin/dev/omni/pilot/`):
  - `ui/theme/PaletteTest.kt`
  - `appointments/ColourWindowTest.kt`
  - `appointments/detail/AppointmentDetailViewModelTest.kt` (Grep `myColours`)
  - new `api/ColourWireTest.kt`

**Interfaces:**
- Consumes: the generated `AppointmentColour.inherited: Key?`, `AppointmentColourSource.TRAINEE` and `.COUPLE`, the five new `Key` constants (Tasks 2 and 4a) and the `K.COLOUR_*` keys (Task 2).
- Produces:
  - `COLOUR_CHOICES`, the eleven keys in `COLOUR_KEYS` order, and `colourNameKey` covering all eleven.
  - `ColourWindow(title: String, selected: Key?, inherited: Key?, onPick: (Key?) -> Unit, onDismiss: () -> Unit, defaultLabel: String? = null)`. A non-null `defaultLabel` replaces the "default" text and shows no dot. Task 5b uses it.

- [ ] **Step 1: Write the failing tests.**
  - `PaletteTest`:
    - `light and dark swatches match client-core theme`, with all eleven values from the Review list.
    - `unknown key is graphite`, which stays.
  - `ColourWindowTest`:
    - `listsDefaultAndElevenColours`: tags `colour-<key>` for every key.
    - `traineeDefaultLabelHasNoDot`
    - `elevenFitAtLargeFont`: a 360 dp wide screen at 1.3 font scale. Every row exists and the last can be reached by scroll; each row is at least 48 dp tall.
  - `AppointmentDetailViewModelTest`:
    - `inheritedComesFromTheWire`: with its own pick, `ColourOpen(inherited = Key.GREEN)` comes from `colour.inherited`, and the fake API records no `myColours` call.
    - `inheritedNullWhenServerSendsNone`
  - `ColourWireTest`: an `Appointment` JSON with `colour: {"key":"plum","source":"trainee","inherited":"petrol"}` decodes through the app's `Json`, and `Palette.swatch("plum", false)` is graphite. The same with `"source":"couple"` decodes to `AppointmentColourSource.COUPLE`, and an unknown source such as `"source":"group"` also decodes.
- [ ] **Step 2:** Run `bash "$TEMP/omni-meta/atest.sh" <worktree> 'dev.omni.pilot.ui.theme.*' 'dev.omni.pilot.appointments.*' 'dev.omni.pilot.api.ColourWireTest'`. Expected: FAIL.
- [ ] **Step 3: Load `frontend-design`, then implement.**
  - **Palette and names:** in `Palette.kt` use the eleven light and dark values. Point `TourBlock`'s `KNOWN_KEYS` at `COLOUR_CHOICES` (as a set of `.value`).
  - **`ColourWindow`:** the "default" row spans the full width. The colours follow in a two-column grid of radio rows, each at least 48 dp with a dot, a name and a check. The content scrolls vertically when it does not fit. Keep `selectableGroup` and the existing tags (`colour-dialog`, `colour-choices`, `colour-default`, `colour-default-dot`, `colour-<key>`).
  - **Detail:** `openColour` uses `appt.colour.inherited` when the source is `APPOINTMENT`, and `appt.colour.key` otherwise. Remove the `myColours` read and its coroutine.
- [ ] **Step 4:** Rerun the Step 2 filters. Expected: all pass.

### Task 5b (Android, worker): the member page rows

**Files:**
- Modify (under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
  - `api/Endpoints.kt` (next to `setAppointmentColour`, near line 310; `colourBody` is the private helper at line 305; `memberPath` (line 517) and `branchPath` are the private path helpers)
  - `members/MemberPageViewModel.kt`
  - `members/MemberPageScreen.kt` (the trainee row after `TrainerSection`, line 179; the couple row inside `PartnerSection`, line 204, which gains an `onCoupleColour: () -> Unit` parameter)
- Test (under `apps/android/app/src/test/kotlin/dev/omni/pilot/`):
  - `api/ColourEndpointsTest.kt`
  - `members/MemberPageScreenTest.kt`
  - `members/MemberPageViewModelTest.kt`

**Interfaces:**
- Consumes: `Member.trainee_colour` and `Member.couple_colour: TraineeColour?` (Task 4a), `ColourWindow(…, defaultLabel)` and `COLOUR_CHOICES` (Task 5a), the `K.COLOUR_TRAINEE_*` and `K.COLOUR_COUPLE_*` keys (Task 2).
- Produces:
  - `suspend fun ApiClient.setMemberColour(branchId: String, role: ActingRole, memberId: String, key: Key?)` = `unit("PUT", memberPath(branchId, memberId, "/my-colour"), colourBody(key), JsonObject.serializer(), role = role)`, and `suspend fun ApiClient.setCoupleColour(branchId: String, role: ActingRole, coupleId: String, key: Key?)` = `unit("PUT", branchPath(branchId, "/couples/${enc(coupleId)}/my-colour"), colourBody(key), JsonObject.serializer(), role = role)`: the acting role, and no mutation (no Idempotency-Key).
  - `MemberPageViewModel.openTraineeColour()`, `closeTraineeColour()`, `pickTraineeColour(key: Key?): Job?`, `openCoupleColour()`, `closeCoupleColour()` and `pickCoupleColour(key: Key?): Job?`, plus state flags `traineeColourOpen` and `coupleColourOpen`.
  - Test tags: `member-trainee-colour`, `member-trainee-colour-dot`, `member-trainee-colour-hint`, `member-couple-colour`, `member-couple-colour-dot` and `member-couple-colour-hint`.

- [ ] **Step 1: Write the failing tests.**
  - `ColourEndpointsTest`: `setMemberColour sends PUT with the acting role and no idempotency key`, body `{"colour_key":"green"}`, and `null` sends `{"colour_key":null}`; `setCoupleColour sends PUT to the couple`: `PUT /branches/{b}/couples/{couple}/my-colour` with the acting role, no idempotency key and `{"colour_key":"petrol"}`.
  - `MemberPageScreenTest`:
    - `traineeColourRowShowsForTheTrainer`: Hebrew label "צבע ביומן", the colour name, and the hint "הצבע נראה רק לך.".
    - `noRowWithoutTraineeColour`: a member body without `trainee_colour` and `couple_colour` (any acting role other than trainer) shows neither row.
    - `englishRow`: "Calendar colour".
    - `coupleColourRowShowsInThePartnerSection`: a body with `partner`, `couple_id` and `couple_colour: {key: petrol}` shows, inside `section-partner`, "צבע הזוג ביומן", the colour name and the hint.
    - `noCoupleRowWithoutCoupleColour`: a linked member body without `couple_colour` shows no `member-couple-colour`.
  - `MemberPageViewModelTest`:
    - `pickSendsPutWithRoleAndReloads`: the fake API sees `PUT /branches/{b}/members/{id}/my-colour` with `{"colour_key":"green"}` and the acting-role header, then a member re-read, then `AppointmentChanges.changedAll()`.
    - `defaultSendsNull`
    - `failureShowsTheErrorBanner`
    - `pickCoupleSendsPutToTheCoupleAndReloads`: `PUT /branches/{b}/couples/{member.couple_id}/my-colour` with `{"colour_key":"petrol"}`, then a member re-read, then `AppointmentChanges.changedAll()`.
    - `coupleNotFoundReloadsAndShowsTheErrorBanner`: a 404 (the couple was unlinked meanwhile) shows the error banner and re-reads the member, so the stale row goes away.
- [ ] **Step 2:** Run `bash "$TEMP/omni-meta/atest.sh" <worktree> 'dev.omni.pilot.members.MemberPage*' 'dev.omni.pilot.api.ColourEndpointsTest'`. Expected: FAIL.
- [ ] **Step 3: Load `frontend-design`, then implement.**
  - **Member page:** after `TrainerSection`, when `member.trainee_colour != null`, show a 48 dp clickable row with:
    - `ColourDot` of the key, or no dot when the key is null
    - the label `K.COLOUR_TRAINEE_ROW`
    - the colour name, or `K.COLOUR_TRAINEE_DEFAULT` when the key is null
    - the muted hint below

    The row opens `ColourWindow` with:
    - `title = str(K.COLOUR_TRAINEE_SHEET_TITLE, "name" to member.display_name)`
    - `selected = key`
    - `inherited = null`
    - `defaultLabel = str(K.COLOUR_TRAINEE_DEFAULT)`
  - **Couple row:** inside `PartnerSection`, below the partner line, when `member.couple_colour != null`, `member.partner != null` and `member.couple_id != null`, the same kind of row with `K.COLOUR_COUPLE_ROW`, the couple colour's name or `K.COLOUR_TRAINEE_DEFAULT`, and the hint `K.COLOUR_TRAINEE_HINT`. It opens `ColourWindow` with `title = str(K.COLOUR_COUPLE_SHEET_TITLE, "name" to member.display_name, "partner" to partner.display_name)`, `selected = key`, `inherited = null` and `defaultLabel = str(K.COLOUR_TRAINEE_DEFAULT)`. Both partners' pages show the same value because the server keys it on the pair.
  - **Picking:** `pickTraineeColour` and `pickCoupleColour` close the window and send the write on the view model's long-lived scope, serialised with one `Mutex` the way `AppointmentDetailViewModel.pickColour` (line 388, `colourOut`) does. `pickCoupleColour` sends `member.couple_id` from the state it was opened with. On success each reloads the member and calls `AppointmentChanges.changedAll()`; a failure shows the error banner and reloads the member.
- [ ] **Step 4:** Rerun the Step 2 filters. Expected: all pass. Then run `bash scripts/android-gate.sh`. Expected: "android: tests ok", lint clean, APK built, "android: drift ok".

### Task 6a (Windows, worker): the colour dialog and the detail pane

**Files:**
- Modify:
  - `apps/desktop/src/renderer/appointments/ColourDialog.tsx`
  - `apps/desktop/src/renderer/appointments/appointments.css` (`.colour-grid`, line 285)
  - `apps/desktop/src/renderer/calendar/DetailPane.tsx` (line 79, the `typeColour` state; lines 119-133, the `fetchMyColours` effect and `inherited`)
- Test:
  - `apps/desktop/test/renderer/appointments/actions.test.tsx`: the colour dialog and the detail pane's colour are tested here today (the `setAppointmentColour` cases near line 549)

**Interfaces:**
- Consumes: `AppointmentColour.inherited` and the sources `'trainee'` and `'couple'` (Task 4a), the `colour.trainee*` and `colour.couple*` keys (Task 2).
- Produces:
  - `ColourDialog` gains `level?: 'appointment' | 'type' | 'trainee' | 'couple'`, with the title `colour.traineeSheetTitle` and `{ name }` for `trainee` (a new prop `name?: string`), the title `colour.coupleSheetTitle` and `{ name, partner }` for `couple` (a new prop `partnerName?: string`), and `defaultLabel?: string`, which replaces the default text and hides its dot. Task 6b uses it.

- [ ] **Step 1: Write the failing tests** in `actions.test.tsx`:
  - `the colour dialog lists default and eleven colours`
  - `defaultLabel replaces the default text and hides its dot`
  - `trainee level shows the trainee title with the name`
  - `couple level shows the couple title with both names`
  - `default names the inherited colour from the wire without reading my colours`: an appointment with `{key:'pink', source:'appointment', inherited:'green'}`; the default choice names green, and the fake bridge records no `myColours` call.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test:desktop`. Expected: the new tests FAIL.
- [ ] **Step 3: Load `frontend-design`, then implement.**
  - **Detail pane:** `inherited = ownPick ? fresh.colour.inherited : fresh.colour.key`. Remove the effect, the state and the `fetchMyColours` import. Keep `myColours` in the bridge allow-list: the Account screen's type colours still read it.
  - **Grid:** keep `.colour-grid` at three columns if eleven read well; `frontend-design` decides. Hebrew is RTL and English is LTR.
  - Fix any typecheck error Task 4a noted from the new `source` values.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass, typecheck clean.

### Task 6b (Windows, worker): the member pane rows

**Files:**
- Modify:
  - `apps/desktop/src/renderer/members/MemberPane.tsx` (the trainee row in the `section-state` block, line 134; the couple row in the `section-partner` block, line 226)
  - `apps/desktop/src/renderer/members/MemberDialogs.tsx` (`MemberAction`, line 24)
  - `apps/desktop/src/renderer/members/api.ts`
  - `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS`, next to `setAppointmentColour`, line 94)
- Test:
  - new `apps/desktop/test/renderer/members/traineeColour.test.tsx` (model the fake bridge on `EditNamesDialog.test.tsx` in the same folder)
  - `apps/desktop/test/renderer/appointments/actions.test.tsx`: add `'setMemberColour'` and `'setCoupleColour'` to its `WRITES` list (line 24)

**Interfaces:**
- Consumes: `Member.trainee_colour`, `Member.couple_colour`, `setMemberColour` and `setCoupleColour` (Task 4a), `ColourDialog` with `level="trainee"` or `level="couple"`, `name`, `partnerName` and `defaultLabel` (Task 6a), the `colour.trainee*` and `colour.couple*` keys (Task 2).
- Produces:
  - `MemberAction` gains `{ kind: 'traineeColour' }` and `{ kind: 'coupleColour' }`.
  - `export const setMemberColour = (...a: Args<'setMemberColour'>) => api().call('setMemberColour', ...a)` and the same for `setCoupleColour`.
  - Test ids: `member-trainee-colour`, `member-trainee-colour-hint`, `member-couple-colour` and `member-couple-colour-hint`.

- [ ] **Step 1: Write the failing tests** in `traineeColour.test.tsx`:
  - `shows the row for a member with trainee_colour`: "צבע ביומן", the colour name and the hint.
  - `no row without trainee_colour`: a body without `trainee_colour` and `couple_colour` (any acting role other than trainer) shows neither row.
  - `picking green calls setMemberColour(branchId, memberId, 'green', role) and reloads the member`
  - `default sends null`
  - `a failed save shows the failure and keeps the row`
  - `the dialog lists default and eleven colours with the trainee title`
  - `shows the couple row in the partner section for a member with couple_colour`: "צבע הזוג ביומן", the colour name and the hint, inside `section-partner`.
  - `no couple row without couple_colour`
  - `picking petrol on the couple row calls setCoupleColour(branchId, member.couple_id, 'petrol', role) and reloads the member`
  - `the couple dialog shows the couple title with both names`
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 test:desktop`. Expected: the new tests FAIL.
- [ ] **Step 3: Load `frontend-design`, then implement.**
  - **Member pane:** in the `section-state` block, when `member.trainee_colour` is present, show a row with:
    - the dot (`--palette-<key>`, or none for null)
    - the label
    - the name, or `colour.traineeDefault`
    - a quiet button that opens the dialog
    - the hint
  - **The dialog:** `MemberDialogs` opens `ColourDialog` with:
    - `level="trainee"` and `name={member.display_name}`
    - `current={{ key: k ?? 'graphite', source: k ? 'trainee' : 'default' }}`
    - `defaultLabel={t('colour.traineeDefault')}`
    - `pending` while the save runs
  - **Couple row:** in the `section-partner` block, below the partner link, when `member.couple_colour`, `member.partner` and `member.couple_id` are all present, the same kind of row with `colour.coupleRow`, the couple colour's name or `colour.traineeDefault`, a quiet button and `colour.traineeHint`. Its dialog is `ColourDialog` with `level="couple"`, `name={member.display_name}`, `partnerName={member.partner.display_name}`, `current={{ key: k ?? 'graphite', source: k ? 'couple' : 'default' }}`, `defaultLabel={t('colour.traineeDefault')}` and `pending`.
  - **Saving:** call `setMemberColour` (trainee row) or `setCoupleColour` with `member.couple_id` (couple row), then `reload()` the member as the other member dialogs do; a failure also reloads, so a row for a couple unlinked meanwhile goes away. The Windows app has no cross-screen change signal like Android's `AppointmentChanges`: check how the calendar reads appointments when it is shown again (`apps/desktop/src/renderer/calendar`), and report if a calendar that stays mounted beside the member pane would keep the old colour.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 typecheck`. Expected: all pass, typecheck clean.

### Task 7 (session owner): full check, a look by hand, documents

- [ ] **Step 1: Review and commit.** Review Tasks 3 to 6b; run each task's own checks yourself before its commit. Commit each with these messages:
  - Task 3: `feat(db): private trainee and couple colours and the eleven-key checks (L26)`
  - Task 4a: `feat(contract): trainee and couple colours, inherited colour and the two colour routes (L26)`
  - Task 4b: `feat(api): trainer-only trainee and couple colour layer and writes (L26)`
  - Task 5a: `feat(android): eleven-colour picker and the inherited colour from the wire (L26)`
  - Task 5b: `feat(android): trainee and couple colour rows on the member page (L26)`
  - Task 6a: `feat(desktop): eleven-colour dialog and the inherited colour from the wire (L26, D431)`
  - Task 6b: `feat(desktop): trainee and couple colour rows on the member pane (L26, D431)`

  Order: 4a before 4b, 5a and 6a; 5a before 5b; 6a before 6b. 5a/5b and 6a/6b can run in parallel with 4b.
- [ ] **Step 2: Reset and run the gate.** Ask the user before resetting, because the reset wipes the emulator's sign-in data. Then run `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`. Expected: the gate passes. Quote the summary lines.
- [ ] **Step 3: Android gate.** Run `bash scripts/android-gate.sh`. Expected: "android: tests ok".
- [ ] **Step 4: Look by hand.** Use the emulator `omni_pixel` and the Windows dev build, with a seeded trainer (who also holds a manager grant) and three trainees, two of them linked as a couple, each with personal and couples sessions.
  1. Acting as trainer, set green on one trainee's page and pane, and petrol as the couple colour on one partner's page; open the other partner's page and see petrol there too.
  2. See the personal sessions green and the couples sessions petrol in the day, week, month and list views, on Home and in the detail, in light and dark, Hebrew and English.
  3. Switch the same person to acting as manager, and sign in as the consultant: no trainee or couple colour, no colour rows on the member pages.

  Take screenshots for the user.
- [ ] **Step 5: Documents.** Edit them with a byte-preserving Python script saved with the Write tool. After `git add`, run `node scripts/update-manifest.mjs`.
  - `docs/DECISIONS.md`: implementation notes for D469 under "Implementation notes (not new rules)":
    - the two tables and their policies (trainer-only through `ctx_role`)
    - the two routes
    - the precedence, the `trainee` and `couple` sources, and `inherited`
    - the couple key: the canonical member pair, and what unlink and relink do
    - the session-giver ruling
    - the eleven keys
  - **After the user approves the Review list,** add a row with the next free D-number recording that approval, in the D337 style.
  - `docs/research/APPOINTMENT_COLOURS.md`: a new §4.8 "Eleven colours (L26, D469)" with the Review list's palette and number tables and the method note. Mark the "I therefore stop at 6" sentence at the end of §4.3 (and §4.1's "6 named swatches" heading) as superseded by §4.8, without deleting the original wording.
  - Grep `my-colour` and `user_appointment_colours` across `docs/`, and update every place that lists the colour routes or tables, at least `docs/pilot/DATA_MODEL_AND_API.md`, `docs/DATABASE.md` and `docs/API.md` if it lists routes. Add the trainer-only trainee and couple colour rules to `docs/PERMISSIONS.md`.
  - `docs/FRONTEND_PLAN.md`, the member page section near the "plan 19" heading: the trainee colour row and the couple colour row (partner section) on the member page and pane, and the eleven-colour picker layout.
  - `docs/superpowers/plans/2026-11-11-android-change-list.md`: the L26 row reads "built" with the PR.
  - `docs/STATUS.md`: one line.
  - `docs/WORKLOG.md`: an entry in the `docs/COLLABORATION.md` format covering:
    - the changed files
    - the decision sources (D469 with the 2026-11-19 answers, the Claude rulings)
    - the verification actually run
    - unresolved items (Review list approval if pending)
    - the next action
    - the branch and commit
    - D431 pairing: the trainee and couple rows on the member page and pane, the picker and the detail are all paired; nothing is left unpaired.
- [ ] **Step 6: Pull request.** Open a PR from `feat/trainee-colours` that names the Review list as awaiting the user's approval. Merging follows the `pre-merge-review` skill and waits for the approval.
