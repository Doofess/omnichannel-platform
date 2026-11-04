# Native Android Branch tab, read-only Implementation Plan (plan 37)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the native Android app gets the read-only Branch tab and the public branch page:
- before sign-in, from the sign-in and pending screens, the branch page without the team (D208, D232);
- after sign-in, for every admitted role (members, inactive members and all staff), the Branch tab: branch page, this week's hours, contact and map buttons, gallery with a zoom viewer, the team list and each trainer's or consultant's card with certificates (D207, D208, D231, D233).

Editors and uploads are plan 37b (D338).

**Architecture:**
- The server is done: plan 16 built every read route. This plan adds two existing routes to the OpenAPI manifest, `GET B/team` and `GET B/staff/{staff_id}/card`, so the Kotlin models are generated. There is no server, database or behaviour change.
- New Android packages:
  - `media/`: remote images, the image viewer and the PDF viewer;
  - `branch/`: models and screens.
- The Branch tab replaces `PlaceholderScreen` in `shell/Tabs.kt`. The public page is a local state in `shell/AppRoot.kt` `Routed`, because the signed-out screens are `when` branches, not a `NavHost`.
- Reference behaviour: the Windows Branch section (`apps/desktop/src/renderer/branch/**`) and the old Expo `HoursWeek` (`git show 0f47e18^:apps/mobile/src/branch/HoursWeek.tsx`).
- Android files to imitate:
  - screens and models: `staff/StaffScreen.kt` and `StaffListModel.kt`;
  - route wiring: `Tabs.kt:537-555` and `AppRoot.kt:124-126`;
  - tests: `test/staff/StaffScreenTest.kt`, `StaffListModelTest.kt` and `StaffFixtures.kt`, over `test/testing/FakeApi.kt`.

**Tech Stack:**
- Kotlin, Jetpack Compose and Material 3; OkHttp 5.5.1, already a dependency;
- `android.graphics.pdf.PdfRenderer` (platform, API 21+);
- `scripts/android-gate.sh`;
- TypeScript only for the manifest, `npx -y pnpm@12.4.1`.

