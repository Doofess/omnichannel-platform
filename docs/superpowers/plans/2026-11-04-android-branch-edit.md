# Native Android Branch editors and uploads Implementation Plan (plan 37b)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** staff on the native Android app edit everything the Windows Branch section edits (D338):
- trainers and consultants edit their own card: photo, background, bio, phone switch, social links and certificates (D207, D229, D231, D344);
- managers edit any card with a reason and hide or show a card, its photo, its background or one certificate (D207);
- branch editors (`branch.hours_and_info`) edit the branch page: addresses, the three phones and the background, the gallery of up to 8 photos and the map pin (D208, D231, D233, D339).

Pictures come from the photo picker or the camera, with an optional crop, and PDF certificates come from the file picker (D340, D342).

**Architecture:**
- **Server:** every route exists (plan 16). Two changes:
  - the nine write operations are added to the OpenAPI manifest so the Kotlin models are generated;
  - a new matrix permission, `cards.manage`, replaces the four server `isManagerFamily` card checks so Android can gate on a permission (D335). This revisits plan 36 ruling 1.
- **Android, new package `upload/`:**
  - picture and PDF preparation on the device (mirrors `apps/desktop/src/main/media-upload.ts`);
  - the crop screen;
  - photo, camera and PDF sources with a FileProvider for captures;
  - a credential-free Storage client for signed-upload PUTs.
- **Android, new package `branch/edit/`:** the models and full screens for the card, certificates, visibility, branch info, gallery and location. They follow the edit pattern of `staff/StaffWindowModel.kt` + `ui/ConfirmedWrite.kt`.
- **Reference behaviour:** Windows `apps/desktop/src/renderer/branch/**`:
  - `CardEditorDialog.tsx`, `SocialLinksField.tsx`, `CertificateEditor.tsx`, `VisibilityDialog.tsx`;
  - `BranchInfoDialog.tsx`, `GalleryDialog.tsx`, `LocationDialog.tsx`;
  - `packages/client-core/src/parseMapsLink.ts`.

**Tech Stack:**
- Kotlin, Jetpack Compose and Material 3; OkHttp 5.5.1; AndroidX Activity 1.13.0 result contracts;
- new libraries:
  - `androidx.exifinterface`;
  - Google `maps-compose` + `play-services-maps` (Task 11);
- `android.graphics.pdf.PdfRenderer`;
- TypeScript, Drizzle SQL and Vitest for Task 2 and the manifest;
- `npx -y pnpm@12.4.1`.

