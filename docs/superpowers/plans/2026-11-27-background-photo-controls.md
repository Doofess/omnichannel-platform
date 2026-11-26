# Background Photo Controls (S28) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On the Edit branch page, the background photo gets a trash button and a pencil button over its top corners, on a faint dark fade, instead of the buttons under it. The pencil opens a centred window with "Choose photo", "Take photo" (with a camera icon) and "Crop the Picture", which also re-crops the photo already saved. Windows gets the same trash and pencil over its thumbnail; its pencil opens the file window.

**Architecture:** Phone: a new `BackgroundPhotoEditor` (branch background only) draws the 12:5 picture with the overlay and owns the pop-out; the card editor keeps `PictureSlotEditor` as it is. Re-cropping goes through the existing `PhotoPicker` pipeline: the picture to re-crop (the prepared file of a new pick, or the saved photo's bytes from `RemoteImages`) is staged like a pick, and the crop screen opens on it without "Use the whole picture". Windows: `BranchInfoDialog` draws the trash and pencil over the thumbnail, and `FileDrop` lets its owner open the file window and hide its own button.

**Tech Stack:** Kotlin, Jetpack Compose, Robolectric (phone); React DOM, Vitest, Testing Library (Windows).

**Spec:** `docs/research/SLICE_2_UX_RESEARCH.md` section S28 (untracked, in the main checkout at `C:\dev\omnichannel-platform\docs\research\`), and the user's answers below. Decision D526.

## The user's answers (AskUserQuestion, 2026-11-26)

- The icons over the photo: **"Faint dark fade on top"** (bare icons over a faint dark fade along the photo's top edge, Recommended).
- Re-cropping the saved photo: **"Yes, inside the saved photo"** (Recommended): zoom and move within the saved picture; parts cut earlier do not come back, and zooming in uploads a softer copy.
- Scope: **"Branch background only"** (Recommended). The card editor's photos, your own photo and sign-up keep today's buttons.
- The "Gallery" and "Edit branch location" buttons: **"Keep worded buttons"** (Recommended), with their pencil icon, as today.

## Global Constraints

- No API, contract or migration change. Strings: only the two keys already added by the main session, `branchEdit.backgroundEdit` ("Edit Background Photo" / "עריכת תמונת הרקע") and `branchEdit.backgroundAdd` ("Add Background Photo" / "הוספת תמונת רקע"); reuse `media.pick`, `media.takePhoto`, `media.remove`, `crop.title`, `common.cancel`, `viewer.loadFailed`.
- Icons already added by the main session: `AppIcons.Trash`, `AppIcons.Camera` (phone), `'trash'`, `'camera'` (Windows, parity count 51). Reuse `AppIcons.Images` on "Choose photo", `AppIcons.PencilSimple` on the pencil, `AppIcons.Plus` on the empty frame.
- Nothing is sent before Save: the trash only sets the draft to remove (today's `removeBackground`), a pick or re-crop only replaces the draft. No confirmation on the trash.
- Unchanged: `PictureSlotEditor` and `PictureButtons` for every other user (card editor, My details, sign-up, gallery, adding a certificate); the "Gallery" and "Edit branch location" buttons; the tags `branch-edit-background` (whole slot) and `branch-edit-background-preview` (the picture).
- New tags: `branch-edit-background-remove` (trash), `branch-edit-background-change` (pencil), `branch-edit-background-add` (plus on the empty frame), `branch-edit-background-dialog`, `-pick`, `-take`, `-crop`, `-cancel` (the pop-out and its buttons).
- Load the `frontend-design` skill before a styling or layout change (`.claude/rules/tools.md`). D143/D144: yellow is never text on white.
- Phone tests: one class at a time, `ANDROID_HOME="$(cygpath -u "$LOCALAPPDATA/Android/Sdk")" apps/android/gradlew -p apps/android --no-daemon -q testDebugUnitTest --tests "<class>"`; never two Gradle runs at once. Windows tests: from `apps/desktop`, `npx vitest run test/renderer/<file>`.
- Do not commit; do not edit docs or generated files.

## Review Focus

1. A camera result after the pop-out has closed (and after the activity was recreated) still reaches the background slot: `rememberPhotoSource` stays in the form, outside the pop-out. Test in Task 2.
2. Re-cropping a just-picked photo keeps the current prepared file until the new one is accepted; Back on the crop screen leaves the draft as it was. Test in Task 2.
3. Re-cropping the saved photo: its bytes come from the image cache or the network, the staged copy is deleted on every path, a failed download shows "We could not load this picture." and leaves the draft as it was, and leaving the page mid-download leaves no file. Tests in Task 2.
4. Hebrew: the trash is on the right and the pencil on the left (start and end sides). Test in Task 2 and Task 3.
5. Media locked (`mediaLocked`): no trash, pencil or plus; the picture still shows. Test in Task 2 and Task 3.
6. Busy or preparing: the trash, pencil and plus are disabled, as today's buttons were. Test in Task 2.

---

### Task 1: Icons and strings (done by the main session)

`trash` and `camera` in `apps/desktop/src/renderer/ui/icons.ts`, `Trash` and `Camera` in `apps/android/.../ui/AppIcons.kt` (Phosphor duotone, `assets/duotone`), count 51 in `apps/desktop/test/renderer/ui/titleIcon.test.tsx`. The two string keys in `packages/strings/src/catalog.en.ts` and `catalog.he.ts`, with `Generated.kt` regenerated by `npx -y pnpm@12.4.1 strings:kotlin`.

### Task 2: Phone

**Files** (under `apps/android/app/src/main/kotlin/dev/omni/pilot/`):
- Create: `branch/edit/BackgroundPhotoEditor.kt`.
- Modify: `branch/edit/PictureSlot.kt` (move the picture drawing into an `internal` composable both editors use; `PictureSlotEditor`'s behaviour unchanged), `branch/edit/BranchInfoEditScreen.kt`, `branch/edit/BranchInfoEditModel.kt`, `branch/edit/PhotoPicker.kt`, `upload/CropScreen.kt` (`onSkip` nullable: no "Use the whole picture" button when null), `upload/MediaPrep.kt` (staging bytes, if needed), `media/RemoteImages.kt` (the saved photo's full bytes: memory is bitmaps only, so the disk cache, then the network, within `maxBytes`), and the place that builds `BranchInfoEditModel` (find it from `shell/Tabs.kt` or the services) to hand it that loader.
- Tests: `apps/android/app/src/test/kotlin/dev/omni/pilot/branch/edit/BranchEditScreensTest.kt` and the model's test class; update existing cases that pressed "Choose photo", "Take photo" or "Remove" under the background so they go through the new controls.

**Behaviour:**
- [ ] Over the 12:5 picture, when there is a picture and `controls`: a fade along the top edge (black at about 45% alpha to transparent, about 64 dp high), the trash at the top start corner and the pencil at the top end corner. Each is a 48 dp target with a 24 dp white icon in its outline form only (see how filled buttons draw the outline icon, as `OmniButton` does for `FloppyDiskOutline`), no background. Content descriptions: `media.remove` on the trash, `branchEdit.backgroundEdit` on the pencil.
- [ ] With no picture (the draft says remove, or nothing is stored) and `controls`: no fade, no trash; a 48 dp plus (`AppIcons.Plus`, in the text colour, readable on the empty frame) centred in the frame, content description `branchEdit.backgroundAdd`. It opens the same pop-out without "Crop the Picture".
- [ ] The trash calls `removeBackground` (no dialog). The pencil and the plus open the pop-out.
- [ ] The pop-out is an `OmniDialog` (centred, D236), title `branchEdit.backgroundEdit` (or `branchEdit.backgroundAdd` from the plus), with full-width buttons: "Choose photo" (`AppIcons.Images`), "Take photo" (`AppIcons.Camera`), "Crop the Picture" (`crop.title`, only when there is a picture) and a Quiet "Cancel". A choice closes the pop-out first, then calls `source.pick()`, `source.capture()` or the model's re-crop.
- [ ] `rememberPhotoSource(SLOT_BACKGROUND, model::picked, model::noCamera)` stays where it is in the form, not inside the pop-out (Review Focus 1).
- [ ] Re-crop (`BranchInfoEditModel`, a public function such as `recropBackground()`): ignored while busy, preparing or cropping. A new pick in the draft: stage a copy of its prepared file (the draft's file stays until the new one is accepted; Back keeps it). The saved photo: set preparing, read its full bytes through the new loader, stage them, delete what was staged on every path; on failure (null), the pick error is `viewer.loadFailed`. Either way the crop screen opens on the staged copy without "Use the whole picture" (the `CropRequest` says it is a re-crop), and Apply replaces the draft with the new prepared file, uploaded on Save as any pick.
- [ ] Media locked: the picture only. Busy or preparing: the trash, pencil and plus are disabled.

**Tests first** (see each fail before its code; keep the failure message): the overlay and its tags with a stored background; the plus with none, and no trash; trash sets the draft to remove and sends nothing; the pencil opens the pop-out with its three buttons and Cancel; the plus opens it without "Crop the Picture"; Choose closes the pop-out and opens the picker (the fake source); a camera result delivered after the pop-out closed lands in the slot; re-crop of a new pick opens the crop screen without "Use the whole picture" and Back keeps the old picture; re-crop of the saved photo with a fake loader opens the crop screen, and Apply makes the draft a new picture; a failed load shows the `viewer.loadFailed` banner and keeps the draft; in Hebrew (RTL) the trash is right of the pencil; media locked shows no controls; busy disables them.

- [ ] Run `BranchEditScreensTest`, the model's test class, `CardEditScreenTest` and `CertificateListTest` (the card editor still uses `PictureSlotEditor`), and any `CropScreen` test class; report totals.

### Task 3: Windows

**Files** (under `apps/desktop/src/renderer/`): `branch/BranchInfoDialog.tsx`, `ui/FileDrop.tsx`, `branch/branchEdit.css`; tests in `apps/desktop/test/renderer/` (find the `BranchInfoDialog` and `FileDrop` test files).

- [ ] With a background (new or kept) and not media-locked: over the thumbnail, the same top fade, a trash button at the start corner and a pencil at the end corner: icon-only, no background, white icons, `aria-label` `t('media.remove')` and `t('branchEdit.backgroundEdit')`, keyboard focus visible. The trash does what the "Remove" button did; that button goes. The pencil opens the Windows file window (what FileDrop's "Choose file" does). FileDrop's own "Choose file" button and hint are hidden while a background shows, and a dropped file on the thumbnail still replaces it.
- [ ] With no background: FileDrop exactly as today. No crop and no camera on Windows (D262, D342).
- [ ] `FileDrop` gets the smallest API that allows this (for example a prop to hide its button and hint, and a way for the owner to start the file window); its other users are unchanged.
- [ ] Tests first: the trash and pencil show with a stored background and not without one; the trash removes (the remove request on Save, as before); the pencil starts the file window (the fake bridge); no "Remove" button; media locked or busy disables or hides them as today's controls were; in Hebrew (`dir="rtl"`) the trash sits on the start (right) side.
- [ ] Run the touched test files and the `FileDrop` users' tests; report totals.

### Task 4: Docs and the gate (main session)

D526 in `docs/DECISIONS.md` (the user's four answers; it overrides D496's yellow pencil for this spot; Claude's rulings below in an implementation note), `docs/FRONTEND_PLAN.md`, `docs/STATUS.md`, the slice file row S28, this plan's "Changed during execution", the WORKLOG entry, the manifest; the full gate; PR; `pre-merge-review`.

## Claude's rulings (to confirm)

1. The trash has no confirmation: it only changes the draft, Save commits it, and leaving without Save keeps the photo.
2. Logical sides: trash at the start, pencil at the end, so in Hebrew the trash is on the right; matches D496's end-side pencil.
3. With no picture there is no trash, and a plus (D415) in the empty frame opens the same pop-out without "Crop the Picture"; its label and title are "Add Background Photo".
4. The icons over the photo are white, outline form only, on the fade, with no circle behind them; this spot does not use D496's yellow round pencil, because the user asked for clean buttons without a background.
5. The pop-out's buttons: "Choose photo" with the Images icon, "Take photo" with the camera icon, "Crop the Picture" without an icon (Phosphor's crop icon is not in the user's D445 set), and Cancel.
6. Re-cropping has no "Use the whole picture": the whole picture is what is already there, and Back keeps it.
7. Re-cropping a just-picked photo crops within its prepared copy, the same rule as the saved photo, not within the original pick.
8. A failed download of the saved photo says "We could not load this picture." (the viewer's text).
9. Windows: the pencil opens the file window directly; dropping a file on the thumbnail still replaces it; with no background, today's drop area stays.

## Changed during execution

- Windows: `FileDrop` got an `overlay` render prop (it hands the owner `choose` and `busy` and draws the owner's picture and controls inside the drop area) instead of a flag that hides its button plus a separate way to start the file window, so a file dropped on the picture still replaces it. The trash and pencil are 40 px targets (ruling 9).
- Phone: one more tag, `branch-edit-background-fade`, so tests can see the fade and its absence. The saved photo's bytes come from a new `RemoteImages.bytes` (the disk cache, then the network) and are staged by a new `MediaPrep.stageBytes`; a new pick is re-cropped from a copy of its prepared file through the existing `MediaPrep.stage`. A failed download is a new `PrepFailure.LoadFailed`, shown as `viewer.loadFailed`. The plus on the empty frame draws its icon at 48 dp.
- Not tested: a camera result after the pop-out has closed (Robolectric cannot reach the `FileProvider` on Windows, so the test delivers a gallery result through the same launcher registration in the form); activity recreation stays covered by `SourcesTest`.
