# Existing UI libraries and reusable assets — research shortlist

October 11, 2026. User preference: use high-quality existing free-to-use internet assets/open-source libraries for frontend/design rather than generating replacements. Current pilot Android/iOS and staff-only Windows Electron targets (D145; earlier web revised by D146) and Hebrew-first RTL govern evaluation; future main-app platform remains undecided. Planning only: no package installation, asset download, scaffold or selected production library.

## Proposed comparison

Note (D296): the native phone apps replaced the React Native/Expo app, so the React Native recommendations below (Paper, Tamagui, gluestack) no longer apply to phones; the Electron renderer evaluation still does. Evaluate **React Aria for the Electron renderer + React Native Paper for native** (earlier public web evaluation revised by D146), with shared design tokens, icons and fonts, against **Tamagui** if sharing components adds value. shadcn/Radix is a web alternative when editable styled component source is preferred. Choose one coherent component/overlay system per platform instead of combining every attractive library. These are recommendations to test after readiness, not final stack decisions.

| Candidate | Inspected license / useful capability | Limit to verify |
|---|---|---|
| [React Aria](https://react-spectrum.adobe.com/react-aria/accessibility.html) | [Apache-2.0](https://github.com/adobe/react-spectrum/blob/main/LICENSE); documented Hebrew locale, RTL interactions, keyboard/focus/date semantics | React DOM, not native components. Styling and app-level accessibility remain ours; date picker is not a provider scheduler. |
| [shadcn/ui](https://ui.shadcn.com/docs/rtl) + [Radix direction](https://www.radix-ui.com/primitives/docs/utilities/direction-provider) | [shadcn MIT](https://github.com/shadcn-ui/ui/blob/main/LICENSE.md), [Radix MIT](https://github.com/radix-ui/primitives/blob/main/LICENSE); reusable source/primitives, current RTL guidance | Web components; source becomes our maintenance responsibility. Third-party blocks/galleries have separate licenses and RTL/version conditions. |
| [React Native Paper](https://oss.callstack.com/react-native-paper/docs/guides/getting-started) | [MIT](https://github.com/callstack/react-native-paper/blob/main/LICENSE.md), Expo/native components and theming | Detailed RTL guide inspected belongs to unreleased v6; do not use v6 APIs as stable-v5 promises. Brand and native RTL/accessibility need testing. |
| [Tamagui](https://tamagui.dev/docs/intro/installation) | [MIT core](https://github.com/tamagui/tamagui/blob/main/LICENSE), shared React/React Native styling/components | Current React/RN/New Architecture requirements and optional beta runtime must match selected Expo. Hebrew behavior untested. Paid offerings are separate. |
| [gluestack-ui](https://github.com/gluestack/gluestack-ui/releases/tag/v5.0.0) | [MIT](https://github.com/gluestack/gluestack-ui/blob/development/LICENSE), copy-in native components | Current v5 drops Next.js adapter/universal templates; older universal claims conflict. Native alternative, not current shared Next/Expo foundation. |
| [FullCalendar](https://fullcalendar.io/license) | Standard/nonpremium MIT; web React/RTL/accessibility guidance | [Resource columns/timelines are Premium](https://fullcalendar.io/docs/premium). Evaluation key is not commercial permission. Not a native component. |
| [Native Calendar Kit](https://github.com/howljs/react-native-calendar-kit/) | MIT candidate already noted in pilot research | Native date/time/resource and current RTL quality need actual tests; maintainer claims/old issues are not test evidence. |

## Shared visual assets

| Asset | License and recommendation | Review task |
|---|---|---|
| [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) | ISC plus retained MIT for listed Feather-derived icons; React/native packages | One consistent family, preserve exact notices, meaningful labels and contextual directional mirroring. |
| [Tabler](https://github.com/tabler/tabler-icons/blob/main/LICENSE) | MIT, React/native packages | Alternative to Lucide, not an extra mismatched family. |
| [Heebo](https://github.com/google/fonts/blob/main/ofl/heebo/OFL.txt) / [Assistant](https://github.com/google/fonts/blob/main/ofl/assistant/OFL.txt) | SIL OFL 1.1; Hebrew/Latin families | Compare real Hebrew/mixed numerals at actual sizes and native weights. Bundle approved files/license; preserve reserved-name conditions if modified. |
| [Rubik](https://github.com/google/fonts/blob/main/ofl/rubik/OFL.txt) / [Noto Sans Hebrew](https://github.com/google/fonts/blob/main/ofl/notosanshebrew/OFL.txt) | SIL OFL alternatives | Font coverage is not proof of layout/reading quality. Test dynamic text, line height and static/native weight files. |
| [unDraw](https://undraw.co/license) | Free commercial project use under custom terms, not MIT/public domain | Suitable sparse interface illustration candidate; restrictions cover redistribution/service replication and AI training. Select exact assets manually later. |
| Supplied Gold's Gym logo | User explicitly supplied it for this project | Preserve supplied original; not an open-source asset or evidence of broader trademark rights. |

D143 replaces the proposed black/yellow gym identity: mostly white with black/yellow accents; yellow is never text on white. D144 swaps white and black in dark mode, keeps yellow and follows the device, with Account light/dark/system selection. Exact tokens require contrast checks; preserve semantic status colors. Appointment-type colors still need labels. A library's default theme is not our approved design. Reuse should improve hierarchy, consistency and interaction—not fill every screen with illustrations or animations. Forms, calendar density and workout logging deserve usability checks with real Hebrew.

## Exercise media is a separate rights problem

- [wger](https://github.com/wger-project/wger/blob/master/README.md): AGPL application; exercise assets carry entry-specific Creative Commons terms. Documentation license is not every image's license; [maintainer licensing discussion](https://github.com/wger-project/wger/issues/2196) identifies cleanup needs.
- [free-exercise-db](https://github.com/yuhonas/free-exercise-db): data's public-domain claim does not clear images. [Maintainer issue](https://github.com/yuhonas/free-exercise-db/issues/2) cannot establish image provenance; don't adopt its images as cleared commercial assets.
- [ExerciseDB server](https://github.com/ExerciseDB/exercisedb-api/blob/main/LICENSE): AGPL is not a blanket media license. Its [free dataset docs](https://oss.exercisedb.dev/docs) restrict commercial/monetized use and require attribution; similarly named services have different owners/terms.
- [Exercise dataset media notice](https://github.com/hasaneyldrm/exercises-dataset/blob/main/NOTICE.md): MIT data and separately owned GIF rights are distinct. Someone else's permission does not automatically transfer to our product.

No exercise-media bundle is selected. A commercially usable, correctly demonstrated exercise library needs per-asset provenance and qualified technique review. Generic fitness illustration is not an instructional anatomy or biomechanics asset. Do not scrape Coach/RP videos or silently substitute generated demonstrations.

## Proposed asset register and verification

For each chosen file/package: source URL, creator, exact version/revision, asset scope, license/version, required notices/attribution, modifications, platform use, local hash and review status. Preserve notices in distribution and repository as appropriate. No downloaded-assets register is claimed yet.

Later prototype the same calendar/create/move form, member detail, account states and future workout log with candidate components. Compare VoiceOver/TalkBack, keyboard/focus, RTL gestures, mixed text, touch targets, large fonts, dark/light/contrast, reduced motion, performance and maintenance cost. Recheck dependency compatibility and licenses at the selected revision. “Accessible components” are not proof our entire app is accessible.

Research method: root six searches (18 candidate slots), one fetch call/seven URL occurrences; existing helper eleven searches (55 entries), four fetch calls/28 requested occurrences across 27 distinct URLs. Two helper guessed paths were not found and corrected through actual official sources. No installed libraries, downloaded assets, device/accessibility tests or licensing certification. All selections remain proposals.
