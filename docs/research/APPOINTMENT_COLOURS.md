# Appointment colour choice: research and recommendation

Date: 2026-10-23. Research only; no repository files changed.

Legend: **[S]** sourced (link given), **[S-weak]** only seen in a search-result summary or secondary page because the official page could not be fetched (403/JS-only), **[R]** my recommendation or inference, **[NF]** not found.

Repo facts used (read locally): `apps/mobile/src/theme/tokens.ts` has bg `#FFFFFF`/`#0B0B0B`, surface `#F5F5F3`/`#171717`, text `#111111`/`#F5F5F5`, muted `#595959`/`#A6A6A6`, accent `#FFC800`, danger `#B42318`/`#F97066`. `docs/FRONTEND_PLAN.md` line 96 says managers maintain type names and colours (D099), and line 109 says type colours must not replace text/status icons. `packages/booking-domain/src/messages.ts` currently has `AppointmentKind = 'trainer_session' | 'consultant_meeting'` (couples session is not yet a kind).

---

## 1. How existing products handle user colour choice

| Product | Granularity | Palette / picker | Notes |
|---|---|---|---|
| Google Calendar | Per event (and per calendar) | Until June 2026: 11 named presets. From 17 Jun 2026 rollout: 24 default colours plus up to 200 user custom colours per user, set "for individual events", full RGB picker on web / API [S] | Official 11 names and ids: Lavender 1, Sage 2, Grape 3, Flamingo 4, Banana 5, Tangerine 6, Peacock 7, Graphite 8, Blueberry 9, Basil 10, Tomato 11 [S: Apps Script EventColor]. Settings > Appearance has "Modern" (white event text) and "Classic" (black event text) colour sets, desktop only, light background only [S]. Colour labels (names for colours) visible to editors from 27 Feb 2026 [S]. Event colour changes only that event; the calendar colour stays [S-weak, nocal.app]. The 24 colour names and the mobile custom-colour behaviour: the official post says expanded options are in native mobile apps; the post does not mention naming or modern/classic [S]. |
| Apple Calendar | Per calendar. A single-event colour: [NF] in Apple's own docs | Preset swatches plus custom picker per calendar [S-weak, third-party tutorials]. Apple's user guide pages fetched contained no colour text | EventKit exposes colour on `EKCalendar` (`cgColor`) [S: Apple docs search result]. That `EKEvent` has no colour of its own is my recollection, not verified [NF]. Workaround people use: move event to a calendar of a different colour [S-weak]. |
| Outlook | Per item via "categories"; a category = name + colour | Master list of categories, up to 25 colours; several categories can share a colour [S: Microsoft Graph outlookCategory docs]. Default categories are named after their colour ("Red category") and prompt a rename on first use [S: Microsoft support] | Right-click event > Categorize. Renaming a category updates every item using it [S]. Graph: category name is immutable after creation, only colour writable [S]. Multiple categories per item allowed [S]. |
| Calendly | Per event type (not per booking) | Event editor has "Event color: the color of your event" [S: Calendly help]. Whether it is a preset set or free picker: [NF]. Shows as a dot on scheduled events in Calendly dashboard [S-weak, community] | Per-type colours were not mirrored into Google Calendar in an older thread [S-weak]. |
| Square Appointments | Per staff member or per service (view toggle) | Colour assigned on the service tile / staff profile; palette size [NF] | "View calendar by service" vs staff; multi-service appointments show multiple colours. Calendar-view settings are device-specific and do not sync [S: squareup.com help 8442]. No per-user override of a given appointment [NF]. |
| Acuity Scheduling | Per appointment type; separate "labels" per appointment | Type colour: "default or custom shade", clients never see it. Labels: one per appointment, 16-char name, 15 colours, shown as small square in the block corner [S-weak, search summary; help pages 403 on fetch] | A good example of two layers: type colour (default) plus per-booking label. |
| Mindbody | Per appointment type, service category or status (5 display modes) | Pick a colour or enter a hex code per type [S-weak, search snippet; page failed to load]. Not available in the Mindbody Business app [S-weak] | Status colours and type colours are separate systems. |
| Fantastical | "Custom event colors" listed as a feature [S: App Store text via search]. Per event vs per calendar and palette: [NF] | | |
| TimeTree | Per event, via a "label" with a colour and a name | Fixed label set; labels can be renamed and reordered; you cannot add more label colours [S-weak, search summary of TimeTree help; page 403] | Timed events: light background with coloured text; all-day/multi-day: dark background with white text [S-weak]. |

