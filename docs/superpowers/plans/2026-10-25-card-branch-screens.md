# Card and branch screens (phone), with glass and depth — Implementation Plan (plan 17)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The plan 16 API gets iOS/Android screens.
- Anyone can open the branch page from the sign-in screen.
- Signed-in users get a Branch tab with the team list and the trainer and consultant cards.
- Certificates open in an in-app viewer.
- Trainers and consultants edit their own card.
- Managers hide or edit cards and maintain the branch page, including a map pin.
- The shared phone UI gets the D211 glass and depth look.

**Architecture:**
- **Clients:** screens live in `apps/mobile` (Expo SDK 58, Expo Router). They call the API through new typed methods in `packages/api-client`, which use the schemas already in `packages/api-contract/src/profiles.ts`.
- **API changes:** small, in `apps/api`. A route returns the caller's own card, card and branch responses say whether every file could be linked, and the branch-info save may leave the background unchanged.
- **Files:** uploads go straight to the signed upload URL from the device. Photos are resized on the device. PDFs are rendered on the device by a vendored pdf.js page inside `react-native-webview`, both for the page-1 preview (D229) and for the full in-app viewer (D233).
- **Native-module ports:** every native module is reached through a thin port in `src/media/` or `src/maps/`, so Jest tests mock the ports instead of native code.

**Tech Stack:**
- Already in the app: Expo SDK 58 (RN 0.88, React 19.3), `expo-router` 58, TanStack Query 5, Zod 4.6.7, jest-expo 58 with `@testing-library/react-native` 14.
- Added with `npx expo install` (SDK 58 picks the versions):
  - `expo-glass-effect` ~58.0.4 and `expo-blur` ~58.0.5;
  - `expo-image` ~58.0.16, `expo-image-picker` ~58.0.10, `expo-image-manipulator` ~58.0.15;
  - `expo-document-picker` ~58.0.4 and `expo-file-system` ~58.0.10;
  - `react-native-webview` 14.0.1 and `react-native-svg` 15.16.0;
  - `react-native-reanimated` 4.7.1 (with its `react-native-worklets`) and `react-native-gesture-handler` ~3.3.0;
  - `react-native-maps` at the version `npx expo install` selects.
- Pinned devDependencies: `pdfjs-dist` (exact version, chosen in Task 4) and `simple-icons` 16.35.0.