**Spec:** `docs/FRONTEND_PLAN.md` "Phone card and branch screens (plan 17)", and decisions D207, D208, D211, D230-D233, D257, D266, D275, D277, D325, plus D338-D340 (the user's answers of 2026-11-04, inserted in Task 1).

**Decisions to insert (Task 1), the user's answers of 2026-11-04:**
- **D338:** the Android Branch tab is built in two plans:
  - plan 37 is read-only: the public page, the branch page and hours, the gallery, the team, the cards and the certificate viewers;
  - plan 37b is every editor and upload: own card, certificates, manager visibility, branch info, gallery and location.
- **D339 (built in 37b):** a manager sets the branch pin on Android on a Google map with a draggable pin. This needs a Maps SDK for Android key from the user's Google Cloud project, restricted to the app.
  - While no key is built in, the manager pastes a Google Maps link or coordinates, using the Windows parser rules of D264 and D266.
  - Plan 37 adds no map.
- **D340 (built in 37b):** staff take a photo, background, gallery picture or image certificate from the system photo picker or the camera. PDF certificates come from the system file picker.

**Rulings this plan makes** (Claude, not user-confirmed; Task 1 records them under "Plan 37 rulings", each with its cost if wrong):
1. **Remote images without a library.** The foundation plan left Coil out on purpose (`docs/superpowers/plans/2026-10-29-android-foundation.md:13`). Instead, a small OkHttp loader decodes with `inSampleSize` to the requested size and keeps an in-memory LRU cache keyed by `media_id`, never by the signed URL. Nothing is written to disk, because D230 keeps every photo private. Cost if wrong: swap in Coil later, behind the same `RemoteImage` composable.
2. **PDF certificates use the platform `PdfRenderer` on Android, not pdf.js in a web view.** This revises D233 for Android only; Windows keeps pdf.js (D263).
   - The file streams into a temp file under `cacheDir/pdf-view/`, refused above 10 MB.
   - The temp file is deleted in `finally` when the viewer closes or fails, and any leftovers are deleted at app start.
   - Nothing is saved for the user or shared.
   - Cost if wrong: the web-view viewer, about one task.
3. **Social links are text buttons with the platform name (`card.platform.*`), as on Windows.** Brand logos wait until official assets are obtained (D207: vendor guidelines; Codex found no cleared assets in the repo). Following Windows:
   - `website` shows its address with a copy button and is never opened;
   - an unknown platform shows its raw name.
   - Cost if wrong: eight vector drawables later.
4. **Call buttons open the dialler (`ACTION_DIAL`), which needs no permission.**
   - Branch phones use the server's `tel_url`.
   - A card's phone builds `tel:` + `e164`, since `CardPhone` carries no `tel_url`.
   - WhatsApp, maps and social links open only `https://` URLs, as the existing callers do.
   - `ExternalLinks` gains `dial(telUrl): Boolean`, which accepts only `^tel:\+[0-9]{8,15}$`.
5. **The hours week is the first 7 of the 14 `hours.days` (Sunday to Saturday).** "Today" is the day whose `local_date` equals `JerusalemTime.today(now)`, never the device zone.
   - No holiday names (D212 covers calendars only).
   - No next week (plan 17 left it out).
6. **The gallery and certificate viewers are full screens over the tab, not centred windows**, because D277 keeps centred windows for short edits and confirmations. Each viewer has Previous/Next buttons as well as swiping, so it works without gestures.
   - The image viewer pinch-zooms from 1× to 4×.
   - Pager swiping is off while zoomed in.
7. **Expiry reload, as on Windows.**
   - An image or PDF fetch that fails asks its owning model to re-read the branch, team or card, once per `media_id` and URL.
   - Each model throttles re-reads to one per 60 s.
   - The old data stays on screen until the new answer arrives.
   - A file that still fails shows its fallback and never loops.
   - Open viewers keep only ids (a picture index, a `certificate.id`) and read the media from the model's current state, so a re-read reaches them. This is the same as Windows' `BranchDialogs.tsx:63`, which falls back to the captured certificate when the new card lacks it.
8. **Hidden badges come from the server's flags; Android checks no role.**
   - The server adds `hidden`, `photo_hidden`, `background_hidden` and each certificate's `hidden` only for the card's owner and the manager family (`apps/api/src/cards/load.ts:191,209-214`). For everyone else it leaves out hidden items.
   - So the card shows the `card.hidden` text badge wherever a flag is `true`, with no role comparison (D335 guard) and no `myCard` read.
   - The core icon set has no eye-off icon, so the text alone carries the state.
   - Who may edit or change visibility is plan 37b's question, answered with permissions.
9. **The public page shows only the pilot branch** (`services.pilotBranchId`, D231 "opens directly"). `GET /public/branches` is not added.

## Global Constraints

- **Routes** (all exist; `B` = `/branches/{branch_id}`):
  - `GET /public/branches/{branch_id}`: no bearer and no `x-acting-role`; answers `{data: {branch: BranchInfo}}` (`apps/api/src/routes/branch-info.ts:48`). The existing `publicBranch` wrapper already unwraps `.branch`.
  - `GET B/team`: answers `{data: TeamMember[], page}` (`okList`), with `TeamMember {staff_id, display_name, roles[], photo: MediaRef|null}`.
  - `GET B/staff/{staff_id}/card`: answers `{data: {card: StaffCard}}`; `NOT_FOUND` for a hidden or unknown card.
  - `GET B/me/card`: `NOT_FOUND` means the viewer has no card. That is not an error.
- **MediaRef** `{media_id, url, expires_at, content_type, byte_size}`: the `url` is signed and lives 900 s. `media_complete: false` means some links could not be signed, so the page shows without those pictures and with no error.
- **Hours day** `{local_date, weekday (0 = Sunday), closed, windows[{local_start, local_end}], special}`:
  - `closed` or no windows: `hours.closed`;
  - otherwise the windows as `HH:MM–HH:MM`, joined with `, `, LTR-isolated;
  - `special`: `hours.special` beside them;
  - today: `hours.today`.
  - State never relies on colour alone.
- **Contact buttons:**
  - reception (`branch.reception`) and customer service (`branch.customerService`), each only when its phone is present; the number is LTR-isolated and the button dials;
  - WhatsApp (`branch.contactWhatsApp`) when `whatsapp_url` is `https://`;
  - Google Maps and Waze (`branch.mapsGoogle`, `branch.mapsWaze`) only when `map_links` is non-null.
  - No Apple Maps on Android.
- **Team list:**
  - photo (44 dp, round, initials fallback), `display_name`, and the role words `team.role.trainer`/`team.role.consultant`, joined with ` · ` (other roles are dropped);
  - sorted by `display_name` with `java.text.Collator` for the app language;
  - `team.empty` when empty;
  - only after sign-in.
- **Staff card:**
  - layout: background hero; round photo (96 dp); name and role words; `bio`;
  - phone row only when `phone` is non-null: `card.call` dials and `card.whatsapp` opens `phone.whatsapp_url`;
  - `card.links`, then `card.certificates` as a tile grid of `preview` and `title`;
  - a tile opens the image viewer for `image/*`, or the PDF viewer for `application/pdf`;
  - `NOT_FOUND` shows `card.notFound`; `version: 0` is an empty card, not an error.
- **Viewers:**
  - image viewer: `viewer.previous`, `viewer.next`, `viewer.close`, and the new `viewer.pictureOf` "Picture {n} of {total}" / "תמונה {n} מתוך {total}";
  - PDF viewer: `viewer.pageOf`, `viewer.previousPage`, `viewer.nextPage`, `viewer.zoomIn`, `viewer.zoomOut` and `viewer.fit`; zoom steps `[0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4]`, where 1 is fit to width;
  - loading `certificate.loading`; a failed PDF shows `certificate.pdfUnreadable`;
  - render caps: page bitmap width at most 4096 px, and at most 16,000,000 pixels.
- **Failures:**
  - branch: `branch.loadFailed` with `common.retry`;
  - team and card: the error's text from the shared error table, with `common.retry`.
- **Strings:**
  - only `viewer.pictureOf` is new (Task 3). Add it to both catalogs, then run `npx -y pnpm@12.4.1 run strings:kotlin` and commit `Generated.kt`;
  - every other key above already exists and is already generated;
  - Hebrew follows `.claude/rules/strings.md` and is listed in the PR for the user's later review (D319).
- **Contract:** add the operations to `packages/api-contract/src/openapi/manifest.ts`, then run `npx -y pnpm@12.4.1 run openapi:generate` and `node scripts/openapi/kotlin.mjs`. Never hand-edit `openapi.json`, `api/model/**` or `strings/Generated.kt`.
- **Role names:** the D335 guard (`test/kotlin/dev/omni/pilot/RoleNamesTest.kt`) stays green with its allowlist unchanged. Nothing in this plan compares role names: the only role words shown are `team.role.*`, looked up from `roles[]` strings through a map, not compared to decide behaviour.
- **Commits:**
  - after `git add` of docs, run `node scripts/update-manifest.mjs`, then `git add FILE_MANIFEST.json`;
  - trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`, or `Claude Sonnet 5.5` for a Sonnet worker;
  - synthetic data only.
- **Green between tasks:** `bash scripts/android-gate.sh` passes after each task. Task 2 also passes `npx -y pnpm@12.4.1 run typecheck`, `npx -y pnpm@12.4.1 run openapi:check` and `npx -y pnpm@12.4.1 exec vitest run --project domain packages/api-contract/test` (the `domain` project includes `packages/*/test`).

## Review Focus

1. **Links expire while a screen stays open.** After 15 minutes, a scroll or reopen re-reads the page once and shows the pictures again, while a permanently broken file shows its fallback and is not re-read in a loop. Tests: Task 3 (once per `media_id` + URL), Task 4 and Task 6 (models throttle to one re-read per 60 s and keep the old data).
2. **The device is in another time zone, or it is just after midnight in Israel.** "Today" on the hours week is the Jerusalem date. With the device zone `America/New_York` at 2026-11-04 23:30 UTC (01:30 on Nov 5 in Jerusalem), Thursday is today. Test: Task 4.
3. **A hidden card or item.** A card without flags (what a member or another trainer receives) shows no `card.hidden` badge. A card hidden after the team list loaded opens to `card.notFound`. A card with `photo_hidden: true` and one certificate with `hidden: true` (what the owner or a vice manager receives) shows exactly those two badges. Tests: Task 6.
4. **A damaged, password-protected or oversized PDF, or Back in the middle of rendering.** The viewer shows `certificate.pdfUnreadable` (an 11 MB file is refused while streaming), and no file is left in `cacheDir/pdf-view/`. Tests: Task 5.
5. **Hebrew RTL.** Phone numbers, hours windows and the website address read left to right inside Hebrew text. Previous/Next in the viewers move in reading order, and swiping in RTL goes forward. Tests: Task 4 (isolates), Task 5 (pager order under RTL).

---

### Task 1: Decisions, rulings and plan

**Files:** `docs/DECISIONS.md` (D338-D340 after D337, and a "Plan 37 rulings" bullet under "Implementation notes (not new rules)" with rulings 1-9 and their costs; a note on D233 row that Android uses `PdfRenderer` per the plan 37 rulings), `docs/superpowers/specs/2026-11-01-roles-packages-numbers-design.md` §1 (row 37 cites D338, and a new row 37b: "Android Branch editors and uploads (D338-D340) | apps/android"), this plan, `FILE_MANIFEST.json`.

- [ ] **Step 1:** `git fetch origin && git rebase origin/main` so the branch has D337 (PR #60). Expected: clean.
- [ ] **Step 2:** Insert the rows and notes with a byte-preserving Python script (rows keep their own line ending).
- [ ] **Step 3:** Commit `docs: plan 37 Android Branch tab, decisions D338-D340`.

### Task 2: Contract operations and Kotlin endpoints

**Files:**
- Modify: `packages/api-contract/src/openapi/manifest.ts` (beside `myCard` at :700 and `publicBranch` at :709), `packages/api-contract/test/openapi.test.ts` (expected operations, :81-82), generated `packages/api-contract/openapi.json`, generated `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/**` (new `TeamMember`, `TeamMemberPhoto`, a team list envelope if the generator makes one)
- Modify: `apps/android/.../api/Endpoints.kt` (beside `myCard`, :339)
- Test: `apps/android/app/src/test/kotlin/dev/omni/pilot/api/BranchEndpointsTest.kt` (create)

**Interfaces:**
- Produces: `suspend fun ApiClient.team(branchId: String, role: ActingRole): List<TeamMember>`; `suspend fun ApiClient.card(branchId: String, staffId: String, role: ActingRole): StaffCard`.

- [ ] **Step 1: Write the failing tests** in `BranchEndpointsTest`: `team` sends `GET /api/v1/branches/{b}/team` with `x-acting-role` and a bearer, and parses two rows (one with `photo: null`, one with roles `["trainer","consultant"]`); `card` sends `GET .../staff/{s}/card` and unwraps `card`, keeping `photo_hidden` and a certificate's `hidden` when present and leaving them null when absent; `card` on a 404 `NOT_FOUND` problem throws the client's problem exception with code `NOT_FOUND`. In `openapi.test.ts` the expected operation list gains `team` and `staffCard`.
- [ ] **Step 2:** Run the contract test and the Android gate. Expected: FAIL.
- [ ] **Step 3:** Add `team` (`GET /branches/{branch_id}/team`, branch read with acting role, `kind: 'list'` (the route answers `okList`, `apps/api/src/routes/cards.ts:184-190`), item `TeamMember` from `profiles.ts:162`) and `staffCard` (`GET /branches/{branch_id}/staff/{staff_id}/card`, response `CardEnvelope`) to the manifest in the style of `myCard`; run `openapi:generate` and `openapi:kotlin`; add the two wrappers with the client's `list` / `one` and `branchPath`.
- [ ] **Step 4:** Run `npx -y pnpm@12.4.1 run typecheck`, `openapi:check`, the contract test and `bash scripts/android-gate.sh`. Expected: pass (drift and kotlin-models checks included).
- [ ] **Step 5:** Commit `feat(contract,android): team and staff card reads for the Android Branch tab`.

### Task 3: Remote images

**Files:**
- Create: `apps/android/.../media/RemoteImages.kt` (loader and cache), `media/RemoteImage.kt` (composable), `media/ExpiryThrottle.kt`
- Modify: `shell/AppRoot.kt` (`AppServices` gains `val images: RemoteImages`), `AppGraph.kt` (build it on the existing `OkHttpClient`), `packages/strings/src/catalog.{en,he}.ts` (`viewer.pictureOf`), generated `strings/Generated.kt`
- Test: `test/kotlin/dev/omni/pilot/media/RemoteImagesTest.kt`, `ExpiryThrottleTest.kt`

**Interfaces:**
- Produces:
  - `class RemoteImages(http: OkHttpClient, maxBytes: Int = 10_485_760, cacheBytes: Int = 32 * 1024 * 1024, io: CoroutineDispatcher = Dispatchers.IO)`.
    - `maxBytes` is 10 MiB because image certificates may be that large (`MEDIA_RULES.certificate_file`, `packages/booking-domain/src/profile.ts:21`).
    - `suspend fun load(mediaId: String, url: String, targetPx: Int): ImageBitmap?` returns null on any failure: non-2xx, over `maxBytes`, undecodable.
    - The byte limit is counted while reading, whatever `Content-Length` says; the response is closed when the limit is passed.
    - Decoded size is capped at 4096 px on the longest side and 16,000,000 pixels.
    - The cache is keyed by `mediaId`. A cached bitmap answers without a request only when it was decoded at full size or at a size ≥ `targetPx`. A larger request (thumbnail, then the full-screen viewer) fetches again with the URL given, and replaces the entry.
  - `fun clear()`, called on sign-out, empties the cache and starts a new generation. A load that started before `clear()` returns its result but does not store it, as Windows does (`RemoteImage.tsx:40`).
  - `internal fun sampleSize(width: Int, height: Int, targetPx: Int): Int`: the largest power of two that keeps the shorter side ≥ `targetPx`, raised until the caps hold.
  - `@Composable fun RemoteImage(mediaId: String?, url: String?, contentDescription: String?, modifier: Modifier, targetPx: Int, fallback: @Composable () -> Unit = {}, onExpired: () -> Unit = {})`: shows `fallback` while loading, on failure and when `mediaId` is null; calls `onExpired` at most once per `mediaId + url` pair, on failure.
  - `class ExpiryThrottle(clock: () -> Long, windowMs: Long = 60_000)` with `fun tryAcquire(): Boolean` (true at most once per window).

- [ ] **Step 1: Write the failing tests:**
  - `RemoteImagesTest` is annotated `@GraphicsMode(GraphicsMode.Mode.NATIVE)`. Robolectric's legacy decoder accepts any bytes, so the default mode proves nothing. If native graphics do not run on this Windows machine, report it: the decode cases then move to the Task 8 walkthrough, and the pure `sampleSize` tests stay.
  - `load` decodes a 512×256 PNG fixture from a fake OkHttp interceptor and gives a 512×256 bitmap; corrupt bytes give null.
  - A second `load` of the same `mediaId` and `targetPx` with a different URL makes no request. A `load` at 64 and then at 512 makes two requests.
  - A 400 or 403 answer gives null and is not cached (a later call requests again).
  - A 6 MiB image is accepted.
  - An 11 MiB chunked body with no `Content-Length`, from a counting source, gives null and reads at most `maxBytes` plus one buffer.
  - `clear()` empties the cache. A load whose response arrives after `clear()` is not cached (the next call requests again).
  - `sampleSize(512, 512, 64) == 8`, `sampleSize(512, 512, 512) == 1`, and `sampleSize(12000, 9000, 4000) == 4` (the caps).
  - `ExpiryThrottle`: true, then false within 60 s, true after it.
  - Compose: `RemoteImage` with a failing URL calls `onExpired` once across two recompositions and once more after the URL changes.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement.
  - Read the body into a byte array through a counting limit, then `BitmapFactory.Options.inJustDecodeBounds`, then `inSampleSize = sampleSize(...)`.
  - `android.util.LruCache` sized by `bitmap.byteCount`.
  - Decode off the main thread.
  - Add `viewer.pictureOf` to both catalogs and regenerate `Generated.kt`.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): remote images keyed by media id, without a disk cache`.

### Task 4: Branch page model, hours week and contact buttons

**Files:**
- Create: `apps/android/.../branch/BranchModel.kt`, `branch/HoursWeek.kt` (pure rows and the composable), `branch/ContactButtons.kt`, `branch/BranchPage.kt` (the page body, used by the tab and the public screen)
- Modify: `appointments/detail/ExternalLinks.kt` (`dial`)
- Test: `test/kotlin/dev/omni/pilot/branch/BranchModelTest.kt`, `HoursWeekTest.kt`, `BranchPageTest.kt`, `BranchFixtures.kt`, `test/.../appointments/detail/ExternalLinksTest.kt` (create or extend)

**Interfaces:**
- Consumes: `ApiClient.publicBranch`, `RemoteImage`, `ExpiryThrottle`, `JerusalemTime.today`.
- Produces:
  - `class BranchModel(api: ApiClient, branchId: String, clock: () -> Long)` with `val state: StateFlow<BranchState>` (`Loading`, `Ready(info: BranchInfo)`, `Failed`), `fun load()`, `fun onMediaExpired()` (re-read through `ExpiryThrottle`, keeping `Ready` until the new answer).
  - `data class HoursRow(val weekday: Int, val today: Boolean, val closed: Boolean, val special: Boolean, val windows: String)`; `fun hoursWeek(days: List<BranchInfoHoursDay>, today: LocalDate): List<HoursRow>` (first 7 days; `windows` = `"HH:MM–HH:MM"` joined by `", "`, empty when closed).
  - `fun interface ExternalLinks` keeps `open(url)` unchanged for its existing callers and gains `fun dial(telUrl: String): Boolean` with a default that returns false.
    - `AndroidExternalLinks.dial` sends `ACTION_DIAL` only for `^tel:\+[0-9]{8,15}$`.
    - It starts from the application context, as `open` does (`AppGraph.kt:97`): `FLAG_ACTIVITY_NEW_TASK`, catching `ActivityNotFoundException` and `SecurityException` to return false.
  - `fun isHttps(url: String?): Boolean` in `branch/`: the branch and card screens show a WhatsApp, map or social button only when this is true. `open()` itself does not check the scheme.
  - `@Composable fun BranchPage(state: BranchState, lang: Lang, today: LocalDate, images: RemoteImages, links: ExternalLinks, onRetry: () -> Unit, onExpired: () -> Unit, onOpenGallery: (index: Int) -> Unit, teamSlot: @Composable () -> Unit = {})`.

- [ ] **Step 1: Write the failing tests:**
  - `hoursWeek` over a 14-day fixture with Sunday-Thursday 06:00–23:00, Friday 07:00–17:00, Saturday 08:00–13:00 and 17:00–22:00, and Wednesday `special` with `windows: []`: gives 7 rows; Wednesday `closed` and `special`; Saturday `"08:00–13:00, 17:00–22:00"`; `today` true only on the row whose `local_date` matches.
  - Review Focus 2: with `JerusalemTime.today(Instant.parse("2026-11-04T23:30:00Z"))` and the JVM default zone set to `America/New_York` in the test, Thursday 2026-11-05 is today.
  - `BranchModel`: `load` gives `Ready`; a failure gives `Failed` and `load()` again recovers; `onMediaExpired` twice within 60 s makes one extra request, and the state stays `Ready` with the old info until the answer.
  - `BranchPage` (Compose, Hebrew): hours rows show `hours.today`, `hours.closed` and `hours.special` texts; the Saturday windows text is wrapped in the LTR isolate (`ui/Isolate.kt`); reception and customer-service buttons dial their `tel_url` through a fake `ExternalLinks`; Google Maps and Waze buttons exist only when `map_links` is non-null; `whatsapp_url` `http://...` shows no WhatsApp button; `Failed` shows `branch.loadFailed` and `common.retry` calls `onRetry`; `media_complete: false` with no background renders without error.
  - `AndroidExternalLinks(application).dial("tel:+97231234567")` starts `ACTION_DIAL` with `FLAG_ACTIVITY_NEW_TASK` (`shadowOf(app).nextStartedActivity`). `"tel:123"` and `"https://x"` return false and start nothing.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement, using `Screen`-free building blocks (`OmniCard`, `OmniButton`, `Banner`, `MutedText`) so the tab and the public screen can both host `BranchPage`. Names and addresses pick `*_he` or `*_en` by language. The gallery is a grid of up to 8 thumbnails (`RemoteImage`, content description `viewer.pictureOf`), hidden when empty; a tap calls `onOpenGallery(index)`.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): branch page with this week's hours, contact and map buttons (D208)`.

### Task 5: Image viewer and PDF viewer

**Files:**
- Create: `apps/android/.../media/ImageViewer.kt`, `media/PdfFile.kt` (download to temp and cleanup), `media/PdfPages.kt` (renderer wrapper), `media/PdfViewer.kt`
- Modify: `MainActivity.kt` or `AppGraph.kt` (delete leftovers in `cacheDir/pdf-view/` at start)
- Test: `test/kotlin/dev/omni/pilot/media/PdfFileTest.kt`, `ImageViewerTest.kt`, `PdfViewerTest.kt`

**Interfaces:**
- Consumes: `RemoteImages`, `RemoteImage`.
- Produces:
  - **Image viewer:** `data class ViewerImage(val mediaId: String, val url: String, val description: String)` and `@Composable fun ImageViewer(images: List<ViewerImage>, start: Int, imagesLoader: RemoteImages, onClose: () -> Unit, onExpired: () -> Unit)`.
    - The caller builds `images` from the model's current state on every composition (ruling 7). The viewer keeps only the page index.
    - Full screen, with a `HorizontalPager` and no `reverseLayout`; the pager already follows the layout direction.
    - Each page pinch-zooms from 1× to 4×. Pager scrolling is off while the scale is above 1, and the zoom resets when the page changes.
    - Previous, Next and Close buttons (tags `viewer-previous`, `viewer-next`, `viewer-close`) and a `viewer.pictureOf` label. Back closes the viewer.
  - **PDF download:** `class PdfFile(http: OkHttpClient, dir: File, maxBytes: Long = 10_485_760)` with `suspend fun fetch(url: String): File?`.
    - `fetch` streams into a new file in `dir`, counting bytes while reading (whatever `Content-Length` says).
    - It returns null, with the partial file deleted and the response closed, on a non-2xx answer or when `maxBytes` is passed.
    - The OkHttp call is cancelled when the coroutine is. On cancellation `fetch` deletes the partial file and rethrows `CancellationException`.
    - `fun sweep()` deletes every file in `dir`.
  - **PDF pages:** `interface PdfPages : Closeable { val count: Int; suspend fun render(index: Int, widthPx: Int): Bitmap }` and `fun openPdfPages(file: File): PdfPages?`.
    - `openPdfPages` returns null when `PdfRenderer` throws (damaged or password-protected), and then closes the `ParcelFileDescriptor` itself, since a renderer that was never built does not own it.
    - `render` and `close` run one at a time (a `Mutex`), each `Page` closed before the next opens. `close` closes the renderer, which closes the descriptor.
    - Width is capped at 4096 px and pixels at 16,000,000.
  - **PDF viewer:** `@Composable fun PdfViewer(url: String, title: String, fetch: suspend (String) -> File?, open: (File) -> PdfPages? = ::openPdfPages, onClose: () -> Unit, onExpired: () -> Unit)`. Callers pass `pdf::fetch`.
    - The caller resolves the open certificate by id against the model's current card on every composition, falling back to the certificate it captured (ruling 7).
    - It shows `certificate.loading`, then "page n of m" with Previous/Next page and the zoom steps.
    - The first failed fetch calls `onExpired` and shows `certificate.pdfUnreadable`. A new `url` fetches again. A later failure shows `certificate.pdfUnreadable` without calling `onExpired`, as does a null `open`.
    - In `finally` (Close, failure or leaving composition) the viewer closes the pages first, then deletes the file it fetched.

- [ ] **Step 1: Write the failing tests:**
  - `PdfFile`: a 2 KB body is written and returned. An 11 MiB chunked body with no `Content-Length` returns null with no file left in `dir` and reads at most `maxBytes` plus one buffer (Review Focus 4). A 403 returns null with no file. Cancelling `fetch` during a slow chunked body leaves `dir` empty and the job ends cancelled. `sweep()` empties `dir`.
  - `PdfViewer` with a fake `open` returning a 3-page `PdfPages`: shows `viewer.pageOf` with 1 of 3, Next goes to 2, and `viewer.fit` resets the zoom to 1. A fake `open` returning null shows `certificate.pdfUnreadable`.
  - `PdfViewer` expiry: a `fetch` that returns null calls `onExpired` once and shows `certificate.pdfUnreadable`. Changing `url` fetches again and shows page 1 of 3. A second null calls `onExpired` no more.
  - `PdfViewer` disposed while `fetch` is suspended: the fetch is cancelled and no file is left.
  - `PdfViewer` disposed while a fake `render` is suspended: the recorded order is render ends, then `close`, then the file is deleted.
  - `ImageViewer` with three images: starts at `start`; `viewer-next` moves to the next picture in list order; Previous is disabled on the first and Next on the last; the label reads `viewer.pictureOf` with 2 and 3; Close calls `onClose`.
  - `ImageViewer` swiping (Review Focus 5): in Hebrew (RTL), `swipeRight()` on the pager goes to picture 2; in English, `swipeLeft()` does.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement. `openPdfPages` uses `ParcelFileDescriptor.open(file, MODE_READ_ONLY)` and `PdfRenderer`, rendering off the main thread. Robolectric does not render PDFs or pinch reliably, so the Task 8 walkthrough covers the real renderer, pinch zoom and the pager lock while zoomed.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): picture and PDF certificate viewers, nothing saved (D233 for Android)`.

### Task 6: Team list and staff card

**Files:**
- Create: `apps/android/.../branch/TeamModel.kt`, `branch/CardModel.kt`, `branch/TeamList.kt`, `branch/StaffCardScreen.kt`, `branch/SocialLinks.kt`
- Test: `test/kotlin/dev/omni/pilot/branch/TeamModelTest.kt`, `CardModelTest.kt`, `TeamListTest.kt`, `StaffCardScreenTest.kt` (fixtures in `BranchFixtures.kt`)

**Interfaces:**
- Consumes: Task 2 endpoints, Task 3 images, Task 5 viewers.
- Produces:
  - `class TeamModel(api, acting: ActingContext, clock)` with `state: StateFlow<TeamState>` (`Loading`, `Ready(rows: List<TeamMember>)`, `Failed(code: String?)`), `load()`, `onMediaExpired()` (throttled).
  - `class CardModel(api, acting: ActingContext, staffId: String, clock)` with `state: StateFlow<CardState>` (`Loading`, `Ready(card: StaffCard)`, `NotFound`, `Failed(code: String?)`), `load()`, `onMediaExpired()` (throttled). It reads only `card`; ruling 8 needs no `myCard`.
  - `@Composable fun TeamList(state: TeamState, lang: Lang, images: RemoteImages, onOpen: (staffId: String) -> Unit, onRetry: () -> Unit, onExpired: () -> Unit)` (rows tagged `team-row-{staff_id}`).
  - `@Composable fun StaffCardScreen(model: CardModel, lang: Lang, images: RemoteImages, pdf: PdfFile, links: ExternalLinks, clipboard: (String) -> Unit, onBack: () -> Unit)` (tag `staff-card`; `card-hidden` on each badge).

- [ ] **Step 1: Write the failing tests:**
  - `TeamList`: rows sorted by `display_name` with the Hebrew collator; role words `אימונים · ייעוץ` for a two-role row and none for an unknown role; `team.empty`; a failure shows the error text and `common.retry`.
  - `CardModel`: `NOT_FOUND` on the card gives `NotFound`, not `Failed` (Review Focus 3); another error gives `Failed` with its code and `load()` recovers; `onMediaExpired` is throttled to one re-read per 60 s and keeps `Ready` until the answer.
  - `StaffCardScreen` (Review Focus 3): a fixture with `photo_hidden: true` and one certificate `hidden: true` shows exactly two `card-hidden` badges; the same card without the flag fields shows none; `hidden: false` shows none; the phone row shows only when `phone` is non-null, `card.call` dials `tel:+972501234567` and `card.whatsapp` opens `phone.whatsapp_url`; social links show `card.platform.*` labels in server order, `website` shows its address and the copy button calls `clipboard` without opening anything, an unknown platform shows its raw name; a PDF certificate tile opens the PDF viewer and an image tile the image viewer; `NotFound` shows `card.notFound`; an empty card (`version: 0`) shows the name with no sections.
  - `StaffCardScreen` expiry (Review Focus 1): an open PDF certificate whose file answers 403 calls the model's `onMediaExpired`. The card is re-read with a new file URL for the same `certificate.id`, and the viewer fetches that new URL.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement. Copy uses `ClipboardManager` and the existing `common.copied` feedback.
- [ ] **Step 4:** Android gate. Expected: pass.
- [ ] **Step 5:** Commit `feat(android): team list and staff cards with certificates (D207)`.

### Task 7: The Branch tab and the public branch page

**Files:**
- Create: `apps/android/.../branch/BranchTabScreen.kt`, `branch/PublicBranchScreen.kt`
- Modify:
  - `shell/Tabs.kt`:
    - a `tab == Tab.Branch && role != null` branch before the `else`, with models retained as `"Home:branch"` and `"Home:team:${role.wire}"`, like the Home tab's;
    - route `branch/card/{staffId}`, opened from the team list;
    - card models retained per entry and listed in `STACK_MODELS`, because they depend on the role;
    - the role-switch effect (`Tabs.kt:302-316`) also clears the Branch tab's saved stack and pops a `branch/...` page on show, as it does for Appointments, and releases the old role's team and card models.
  - `shell/AppRoot.kt`: `AppServices` factories `branch()`, `team(acting)` and `card(acting, staffId)`; `Routed` shows `PublicBranchScreen` while a `showPublicBranch` state is set, with its model retained as `"${gate.route.name}:publicBranch"` so `retainOnly` (AppRoot.kt:189) keeps it.
  - `onboarding/SignInScreen.kt` and `onboarding/PendingScreen.kt`: a quiet `branch.open` button, tag `branch-open`.
  - Sign-out clears `RemoteImages`.
- Test: `test/kotlin/dev/omni/pilot/branch/BranchTabScreenTest.kt`, `test/.../shell/AppRootTest.kt` (extend)

**Interfaces:**
- Consumes: Tasks 3-6.
- Produces: `@Composable fun BranchTabScreen(branch: BranchModel, team: TeamModel, ..., onOpenCard: (String) -> Unit)` (tag `branch-tab`); `@Composable fun PublicBranchScreen(model: BranchModel, ..., onBack: () -> Unit)` (tag `branch-public`, no team).

- [ ] **Step 1: Write the failing tests:**
  - `AppRootTest`: signed out, `branch-open` on the sign-in screen shows `branch-public` with the hours and no team list, makes no request with a bearer or `x-acting-role`, and Back returns to sign-in; the same from the pending screen; while `branch-public` shows, a gate refresh that still answers the same route does not leave it.
  - Signed in as a member, the Branch tab (`tab-branch`) shows `branch-tab` with the team list; tapping `team-row-{id}` opens `staff-card`; Back returns to the tab; tapping the active Branch tab pops to its root.
  - An inactive member sees the same tab (D098).
  - A trainer who is also a consultant opens a card, then switches the acting role. The Branch tab is back at its root and the old card model is released. Opening the card again sends the new `x-acting-role`, and switching back does the same.
- [ ] **Step 2:** Android gate. Expected: FAIL.
- [ ] **Step 3:** Implement. The tab hosts `BranchPage` with `TeamList` in its `teamSlot`; gallery and certificate viewers open as full-screen overlays from local state.
- [ ] **Step 4:** Android gate. Expected: pass. `PlaceholderScreen` stays, because it is still the `else` while `role` is null.
- [ ] **Step 5:** Commit `feat(android): the Branch tab and the public branch page before sign-in (D208, D232)`.

### Task 8: Docs, gate, emulator walkthrough and handoff

**Files:** `docs/FRONTEND_PLAN.md` (a "Native Android Branch tab, plan 37" section), `docs/STATUS.md` (one line), `docs/DECISIONS.md` ("Built in plan 37" on D338 and any execution rulings), `docs/WORKLOG.md` (append-only entry in the `docs/COLLABORATION.md` format with the new Hebrew as a key | English | Hebrew table, the gate results and the walkthrough), `FILE_MANIFEST.json`.

- [ ] **Step 1:** `npx -y pnpm@12.4.1 run db:reset`, then `GATE_ANDROID=1 bash scripts/gate.sh`. Expected: exit 0; record each suite's count.
- [ ] **Step 2: Emulator walkthrough** on the local stack with synthetic data (a trainer card with a photo, background, bio, a visible phone, two social links, one image and one PDF certificate, one hidden certificate; a branch with background, two gallery photos and a pin): signed out (public page, hours, Back), member (tab, team, card, both viewers, PDF pages, pinch zoom to 4× with no page change while zoomed, swiping in Hebrew and English), the trainer (own card with the hidden badge), a manager (badges), and the PDF temp folder empty after closing the viewer (`adb shell run-as dev.omni.pilot.dev ls cache/pdf-view`). If Task 3 reported that native graphics do not run in Robolectric here, also check a 6 MiB image certificate and a corrupt image here. Record each item as passed or not in the WORKLOG.
- [ ] **Step 3:** Update the docs with byte-preserving Python scripts.
- [ ] **Step 4:** Commit `docs: plan 37 Android Branch tab, rulings, gate results and handoff`.