Take-aways [R, derived from the table]:
- Per-event user colour exists in Google Calendar, Outlook (via category) and TimeTree; type-level default colours exist in Acuity, Mindbody, Calendly, Square. Nobody I could verify combines "manager-set type default" plus "private per-user per-event override" exactly as this app wants; the closest are Acuity (type colour + label) and Outlook (category).
- Preset swatches with names dominate; free picker is an add-on (Google added RGB picker in 2026 on top of a preset row; Mindbody allows hex).
- Reset-to-default: not documented in the pages I could read for any of them [NF]. Google's colour menu lists the calendar's default colour as a choice (my observation, not sourced).
- Where the picker lives: Google event detail/edit and context menu; Outlook right-click "Categorize"; TimeTree label icon in the edit screen [S-weak]. Long-press on mobile: [NF].

## 2. Best practice

**Preset swatches vs wheel.**
- Apple HIG for colour wells: use the system colour picker "for a familiar experience" but a color well may also open "a custom interface that you design" [S: Apple HIG Color wells, via developer.apple.com tutorials JSON].
- A curated set is the only way to guarantee contrast, colour-blind separation and a light/dark pair for every choice [R]. A free wheel lets users create unreadable or unusable pairs; Material 3's accessibility page has a "user-selected color" heading but I could not read its text [NF].

**Palette size.**
- Wilke, *Fundamentals of Data Visualization*: qualitative scales "work best when there are three to five different categories"; at eight to ten or more "matching colors to categories becomes too burdensome" [S]. Same source recommends Okabe-Ito (8 colours) as the CVD-safe set and says plots rarely need more than 8 [S].
- 2025 arXiv study on subitizing recommends about 6 categories before accuracy drops [S: arxiv.org/abs/2508.17460, via search summary].
- ColorBrewer qualitative schemes top out at 12 classes (via Polychrome paper) [S-weak]. Carbon (IBM) ships a 14-colour categorical palette in fixed order [S]; a Nightingale article found it muddy under deuteranopia simulation [S-weak].
- Outlook allows 25 colours; Google now 24 + custom. These are choice menus for the user, not a requirement that all be mutually distinguishable [R].
- My reading: 6 to 8 is the defensible band. I chose 6 (see section 4) because mutual CVD distance dropped steeply when I tried 7-8 hand-tuned colours (best 8-set worst-case CIEDE2000 about 4.0; best 6-set about 7.4; method in section 4) [R, computed].

**Naming.** Named swatches help screen-reader users, colour-blind users and Hebrew/English support; Google's names (Tomato, Sage ...), Outlook category names and TimeTree rename all do this [S]. Each swatch needs an accessible name and a selected state that is not colour-only (check mark) [R].

**Never colour alone.**
- WCAG 1.4.1 Use of Color (A): colour must not be the only visual means of conveying information; colour coding is allowed with another cue (text, icon, shape, pattern); lightness differences with at least 3:1 count as an extra distinction but hue-dependent meaning still needs another cue [S: w3.org Understanding 1.4.1].
- Apple HIG: give the same information in other ways "so people with color blindness ... can understand it", e.g. text labels or glyph shapes [S].
- Okabe-Ito / Color Universal Design: redundant coding with shapes, line types, hatching, direct labels [S: jfly.uni-koeln.de/color].
- Consequence for this app [R]: once users recolour appointments, colour no longer maps to type. Every block must show the type label or a type icon, and status (cancelled, flagged) must be icon plus text.

**Contrast.**
- 1.4.3: text 4.5:1, large text 3:1 (18pt or 14pt bold, about 24px / 18.5px); thresholds must not be rounded [S].
- 1.4.11 (AA): parts of graphics and UI-component identification need 3:1 against adjacent colours; text labels may satisfy the information need where visible text carries the same info; hue-only differences can still fail 1.4.1 [S].
- Apple HIG: custom colours need light, dark and increased-contrast variants [S].