**Spec:**
- `docs/FRONTEND_PLAN.md` "Phone card and branch screens (plan 17)" (`:102-114`) and the desktop editors section (`:176-185`);
- D207, D208, D229-D233, D262, D264, D266, D277, D335, D338-D340, plus D342-D344 (the user's answers of 2026-11-04, inserted in Task 1).

**Decisions to insert (Task 1), the user's answers of 2026-11-04:**
- **D342, Android crop step:**
  - after a picture is picked or taken, Android opens a crop screen in the shape the picture is shown in: square for the card photo and gallery photos, wide for card and branch backgrounds;
  - staff may skip it and use the whole picture;
  - certificates are never cropped;
  - Windows keeps resizing without a crop (D262).
- **D343, the Android map key:**
  - the draggable map (D339) uses the existing Google Maps API key in 1Password (`Google Maps API Key`, D233). It is passed at build time and never committed.
  - A build without the key (CI) shows only the paste-a-link and coordinates fallback.
  - O20 (`docs/pilot/LAUNCH_READINESS.md:127`) is widened, and **is still open**:
    - restrict the key to the Maps SDK for Android, to both package names (`dev.omni.pilot`, `dev.omni.pilot.dev`) and to their SHA-1s;
    - the debug SHA-1 is per machine;
    - with Play App Signing, use the app-signing certificate from Play Console;
    - "Maps SDK for Android" must be enabled in the key's project. Unverified.
- **D344, own card:** a trainer or consultant opens their own card from their row in the Branch tab team list, as on Windows, and the card has an Edit button. There is no separate "My card" entry. The owner sees their own row even when the card is hidden (`apps/api/src/cards/load.ts:260`).

**Rulings this plan makes** (Claude, not user-confirmed; Task 1 records them under "Plan 37b rulings", each with its cost if wrong):

1. **The `cards.manage` permission.**
   - It is granted to the whole manager family (`FAMILY`) in `packages/booking-domain/src/roles.ts` and in `app.role_permissions` (new migration).
   - The server's card checks use `can(role, 'cards.manage')` instead of `isManagerFamily`:
     - `routes/cards.ts:170`;
     - `cards/save.ts:286`;
     - `cards/load.ts:27,238`;
     - `routes/media.ts:17`.
   - Android gates on it (D335).
   - The set of roles is unchanged. This revises plan 36 ruling 1 (`docs/DECISIONS.md:542`), which kept cards off the matrix, because Android may not compare manager names (`RoleNamesTest`).
   - Windows keeps `isManagerFamily`, which is the same set.
   - Cost if wrong: one migration to revert, plus an allowlist entry.
2. **Upload eligibility follows the server** (`routes/media.ts:17`). Card pictures and certificates need the acting role to be trainer or consultant, or to hold `cards.manage`.
   - An owner acting in another role, for example receptionist, can still save the text fields: the server allows the owner in any staff role (`cards/save.ts:22-31`).
   - That owner sees the picture and certificate controls replaced by the note `cardEdit.mediaNeedsRole`.
   - Cost if wrong: a role-switch prompt later.
3. **Picture preparation mirrors Windows** (`media-upload.ts:115-159`):
   - every picture is re-encoded as JPEG, with transparent pixels placed on white;
   - photos, backgrounds and gallery: longest edge 2000, quality 80 then 60, within 5,242,880 bytes;
   - image certificates: 3000 at quality 85, within 10,485,760;
   - previews: 800 at quality 80 then 60, within 1,048,576;
   - input above 52,428,800 bytes is refused (`media.tooLarge`);
   - EXIF orientation (all eight values) is applied with `androidx.exifinterface`, and re-encoding drops every metadata tag, GPS included;
   - HEIC and other formats are converted when the platform decoder reads them; otherwise `media.unreadable`.
   - Cost if wrong: quality tuning.
4. **Prepare at pick time, upload on Save.**
   - The picked source is copied, byte-bounded, into `cacheDir/media-prep/` at once, because picker grants are short-lived, then prepared.
   - Uploads run only on Save, one at a time, in screen order.
   - A finished upload's `media_id` is reused when Save is retried.
   - Temp files are deleted after a successful save and when the editor closes, and swept at app start (with `pdf-view/`).
   - Cost if wrong: reserved uploads left pending after a crash, which are never attached.
5. **Sources.**
   - `PickVisualMedia(ImageOnly)`: AndroidX falls back to the document picker where the photo picker is missing, and no media permission is needed.
   - `TakePicture` into a capture file shared through a FileProvider. There is no `CAMERA` permission. A missing camera app (`ActivityNotFoundException`) shows `media.noCamera`.
   - `OpenDocument(["application/pdf"])` for PDFs.
   - The FileProvider:
     - is not exported;
     - has the authority `${applicationId}.captures`;
     - exposes only `cache/captures/`;
     - grants are temporary.
   - The pending capture (slot and file path) is kept in `rememberSaveable`, so a camera result that arrives after the activity is recreated still reaches its slot.
   - Cost if wrong: a CAMERA permission flow later.
6. **Crop (D342).**
   - An own Compose crop screen, with no library, opened as an overlay of the editor screen.
   - Square for `staff_photo` and `branch_gallery`. **12:5** for `staff_background` and `branch_background`: the phone hero is full width × 160 dp, about 2.4:1 on common phones, and members see it only on phones. The Windows hero is 16:5 and crops the sides further.
   - Pinch and drag, plus `viewer.zoomIn` / `viewer.zoomOut` buttons; `crop.skip` uses the whole picture.
   - Cost if wrong: one constant, or a library.
7. **The Storage PUT client.**
   - A separate `OkHttpClient`: no interceptors, no cookie jar, redirects off, 60 s call timeout.
   - `upload_url` must contain `/storage/v1/object/upload/sign/` and be `https`, or `http` to `127.0.0.1`, `localhost` or `10.0.2.2`. The local API signs with its own Supabase base, `http://127.0.0.1:54321` (`apps/api/src/media/store.ts:81-85`), which the emulator reaches through `adb reverse`.
   - The file is streamed (`File.asRequestBody`), never loaded whole.
   - Cost if wrong: a legitimate URL behind a proxy is refused.
8. **Explicit JSON nulls.** Android JSON drops nulls (`api/Json.kt:13`), so:
   - `api/WireNulls.kt` adds `null` for named optional fields (removing a card photo or background, or the branch background);
   - the endpoint wrappers always send the four required nullable fields: the three branch phones and `location`.
   - Tests pin the literal JSON at the fake API for omitted, `null` and set.
   - Cost if wrong: none functional (zod rejects a dropped required key).
9. **Full screens for the editors (D277), centred dialogs only for short edits.** Rename certificate, remove certificate and remove pin are dialogs. Routes, added next to `BRANCH_CARD`:
   - `branch/card/{staffId}/edit`;
   - `branch/card/{staffId}/certificate`;
   - `branch/card/{staffId}/visibility`;
   - `branch/edit`, `branch/gallery`, `branch/location`.
10. **One manager reason per card editor, as on Windows** (`CardEditorDialog.tsx:102-109`).
    - The reason field applies to the card save and to every certificate action.
    - An action pressed without a reason sends nothing and shows `common.reasonRequired` under the field.
    - Visibility has its own reason.
11. **Visibility applies changed rows one call each, in order: card, photo, background, then certificates by position.**
    - Card, photo and background compare the **card** `version`; a certificate compares **its own** `version` (`cards/save.ts:292-303`).
    - Each call uses the versions from the card the previous call returned.
    - On any failure the card is re-read and the remaining rows stop (`VisibilityDialog.tsx:89-92`).
    - Photo and background rows exist only when the card has that picture (the server answers `NOT_FOUND` otherwise).
12. **Conflicts keep the draft** (FRONTEND_PLAN `:114`).
    - `VERSION_CONFLICT` re-reads the card or branch, keeps every field the user changed, takes the new `version`, and shows the conflict text. The user presses Save again.
    - Certificate actions compare the certificate's `version`, and a conflict re-reads the card.
13. **Branch phones are normalised with `onboarding/Phone.kt` `normalizePhone`.**
    - An unreadable number shows `branchEdit.phoneInvalid` under its field. Windows defines it but does not show it.
    - WhatsApp is required (the server answers `INVALID_REQUEST` for null).
    - An empty reception or customer-service field is sent as `null`.
14. **The gallery is one local list sent whole** (`GalleryDialog.tsx`).
    - Add (square crop), remove with no confirmation, move earlier and later.
    - At 8 the add buttons are replaced by `gallery.full`.
    - Save uploads the new photos in order, then sends every `media_id` in order.
15. **`media_complete: false` locks the picture controls** with `branch.mediaUnavailable`, in both the card and branch editors, as on Windows (`CardEditorDialog.tsx:78`). Text fields still save.
16. **Location (D339, D343).**
    - A Kotlin port of `parseMapsLink` and `googleMapsCheckHref` with the same test fixtures.
    - The map shows only when the build has a key **and** Google Play services are available. Otherwise only the paste and coordinate fields show.
    - Dragging the pin or tapping the map moves it and clears the place reference; typed coordinates clear it too (D266).
    - With no saved pin, the camera centres on Tel Aviv (32.0853, 34.7818) at zoom 12 with no marker until the manager places one.
    - `branch.location.check` opens the check link through `ExternalLinks.open`.
    - Cost if wrong: one constant.
17. **The map key at build time.**
    - Manifest placeholder `mapsApiKey` = env `OMNI_GOOGLE_MAPS_API_KEY` (empty by default), plus `BuildConfig.HAS_MAPS_KEY`.
    - The walkthrough build reads it only through `op run --env-file` with an `op://` reference, never printed.
    - Cost if wrong: none, because the fallback path is the CI build.
18. **Entry points.**
    - The card screen's top bar gains `card.edit` (owner, or `cards.manage`) and `card.manage` (`cards.manage` only).
    - The Branch tab page gains three buttons after the contact buttons, for `editBranchInfo`: `branchEdit.title`, `branchEdit.gallery`, `branchEdit.location`.
    - Members and the signed-out page get none.
19. **The Android tasks run one after another.** There are no parallel Gradle runs on this machine.
    - Only Task 2 (TypeScript, SQL and db tests) may overlap an Android task.
    - A workflow must not fan out Android workers.

## Global Constraints

- **Routes** (`B` = `/branches/{branch_id}`, `C` = `B/staff/{staff_id}/card`). Every write needs a bearer, `x-acting-role` and an `idempotency-key`, and has a strict zod body. Answers are `{data: …}`.

  | Operation | Method and path | Body (`packages/api-contract/src/profiles.ts`) | Answer |
  |---|---|---|---|
  | `reserveUpload` | `POST B/media-uploads` | `UploadBody` `{purpose, content_type, byte_size}` | 201 `{media_id, upload_url, expires_at}` |
  | `saveCard` | `PATCH C` | `CardBody` (`:108-120`) | `{card}` |
  | `addCertificate` | `POST C/certificates` | `CertificateBody` (`:124-129`) | 201 `{certificate, card}` |
  | `patchCertificate` | `PATCH C/certificates/{certificate_id}` | `CertificatePatchBody` | `{card}` |
  | `removeCertificate` | `POST C/certificates/{certificate_id}/remove` | `CertificateDeleteBody` | `{card}` |
  | `cardVisibility` | `POST C/visibility` | `VisibilityBody` | `{card}` |
  | `saveBranchInfo` | `PUT B/branch-info` | `BranchInfoBody` (`:211-220`) | `{branch}` |
  | `saveBranchLocation` | `PUT B/branch-info/location` | `BranchLocationBody` | `{branch}` |
  | `saveBranchGallery` | `PUT B/branch-info/gallery` | `BranchGalleryBody` | `{branch}` |

- **Limits** (`profiles.ts:13-14`, `packages/booking-domain/src/profile.ts:17-24`):

  | Field or purpose | Limit |
  |---|---|
  | `bio` | trimmed, at most 1000; empty is sent as `null` |
  | `social_links` | at most **8**, one per platform; `url` at most 300 |
  | platforms | `instagram, facebook, tiktok, youtube, linkedin, x, threads, website` |
  | certificate `title` | trimmed, 1-120 |
  | certificates | at most 12, `position` 1-12 |
  | gallery | at most 8, distinct |
  | `reason` | trimmed, 1-500 |
  | addresses | trimmed, 1-300 |
  | `staff_photo`, `staff_background`, `branch_background`, `branch_gallery` | JPEG/PNG, 5,242,880 bytes |
  | `certificate_file` | JPEG/PNG/PDF, 10,485,760 bytes |
  | `certificate_preview` | JPEG/PNG, 1,048,576 bytes |

  There is no finalize route: the save routes check each upload, and `MEDIA_NOT_UPLOADED` or `MEDIA_INVALID` are answers to show.
- **Phone switch:** only the owner can turn it on. A manager sees it only while it is on, and can only turn it off (`CardEditorDialog.tsx:203,240`).
- **Error texts:**
  - `errorRef(e)` / `resolveError` (`onboarding/ErrorText.kt`);
  - preparation failures: `media.tooLarge`, `media.unreadable`, `certificate.pdfUnreadable`;
  - a failed Storage PUT or a refused URL: `media.uploadFailed`;
  - `LINK_INVALID` field errors `social_links.N.url` mark row N with `cardEdit.linkInvalid`.
- **Strings:** existing keys are listed in each task. New keys go into both catalogs, then run `npx -y pnpm@12.4.1 run strings:kotlin` and commit `Generated.kt`.
  - Write the Hebrew with the Edit tool, never through Bash. It follows `.claude/rules/strings.md`: ניתן, gerund buttons, no period on buttons.
  - List the new keys in the PR for the user's review (D319).

  | Key | English | Hebrew |
  |---|---|---|
  | `media.takePhoto` | Take photo | צילום תמונה |
  | `media.unreadable` | We could not read this picture. Choose a JPEG or PNG photo. | לא הצלחנו לקרוא את התמונה. ניתן לבחור תמונת JPEG או PNG. |
  | `media.noCamera` | No camera app was found on this phone. | לא נמצאה אפליקציית מצלמה בטלפון. |
  | `media.uploading` | Uploading… | ההעלאה מתבצעת… |
  | `crop.title` | Crop the picture | חיתוך התמונה |
  | `crop.hint` | Drag and pinch to choose what shows in the frame. | ניתן לגרור ולהגדיל כדי לבחור מה יופיע במסגרת. |
  | `crop.apply` | Use this crop | שימוש בחיתוך |
  | `crop.skip` | Use the whole picture | שימוש בתמונה המלאה |
  | `cardEdit.mediaNeedsRole` | Pictures and certificates can be changed only in the trainer or consultant role. | ניתן לשנות תמונות ותעודות רק בתפקיד מאמן או יועץ. |

- **Contract:** add the operations to `packages/api-contract/src/openapi/manifest.ts`, then run `npx -y pnpm@12.4.1 run openapi:generate` and `node scripts/openapi/kotlin.mjs`. Never hand-edit `openapi.json`, `api/model/**` or `strings/Generated.kt`.
- **Role names:** `RoleNamesTest` (D335) stays green with its allowlist unchanged.
  - Gates use `/me` permissions: `editBranchInfo`, and the new `manageCards`.
  - The upload rule compares only `ActingRole.trainer` / `ActingRole.consultant`, which the guard allows.
- **Paths:** `A` = `apps/android/app/src/main/kotlin/dev/omni/pilot`, `T` = `apps/android/app/src/test/kotlin/dev/omni/pilot`.
- **Commits:**
  - after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`;
  - commit in a separate call;
  - trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, or `Claude Sonnet 5.5` for a Sonnet worker;
  - synthetic data only, and never a key or secret in a file.
- **Green between tasks:** `bash scripts/android-gate.sh` passes after each Android task. Tasks 2 and 3 also pass the TypeScript checks they name.

## Review Focus

1. **The camera returns after the activity was recreated, or the user backs out mid-flow.** A capture result after recreation lands in the slot that asked for it. Back from the crop screen or from the editor deletes that pick's temp files, and nothing is left in `cache/captures/` or `cache/media-prep/` after leaving an editor. Tests: Task 5 (`StateRestorationTester`), Task 7.
2. **A save that fails halfway.** The second of two uploads fails, or the write's answer is lost after the uploads. Retry reuses the finished `media_id`s and makes no new reservation for them. A retry after a lost write answer reuses the write's idempotency key. Tests: Task 5, Task 7, Task 10.
3. **A manager on someone else's card.** No reason means nothing is sent and `common.reasonRequired` shows. The phone switch is absent while off and can only go off. The reason goes with the save and every certificate action. Visibility rows use the versions from the previous answer. Tests: Tasks 7, 8, 9.
4. **Rotated, huge, transparent, HEIC-like or broken pictures.**
   - A 4000×3000 JPEG with EXIF orientation 6 becomes a 1500×2000 portrait with no EXIF and no GPS tags.
   - A 60 MB input is refused while copying.
   - A PNG with alpha becomes a JPEG on white.
   - Undecodable bytes give `media.unreadable`.
   - A password-protected PDF gives `certificate.pdfUnreadable` before any reservation.

   Tests: Task 4, Task 8.
5. **Hebrew RTL with LTR content, and builds without a map key.** URL, phone and coordinate fields are LTR. Move up/down and earlier/later follow list order, not screen direction. The location editor works fully without the key or Play services. Tests: Tasks 7, 10, 11.

---

### Task 1: Decisions, rulings and plan

**Files:**
- `docs/DECISIONS.md`:
  - D342-D344 after D341;
  - a "Plan 37b rulings" bullet under "Implementation notes (not new rules)" with rulings 1-19 and their costs;
  - append to the Plan 36 rulings bullet: "Ruling 1 revised by plan 37b ruling 1 (`cards.manage`)."
- `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md`: the row 37b cites D338 and D342-D344.
- `docs/pilot/LAUNCH_READINESS.md`: O20 widened as D343 says.
- this plan;
- `FILE_MANIFEST.json`.

- [ ] **Step 1:** `git fetch origin && git rebase origin/main`. Expected: clean.
- [ ] **Step 2:** Insert the rows and notes with a byte-preserving Python script. `DECISIONS.md` and `WORKLOG.md` mix CRLF and LF, so each edited line keeps its own ending.
- [ ] **Step 3:** Commit `docs: plan 37b Android Branch editors, decisions D342-D344`.

### Task 2: The `cards.manage` permission

**Files:**
- Modify:
  - `packages/booking-domain/src/roles.ts` (`'cards.manage': FAMILY`, after `'branch.hours_and_info'`);
  - `apps/api/src/routes/cards.ts:170`;
  - `apps/api/src/cards/save.ts:286`;
  - `apps/api/src/cards/load.ts:27,238`;
  - `apps/api/src/routes/media.ts:17`;
  - `docs/PERMISSIONS.md` (matrix row and the note on plan 36 ruling 1);
  - `packages/client-core/src/staff.ts`, only if its `staffPowers` mirrors every permission (check its test).
- Create: `supabase/migrations/20261104000100_cards_manage_permission.sql`. It inserts `('manager'|'vice_manager'|'fitness_manager'|'area_manager'|'chain_admin', 'cards.manage')` into `app.role_permissions`. Load the `supabase-postgres-best-practices` skill and read `.claude/rules/` migrations rules first.
- Test:
  - `packages/booking-domain/test/roles.test.ts`;
  - the db test comparing `app.role_permissions` with `ROLE_PERMISSIONS` (find it with `grep -rln role_permissions supabase apps/api/test`);
  - `apps/api/test/me.test.ts`;
  - the card and media route tests that cover manager-family access.

**Interfaces:**
- Produces: the permission string `cards.manage` in `/me` `role_permissions` for the five family roles only.

- [ ] **Step 1: Write the failing tests:**
  - `can('fitness_manager','cards.manage')` and `can('vice_manager', …)` are true; `trainer`, `consultant` and `receptionist` are false;
  - `/me` for a vice manager lists `cards.manage`, and for a receptionist does not;
  - the parity test passes only with the migration rows present.
- [ ] **Step 2:** `npx -y pnpm@12.4.1 run db:reset`, then `npx -y pnpm@12.4.1 exec vitest run --project domain --project db --project api`. Expected: FAIL on the new cases.
- [ ] **Step 3:** Add the grant, the migration and the five server call sites. Use one shared helper, `mayManageCards(role: string): boolean`. It returns false for `member` and `account`, and `can(role, 'cards.manage')` otherwise.
- [ ] **Step 4:** Run `db:reset`, the three projects and `npx -y pnpm@12.4.1 run typecheck`. Expected: pass, with the existing card, visibility and upload tests unchanged and green.
- [ ] **Step 5:** Commit `feat(domain,api): cards.manage permission for card management (D335)`.

### Task 3: Contract operations, Kotlin endpoints and explicit nulls

**Files:**
- Modify:
  - `packages/api-contract/src/openapi/manifest.ts` (the nine operations of the Routes table beside `staffCard`, `...branchMutate`; import the body schemas from `profiles.ts`; add `CertificateAddedEnvelope = z.object({certificate: Certificate, card: StaffCard})` beside `CardEnvelope`, `:137`, with `Certificate` from `profiles.ts:67`);
  - `packages/api-contract/test/openapi.test.ts` (expected operations);
  - generated `openapi.json` and `A/api/model/**`;
  - `A/api/Endpoints.kt` (beside `card`).
- Create: `A/api/WireNulls.kt`.
- Test: `T/api/BranchWriteEndpointsTest.kt`, `T/api/WireNullsTest.kt`.

**Interfaces:**
- Produces (all `suspend`, all with `role: ActingRole` and `m: Mutation`):
  - `ApiClient.reserveUpload(branchId: String, role, body: UploadBody, m): UploadResult`;
  - `ApiClient.saveCard(branchId: String, staffId: String, role, body: CardBody, nulls: Set<String>, m): StaffCard`. `nulls` ⊆ {`photo_media_id`, `background_media_id`, `bio`}.
  - `ApiClient.addCertificate(branchId, staffId, role, body: CertificateBody, m): StaffCard`, which returns the answer's `card`;
  - `ApiClient.patchCertificate(branchId, staffId, certificateId: String, role, body: CertificatePatchBody, m): StaffCard`;
  - `ApiClient.removeCertificate(branchId, staffId, certificateId, role, body: CertificateDeleteBody, m): StaffCard`;
  - `ApiClient.cardVisibility(branchId, staffId, role, body: VisibilityBody, m): StaffCard`;
  - `ApiClient.saveBranchInfo(branchId, role, body: BranchInfoBody, clearBackground: Boolean, m): BranchInfo`. It always sends the three phone keys, `null` included.
  - `ApiClient.saveBranchLocation(branchId, role, body: BranchLocationBody, m): BranchInfo`. It always sends `location`, `null` included.
  - `ApiClient.saveBranchGallery(branchId, role, body: BranchGalleryBody, m): BranchInfo`;
  - `fun <T> withNulls(value: T, serializer: KSerializer<T>, nulls: Set<String>): JsonObject`. It encodes with `OmniJson.json`, then sets `JsonNull` for each name. A name that is not a property of the descriptor throws `IllegalArgumentException`.
  - Generated model names are whatever `kotlin.mjs` emits. The task report lists them.

- [ ] **Step 1: Write the failing tests:**
  - **Wire JSON.** For each write, the method, path, `x-acting-role` and `idempotency-key` are as in the Routes table, and the literal request JSON at the fake transport is right:
    - `saveCard` with `nulls = {"photo_media_id"}` sends `"photo_media_id":null` and no `background_media_id` key;
    - `saveBranchInfo` with reception `null` sends `"reception_phone_e164":null`, and with `clearBackground=false` sends no `background_media_id` key;
    - `saveBranchLocation` with `location=null` sends `"location":null`;
    - `cardVisibility` for a certificate sends `certificate_id`, and for `card` omits it.
  - **Answers.** `addCertificate` on a 201 `{data:{certificate,card}}` returns the card. `reserveUpload` parses the 201. A 409 `VERSION_CONFLICT` with `current_version: 7` throws the problem with `current_version == 7`.
  - **`WireNullsTest`:** an unknown name throws; a name already set keeps its value.
  - **`openapi.test.ts`:** expects the nine operation ids.
- [ ] **Step 2:** Run `npx -y pnpm@12.4.1 exec vitest run --project domain packages/api-contract/test` and `bash scripts/android-gate.sh`. Expected: FAIL.
- [ ] **Step 3:** Implement. Use `one(...)` with `JsonObject.serializer()` as the body serializer wherever `withNulls` or the always-sent keys apply.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 run typecheck`, `npx -y pnpm@12.4.1 run openapi:check`, the contract test and the Android gate. Expected: pass, with the drift and kotlin-model checks green.
- [ ] **Step 5:** Commit `feat(contract,android): branch and card write operations for Android (D338)`.

### Task 4: Picture and PDF preparation

**Files:**
- Modify:
  - `apps/android/gradle/libs.versions.toml` and `app/build.gradle.kts` (`androidx.exifinterface:exifinterface`; check the newest stable with context7 or Maven and pin it);
  - the start-up sweep beside the `pdf-view/` sweep from plan 37 (`MainActivity.kt` or `AppGraph.kt`).
- Create: `A/upload/MediaPrep.kt`, `A/upload/Prepared.kt`.
- Test: `T/upload/MediaPrepTest.kt`, with `@GraphicsMode(NATIVE)` as in `RemoteImagesTest`.

**Interfaces:**
- Produces:
  - `enum class PhotoPurpose(val wire: String) { StaffPhoto("staff_photo"), StaffBackground("staff_background"), BranchBackground("branch_background"), Gallery("branch_gallery") }`.
  - `data class PreparedFile(val file: File, val contentType: String, val byteSize: Long, val purpose: String)`.
  - `data class PreparedCertificate(val file: PreparedFile, val preview: PreparedFile)`.
  - `enum class PrepFailure(val key: String) { TooLarge("media.tooLarge"), Unreadable("media.unreadable"), PdfUnreadable("certificate.pdfUnreadable") }`.
  - `sealed interface Prep<out T> { data class Ok<T>(val value: T) : Prep<T>; data class Failed(val reason: PrepFailure) : Prep<Nothing> }`.
  - `data class CropRect(val left: Float, val top: Float, val right: Float, val bottom: Float)`: fractions of the **oriented** picture, 0..1. Task 6 builds it.
  - `class MediaPrep(open: (Uri) -> InputStream?, dir: File, renderFirstPage: (File, Int) -> Bitmap? = ::renderPdfFirstPage, io: CoroutineDispatcher = Dispatchers.IO)`, with:
    - `suspend fun photo(source: Uri, purpose: PhotoPurpose, crop: CropRect? = null): Prep<PreparedFile>`;
    - `suspend fun certificateImage(source: Uri): Prep<PreparedCertificate>`;
    - `suspend fun certificatePdf(source: Uri): Prep<PreparedCertificate>`;
    - `suspend fun cropPreview(source: Uri, maxEdge: Int = 1600): ImageBitmap?` (oriented);
    - `suspend fun thumbnail(file: PreparedFile, px: Int): ImageBitmap?`;
    - `fun discard(vararg files: PreparedFile)`.
  - `fun sweepMediaTemp(cacheDir: File)` empties `captures/` and `media-prep/`.
  - Internal and pure: `orientationMatrix(orientation: Int, width: Int, height: Int): Matrix`, `scaledSize(width: Int, height: Int, maxEdge: Int): Pair<Int, Int>`.
- Order inside `photo`:
  1. bounded copy into `dir`;
  2. bounds decode;
  3. sampled decode (`inSampleSize` so the decoded long edge is at least `maxEdge`);
  4. orientation;
  5. crop;
  6. scale to `maxEdge`;
  7. draw on white;
  8. JPEG ladder.

  Over the cap after the last quality gives `TooLarge`.
- A PDF:
  - bounded copy (10,485,760, else `TooLarge`);
  - `renderFirstPage(file, 800)`;
  - null or an exception (a password-protected or damaged file) gives `PdfUnreadable`;
  - the preview is JPEG 80, then 60.

- [ ] **Step 1: Write the failing tests** (fixtures built in the test with `Bitmap.compress` and `ExifInterface.saveAttributes`):
  - **Orientation:** a 4000×3000 JPEG with orientation 6 and a GPS latitude tag, as `StaffPhoto`, gives 1500×2000, `image/jpeg`, at most 5,242,880 bytes, and the output has no orientation tag and no GPS tag. `orientationMatrix` maps all eight values: for 2, 3, 4, 5 and 7, a 2×1 marker pixel ends up where the EXIF spec puts it.
  - **Size and format:** a 3000×3000 `Gallery` picture with `CropRect(0f, 0f, 0.5f, 0.5f)` gives 1500×1500. A PNG with a transparent pixel gives a white pixel there. A 60 MiB stream gives `TooLarge` after reading at most the limit plus one buffer. Random bytes give `Unreadable`.
  - **Certificates:** `certificateImage` of 5000×2500 gives a 3000-wide file and an 800-wide preview, both within their caps. `certificatePdf` with a `renderFirstPage` fake that throws gives `PdfUnreadable`, and the copied PDF is deleted.
  - **Cleanup:** `sweepMediaTemp` deletes files in both folders and leaves other cache folders.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement. Do the work on `io`. `renderPdfFirstPage` uses `PdfRenderer` like `media/PdfPages.kt:48`.
- [ ] **Step 4:** Android gate. Expected: pass. If native graphics cannot decode on this machine, report it: the decode cases then move to the Task 12 walkthrough.
- [ ] **Step 5:** Commit `feat(android): prepare pictures and PDF certificates on the device (D229, D262)`.

### Task 5: Sources, FileProvider and uploads

**Files:**
- Create:
  - `A/upload/Sources.kt`;
  - `A/upload/StorageClient.kt`;
  - `A/upload/MediaUploader.kt`;
  - `app/src/main/res/xml/capture_paths.xml` (`<cache-path name="captures" path="captures/" />`).
- Modify:
  - `app/src/main/AndroidManifest.xml`: a `androidx.core.content.FileProvider` with `android:authorities="${applicationId}.captures"`, `exported="false"`, `grantUriPermissions="true"`;
  - `strings` catalogs (`media.takePhoto`, `media.noCamera`, `media.uploading`) and `Generated.kt`;
  - `shell/AppRoot.kt` `AppServices` (nullable `prep` and `storage` constructor parameters with lazy test defaults, like `images` and `pdf`);
  - `AppGraph.kt` (build them on the application context).
- Test: `T/upload/MediaUploaderTest.kt`, `T/upload/StorageClientTest.kt`, `T/upload/SourcesTest.kt`.

**Interfaces:**
- Consumes: `reserveUpload`, `PreparedFile`.
- Produces:
  - `fun storageClient(): OkHttpClient` and `internal fun isUploadUrl(url: String): Boolean` (ruling 7);
  - `class UploadFailed : Exception()`;
  - `class MediaUploader(api: ApiClient, storage: OkHttpClient, branchId: String)` with `suspend fun upload(role: ActingRole, file: PreparedFile): String`. It reserves with a fresh key, checks the URL, and PUTs the file streamed with `content-type`. A non-2xx answer, a bad URL or an `IOException` during the PUT throws `UploadFailed`; reservation problems throw as `ApiProblem`.
  - `class UploadBatch(uploader: MediaUploader)` with:
    - `suspend fun ensure(role: ActingRole, files: List<PreparedFile>): List<String>`: sequential, in order, skipping files already uploaded in this batch;
    - `fun forget(file: PreparedFile)`.
  - `interface PhotoSource { fun pick(); fun capture() }`;
  - `@Composable fun rememberPhotoSource(slot: String, onPicked: (slot: String, uri: Uri) -> Unit, onNoCamera: () -> Unit): PhotoSource`. Captures go to `cacheDir/captures/<uuid>.jpg` via `FileProvider.getUriForFile(ctx, "${ctx.packageName}.captures", file)`. The pending `(slot, path)` lives in `rememberSaveable`. A cancelled capture deletes its file.
  - `@Composable fun rememberPdfSource(onPicked: (Uri) -> Unit): () -> Unit`;
  - `@Composable fun PictureButtons(source: PhotoSource, enabled: Boolean, onRemove: (() -> Unit)?)`: `media.pick`, `media.takePhoto` and, when given, `media.remove`.

- [ ] **Step 1: Write the failing tests:**
  - **`isUploadUrl`:** true for `https://x.supabase.co/storage/v1/object/upload/sign/media/a?token=t` and for `http://127.0.0.1:54321/storage/v1/object/upload/sign/…`. False for `http://evil.example/storage/v1/object/upload/sign/…`, for `https://x/storage/v1/object/sign/…` and for `ftp://…`.
  - **`storageClient()`:** has no interceptors, `followRedirects == false` and `followSslRedirects == false`.
  - **`MediaUploader`** (MockWebServer or the fake API plus an OkHttp interceptor fake):
    - the PUT has no `authorization` header and the file's bytes;
    - a 302 answer throws `UploadFailed` and is not followed;
    - a refused URL makes no PUT.
  - **`UploadBatch` (Review Focus 2):** with files `[a, b]`, where `b`'s PUT fails, `ensure` throws. A second `ensure([a, b])` reserves only `b`: the reservation count is 3, not 4.
  - **`SourcesTest` (Review Focus 1):** under `StateRestorationTester`, `capture()` for slot `"background"`, then a restore, then a successful `TakePicture` result calls `onPicked("background", uri)`. A launch that throws `ActivityNotFoundException` calls `onNoCamera`.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement. The activity-result registration for `capture()` must exist before any restore, so register both launchers unconditionally.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): photo picker, camera and signed Storage uploads (D340)`.

### Task 6: Crop screen

**Files:**
- Create: `A/upload/Crop.kt` (pure geometry), `A/upload/CropScreen.kt`.
- Modify: string catalogs (`crop.*`), `Generated.kt`.
- Test: `T/upload/CropTest.kt`, `T/upload/CropScreenTest.kt`.

**Interfaces:**
- Consumes: `CropRect`, `PhotoPurpose`.
- Produces:
  - `enum class CropShape(val aspect: Float) { Square(1f), Wide(12f / 5f) }`;
  - `val PhotoPurpose.cropShape: CropShape` (`StaffPhoto` and `Gallery` → `Square`; the backgrounds → `Wide`);
  - `fun cropFor(imageW: Int, imageH: Int, aspect: Float, zoom: Float, centerX: Float, centerY: Float): CropRect`. `zoom` 1 is the largest frame of `aspect` inside the picture; zoom is clamped to 1..8. The centre is clamped so the rect stays inside.
  - `@Composable fun CropScreen(image: ImageBitmap, shape: CropShape, onApply: (CropRect) -> Unit, onSkip: () -> Unit, onBack: () -> Unit)`. Tags `crop-frame`, `crop-apply`, `crop-skip`, `crop-zoom-in`, `crop-zoom-out`. Each zoom button is ×1.25 or ÷1.25.

- [ ] **Step 1: Write the failing tests:**
  - **`cropFor`:**
    - `(4000, 3000, 1f, 1f, 0.5f, 0.5f)` gives `(0.125, 0, 0.875, 1)`;
    - `(4000, 3000, 12f/5f, 1f, 0.5f, 0.5f)` gives full width with a height fraction of `(4000/2.4)/3000`, centred;
    - zoom 2 halves both spans;
    - a centre of `(0f, 0f)` clamps to the top-left corner;
    - zoom 0.5 clamps to 1.
  - **`CropScreen`** (Compose): `crop-apply` with no gesture calls `onApply` with the zoom-1 centred rect. Two `crop-zoom-in` presses then apply give spans ÷1.5625. `crop-skip` calls `onSkip`. System Back calls `onBack`.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - The picture fills the screen behind a frame of `shape.aspect`.
  - `detectTransformGestures` pans and zooms; the state is `(zoom, centerX, centerY)` mapped through `cropFor`.
  - The area outside the frame is dimmed.
  - The texts are `crop.title` and `crop.hint`.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): optional crop step for photos and backgrounds (D342)`.

### Task 7: Card editor

**Files:**
- Create:
  - `A/branch/edit/CardRules.kt`;
  - `A/branch/edit/CardEditModel.kt`;
  - `A/branch/edit/CardEditScreen.kt`;
  - `A/branch/edit/PictureSlot.kt`;
  - `A/branch/edit/SocialLinksEditor.kt`.
- Modify:
  - `A/staff/StaffRules.kt` (`manageCards = has("cards.manage")` in `StaffPowers`);
  - `A/branch/CardModel.kt` (`fun replace(card: StaffCard)`);
  - `A/branch/StaffCardScreen.kt` (top-bar `card.edit` / `card.manage`, as optional `onEdit` / `onManage`);
  - `A/shell/Tabs.kt` (route `branch/card/{staffId}/edit`, wiring);
  - `A/shell/AppRoot.kt` (factory `cardEdit(acting, staffId, card: CardModel)`);
  - strings (`cardEdit.mediaNeedsRole`), `Generated.kt`.
- Test:
  - `T/branch/edit/CardRulesTest.kt`;
  - `T/branch/edit/CardEditModelTest.kt`;
  - `T/branch/edit/CardEditScreenTest.kt`;
  - `T/branch/edit/EditFixtures.kt`;
  - extend `T/branch/StaffCardScreenTest.kt`.

**Interfaces:**
- Consumes: `saveCard`, `withNulls`, `MediaPrep`, `UploadBatch`, `PictureButtons`, `CropScreen`, `ConfirmedWrite` patterns, `Feedback`.
- Produces:
  - `enum class CardViewer { Owner, Manager, Other }`;
  - `fun cardViewer(acting: ActingContext, staffId: String): CardViewer`: `Owner` when `acting.staffId == staffId` and the role is staff; else `Manager` when `acting.staff.manageCards`; else `Other`.
  - `fun mayUploadCardFiles(role: ActingRole, p: StaffPowers): Boolean` = trainer or consultant or `p.manageCards`;
  - `sealed interface PictureSlot { data object Keep; data object Remove; data class New(val file: PreparedFile, val thumb: ImageBitmap?) }`;
  - `class CardEditModel(api, acting, staffId, prep: MediaPrep, batch: UploadBatch, onSaved: (StaffCard) -> Unit)`. Its `state: StateFlow<CardEditState>` holds:
    - `card`;
    - `draft` (`bio`, `phoneVisible`, `links: List<LinkDraft(platform, url, invalid)>`, `photo: PictureSlot`, `background: PictureSlot`, `reason`);
    - `viewer`, `mayUpload`, `mediaLocked`;
    - `busy`, `error`, `reasonMissing`;
    - `cropping: CropRequest?` (`uri`, `purpose`, `image`), `done`.
  - `CardEditModel` functions:
    - `fun load()`;
    - `fun picked(slot: String, uri: Uri)`, which opens the crop with `cropPreview`;
    - `fun cropApplied(rect: CropRect?)`, where null is skip;
    - `fun cropCancelled()`, `fun removePicture(slot: String)`, `fun save()`, `fun close()` (discards temp files).
  - Later tasks extend `CardEditModel`: certificate actions in Task 8. Task 9 reads `acting.staff.manageCards`.

- [ ] **Step 1: Write the failing tests:**
  - **`cardViewer`:** an own trainer gives `Owner`. A vice manager on another card gives `Manager`, through `role_permissions` containing `cards.manage`, never the role name. A trainer on another card gives `Other`.
  - **`mayUploadCardFiles`:** false for a receptionist acting on their own card.
  - **`StaffCardScreenTest`:**
    - `Owner` shows `card.edit` only;
    - `Manager` shows both buttons;
    - `Other` and members show neither.
  - **The `CardEditModel` save:**
    - **Owner:** bio `"  "` sends `bio: null` through `nulls`. A new photo and a removed background upload one file, then send `photo_media_id: <id>` and `"background_media_id":null`. There is no `reason` key. On success, `onSaved` gets the answer card and `Feedback` shows `cardEdit.saved`.
    - **Manager:** without a reason, nothing is sent and `reasonMissing` is set. With a reason, it is sent. The phone switch is not offered while `phone_visible` is false. While it is true, it can be set false only.
    - **Owner with `phone_visible: false`:** can set it true.
  - **Failures:**
    - `LINK_INVALID` with field `social_links.1.url` marks link row 1 invalid, keeps the draft, and sets no `done`.
    - `VERSION_CONFLICT` re-reads the card (version 3 → 4), keeps the edited bio and photo slot, and the next save sends `expected_version: 4`.
    - Review Focus 2: an upload failure then a retry makes one new reservation only for the failed file.
    - Review Focus 2: a network error on the `PATCH` after both uploads, then Save again, sends the same `idempotency-key` and makes no new reservation.
  - **Locks:** `media_complete: false` sets `mediaLocked` and hides `PictureButtons`, while the text fields still save. A receptionist owner sees `cardEdit.mediaNeedsRole` and no picture or certificate controls.
  - **`close()`:** deletes every `New` slot's file and any crop source copy (Review Focus 1).
  - **Screen (Hebrew):** link URL fields and the phone are LTR. Platform choices use `card.platform.*`, with one row per platform at most and 8 in all. `cropping != null` shows `CropScreen` over the form.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - The screen follows `CardEditorDialog.tsx`: photo, background, bio (counter of 1000), phone switch with `cardEdit.showPhoneHelp`, links, the reason for a manager, and Save.
  - Writes use `ConfirmedWrite` keys, so a retry after a network error reuses the key.
  - The card route passes `onEdit` / `onManage` from `cardViewer` and `manageCards`.
- [ ] **Step 4:** Android gate. Expected: pass, with `RoleNamesTest` green.
- [ ] **Step 5:** Commit `feat(android): edit a staff card with photo, background and links (D207, D344)`.

### Task 8: Certificates

**Files:**
- Create: `A/branch/edit/CertificateAddScreen.kt`, `A/branch/edit/CertificateList.kt`.
- Modify: `CardEditModel.kt`, `CardEditScreen.kt` (the certificate section), `Tabs.kt` (route `branch/card/{staffId}/certificate`, which renders over the **same retained** `CardEditModel`).
- Test: `T/branch/edit/CertificatesTest.kt`, `T/branch/edit/CertificateAddScreenTest.kt`.

**Interfaces:**
- Consumes: `addCertificate`, `patchCertificate`, `removeCertificate`, `MediaPrep.certificateImage` / `certificatePdf`, `rememberPdfSource`, `rememberPhotoSource`.
- Produces, on `CardEditModel`:
  - `fun moveCertificate(id: String, up: Boolean)` (`position` ±1, the certificate's `version`);
  - `fun renameCertificate(id: String, title: String)`;
  - `fun removeCertificate(id: String)`, called after the confirm dialog;
  - `fun certificatePicked(uri: Uri, pdf: Boolean)`, `fun certificateTitle(t: String)`, `fun addCertificate()`;
  - state `certificateDraft: CertificateDraft?` (`title`, `prepared: PreparedCertificate?`, `thumb`).
- Every action sends the manager's `reason` (ruling 10) and replaces the card through `onSaved`.

- [ ] **Step 1: Write the failing tests:**
  - **Move:** move up on position 2 of 3 sends `{"position":1,"expected_version":<cert v>}` to that certificate's path. Move up on the first and move down on the last are disabled.
  - **Remove:** remove shows the `certificate.removeConfirm` dialog. Confirm sends `/remove` with the certificate's version; dismiss sends nothing.
  - **Rename:** an empty or 121-character title is refused locally.
  - **Manager:** without a reason, no action is sent and `reasonMissing` is set. With one, every action body has `reason`.
  - **Add:**
    - the PDF path uploads the preview (`certificate_preview`), then the file (`certificate_file`, `application/pdf`), then posts `{title, file_media_id, preview_media_id}`;
    - an image certificate uses `image/jpeg` for both;
    - `PdfUnreadable` shows `certificate.pdfUnreadable` and makes no reservation (Review Focus 4);
    - at 12 certificates `certificate.add` is absent.
  - **Conflict:** `VERSION_CONFLICT` on a move re-reads the card and shows the conflict text.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Existing keys: `card.certificates`, `certificate.add`, `certificate.fromPhoto` (picker or camera through `PictureButtons`, with no crop), `certificate.fromPdf`, `certificate.titleLabel`, `certificate.moveUp`, `certificate.moveDown`, `certificate.rename`, `certificate.remove`, `certificate.removeConfirm`.
  - Rename and remove are `OmniDialog`s with `canDismiss = !busy`.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): add, rename, reorder and remove certificates (D229)`.

### Task 9: Manager visibility

**Files:**
- Create: `A/branch/edit/VisibilityModel.kt`, `A/branch/edit/VisibilityScreen.kt`.
- Modify: `Tabs.kt` (route `branch/card/{staffId}/visibility`), `AppRoot.kt` (factory).
- Test: `T/branch/edit/VisibilityModelTest.kt`, `T/branch/edit/VisibilityScreenTest.kt`.

**Interfaces:**
- Consumes: `cardVisibility`, `card`, `CardModel.replace`.
- Produces:
  - `class VisibilityModel(api, acting, staffId, onSaved: (StaffCard) -> Unit)`;
  - rows `VisibilityRow(target: String, certificateId: String?, label, hidden: Boolean, wanted: Boolean)`;
  - `fun toggle(index: Int)`, `fun reason(text: String)`, `fun apply()`.

- [ ] **Step 1: Write the failing tests:**
  - **Rows:** a card with a photo, no background and two certificates gives rows card, photo, cert 1 and cert 2. There is no background row.
  - **Nothing to apply:** with no change, `visibility.unchanged` shows and nothing is sent. Without a reason, `common.reasonRequired` shows.
  - **Version chaining (Review Focus 3):** card (v5) hide and cert 2 (v1) hide send `{"target":"card","hidden":true,"reason":"r","expected_version":5}`. The second call takes cert 2's version from the card the **first answer** returned, not from the original card.
  - **Failure:** a failure on the first of two rows re-reads the card and sends nothing more.
  - **Screen:** shows `visibility.hiddenNote` and each row's `visibility.shown` / `visibility.hidden`. It is reachable only with `cards.manage` (Task 7's buttons).
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement with the existing `visibility.*` keys.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): managers hide or show a card, its pictures or a certificate (D207)`.

### Task 10: Branch information and gallery

**Files:**
- Create:
  - `A/branch/edit/BranchInfoEditModel.kt`;
  - `A/branch/edit/BranchInfoEditScreen.kt`;
  - `A/branch/edit/GalleryEditModel.kt`;
  - `A/branch/edit/GalleryEditScreen.kt`.
- Modify:
  - `A/branch/BranchModel.kt` (`fun replace(info: BranchInfo)`);
  - `A/branch/BranchTabScreen.kt` (three buttons for `editBranchInfo`, ruling 18);
  - `Tabs.kt` (routes `branch/edit`, `branch/gallery`);
  - `AppRoot.kt` (factories).
- Test: `T/branch/edit/BranchInfoEditModelTest.kt`, `GalleryEditModelTest.kt`, `BranchEditScreensTest.kt`; extend `T/branch/BranchTabScreenTest.kt`.

**Interfaces:**
- Consumes: `saveBranchInfo`, `saveBranchGallery`, `normalizePhone`, `UploadBatch`, `MediaPrep`, `CropScreen`, `PictureSlot`.
- Produces:
  - `class BranchInfoEditModel(api, acting, prep, batch, onSaved: (BranchInfo) -> Unit)`, with the fields `addressHe`, `addressEn`, `reception`, `service`, `whatsapp` and `background: PictureSlot`, and `save()`;
  - `class GalleryEditModel(api, acting, prep, batch, onSaved)`:
    - items `GalleryItem.Existing(ref)` / `GalleryItem.New(file, thumb)`;
    - `fun moveEarlier(i)`, `fun moveLater(i)`, `fun remove(i)`, `fun picked(slot, uri)`, `fun save()`.

- [ ] **Step 1: Write the failing tests:**
  - **Branch info, the wire:** a reception of `"03-1234567"` is sent as `+97231234567`. An empty customer-service field sends `"customer_service_phone_e164":null`.
  - **Branch info, validation:** an empty WhatsApp or a reception of `"12"` shows `branchEdit.phoneInvalid` and sends nothing. A 301-character Hebrew address is refused.
  - **Branch info, the background:** a removed background sends `"background_media_id":null`; an untouched background sends no key. A new background uses purpose `branch_background` and the `Wide` crop.
  - **Branch info, conflict:** `VERSION_CONFLICT` keeps the inputs and takes the new version.
  - **Gallery, the list:** for `[e1, e2, new3]`, moving `new3` earlier then saving uploads `new3` once, then sends `media_ids` `[e1, id3, e2]` with `expected_version`. Remove has no confirmation. At 8, `gallery.full` shows and the add buttons are absent.
  - **Gallery, retry (Review Focus 2):** an upload failure on the second of two new photos, then a retry, makes one new reservation.
  - **Locks:** `media_complete: false` locks the background and the whole gallery editor with `branch.mediaUnavailable`.
  - **`BranchTabScreenTest`:** a manager role (`branch.hours_and_info` in `role_permissions`) sees the three buttons. A fitness manager (no `branch.hours_and_info`), trainers and members do not. In RTL, earlier and later act on list order.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement with the existing keys `branchEdit.*`, `gallery.*`, `branch.mediaUnavailable` and `media.*`. Phones and addresses use `ui/TextField.kt`, with LTR for phones.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): edit the branch page and its gallery (D208, D231)`.

### Task 11: Location: parser, fallback and map

**Files:**
- Create:
  - `A/branch/edit/MapsLink.kt` (port of `packages/client-core/src/parseMapsLink.ts`, including `googleMapsCheckHref`);
  - `A/branch/edit/LocationEditModel.kt`;
  - `A/branch/edit/LocationEditScreen.kt`;
  - `A/branch/edit/PinMap.kt` (the Google map, only composed when available).
- Modify:
  - `libs.versions.toml` and `app/build.gradle.kts` (`com.google.maps.android:maps-compose` and `com.google.android.gms:play-services-maps`, newest stable that builds with AGP 9.2.1 and Kotlin 2.4.21, checked with context7; `manifestPlaceholders["mapsApiKey"] = env("OMNI_GOOGLE_MAPS_API_KEY", "")`; `buildConfigField("boolean", "HAS_MAPS_KEY", …)`);
  - `AndroidManifest.xml` (`<meta-data android:name="com.google.android.geo.API_KEY" android:value="${mapsApiKey}" />`);
  - `Tabs.kt` (route `branch/location`);
  - `AppRoot.kt`.
- Test: `T/branch/edit/MapsLinkTest.kt` (every case of `packages/client-core/test/parseMapsLink.test.ts`, same inputs and outputs), `LocationEditModelTest.kt`, `LocationEditScreenTest.kt`.

**Interfaces:**
- Produces:
  - `sealed interface MapsParse { data class Ok(val lat: Double, val lng: Double, val placeRef: String?); data class Failed(val reason: String /* "short" | "range" | "unrecognised" */) }`;
  - `fun parseMapsLink(text: String): MapsParse`, `fun googleMapsCheckHref(lat: Double, lng: Double, placeRef: String?): String`;
  - `class LocationEditModel(api, acting, onSaved)`, with `fun paste(text)`, `fun typed(lat: String, lng: String)`, `fun moved(lat, lng)` (map drag or tap; clears `placeRef`), `fun save()`, `fun removePin()` (after confirm);
  - `@Composable fun LocationEditScreen(model, lang, links, mapAvailable: Boolean, map: @Composable (pin: LatLng?, onMove: (Double, Double) -> Unit) -> Unit)`.
  - `mapAvailable = BuildConfig.HAS_MAPS_KEY && GoogleApiAvailability…isGooglePlayServicesAvailable(ctx) == SUCCESS`, decided in `Tabs.kt`. Tests pass `false`, or a fake `map` slot, and never compose `GoogleMap` under Robolectric.

- [ ] **Step 1: Write the failing tests:**
  - **`MapsLinkTest`:** mirrors every TS case, including:
    - the `!3d…!4d…` priority over `@`;
    - `cid:<decimal>` from `!1s0x…:0x…`;
    - `query_place_id`;
    - a `maps.app.goo.gl` link gives `short`;
    - `91, 10` gives `range`;
    - a stray `%` falls back to the raw text.
  - **The model:**
    - a paste of a full link with a CID, then save, sends `{"location":{"lat":…,"lng":…,"google_place_id":"cid:…"},"expected_version":v}`;
    - `typed` afterwards clears `google_place_id`, and so does `moved`;
    - save is disabled with no pin;
    - remove after confirm sends `"location":null`;
    - `short` shows `branch.location.shortLink`, and `unrecognised` shows `branch.location.unrecognised`.
  - **The screen:** with `mapAvailable = false`, there is no map slot and paste plus lat/lng work fully. With a fake map slot, `onMove(32.07, 34.79)` updates the lat/lng fields. Coordinate fields are LTR. `branch.location.check` opens `googleMapsCheckHref` through a fake `ExternalLinks`.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - `PinMap`: `GoogleMap` with a `MarkerState` of a draggable marker; `onMapClick` moves it; content description `branch.location.mapLabel`; hint `branch.location.dragHint`.
  - Initial camera from ruling 16.
- [ ] **Step 4:** Android gate, which builds without the key. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): set the branch pin on a Google map or from a link (D339, D343)`.