**Spec:**
- `docs/DECISIONS.md`:
  - D207 (cards) and D208 (branch page);
  - D211 (glass and depth) and D143/D144 (colours, dark mode);
  - D229 (certificate files, device preview), D230 (private storage, short-lived links), D231 (accepted proposals);
  - D232 (this plan's scope), D233 (in-app pdf.js viewer; map pin by drag, link or coordinates);
  - D098 (inactive members read), D146 (no web pages), D149/D152 (form of address), D204 (Hebrew copy).
- The plan 16 API, as built: `packages/api-contract/src/profiles.ts`; routes in `apps/api/src/routes/{cards,branch-info,media}.ts`; plan `docs/superpowers/plans/2026-10-24-profile-cards-branch-page.md` (Rulings 1–11).
- `docs/BRANCH_INFORMATION.md` "Map and link plan".
- Research notes behind the library choices are in the session scratchpad (`screens-lib-research.md`). Its conclusions are copied into the tasks below.

## Global Constraints

- **Worktree and branch:** `C:\dev\omni-wt-plan17`, branch `feat/card-branch-screens`, stacked on `feat/profile-cards-branch-page` (PR #29). GitHub Actions minutes are used up until November 2026, so the PR is opened with base `feat/profile-cards-branch-page` and waits. Do not bypass the `main` ruleset.
- **Commands:**
  - pnpm runs as `npx -y pnpm@12.4.1`.
  - Mobile tests: `npx -y pnpm@12.4.1 --filter @omni/mobile test`.
  - Full gate after every task: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh`, which must exit 0. Use `set -o pipefail` whenever its output is piped.
- **Data:** synthetic data only. Send no live message. Never read `.env` files.
- **Copy:**
  - Every new string has a key in `packages/strings/src/catalog.he.ts` and `catalog.en.ts`. Error codes go in `errors.ts`.
  - Hebrew follows D204: `g(m, f, slash)` for instructions when the form of address is known, impersonal "אפשר/צריך + infinitive" otherwise, gerund buttons.
  - Fixed terms: הסניף (Branch tab), צוות (team), כרטיס (card), תעודות (certificates), קבלה (reception), שירות לקוחות (customer service), וואטסאפ. Brand names stay in Latin script: Google Maps, Waze, Apple Maps, Instagram and the others.
  - No line may contain `draft copy`; `strings.test.ts` enforces this.
- **Colours (D143/D144):** yellow `accent` is a fill under `onAccent` text and is never text on white. Dark mode swaps white and black. State is never carried by colour alone: "hidden", "special hours", "closed" and "today" each carry a word and/or an icon.
- **RTL:** Hebrew is the default and RTL. Use logical styles (`marginStart`, `paddingEnd`, `start`/`end`) and no `left`/`right`. Phone numbers, URLs and coordinates render inside `ui/Ltr`.
- **Glass and depth (D211):**
  - Glass is only for floating parts: the tab bar, stack headers, sheets and floating buttons.
  - Lists, cards and page content stay solid.
  - "Reduce transparency" (iOS) swaps glass for a solid surface; "reduce motion" (both platforms) disables press and transition animation.
- **Files (plan 16 limits):**
  - Photos (`staff_photo`, `staff_background`, `branch_background`, `branch_gallery`): JPEG/PNG up to 5 MiB.
  - `certificate_file`: JPEG/PNG/PDF up to 10 MiB.
  - `certificate_preview`: JPEG/PNG up to 1 MiB.
  - At most 12 certificates and 8 gallery photos. Bio at most 1000 characters; certificate title 1–120.
  - Signed read links live 900 s; there is no confirm call (the write that names the `media_id` verifies the upload).
- **Writes:**
  - Every mutating call sends a fresh `Idempotency-Key`; the client already does this.
  - Every write sends `expected_version` from the last read.
  - `VERSION_CONFLICT` refetches and shows `errors.VERSION_CONFLICT` without losing the user's unsaved input.
  - Card writes send the acting role.
  - A manager writing someone else's card sends a `reason` (1–500 characters).
- **Expo Go stays usable.** The user has an iPhone but no Mac, so iOS is tested in Expo Go. Add no native module that Expo Go for SDK 58 lacks. Every module this plan adds is in Expo Go. Check any new one against Expo Go before adding it, and stop and report if a task seems to need one outside Expo Go.
- **Secrets:**
  - The Android Maps key comes only from `op://Projects/Google Maps API Key/password`, through `apps/mobile/.env.op` (`GOOGLE_MAPS_ANDROID_API_KEY=op://Projects/Google Maps API Key/password`) and `op run --env-file .env.op -- …`.
  - `app.config.ts` reads `process.env.GOOGLE_MAPS_ANDROID_API_KEY`. When the key is missing, the Android map picker is hidden and the link/coordinates editor still works.
  - Never commit or print the key.

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **Own card.** The new `GET /branches/:branch_id/me/card` returns the owner view of the caller's card, whatever the acting role. An account without a live trainer or consultant grant at the branch gets `NOT_FOUND`. The app shows "My card" only when this route succeeds.
2. **Incomplete media.** `StaffCard` and `BranchInfo` gain `media_complete: boolean`: false when Storage could not sign the files. While it is false, editors disable every photo, background, gallery and certificate control, with `branch.mediaUnavailable`. Text fields stay editable. `BranchInfoBody.background_media_id` becomes optional, and omitting it keeps the stored background.
3. **Pre-sign-in branch page.** The route is `/branch-public` and uses `pilotBranchId()` directly (D231: one branch, no picker). The gate never redirects away from it. It is reachable from the sign-in screen and the pending screen. A signed-in admitted user who lands there is not redirected either.
4. **Hours.** The page shows the current Sunday-to-Saturday week: the first seven of the 14 `days`. Today is marked with the word "היום". A closed day shows "סגור", and a special date shows "שעות מיוחדות" with an icon. Windows are joined with ", ", each as `HH:MM–HH:MM` in LTR.
5. **Map buttons.** Shown only when `map_links` is non-null. Google Maps and Waze appear on both platforms; Apple Maps only on iOS. Opened with `Linking.openURL`, without `canOpenURL`.
6. **Image cache.** `expo-image` keys every picture by `media_id`, which never changes for a stored file, so a re-signed URL still hits the cache. On a load error the screen refetches its query once. Sign-out calls `Image.clearDiskCache()` and `Image.clearMemoryCache()`.
7. **Freshness.** Branch, team and card queries use `staleTime: 5 * 60_000`, below the 900 s link life.
8. **Resizing.** Re-encoding drops EXIF, including location.
   - Photos and backgrounds: longest edge 2000 px, JPEG quality 0.8; if still over 5 MiB, once more at quality 0.6, then `MEDIA_INVALID`-style local error `media.tooLarge`.
   - Image certificates: longest edge 3000 px, JPEG 0.85, 10 MiB cap.
   - Every certificate preview: width 800 px, JPEG 0.8, 1 MiB cap.
9. **Social links.** One text field per platform, validated on blur with `normalizeSocialLink` from `@omni/booking-domain`, the same rule the server applies. A server `LINK_INVALID` field error maps back to its row. Logos come from Simple Icons, with LinkedIn's from LinkedIn's official brand kit. A logo is drawn in the brand colour when that colour has at least 3:1 contrast against the background, otherwise in `colors.text`. If LinkedIn's official mark cannot be obtained, LinkedIn shows the generic link icon and a LAUNCH_READINESS item records it.
10. **Certificate order.** Up and down buttons send `position` (no drag reorder); a removal asks for confirmation.
11. **Manager hiding.**
    - Managers get a "Manage visibility" sheet on the card. It offers hide/unhide for the card, the photo, the background and each certificate, with a reason.
    - Hidden items stay visible to the manager and the owner, marked with an eye-off icon and the word "מוסתר".
    - Showing the phone stays owner-only. A manager sees the switch only while it is on, and can only turn it off.
12. **Map pin.**
    - `react-native-maps`: Google provider on Android (needs the key), Apple Maps on iOS. One draggable marker that starts at the saved pin, else at the parsed link, else Sarona (32.0718, 34.7867).
    - Saving sends the marker's coordinates rounded to 6 decimals.
    - Paste parsing accepts `https://www.google.com/maps/...@lat,lng,...`, `...?q=lat,lng`, `...query=lat,lng` and `!3dLAT!4dLNG`. `maps.app.goo.gl` and `goo.gl/maps` links get `branch.location.shortLink`. "Check in Maps" opens the Google link built from the current marker.

## Review Focus

1. **A link expires while a screen stays open.** A signed URL expires after 15 minutes; when the image then fails, the screen refetches and the picture comes back, not a permanent grey box. Test in Task 3.
2. **A slow or failed upload mid-save.** The PUT returns 4xx/5xx or the network drops after the reserve call. The editor shows `media.uploadFailed`, keeps every other edit, sends no card or branch write with the failed `media_id`, and a retry reserves a fresh upload. Tests in Tasks 3 and 8.
3. **Saving during a Storage outage.** `media_complete: false` must stop the editors from sending a gallery or background that would erase stored photos. Tests in Tasks 1 and 10.
4. **Hebrew RTL with LTR fragments.** Phone numbers, URLs, coordinates and hour ranges stay readable and in order inside Hebrew rows. Tests in Tasks 5 and 7 assert the `Ltr` wrapper is used.
5. **A broken or hostile PDF.** A password-protected, corrupt or 0-page PDF must not hang the editor. Preview rendering times out after 20 s with `certificate.pdfUnreadable`, the certificate is not added, and the viewer shows the same message instead of a blank web view. Tests in Task 4.

---

## File Structure

```
apps/api/src/routes/cards.ts             + GET /branches/:b/me/card
apps/api/src/cards/load.ts               media_complete on StaffCard; ownCard()
apps/api/src/branch-info/{load,save}.ts  media_complete; optional background_media_id
apps/api/src/media/sign.ts               toMediaRefs reports completeness
packages/api-contract/src/profiles.ts    media_complete; BranchInfoBody.background_media_id optional
packages/api-client/src/client.ts        14 new methods (below)
packages/strings/src/{catalog.he,catalog.en,errors}.ts   new keys per task

apps/mobile/src/theme/tokens.ts          + glass tints, shadow, space, radius
apps/mobile/src/theme/motion.ts          useMotionPrefs()
apps/mobile/src/ui/GlassSurface.tsx      glass / blur / solid surface
apps/mobile/src/ui/Pressable3D.tsx       press scale + depth wrapper
apps/mobile/src/ui/Card.tsx              solid card with depth
apps/mobile/src/ui/Button.tsx            depth + Pressable3D (props unchanged)
apps/mobile/src/ui/GlassHeader.tsx       stack header background
apps/mobile/src/ui/ZoomableImage.tsx     pinch/pan/double-tap image
apps/mobile/src/ui/ImageViewerModal.tsx  full-screen zoom viewer
apps/mobile/src/ui/MediaImage.tsx        expo-image keyed by media_id
apps/mobile/src/ui/brandIcons.generated.ts  Simple Icons paths (generated)
apps/mobile/src/ui/BrandIcon.tsx
apps/mobile/src/media/ports.ts           pickImage, pickPdf, resizeJpeg, writeBase64 (native wrappers)
apps/mobile/src/media/upload.ts          uploadMedia()
apps/mobile/src/media/prepare.ts         preparePhoto, prepareCertificateImage
apps/mobile/src/pdf/PdfEngine.tsx        hidden web view rendering page 1
apps/mobile/src/pdf/PdfViewer.tsx        full-document web view
apps/mobile/src/pdf/bridge.ts            message protocol (pure)
apps/mobile/assets/pdfjs/pdf.html        vendored, generated
apps/mobile/scripts/build-pdfjs.mjs
apps/mobile/scripts/build-brand-icons.mjs
apps/mobile/src/maps/parseMapsLink.ts    pure
apps/mobile/src/maps/PinPicker.tsx       react-native-maps wrapper
apps/mobile/src/branch/                  BranchPage, HoursWeek, ContactActions, Gallery, TeamList, queries.ts
apps/mobile/src/cards/                   CardView, CertificateTiles, SocialLinks, CardEditor, CertificateEditor, VisibilitySheet, queries.ts
apps/mobile/src/app/branch-public.tsx
apps/mobile/src/app/(tabs)/branch/_layout.tsx, index.tsx, team/[staffId].tsx, card-edit/[staffId].tsx,
                   visibility/[staffId].tsx, edit-info.tsx, edit-location.tsx, edit-gallery.tsx
apps/mobile/src/app/certificate/[staffId]/[certificateId].tsx
```

---

### Task 1: API additions and the typed client

**Files:**
- Modify: `apps/api/src/media/sign.ts`, `apps/api/src/cards/load.ts`, `apps/api/src/routes/cards.ts`, `apps/api/src/branch-info/load.ts`, `apps/api/src/branch-info/save.ts`, `packages/api-contract/src/profiles.ts`, `packages/api-client/src/client.ts`, `apps/mobile/test/screens/mocks.ts`
- Test: `apps/api/test/cards.test.ts`, `apps/api/test/branch-info.test.ts`, `packages/api-client/test/client.test.ts`, `packages/api-contract/test/contract.test.ts`

**Interfaces:**
- Produces (contract): `StaffCard.media_complete: boolean` and `BranchInfo.media_complete: boolean`, both `.default(true)` so an older server parses. `BranchInfoBody.background_media_id: z.guid().nullable().optional()`.
- Produces (`toMediaRefs`): it now returns `{ refs: Map<string, MediaRef>; complete: boolean }`. `complete` is false when signing hit `STORAGE_UNAVAILABLE` or any row got no URL. Update all callers.
- Produces (client methods; `role: ActingRole` is required on every authenticated call, `m?: Mutation` on writes):
  - `publicBranch(branchId): Promise<BranchInfo>`
  - `team(branchId, role): Promise<TeamMember[]>`
  - `card(branchId, staffId, role): Promise<StaffCard>`
  - `myCard(branchId, role): Promise<StaffCard>`
  - `saveCard(branchId, staffId, body: CardBody, role, m?): Promise<StaffCard>`
  - `addCertificate(branchId, staffId, body: CertificateBody, role, m?): Promise<{ certificate: Certificate; card: StaffCard }>`
  - `patchCertificate(branchId, staffId, certificateId, body: CertificatePatchBody, role, m?): Promise<StaffCard>`
  - `removeCertificate(branchId, staffId, certificateId, body: CertificateDeleteBody, role, m?): Promise<StaffCard>`
  - `setVisibility(branchId, staffId, body: VisibilityBody, role, m?): Promise<StaffCard>`
  - `reserveUpload(branchId, body: UploadBody, role, m?): Promise<UploadResult>`
  - `saveBranchInfo(branchId, body: BranchInfoBody, role, m?): Promise<BranchInfo>`
  - `saveBranchLocation(branchId, body: BranchLocationBody, role, m?): Promise<BranchInfo>`
  - `saveBranchGallery(branchId, body: BranchGalleryBody, role, m?): Promise<BranchInfo>`
  - Each unwraps `{card}`, `{branch}` or the list `data`.
- Produces (mocks): `mockApi` in `apps/mobile/test/screens/mocks.ts` gains a `jest.fn()` for each method above.

- [ ] **Step 1: Write the failing API tests.** In `cards.test.ts`:
  - `GET /me/card returns the owner view for a trainer acting as manager`: the account holds trainer and manager, sends `x-acting-role: manager`, and the response has `phone_visible` defined and `staff_id` equal to its own.
  - `GET /me/card is NOT_FOUND for a receptionist-only account and for a member`.
  - `card reports media_complete false when signing fails`: the memory store is made to throw `STORAGE_UNAVAILABLE` from `signReads`; expect `photo: null` and `media_complete: false`. In the normal case it is `true`.

  In `branch-info.test.ts`:
  - `PUT branch-info without background_media_id keeps the background`: create with a background, save again omitting it, and the background `media_id` is unchanged.
  - `public branch reports media_complete false when signing fails`.
- [ ] **Step 2: Run** `npx supabase db reset >/dev/null 2>&1 && npx vitest run --project api apps/api/test/cards.test.ts apps/api/test/branch-info.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - Route `routes.get('/branches/:branch_id/me/card')`: resolve the actor's staff id, then `cardOf` in the owner view. `NOT_FOUND` when the account has no live trainer/consultant grant at the actor's branch.
  - Thread `complete` through card and branch loads, so `media_complete` is false if any `toMediaRefs` call in the response returned `complete: false`.
  - In `save.ts`, an omitted `background_media_id` keeps the stored value and does not retire it. Audit before/after stays unchanged for an omitted field.
  - Update the plan 16 route guard test if it lists routes.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Client tests.** In `client.test.ts`, add one test per new method with a fake `fetch`. Each asserts:
  - method and path, for example `GET /api/v1/branches/b1/staff/s1/card`, `GET /api/v1/branches/b1/me/card`, `GET /api/v1/public/branches/b1`;
  - `x-acting-role` on authenticated calls and none on `publicBranch`;
  - an `idempotency-key` on writes only;
  - the unwrapped return.

  In `contract.test.ts`, add `StaffCard without media_complete parses as true`. Run `npx vitest run --project domain` and expect FAIL, then implement the methods and run again. Expected: PASS.
- [ ] **Step 6: Gate**, then commit `feat(api): own card route, media_complete, keep-background save; client methods for cards and branch page`.

### Task 2: Glass and depth in the shared UI (D211)

**Files:**
- Create: `apps/mobile/src/theme/motion.ts`, `apps/mobile/src/ui/GlassSurface.tsx`, `apps/mobile/src/ui/Pressable3D.tsx`, `apps/mobile/src/ui/Card.tsx`, `apps/mobile/src/ui/GlassHeader.tsx`
- Modify: `apps/mobile/src/theme/tokens.ts`, `apps/mobile/src/ui/Button.tsx`, `apps/mobile/src/ui/Screen.tsx`, `apps/mobile/src/app/(tabs)/_layout.tsx`, `apps/mobile/test/setup.ts`, `apps/mobile/package.json`
- Test: `apps/mobile/test/glass.test.tsx`, `apps/mobile/test/ui.test.tsx`, `apps/mobile/test/tabs/*`

**Interfaces:**
- Produces:
  - `ThemeColors` additions: `glassTint` (light `rgba(255,255,255,0.72)`, dark `rgba(11,11,11,0.72)`), `glassSolid` (light `#FFFFFF`, dark `#0B0B0B`), `shadow` (light `rgba(0,0,0,0.12)`, dark `rgba(0,0,0,0.6)`), `highlight` (light `rgba(255,255,255,0.9)`, dark `rgba(255,255,255,0.08)`).
  - Exports `space = { xs: 4, s: 8, m: 12, l: 16, xl: 20, xxl: 24 }` and `radius = { s: 8, m: 12, l: 16, xl: 24, pill: 999 }`.
  - `useMotionPrefs(): { reduceMotion: boolean; reduceTransparency: boolean }`. It reads `AccessibilityInfo.isReduceMotionEnabled()` and, on iOS only, `isReduceTransparencyEnabled()`, and subscribes to `reduceMotionChanged`/`reduceTransparencyChanged`. Android's `reduceTransparency` is always false.
  - `glassMode(p: { os: 'ios'|'android'; iosLiquid: boolean; androidApi: number; reduceTransparency: boolean }): 'liquid'|'blur'|'solid'`. Pure. iOS gives `liquid` when `iosLiquid && !reduceTransparency`, `blur` when `!reduceTransparency`, else `solid`. Android gives `blur` when `androidApi >= 31` and a blur target is present, else `solid`.
  - `GlassSurface({ style, children, blurTarget? })`:
    - `liquid` renders `GlassView` (`expo-glass-effect`, `glassEffectStyle="regular"`);
    - `blur` renders `BlurView` (`expo-blur`, `intensity` 40, tint from theme, Android `blurMethod="dimezisBlurViewSdk31Plus"` with `blurTarget`);
    - `solid` renders a `View` with `glassSolid`, or `glassTint` as a translucent fallback on Android without a target.
  - `Pressable3D({ onPress, disabled, style, children, testID, accessibilityRole? })`: scales to 0.97 over 90 ms on press-in and back on press-out (RN `Animated`, native driver), with no animation when `reduceMotion`.
  - `Card({ children, onPress?, style?, testID? })`: solid `surface`, `radius.l`, a 1 px top `highlight` border, and a shadow (iOS `shadowOpacity` 1 with `shadow` colour, radius 8, y 2; Android `elevation` 2). It uses `Pressable3D` when `onPress` is given.
  - `Button` keeps its props, gains the same depth and `Pressable3D`, and keeps `primary` as the yellow fill with `onAccent` text.
  - `GlassHeader`: a `headerBackground` renderer (`() => <GlassSurface style={StyleSheet.absoluteFill} />`) for stacks using `headerTransparent: true`.
- Tab bar: `tabBarStyle: { position: 'absolute', borderTopColor: colors.border, backgroundColor: 'transparent' }` with `tabBarBackground: () => <GlassSurface style={StyleSheet.absoluteFill} />`. `Screen` adds bottom padding equal to `useBottomTabBarHeight()` when inside tabs; a `BottomTabBarHeightContext` value of `undefined` means 0.

- [ ] **Step 1: Install** with `cd apps/mobile && npx expo install expo-glass-effect expo-blur`. In `test/setup.ts`, mock both as plain `View`s; the `isLiquidGlassAvailable` mock returns false.
- [ ] **Step 2: Write failing tests** in `glass.test.tsx`:
  - a table test of `glassMode` for every row: iOS liquid, iOS reduce-transparency gives solid, iOS non-liquid gives blur, Android 31 with target gives blur, Android 30 gives solid, Android 31 without target gives solid;
  - `useMotionPrefs follows reduceMotionChanged`;
  - `Pressable3D does not animate when reduce motion is on` (spy `Animated.timing`, expect no call).

  In `ui.test.tsx`: `Button keeps primary yellow fill with onAccent text`. In the tabs tests: `tab bar renders a GlassSurface background`.
- [ ] **Step 3: Run** the mobile tests. Expected: the new tests FAIL.
- [ ] **Step 4: Implement** the interfaces above.
  - For Android blur, `Screen` wraps its content in `BlurTargetView` and publishes the ref through `GlassTargetContext`.
  - The tab bar's `GlassSurface` uses the focused screen's ref from that context. When no ref is registered, it renders the translucent solid.
- [ ] **Step 5: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): glass surfaces, depth and motion preferences (D211)`.

### Task 3: Media pipeline: pick, resize, upload, show

**Files:**
- Create: `apps/mobile/src/media/ports.ts`, `apps/mobile/src/media/prepare.ts`, `apps/mobile/src/media/upload.ts`, `apps/mobile/src/ui/MediaImage.tsx`
- Modify: `apps/mobile/src/auth/useSignOutAction.ts`, `apps/mobile/app.config.ts` (`expo-image-picker` plugin with `photosPermission` "Allow access to photos to add them to your profile or the branch page."), `packages/strings/src/catalog.{he,en}.ts`
- Test: `apps/mobile/test/media.test.ts`, `apps/mobile/test/mediaImage.test.tsx`, `apps/mobile/test/screens/signOut.test.tsx`

**Interfaces:**
- Produces:
  - `type LocalFile = { uri: string; mimeType: 'image/jpeg'|'image/png'|'application/pdf'; byteSize: number; width?: number; height?: number }`.
  - Ports in `ports.ts`. Each is a small wrapper; tests `jest.mock('../src/media/ports')`.
    - `pickImage(): Promise<LocalFile | null>`, using `expo-image-picker`'s `launchImageLibraryAsync({ mediaTypes: ['images'], quality: 1, exif: false })`.
    - `pickPdf(): Promise<LocalFile | null>`, using `expo-document-picker` with `type: 'application/pdf'` and `copyToCacheDirectory: true`.
    - `resizeJpeg(uri, maxEdge, quality): Promise<LocalFile>`, using `ImageManipulator.manipulate(uri).resize(...)` with `.renderAsync()` and `.saveAsync({ format: SaveFormat.JPEG, compress })`. It resizes only when larger than `maxEdge` and reads the size from `expo-file-system` `File`.
    - `writeBase64Jpeg(base64): Promise<LocalFile>`, which writes into `Paths.cache`.
    - `putFile(url, file): Promise<number>`, using `new File(file.uri).upload(url, { httpMethod: 'PUT', uploadType: UploadType.BINARY_CONTENT, mimeType: file.mimeType, headers: { 'content-type': file.mimeType } })`. It returns the HTTP status.
  - `preparePhoto(file): Promise<LocalFile>` and `prepareCertificateImage(file): Promise<LocalFile>`. Both follow Ruling 8 and throw `LocalMediaError('tooLarge')`.
  - `uploadMedia(api, branchId, role, purpose: MediaPurpose, file: LocalFile): Promise<string>`. It calls `reserveUpload({ purpose, content_type, byte_size })`, then `putFile`. A status outside 200–299, or a thrown error, becomes `LocalMediaError('uploadFailed')`. It returns `media_id`.
  - `class LocalMediaError extends Error { kind: 'tooLarge'|'uploadFailed'|'pdfUnreadable' }`.
  - `MediaImage({ media: MediaRef | null, style, contentFit?, onExpired?, accessibilityLabel, testID? })`. It renders `expo-image` with `source={{ uri: media.url, cacheKey: media.media_id }}` and `recyclingKey={media.media_id}`. On `onError` it calls `onExpired` once per `media_id`. For `null` it renders a neutral placeholder with an icon.
- Strings: `media.tooLarge`, `media.uploadFailed`, `media.pick`, `media.replace`, `media.remove`.

- [ ] **Step 1: Install** with `npx expo install expo-image expo-image-picker expo-image-manipulator expo-document-picker expo-file-system`.
- [ ] **Step 2: Write failing tests** in `media.test.ts`, with the ports mocked:
  - `preparePhoto resizes to 2000 px at 0.8`;
  - `preparePhoto retries at 0.6 when over 5 MiB, then throws tooLarge`;
  - `prepareCertificateImage uses 3000 px at 0.85 with a 10 MiB cap`;
  - `uploadMedia reserves then PUTs and returns media_id`;
  - `uploadMedia maps PUT 403 to uploadFailed`;
  - `uploadMedia maps a thrown network error to uploadFailed`;
  - `a second upload after a failure reserves a fresh URL` (`reserveUpload` called twice).

  In `mediaImage.test.tsx`:
  - `uses media_id as cache key`;
  - `calls onExpired once on load error` (Review Focus 1);
  - `renders placeholder for null`.

  In `signOut.test.tsx`: `sign-out clears the image caches`.
- [ ] **Step 3: Run** the mobile tests. Expected: FAIL. **Step 4: Implement.** **Step 5: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): media pick, resize, signed upload and cached images`.

### Task 4: pdf.js engine: page-1 previews and the full viewer (D233)

**Files:**
- Create: `apps/mobile/scripts/build-pdfjs.mjs`, `apps/mobile/assets/pdfjs/pdf.html` (generated, committed), `apps/mobile/assets/pdfjs/LICENSE` (pdf.js Apache-2.0), `apps/mobile/src/pdf/bridge.ts`, `apps/mobile/src/pdf/PdfEngine.tsx`, `apps/mobile/src/pdf/PdfViewer.tsx`, `apps/mobile/src/pdf/usePdfPreview.ts`
- Modify: `apps/mobile/package.json` (`"build:pdfjs": "node scripts/build-pdfjs.mjs"`, devDependency `pdfjs-dist` pinned exactly), `apps/mobile/metro.config.js` (`config.resolver.assetExts.push('html')`)
- Test: `apps/mobile/test/pdfBridge.test.ts`, `apps/mobile/test/pdfPreview.test.tsx`, `apps/mobile/test/pdfAsset.test.ts`

**Interfaces:**
- `pdf.html` is one self-contained page. The `pdfjs-dist` build (`build/pdf.min.mjs`) is inlined in a `<script type="module">`, and the worker source (`build/pdf.worker.min.mjs`) is inlined and started from a `Blob` URL through `GlobalWorkerOptions.workerPort`. Nothing is fetched. A comment on its first line reads `<!-- pdfjs-dist <version> -->`.
  - Pick the newest `pdfjs-dist` release that is at least two weeks old and whose modern build runs in Android System WebView 120+ and iOS 16 WKWebView. Check this with context7.
  - The script reads files from `node_modules/pdfjs-dist`, so the page can be regenerated.
- `bridge.ts` (pure, tested). The messages are JSON strings.
  - In: `{ t: 'chunk', id, seq, last, data }`, where the base64 is split into 512 KiB chunks; `{ t: 'render', id, page: 1, width: 800, quality: 0.8 }`; `{ t: 'view', id }`.
  - Out: `{ t: 'ready' }`; `{ t: 'opened', id, pages }`; `{ t: 'rendered', id, jpegBase64 }`; `{ t: 'error', id, code: 'password'|'invalid'|'empty'|'unknown' }`.
  - Exports `chunkBase64(b64, size = 524288): string[]` and `parseOut(raw): OutMsg | null`. `parseOut` rejects anything not matching the schema; use a Zod schema.
- `PdfEngine`: a 1×1 invisible `WebView` (`originWhitelist={['*']}`, `javaScriptEnabled`, `source={{ html, baseUrl: '' }}`). The html is loaded once from the asset with `expo-asset` and `File.text()`.
- `usePdfPreview(): { render(file: LocalFile): Promise<LocalFile> }`. It reads the file as base64, streams the chunks, waits for `rendered`, then `writeBase64Jpeg`. A timeout of 20 s, `error` or 0 pages throws `LocalMediaError('pdfUnreadable')`. The engine is mounted by the screen that uses the hook.
- `PdfViewer({ file: LocalFile, testID })`: a full-size `WebView` that renders every page as stacked canvases at the device width, lazily as they scroll into view. The web view handles pinch zoom (`<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=5">`). Errors show `certificate.pdfUnreadable` in an RN `Banner` in place of the web view.

- [ ] **Step 1: Spike on the emulator first** (go/no-go). Generate `pdf.html`, add a temporary dev screen that renders page 1 of a synthetic two-page PDF (made with any local tool, never a real certificate) and shows the JPEG, then run on the Android emulator.
  - **Go:** the image appears within 5 s. Remove the dev screen and continue.
  - **No-go** (module or worker blocked): stop and report back; the plan does not silently switch engines.
- [ ] **Step 2: Write failing tests.**
  - `pdfBridge.test.ts`: `chunkBase64 splits at 512 KiB and rejoins exactly`; `parseOut rejects unknown types and non-JSON`.
  - `pdfPreview.test.tsx`, with `react-native-webview` mocked so the test drives `onMessage`:
    - `render resolves with a JPEG LocalFile after rendered`;
    - `render throws pdfUnreadable on error 'password'`;
    - `render throws pdfUnreadable when 0 pages`;
    - `render throws pdfUnreadable after 20 s` (fake timers).
  - `pdfAsset.test.ts`: `pdf.html declares the pinned pdfjs-dist version and has no external src/href`.
- [ ] **Step 3: Run** the mobile tests. Expected: FAIL. **Step 4: Implement.** **Step 5: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): bundled pdf.js for certificate previews and viewing (D233)`.

### Task 5: Public branch page, gate exception and image viewer

**Files:**
- Create: `apps/mobile/src/branch/queries.ts`, `apps/mobile/src/branch/BranchPage.tsx`, `apps/mobile/src/branch/HoursWeek.tsx`, `apps/mobile/src/branch/ContactActions.tsx`, `apps/mobile/src/branch/Gallery.tsx`, `apps/mobile/src/ui/ZoomableImage.tsx`, `apps/mobile/src/ui/ImageViewerModal.tsx`, `apps/mobile/src/app/branch-public.tsx`
- Modify: `apps/mobile/src/gate.ts`, `apps/mobile/src/app/(auth)/sign-in.tsx` (link after `toggle-mode`), `apps/mobile/src/app/(onboarding)/pending.tsx`, `apps/mobile/src/app/_layout.tsx` (GestureHandlerRootView; register `branch-public` with `GlassHeader`), strings
- Test: `apps/mobile/test/gate.test.ts`, `apps/mobile/test/branch/branchPage.test.tsx`, `apps/mobile/test/branch/hoursWeek.test.tsx`, `apps/mobile/test/screens/signIn.test.tsx`

**Interfaces:**
- Produces:
  - `useBranchInfo(branchId)`: `useQuery({ queryKey: ['branch-info', branchId], queryFn: () => api.publicBranch(branchId), staleTime: 300_000 })`.
  - `BranchPage({ info: BranchInfo, onImageExpired, footer?: ReactNode, headerAction?: ReactNode })`. Sections, in order:
    1. the background hero (`MediaImage`, 16:9);
    2. the branch name in the app language and the address;
    3. `ContactActions`;
    4. `HoursWeek`;
    5. `Gallery`;
    6. `footer` (the team list, added in Task 6).
  - `ContactActions({ info, os })`:
    - map buttons per Ruling 5, labelled with the brand names;
    - reception and customer service rows (label plus `Ltr` number, pressing opens `tel_url`);
    - `whatsapp_url` as a primary button `branch.contactWhatsApp`;
    - any null number is omitted.
  - `todayInJerusalem(now = new Date()): string` returns `YYYY-MM-DD`, via `Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem' })`.
  - `HoursWeek({ days, today })` follows Ruling 4. Weekday names come from strings `hours.weekday.0`–`6`.
  - `ZoomableImage({ media })`: Gesture Handler v3 hooks (`usePinchGesture`, `usePanGesture`, `useTapGesture` with 2 taps) and Reanimated shared values. Scale is clamped to 1–4; a double tap toggles between 1 and 2.5; pan is limited to the scaled bounds.
  - `ImageViewerModal({ items: MediaRef[], index, onClose })`: a full-screen `Modal` with a horizontal pager of `ZoomableImage`, a glass close button, and a counter `n / total` in `Ltr`.
- `shouldRedirect` never redirects from `/branch-public`, whatever the target.
- Strings: `branch.open`, `branch.title`, `branch.reception`, `branch.customerService`, `branch.contactWhatsApp`, `branch.mapsGoogle`, `branch.mapsWaze`, `branch.mapsApple`, `hours.title`, `hours.today`, `hours.closed`, `hours.special`, `hours.weekday.0..6`, `branch.gallery`, `branch.loadFailed`, `viewer.close`.

- [ ] **Step 1: Install** with `npx expo install react-native-reanimated react-native-gesture-handler`, add the Reanimated babel/worklets plugin as its SDK 58 docs say, and add jest mocks for both in `test/setup.ts`.
- [ ] **Step 2: Write failing tests.**
  - `gate.test.ts`: `/branch-public is never redirected` for the targets `/sign-in`, `/phone`, `/pending` and `/home`.
  - `hoursWeek.test.tsx`:
    - `shows the first seven days from Sunday`;
    - `marks today with the word`;
    - `Saturday shows 08:00–13:00, 17:00–22:00 in an Ltr wrapper`;
    - `closed day shows סגור`;
    - `special day shows the special label and icon`;
    - `todayInJerusalem returns 2026-03-27 for 2026-03-26T22:30:00Z (after the DST change)`.
  - `branchPage.test.tsx`, with synthetic `BranchInfo`:
    - `no map buttons when map_links is null`;
    - `Apple Maps only on iOS`;
    - `omits a null customer service phone`;
    - `pressing reception opens tel_url`;
    - `WhatsApp button opens whatsapp_url`;
    - `gallery tile opens the viewer at that index`;
    - `load error shows branch.loadFailed with retry`.
  - `signIn.test.tsx`: `branch link navigates to /branch-public`.
- [ ] **Step 3: Run** the mobile tests. Expected: FAIL. **Step 4: Implement.** **Step 5: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): public branch page with hours, contacts, gallery viewer (D208)`.

### Task 6: Branch tab, team list and "My card"

**Files:**
- Create: `apps/mobile/src/app/(tabs)/branch/_layout.tsx` (a Stack with `headerTransparent` and `GlassHeader`), `apps/mobile/src/app/(tabs)/branch/index.tsx`, `apps/mobile/src/branch/TeamList.tsx`, `apps/mobile/src/cards/queries.ts`
- Modify: `apps/mobile/src/app/(tabs)/_layout.tsx` (tabs `home`, `branch`, `inbox`, `account` in that order), `apps/mobile/src/app/(tabs)/account.tsx`, strings
- Test: `apps/mobile/test/tabs/*`, `apps/mobile/test/branch/branchTab.test.tsx`, `apps/mobile/test/screens/account.test.tsx` (create one if Account has none)

**Interfaces:**
- Consumes: `BranchPage` (Task 5), `MediaImage` (Task 3), client methods (Task 1).
- Produces:
  - `useTeam(branchId, role)` with key `['team', branchId]`;
  - `useCard(branchId, staffId, role)` with key `['card', branchId, staffId]`;
  - `useMyCard(branchId, role)` with key `['my-card', branchId]`, `retry: false`, and `NOT_FOUND` treated as `null` (no "My card");
  - `TeamList({ members, onOpen(staffId) })`: one row per member with a round 48 px photo, the name and the roles as words (`team.role.trainer`/`team.role.consultant`, joined with " · "), sorted by name in the app language with `Intl.Collator`, and an empty state `team.empty`.
  - Branch tab: `BranchPage` with `footer=<TeamList>`. A manager additionally gets `headerAction` "Edit branch page", which pushes `/branch/edit-info`. Rows push `/branch/team/[staffId]`.
  - Account: a "My card" row when `useMyCard` returns a card, pushing `/branch/team/<card.staff_id>`.
- Strings: `tabs.branch` (הסניף), `team.title`, `team.empty`, `team.role.trainer`, `team.role.consultant`, `account.myCard`, `branch.edit`.

- [ ] **Step 1: Write failing tests.**
  - Tabs: `four tabs in order home, branch, inbox, account`.
  - `branchTab.test.tsx`:
    - `member sees the team list without edit action`;
    - `inactive member still sees the team list` (D098);
    - `manager sees the edit action`;
    - `row opens the card route`.
  - Account: `trainer sees My card`; `member does not` (`myCard` rejects with `NOT_FOUND`).
- [ ] **Step 2: Run** the mobile tests. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): Branch tab with team list and My card`.

### Task 7: Card view, social links and certificate viewer

**Files:**
- Create: `apps/mobile/scripts/build-brand-icons.mjs`, `apps/mobile/src/ui/brandIcons.generated.ts`, `apps/mobile/src/ui/BrandIcon.tsx`, `apps/mobile/src/cards/CardView.tsx`, `apps/mobile/src/cards/CertificateTiles.tsx`, `apps/mobile/src/cards/SocialLinks.tsx`, `apps/mobile/src/app/(tabs)/branch/team/[staffId].tsx`, `apps/mobile/src/app/certificate/[staffId]/[certificateId].tsx`
- Modify: `apps/mobile/package.json` (`simple-icons` 16.35.0 devDependency, `"build:icons"` script), strings
- Test: `apps/mobile/test/cards/cardView.test.tsx`, `apps/mobile/test/cards/certificateViewer.test.tsx`, `apps/mobile/test/cards/brandIcon.test.tsx`

**Interfaces:**
- Consumes: `useCard`, `useMyCard` (Task 6); `MediaImage` (Task 3); `ImageViewerModal`/`ZoomableImage` (Task 5); `PdfViewer` (Task 4).
- Produces:
  - `brandIcons.generated.ts` exports `BRAND_ICONS: Record<'instagram'|'facebook'|'tiktok'|'youtube'|'x'|'threads', { path: string; hex: string; title: string }>`, with a header comment giving the Simple Icons version, CC0, and "trademarks of their owners". LinkedIn per Ruling 9, in `brandIcons.linkedin.ts`. `website` uses a globe icon drawn with `react-native-svg`.
  - `contrastRatio(a: string, b: string): number` (WCAG relative luminance) and `BrandIcon({ platform, size })`. The colour choice follows Ruling 9.
  - `CardView({ card, viewer: 'other'|'owner'|'manager', onEdit?, onManage?, onImageExpired })`:
    - background hero (16:9), an overlapping round photo of 96 px, the name, and the roles as words;
    - the bio;
    - phone actions when `card.phone`: a call button (`tel:` + e164) and a WhatsApp button (`whatsapp_url`), number in `Ltr`;
    - `SocialLinks` as rows with the logo and the platform name, opened with `Linking.openURL`;
    - `CertificateTiles`: two square tiles per row showing the `preview` image with the title under it, opening `/certificate/[staffId]/[certificateId]`.
    - For owner and manager viewers, hidden items show the eye-off icon and "מוסתר". A floating glass button "Edit card" (owner/manager) and a "Manage visibility" header action (manager) call `onEdit`/`onManage`.
  - Card route: `viewer` is `owner` when `myCard.staff_id === staffId`; else `manager` when the acting role is manager; else `other`. `NOT_FOUND` shows `card.notFound`. An owner acting as manager counts as owner.
  - Certificate route: reads the certificate from the cached `['card', branchId, staffId]` query, refetching if absent.
    - For an image `file` it shows `ZoomableImage`.
    - For a PDF it downloads `file.url` into the cache with `File.downloadFileAsync` and shows `PdfViewer`; an expired link refetches once.
    - The title goes in the glass header.
- Strings: `card.edit`, `card.manage`, `card.call`, `card.whatsapp`, `card.certificates`, `card.links`, `card.hidden`, `card.notFound`, `card.platform.<8 platforms>`, `certificate.title`, `certificate.pdfUnreadable`, `certificate.loading`.

- [ ] **Step 1: Generate the icons** with `node scripts/build-brand-icons.mjs` and commit the generated file.
- [ ] **Step 2: Write failing tests.**
  - `brandIcon.test.tsx`: `contrastRatio('#000000','#FFFFFF') is 21`; `X logo on dark background falls back to text colour`; `Instagram keeps its brand colour on white`.
  - `cardView.test.tsx`:
    - `member sees no phone actions when phone is null`;
    - `phone shown in Ltr with call and WhatsApp`;
    - `social link opens its url`;
    - `certificate tile opens viewer route`;
    - `owner sees hidden photo marked מוסתר`;
    - `manager sees Manage visibility; owner does not`;
    - `owner acting as manager is treated as owner`;
    - `NOT_FOUND shows card.notFound`.
  - `certificateViewer.test.tsx`:
    - `image certificate renders ZoomableImage`;
    - `pdf certificate downloads then renders PdfViewer`;
    - `pdf error shows certificate.pdfUnreadable` (Review Focus 5).
- [ ] **Step 3: Run** the mobile tests. Expected: FAIL. **Step 4: Implement.** **Step 5: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): staff card view, brand links and certificate viewer (D207)`.

### Task 8: Card editor (owner and manager)

**Files:**
- Create: `apps/mobile/src/cards/CardEditor.tsx`, `apps/mobile/src/cards/CertificateEditor.tsx`, `apps/mobile/src/cards/useCardSave.ts`, `apps/mobile/src/app/(tabs)/branch/card-edit/[staffId].tsx`
- Modify: strings
- Test: `apps/mobile/test/cards/cardEditor.test.tsx`, `apps/mobile/test/cards/certificateEditor.test.tsx`

**Interfaces:**
- Consumes: `preparePhoto`, `prepareCertificateImage`, `uploadMedia`, `LocalMediaError` (Task 3); `usePdfPreview`, `PdfEngine` (Task 4); `normalizeSocialLink` (`@omni/booking-domain`); `saveCard`, `addCertificate`, `patchCertificate` and `removeCertificate` (Task 1).
- Produces:
  - `useCardSave(branchId, staffId, role)`. It returns mutations that, on success, write the returned card into `['card', branchId, staffId]` and `['my-card', branchId]` and invalidate `['team', branchId]`. On `VERSION_CONFLICT` it refetches and returns the conflict to the form.
  - `CardEditor({ card, mode: 'owner'|'manager' })` has these sections:
    1. photo and background, each with pick/replace/remove; the upload starts on pick and the preview shows the local file;
    2. bio (multiline, a counter `n/1000` in `Ltr`);
    3. the phone switch per Ruling 11;
    4. social links per Ruling 9;
    5. certificates: a list with up/down, rename and remove, and "Add certificate" opening `CertificateEditor`;
    6. a reason field, required and shown only in manager mode on someone else's card;
    7. Save, which sends one `saveCard` with only the changed fields plus `expected_version` (and `reason`).
    - The photo and background controls are disabled with `branch.mediaUnavailable` when `card.media_complete` is false.
  - `CertificateEditor({ onDone })`:
    - choose "Photo" (`pickImage`, then `prepareCertificateImage`, then a preview made with `resizeJpeg(uri, 800, 0.8)`) or "PDF" (`pickPdf`, then `usePdfPreview().render`);
    - then a title (1–120) and Save, which uploads the file (`certificate_file`) and the preview (`certificate_preview`), then `addCertificate`;
    - `CERTIFICATE_LIMIT` shows its error string; the "Add" button is hidden at 12.

  Reorder sends `patchCertificate({ position, expected_version })`, and remove confirms and then sends `removeCertificate`. A failed upload follows Review Focus 2.
- Strings: `cardEdit.title`, `cardEdit.photo`, `cardEdit.background`, `cardEdit.bio`, `cardEdit.showPhone`, `cardEdit.showPhoneHelp`, `cardEdit.links`, `cardEdit.linkInvalid`, `cardEdit.reason`, `cardEdit.save`, `cardEdit.saved`, `certificate.add`, `certificate.fromPhoto`, `certificate.fromPdf`, `certificate.titleLabel`, `certificate.moveUp`, `certificate.moveDown`, `certificate.rename`, `certificate.remove`, `certificate.removeConfirm`, `branch.mediaUnavailable`.

- [ ] **Step 1: Write failing tests.**
  - `cardEditor.test.tsx`:
    - `owner saves bio with expected_version and no reason`;
    - `manager on another card must enter a reason before Save is enabled`;
    - `manager sees the phone switch only when on and can only turn it off`;
    - `invalid instagram url shows cardEdit.linkInvalid on blur and blocks Save`;
    - `server LINK_INVALID on social_links.2.url marks the third row`;
    - `photo upload failure shows media.uploadFailed, keeps the typed bio, and sends no saveCard with a media id` (Review Focus 2);
    - `VERSION_CONFLICT keeps the typed bio and shows the conflict message`;
    - `media_complete false disables photo controls but bio stays editable`.
  - `certificateEditor.test.tsx`:
    - `pdf path uploads file and preview then adds certificate`;
    - `image path makes an 800 px preview`;
    - `pdfUnreadable shows certificate.pdfUnreadable and adds nothing`;
    - `Add hidden at 12 certificates`;
    - `move up sends position n-1`;
    - `remove asks for confirmation`.
- [ ] **Step 2: Run** the mobile tests. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): profile card editor with photos, links and certificates`.

### Task 9: Manager visibility sheet

**Files:**
- Create: `apps/mobile/src/cards/VisibilitySheet.tsx`, `apps/mobile/src/app/(tabs)/branch/visibility/[staffId].tsx` (`presentation: 'formSheet'`, `sheetAllowedDetents: [0.6, 1]`, glass background)
- Modify: strings
- Test: `apps/mobile/test/cards/visibility.test.tsx`

**Interfaces:**
- Consumes: `setVisibility` (Task 1), `useCardSave`'s cache update (Task 8).
- Produces: `VisibilitySheet({ card })`:
  - one switch row each for card, photo (when present), background (when present) and every certificate (by title);
  - a required reason field (1–500);
  - "Apply" sends one `setVisibility` per changed row, in order card, photo, background, then certificates, each with the `version` returned by the previous call;
  - a mid-sequence failure stops, shows the error, and keeps the rows already applied as applied.
- Strings: `visibility.title`, `visibility.card`, `visibility.photo`, `visibility.background`, `visibility.certificate`, `visibility.reason`, `visibility.apply`, `visibility.hiddenNote` ("Hidden items are not shown to members or other staff").

- [ ] **Step 1: Write failing tests:**
  - `hiding the photo sends target photo with reason and expected_version`;
  - `certificate row sends certificate_id`;
  - `two changes chain versions`;
  - `Apply disabled without reason`;
  - `second call failing leaves the first applied and shows the error`.
- [ ] **Step 2: Run** the mobile tests. Expected: FAIL. **Step 3: Implement.** **Step 4: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): manager hide and unhide for cards and certificates`.

### Task 10: Branch page editor, gallery and map pin (manager)

**Files:**
- Create: `apps/mobile/src/maps/parseMapsLink.ts`, `apps/mobile/src/maps/PinPicker.tsx`, `apps/mobile/src/app/(tabs)/branch/edit-info.tsx`, `apps/mobile/src/app/(tabs)/branch/edit-gallery.tsx`, `apps/mobile/src/app/(tabs)/branch/edit-location.tsx`, `apps/mobile/.env.op`
- Modify: `apps/mobile/app.config.ts` (the `react-native-maps` plugin with `androidGoogleMapsApiKey: process.env.GOOGLE_MAPS_ANDROID_API_KEY`, included only when set; `extra.mapsPickerAvailable: Boolean(...)`), `apps/mobile/src/env.ts` (`mapsPickerAvailable()`), `apps/mobile/README.md` (run with `op run --env-file .env.op -- npx expo run:android`), `apps/mobile/.env.example` (the variable name only), strings
- Test: `apps/mobile/test/maps/parseMapsLink.test.ts`, `apps/mobile/test/branch/editInfo.test.tsx`, `apps/mobile/test/branch/editGallery.test.tsx`, `apps/mobile/test/branch/editLocation.test.tsx`

**Interfaces:**
- Consumes: `normalizePhone` (`src/auth/phone.ts`), `uploadMedia`/`preparePhoto` (Task 3), `saveBranchInfo`/`saveBranchGallery`/`saveBranchLocation` (Task 1), `useBranchInfo` (Task 5).
- Produces:
  - `parseMapsLink(input: string): { ok: true; lat: number; lng: number } | { ok: false; reason: 'short'|'unrecognised'|'range' }`, per Ruling 12. Plain `lat, lng` text also parses.
  - `PinPicker({ value: { lat; lng } | null, onChange })` wraps `react-native-maps` `MapView` (`provider={PROVIDER_GOOGLE}` on Android, the default on iOS) with one draggable `Marker`. Tests mock it as a component exposing `onChange`.
  - `edit-info`: Hebrew and English address (1–300), three phone fields normalised with `normalizePhone` (WhatsApp required), and background pick/replace/remove. Save sends `saveBranchInfo` with `background_media_id` only when the manager changed it (Ruling 2), plus `expected_version`. Links to "Gallery" and "Map location".
  - `edit-gallery`:
    - a grid of up to 8 with add, remove and move earlier/later;
    - Save sends the full ordered `media_ids`;
    - with `media_complete` false, the whole screen is read-only with `branch.mediaUnavailable` (Review Focus 3).
  - `edit-location`:
    - `PinPicker` when `mapsPickerAvailable()` or on iOS, else omitted;
    - "Paste a Google Maps link" field (`parseMapsLink`, errors `branch.location.shortLink` / `branch.location.unrecognised`) and lat/lng fields, all three kept in sync;
    - "Check in Maps" opens `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>`;
    - Save sends `saveBranchLocation({ location: { lat, lng }, expected_version })`, and "Remove pin" sends `location: null` after confirming.
- Strings: `branchEdit.title`, `branchEdit.addressHe`, `branchEdit.addressEn`, `branchEdit.receptionPhone`, `branchEdit.servicePhone`, `branchEdit.whatsappPhone`, `branchEdit.phoneInvalid`, `branchEdit.background`, `branchEdit.gallery`, `branchEdit.location`, `branchEdit.save`, `gallery.add`, `gallery.moveEarlier`, `gallery.moveLater`, `gallery.full`, `branch.location.paste`, `branch.location.lat`, `branch.location.lng`, `branch.location.check`, `branch.location.remove`, `branch.location.removeConfirm`, `branch.location.shortLink`, `branch.location.unrecognised`, `branch.location.dragHint`.

- [ ] **Step 1: Install** with `npx expo install react-native-maps`, and create `.env.op` holding only the `op://` reference from Global Constraints.
- [ ] **Step 2: Write failing tests.**
  - `parseMapsLink.test.ts`:
    - `@32.0718,34.7867,17z`;
    - `?q=32.0718,34.7867`;
    - `query=32.0718%2C34.7867`;
    - `!3d32.0718!4d34.7867`;
    - `32.0718, 34.7867`;
    - `https://maps.app.goo.gl/abc gives short`;
    - `lat 95 gives range`;
    - `random text gives unrecognised`.
  - `editInfo.test.tsx`:
    - `save without background change omits background_media_id`;
    - `missing WhatsApp phone blocks Save`;
    - `phone 050-1234567 normalises to +972501234567`.
  - `editGallery.test.tsx`:
    - `move later reorders media_ids`;
    - `add hidden at 8`;
    - `media_complete false makes the gallery read-only`.
  - `editLocation.test.tsx`:
    - `pasting a link moves the pin and fills lat/lng`;
    - `dragging updates lat/lng rounded to 6 decimals`;
    - `Check in Maps opens the Google URL`;
    - `picker hidden on Android when no key`;
    - `remove pin confirms then sends null`.
- [ ] **Step 3: Run** the mobile tests. Expected: FAIL. **Step 4: Implement.** **Step 5: Run** the mobile tests and the gate. Expected: PASS. Commit `feat(mobile): manager branch page editor with gallery and map pin`.

### Task 11: Emulator walkthrough and docs

**Files:**
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md` (append-only handoff per `docs/COLLABORATION.md`), `docs/FRONTEND_PLAN.md` (Branch tab, card and editor screens), `docs/pilot/LAUNCH_READINESS.md`, `docs/superpowers/plans/2026-10-25-card-branch-screens.md` (tick boxes)

- [ ] **Step 1: Walk through on the Android emulator.** Run against the local stack with `STORAGE_MODE=supabase` on local Supabase Storage, and start the app with `op run --env-file .env.op -- npx expo run:android`. Use synthetic users and synthetic images/PDFs only. Record pass or fail for each:
  1. the branch page before sign-in;
  2. Branch tab as a member, as an inactive member, and as a manager;
  3. trainer adds a photo, a JPEG certificate and a 2-page PDF certificate;
  4. the PDF opens all pages in the viewer;
  5. manager hides the photo and the member no longer sees it;
  6. manager edits the gallery and drags the pin, and Check in Maps opens;
  7. dark mode, English LTR and reduce motion.

  Record anything not run, and why.
- [ ] **Step 1b: iPhone walkthrough in Expo Go.**
  1. Find the PC's Wi-Fi IPv4 with `ipconfig`.
  2. Set the API's `SUPABASE_URL` and the app's `EXPO_PUBLIC_SUPABASE_URL` and `EXPO_PUBLIC_API_URL` to `http://<LAN-IP>:54321` and `:8787`, so signed links resolve on the phone.
  3. Start Metro with `npx expo start --lan`.
  4. Give the user the Windows Firewall inbound rule for TCP 8081, 8787 and 54321 on the Private profile; adding it is the user's step.
  5. The user scans the QR code with the iPhone camera.

  Walk through items 1, 3 (the photo only), 4, 6 (Apple Maps pin and Check in Maps) and 7, and record the iOS version. Liquid Glass shows only on iOS 26+. Below that, record that the blur fallback was seen. Restore the `127.0.0.1` values afterwards, and commit no LAN address.
- [ ] **Step 2: Docs.**
  - **STATUS:** plan 17 built, stacked on #29, waiting for Actions minutes.
  - **LAUNCH_READINESS:**
    - restrict the Google Maps key to the Android app (package and SHA-1) and Maps SDK for Android, in the user's Google Cloud console;
    - iOS store builds without a Mac go through EAS Build, which needs the user's Expo account and Apple Developer account; anything Expo Go could not show is checked on a development build made the same way;
    - check the TikTok and X brand guidelines;
    - the LinkedIn mark, if Ruling 9's fallback was used.
  - **WORKLOG:** the handoff, with the gate output.
- [ ] **Step 3: Final gate**, quoting its output. Then commit `docs: plan 17 built` and push the branch.
- [ ] **Step 4: Whole-branch Opus review** (`0e6b032..HEAD`). Fix Critical and Important findings, then rerun the gate. Open the PR against `feat/profile-cards-branch-page` with rulings, deferred minors and the walkthrough results. No auto-merge until #29 has merged and the base is retargeted to `main`.

## Not in this plan

- The Windows Electron app and these screens there (D232).
- D209 account photos and provider prefill, D210 appointment colours, D212 holidays on calendars.
- Role booking screens.
- Next week's hours on the branch page.
- A branch picker.
- Server-side resolution of short map links.