**Colour-blind safety.** About 8% of males and 0.5% of females have some CVD (Wilke) [S]. Okabe-Ito advice: avoid yellow-green, use vermilion rather than red, bluish green rather than green, reddish purple rather than violet (violet looks blue), alternate warm/cool, vary brightness [S]. Verify with a CVD simulator rather than trusting a palette name [S: Wilke]. I simulated protanopia/deuteranopia/tritanopia with the Machado et al. 2009 matrices (severity 1.0) and measured CIEDE2000 (section 4) [R].

**Event block rendering.** No standard says "tint vs solid". Evidence from products: Google Calendar offers white-text (Modern) vs black-text (Classic) solid fills [S]; TimeTree uses light fill + coloured text for timed events and dark fill + white text for all-day [S-weak]. My numbers (section 4) show a tinted fill with the app's normal text colour passes 4.5:1 with large margin for every swatch, while a solid fill needs a per-colour choice of text colour and fails 4.5:1 for several (e.g. Blue with white 3.53) [R, computed].

## 3. Native pickers and React Native options

- **iOS**: `UIColorWell` (iOS 14+, iPadOS 14+, Mac Catalyst, visionOS 1.0+; properties title, selectedColor, supportsAlpha, supportsEyedropper) [S: Apple docs]. SwiftUI `ColorPicker`. HIG recommends the system picker for familiarity but allows custom [S].
- **Android / Material 3**: I found no Material 3 colour-picker component and no system colour-picker intent [NF] (not exhaustively verified). Material guidance is dynamic-colour roles, not a swatch picker [S-weak].
- **Expo UI** `@expo/ui` 58.0.22 (published 2026-10-21, MIT): SwiftUI `ColorPicker` exists, iOS only (props `selection` as `#RRGGBB(AA)`, `onSelectionChange`, `label`, `supportsOpacity`); the Jetpack Compose list has no ColorPicker [S: docs.expo.dev + npm registry]. The repo is on Expo `~58.0.17`, RN 0.88.0 (from `apps/mobile/package.json`).
- **reanimated-color-picker** 5.1.3, MIT, last release 2026-08-30, last push 2026-09-22, about 490 stars; peers expo, reanimated, gesture-handler [S: npm registry + GitHub API]. Best-maintained cross-platform wheel/panel/slider option.
- **react-native-wheel-color-picker** 1.3.1, MIT, last release 2024-01-01, last push 2024-06-11 (stale) [S].
- **react-native-color-picker** 0.6.0, Apache-2.0, last release 2020-09-03, last push 2023-05 (stale) [S].
- **react-native-color-picker-ios** 0.1.3, MIT, 2024-04-17, iOS-only wrapper (stale) [S].
- **react-native-ui-lib** 9.1.3, MIT, 2026-09-06 (large UI kit; has colour picker components, not needed) [S: registry only].
- **Windows Electron**: `<input type="color">` hands off to the browser/OS picker; look varies by platform; give it a `<label>` [S: MDN].
- **Custom swatch grid preferable?** [R] Yes. With 6 curated swatches the system picker adds nothing and breaks light/dark pairing, the CVD guarantees and the "stored value is a palette key" model. A system picker would only be justified if free colour is later required; then clamp to a contrast-safe lightness band and store hex. A swatch grid is a few `Pressable` views with `accessibilityRole="radio"`, no dependency, identical on phone and Electron (shared component).

## 4. Recommendation for this app

### 4.1 Palette: 6 named swatches (store a key, resolve to light/dark hex at render time) [R]

*Superseded by §4.8: L26 (D469) widened the palette to eleven keys; the six swatches below are unchanged and stay in it.*

Design rules: no yellow, amber or yellow-green swatch (avoids the `#FFC800` accent, selected-state and focus-ring confusion, and yellow fails 3:1 on white anyway: accent vs white = 1.55); no pure red (kept for danger/flag `#B42318`); bar colour at least 3:1 against the page background in both modes; derived from Okabe-Ito hue families (blue, bluish green, vermilion, reddish purple) plus violet and a neutral, then tuned by computation.