### Task 12: Docs, gate, emulator walkthrough and handoff

**Files:**
- `docs/FRONTEND_PLAN.md`: a "Native Android Branch editors, plan 37b" section after the plan 37 section;
- `docs/STATUS.md`: the plan 37b paragraph;
- `docs/DECISIONS.md`: append "Built in plan 37b." to D338, D339, D340, D342 and D344, and a WORKLOG pointer on the rulings line;
- `docs/WORKLOG.md`: the handoff in the `docs/COLLABORATION.md` format;
- `docs/walkthroughs/plan37b/*.png`;
- `FILE_MANIFEST.json`.

- [ ] **Step 1: Full gate.** Close the emulator, run `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0. Quote the per-project counts.
- [ ] **Step 2: Build for the walkthrough.**
  - Debug build with `OMNI_PILOT_BRANCH_ID`, the local publishable key (from `npx supabase status -o env`, never printed) and `OMNI_GOOGLE_MAPS_API_KEY` through `op run --env-file` with an `op://Projects/Google Maps API Key/…` reference.
  - Confirm `adb shell pm list packages | grep com.google.android.gms` before judging the map.
  - `adb reverse tcp:54321 tcp:54321`, so the device reaches the `http://127.0.0.1:54321` Storage URLs.
- [ ] **Step 3: Walk through, as a trainer:**
  - own card from the team list → Edit;
  - camera photo with a square crop;
  - picker background with a wide crop;
  - bio and links;
  - save;
  - add a PDF certificate and a photo certificate, move one, rename, remove (confirm).
- [ ] **Step 4: Walk through, as a vice manager:**
  - another trainer's card: save without a reason (refused), save with one, phone switch only off;
  - visibility of the card and one certificate.
- [ ] **Step 5: Walk through, as a manager:**
  - branch info (phones, background), gallery (add 2, reorder, remove), location by paste, by typed coordinates and by dragging on the map.
  - If the map shows an authorization failure, record it as open with the cloud-console fix for the user (enable "Maps SDK for Android"), not as passed.
  - Check every result on the member Branch tab.
  - Screenshot each step in Hebrew, and the card editor in English.
- [ ] **Step 6:** Write the docs. The Hebrew list for review is the nine new keys.
- [ ] **Step 7:** Commit `docs: plan 37b Android Branch editors, gate results and handoff`.