| Key | EN / HE name (HE to be reviewed by a native speaker) | Light hex | Dark hex |
|---|---|---|---|
| blue | Blue / כחול | `#2B8FD0` | `#8FD0F5` |
| teal | Teal / טורקיז | `#00856A` | `#2FC9A0` |
| violet | Violet / סגול | `#6A4BB5` | `#B39CF0` |
| orange | Orange / כתום | `#D55E00` | `#F08A4B` |
| berry | Berry / פטל | `#8E3A7E` | `#D38BC6` |
| graphite | Graphite / אפור פחם | `#5F6368` | `#A8ADB3` |

### 4.2 Defaults by type [R]
- Personal training session: blue
- Couples training session: teal
- Consultant meeting: berry
- "Other services" added later: next unused key in order violet, orange, graphite (manager picks from the same keys per D099, so the DB column is the palette key, not hex).

Defaults pairwise CIEDE2000 (Blue/Teal, Blue/Berry, Teal/Berry): normal 32/44/46, protan 33/25/32, deutan 27/18/18, tritan 11/62/55 (light). Dark: deutan Blue/Berry 9.4, tritan Blue/Teal 8.3 (smallest). Tritan is very rare (about 0.001%, jfly).

### 4.3 Calculations (method and numbers)

Method (script: `scratchpad/tools/col.py`, `final.py`; output `final_out.txt`):
- Contrast: WCAG relative luminance from sRGB (linearise with 0.04045 threshold, 2.4 exponent; coefficients 0.2126, 0.7152, 0.0722); ratio = (L1+0.05)/(L2+0.05). Validated: #767676 on white = 4.54, #777777 = 4.48 (the well-known WebAIM values); white/black = 21.00.
- Tint fill: colour at 14% (light) over `#FFFFFF` or 22% (dark) over `#121212`, alpha-composited per channel.
- CVD: Machado, Oliveira, Fernandes 2009 matrices, severity 1.0, applied in linear RGB, then CIELAB D65, then CIEDE2000. Validated against the Sharma et al. test pair (2.0425). The "acceptable" threshold is my heuristic, not a standard: I aimed for at least about 7 for adjacent-in-palette pairs under any simulated deficiency; the worst pair found is 7.4.

**Colour bar versus page background (needs at least 3:1, SC 1.4.11):**

| Key | Light vs `#FFFFFF` | vs `#F5F5F3` | Dark vs `#121212` | vs `#0B0B0B` | vs `#171717` | vs `#000000` |
|---|---|---|---|---|---|---|
| blue | 3.53 | 3.24 | 11.16 | 11.72 | 10.68 | 12.51 |
| teal | 4.60 | 4.22 | 8.91 | 9.36 | 8.52 | 9.98 |
| violet | 6.39 | 5.85 | 7.97 | 8.37 | 7.62 | 8.93 |
| orange | 3.87 | 3.54 | 7.53 | 7.91 | 7.21 | 8.44 |
| berry | 6.87 | 6.29 | 7.38 | 7.76 | 7.07 | 8.28 |
| graphite | 6.05 | 5.54 | 8.29 | 8.71 | 7.93 | 9.29 |

(Light variants are meant for light backgrounds, dark variants for dark; the `#000000` column is dark variants only.) Blue is the tightest at 3.24 on the surface colour.

Recomputed on 2026-11-16 for the dark greys of D424 (background `#1F1F1F`, surface `#2A2A2A`, raised `#303030`), same WCAG 2.x formula; the dark variants did not change:

| Key | Dark vs `#1F1F1F` | vs `#2A2A2A` | vs `#303030` |
|---|---|---|---|
| blue | 9.82 | 8.55 | 7.86 |
| teal | 7.84 | 6.82 | 6.27 |
| violet | 7.01 | 6.10 | 5.61 |
| orange | 6.63 | 5.77 | 5.31 |
| berry | 6.50 | 5.66 | 5.20 |
| graphite | 7.29 | 6.35 | 5.84 |

Every dark variant stays above 3:1 on all three; the tightest is berry at 5.20 on the raised grey. The dark text `#111111` on a dark-variant fill is unchanged (7.4 or more).

**Tinted fill (text colour fixed per mode, so it never depends on the swatch):**

| Key | Light fill | `#111111` text on fill | muted `#595959` on fill | bar vs fill | Dark fill | `#F5F5F5` text | muted `#A6A6A6` | bar vs fill |
|---|---|---|---|---|---|---|---|---|
| blue | `#E1EFF8` | 16.10 | 5.97 | 3.01 | `#2E3C44` | 10.43 | 4.67 | 6.78 |
| teal | `#DBEEEA` | 15.67 | 5.81 | 3.82 | `#183A31` | 11.41 | 5.11 | 5.91 |
| violet | `#EAE6F5` | 15.41 | 5.72 | 5.21 | `#353043` | 11.64 | 5.21 | 5.40 |
| orange | `#F9E8DB` | 15.82 | 5.87 | 3.24 | `#432C1F` | 11.90 | 5.33 | 5.22 |
| berry | `#EFE3ED` | 15.18 | 5.63 | 5.52 | `#3C2D3A` | 11.83 | 5.30 | 5.08 |
| graphite | `#E9E9EA` | 15.56 | 5.77 | 4.99 | `#333435` | 11.44 | 5.12 | 5.52 |

All text-on-fill values exceed 4.5:1. Blue's light bar-versus-fill (3.01) only just clears 3:1 (the bar also borders the page background at 3.53); if a margin is wanted, use a 10-12% tint.

**Why not solid fills (white text on light variant / `#111111` on dark variant):** white on light variants gives 3.53 (blue), 4.60, 6.39, 3.87 (orange), 6.87, 6.05, so blue and orange fail 4.5:1 and would need `#111111` text (5.34, 4.88) while berry/violet need white; on dark variants `#111111` text passes (7.44 to 11.25) but white fails (1.68 to 2.54). A tint keeps one text colour per mode.

**Yellow accent:** `#FFC800` vs white 1.55, vs `#111111` 12.15, vs `#121212` 12.06. Palette hues: blue 204 deg, teal 168, violet 258, orange 26, berry 311, graphite neutral; accent hue is about 47 deg, so the nearest swatch (orange) is 21 deg away, the next 120+ deg. Orange is the only one a yellow focus ring or selected state could be confused with, and the contrast between `#FFC800` and the orange bar is 2.49; so never use accent colour as the only selection/focus cue on a block (use an outline of the text colour) [R].

**Colour-blind separation of the six swatches (minimum pair CIEDE2000):**

| Set | normal | protan | deutan | tritan |
|---|---|---|---|---|
| light | 15.5 (violet/berry) | 9.5 (violet/berry) | 8.4 (teal/graphite) | 10.7 (violet/graphite) |
| dark | 13.8 (violet/berry) | 7.4 (violet/berry) | 8.5 (blue/violet) | 8.3 (blue/teal) |

Lessons from the search: my first light "Blue" `#1F7ACB` and "Violet" `#7C5CC4` collapsed under deuteranopia (1.3), matching Okabe-Ito's warning that violet looks blue; I lightened blue and darkened violet to separate by lightness. Adding a 7th/8th hand-tuned colour (green, rose, brown) dropped the worst case to 3.4-5; I therefore stop at 6. Verification tooling to add to CI or design review: a unit test that recomputes these contrast ratios from the tokens, plus a manual pass with a CVD simulator (Chrome DevTools "Emulate vision deficiencies" for the Electron renderer; iOS Accessibility Inspector / Android Accessibility Scanner on device) [R].

*Superseded by §4.8: L26 (D469) went to eleven colours, with the separation floors listed there.*

### 4.4 Rendering on calendar blocks [R]
- Tinted fill + 4 px bar on the **inline-start** edge (logical property, so it flips in Hebrew RTL), text in the normal text colour, plus a small type icon and the type name (EN/HE) so type is never colour-only.
- Desktop day/week blocks: bar + fill + title + time + icon. Phone list rows: same bar and tint, or bar only if space-constrained, with the type label always in text.
- Override or not, the fill/bar derive only from the palette key.

### 4.5 Picker interaction [R]
- Phone: on the appointment detail sheet, a "Colour" row showing the current swatch and name; tapping opens a bottom sheet with a 3x2 grid of 44 pt targets (labelled radio buttons, check mark on the selected one, name text under or beside each), and a "Default (type colour)" button first. Optionally also on long-press of a list row. Avoid a wheel.
- Desktop (Electron): "Colour" control in the appointment details panel and a context-menu item "Colour" > swatch submenu; keyboard arrow navigation across swatches. The same shared swatch component.
- Apply on tap, undo toast; no free picker in v1. Optional later: "apply to all my [type] appointments" (Mindbody/Acuity-style type layer), not needed now.

### 4.6 Data and precedence [R]
- Table, e.g. `appointment_user_colour(appointment_id, user_id, colour_key)`; absent row = default. Reset = delete row. Resolution order: user override, else the type's default key (manager-set per D099), else graphite for unknown keys.
- Privacy: readable and writable only by the owning user (RLS `user_id = auth.uid()` plus API checks); never included in other users' payloads, notifications, WhatsApp text or exports. Trainer and member can each pick different colours for the same booking.
- Include the override key in sync so phone and Electron agree; changing it must not bump the appointment version or send a notification (it is a personal view setting).

### 4.7 Interaction with cancelled, flagged and other states [R]
- State is never expressed through the user colour. Fixed UI elements in fixed state colours:
  - D154 out-of-hours flag: a chip with warning icon + text ("Outside branch hours" / Hebrew) in the danger token on an opaque neutral chip background (danger text `#B42318` on white 6.57, `#F97066` on `#121212` 6.72, on `#0B0B0B` 7.06), placed top inline-end; optionally a 2 px dashed outline in the danger colour. It stays identical for every swatch.
  - Cancelled: strikethrough title, "Cancelled" text label, bar rendered as neutral dashed (not the user colour), fill = surface token. Do not use opacity to dim (it reduces text contrast).
  - Draft or other future statuses: icon + text as well.
- Because red is excluded from the swatches, danger-coloured elements cannot be mistaken for a user colour. Orange is the nearest hue; the icon and text carry the meaning anyway.

### 4.8 Eleven colours (L26, D469)

The user chose eleven colours ("Eleven is fine") for trainee and couple colours, used by every colour picker. The six values of §4.1 are unchanged; navy, petrol, green, brown and pink are new. The user approved the five new Hebrew names (כחול כהה, פטרול, ירוק, חום, ורוד) on 2026-11-20, recorded as D483; the hex values below are the plan's Review list values, checked by `packages/client-core/test/palette.test.ts`, and were not part of that approval. The order is the picker order.

| Key | Light | Dark | Hebrew | English |
|---|---|---|---|---|
| blue | `#2B8FD0` | `#8FD0F5` | כחול | Blue |
| navy | `#1F2C66` | `#6F86E8` | כחול כהה (new) | Navy |
| petrol | `#0B5563` | `#9EE3EE` | פטרול (new) | Petrol |
| teal | `#00856A` | `#2FC9A0` | טורקיז | Teal |
| green | `#22611E` | `#9BE58A` | ירוק (new) | Green |
| brown | `#9A6A44` | `#C49A78` | חום (new) | Brown |
| orange | `#D55E00` | `#F08A4B` | כתום | Orange |
| pink | `#D6457A` | `#C94F86` | ורוד (new) | Pink |
| berry | `#8E3A7E` | `#D38BC6` | פטל | Berry |
| violet | `#6A4BB5` | `#B39CF0` | סגול | Violet |
| graphite | `#5F6368` | `#A8ADB3` | אפור פחם | Graphite |

**Colour bar against the page background (at least 3:1):**
- Lowest in light mode: blue 3.24 on `#F5F5F3`.
- Lowest in dark mode: pink 3.11 on `#303030`.
- Every other colour is 3.85 or higher.

**Text on the 16% tinted fill** (`#111111` on the light fill, `#F5F5F5` on the dark fill): 13.9 or higher in light mode and 10.1 or higher in dark mode.

**Closest pair of colours (CIEDE2000, Machado 2009 simulation at full severity):**

| Mode | Normal | Protan | Deutan | Tritan |
|---|---|---|---|---|
| Light | 14.4 (orange / brown) | 6.3 (graphite / pink) | 7.5 (berry / petrol) | 4.7 (green / petrol) |
| Dark | 10.1 (blue / petrol) | 7.4 (violet / berry) | 7.5 (blue / petrol) | 4.1 (blue / petrol) |

Every colour is at least 17.6 from the danger colour and 23.7 from the accent `#FFC800`.

These floors are lower than the about 7 that §4.3 aimed for with six colours: with eleven, some pairs are bound to be closer. The colour is never the only cue (D210): the name is in the picker, and the type and the member's name are text on the block. Tritan deficiency is very rare.

Method: the same as §4.3 (WCAG contrast, Machado 2009 matrices, CIEDE2000), but the numbers above are recomputed from the tokens by `packages/client-core/test/palette.test.ts`, not from a scratch script. Its floors are: the bar at least 3:1 on every ground, text on the 16% fill at least 7:1, the closest pair at least 10 (normal), 6 (protan), 7 (deutan) and 4 (tritan), and at least 15 from the danger colour and from the accent. The dark grounds are those of D424.

## 5. Open items and caveats
- Apple Calendar and Fantastical single-event colour behaviour: [NF] from official sources.
- Acuity, Mindbody, TimeTree details are from search-result summaries because official help pages returned 403 or failed to load; verify before quoting in public docs.
- Hebrew colour names are my proposal and untested with users.
- CVD simulation is a model (Machado 2009), not a clinical test; the CIEDE2000 threshold I used is a heuristic. No hands-on testing on devices was done.
- Product decision to confirm: whether managers may choose type defaults only from the six keys (assumed), and whether the user wants an optional "apply to all of this type" later.

## Sources
- Google Workspace Updates, custom event colours (June 2026): https://workspaceupdates.googleblog.com/2026/06/custom-event-colors-in-google-calendar.html
- Google Workspace Updates, colour labels (Jan 2026): https://workspaceupdates.googleblog.com/2026/01/event-color-labels-accessible-make-changes-events.html
- Google Calendar Help, event colour set (Modern/Classic): https://support.google.com/calendar/answer/15619910
- Apps Script EventColor (11 names/ids): https://developers.google.com/apps-script/reference/calendar/event-color
- Microsoft Graph outlookCategory: https://learn.microsoft.com/en-us/graph/api/resources/outlookcategory
- Microsoft support, assign colour category: https://support.microsoft.com/en-US/outlook/calendar/assign-a-color-category-to-a-calendar-event-in-outlook
- Calendly help, event type: https://calendly.com/help/how-to-set-up-an-event-type
- Square help, calendar colour by staff/service: https://squareup.com/help/us/en/article/8442-set-up-calendar-view-filters-for-appointments
- Mindbody (search snippet): https://support.mindbodyonline.com/s/article/218291727-Customizing-Colors-on-the-Appointments-Schedule
- Acuity help (search snippet): https://help.acuityscheduling.com/hc/en-us/articles/16676922487949-Add-or-edit-services-on-your-scheduling-page
- TimeTree help (search snippet): https://support.timetreeapp.com/hc/en/articles/360000295961
- WCAG 2.2 1.4.1: https://www.w3.org/WAI/WCAG22/Understanding/use-of-color.html
- WCAG 2.2 1.4.3: https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html
- WCAG 2.2 1.4.11: https://www.w3.org/WAI/WCAG22/Understanding/non-text-contrast.html
- Apple HIG Color / Color wells: https://developer.apple.com/design/human-interface-guidelines/color , https://developer.apple.com/design/human-interface-guidelines/color-wells
- Apple UIColorWell: https://developer.apple.com/documentation/uikit/uicolorwell
- Wilke, Fundamentals of Data Visualization, ch. 19: https://clauswilke.com/dataviz/color-pitfalls.html
- Okabe and Ito, Color Universal Design: https://jfly.uni-koeln.de/color/
- Subitizing study: https://arxiv.org/pdf/2508.17460
- Carbon colour palettes: https://carbondesignsystem.com/data-visualization/color-palettes/
- Expo UI ColorPicker: https://docs.expo.dev/versions/latest/sdk/ui/swift-ui/colorpicker/
- MDN input type=color: https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/color
- npm registry and GitHub API queries for reanimated-color-picker, react-native-wheel-color-picker, react-native-color-picker, react-native-color-picker-ios, @expo/ui, react-native-ui-lib (run 2026-10-23)
