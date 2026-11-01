# Windows desktop app, plan 2b: members section and Branch section — Implementation Plan (plan 25)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Staff can do the rest of the phone app's staff work in the Windows desktop app. That is the members section (member pages, packages, couples, trainer and consultant reassignment, standing weekly times) and the Branch section (branch page, team list, staff cards and certificates, own card editing, manager card editing, and the manager's branch info, location and gallery edits), uploads and remote images included.

**Architecture:**
- **Server:** no change. Every operation already exists in `/api/v1`.
- **Main process:** the bridge's `ALLOWED_METHODS` grows by the member and branch methods. A new `media` bridge area does everything that touches files or remote bytes, so the renderer CSP stays as plan 23 set it (`img-src 'self' data: blob:`, `connect-src 'self'`, D258, D265):
  - it opens the Windows file window, takes dropped-file bytes, sniffs, checks limits and shrinks images with `nativeImage`, and keeps the prepared bytes in main behind an opaque token;
  - it reserves and PUTs the upload;
  - it fetches signed Storage links into data URLs or PDF bytes;
  - it fetches OpenStreetMap tiles (D264).
- **Renderer:** two new sections, `members` (D261, list beside page) and `branch`. The phone screens are ported, not shared. They are React Native, so each desktop component is new React DOM code that copies the named phone file's behaviour, as in plan 24. Forms and confirmations are native modal `<dialog>`s (D257). PDFs show with `pdfjs-dist` in the renderer (D263). The location map is Leaflet with a tile layer that asks the bridge for each tile.

**Tech Stack:** Electron 45.1, electron-vite 6, React 19.3 DOM, `pdfjs-dist` 6.4.299 (the phone's pinned version), `leaflet` 1.9.4, Temporal (`temporal-polyfill`), Vitest (jsdom renderer, node main).

**Spec:**
- D257 (scope: strict parity with the phone's staff work, branch hours left out), D258 (this is plan 2b), and D261–D265 (user answers and one Claude ruling, 2026-10-28, committed with this plan).
- Still in force:
  - D098 (no new bookings for inactive members);
  - D101/D115/D121/D128/D135/D138/D142/D148 (packages and expiry);
  - D124/D136 (trainer reassignment; both trainers notified, confirmation);
  - D143/D144;
  - D149/D152 (copy about a member uses `tAbout(member.form_of_address, …)`);
  - D188 (standing times: a manager or the member's assigned trainer);
  - D207/D208/D229–D231 (cards, certificates, visibility, media limits, branch page);
  - plan 15 couples rulings;
  - D248–D260.
- Behaviour reference, the phone files each desktop file ports:
  - Members: `apps/mobile/src/members/` — `MembersScreen.tsx`, `MemberPage.tsx`, `PackagesSection.tsx`, `AddPackageSheet.tsx`, `ExtendExpirySheet.tsx`, `ReassignSheet.tsx`, `ConsultantSheet.tsx` (the desktop already has `appointments/ConsultantDialog.tsx`), `LinkPartner.tsx`, `CoupleRequestRow.tsx`, `UnlinkSheet.tsx`, `StandingSection.tsx`, `SeriesForm.tsx`, `slots.ts`, `skipText.ts`, and `queries.ts` (who may do what: `useStandingAccess`, `refetchMemberOnConflict`).
  - Branch: `apps/mobile/src/app/(tabs)/branch/*.tsx` plus `apps/mobile/src/branch/` (`BranchPage`, `TeamList`, `Gallery`, `ContactActions`, `useBranchSave`), `apps/mobile/src/cards/` (`CardView`, `CardEditor`, `CertificateEditor`, `CertificateTiles`, `SocialLinks`, `VisibilitySheet`, `useCardSave`), `apps/mobile/src/media/` (`prepare.ts` limits and sizes, `upload.ts`), `apps/mobile/src/pdf/` (`PdfViewer`, `usePdfPreview`: page 1 at 800 px, JPEG 0.8, 20 s timeout), and `apps/mobile/src/ui/MediaImage.tsx` (refetch once on a load error).
  - API: `packages/api-client/src/client.ts:375-545`, `packages/api-contract/src/profiles.ts`, `members.ts`, `standing.ts`, `apps/api/src/routes/media.ts`, and `packages/booking-domain/src/profile.ts` (`MEDIA_RULES`, `sniffContentType`, `PROFILE_LIMITS`, social link checks, map links).
- Code as built (plan 23–24):
  - `apps/desktop/src/shared/bridge.ts` (`CHANNELS`, `ALLOWED_METHODS`, `BridgeResult`, `DesktopBridge`, `BRIDGE_KEYS`);
  - `src/main/api-bridge.ts`, `src/main/ipc.ts` (`handle` with `isTrustedSender`, argument checks), `src/main/auth.ts:235-250` (`fetchPhoto`, the pattern for a capped fetch) and `src/main/index.ts:37` (`shrinkPhoto` with `nativeImage`);
  - `src/main/links.ts` and `src/main/window.ts:70-78` (open handler), `src/main/protocol.ts` (`CSP`), `src/preload/`;
  - renderer `app/routes.ts` (`SECTIONS`, `sectionsFor`), `app/Shell.tsx`, `app/Sidebar.tsx`, `app/useSubmit.ts`, `app/failure.ts`, `app/actingRole.ts`, `ui/*` (`Dialog`, `ConfirmDialog`, `TextField`, `TextArea`, `Banner`, `Avatar`, `FeedbackDialog` with `useFeedback`), `appointments/MemberSearch.tsx`, `appointments/TimePicker.tsx`, `appointments/ConsultantDialog.tsx`, and `calendar/DetailPane.tsx`;
  - tests: `test/renderer/calendar/fakeApi.ts` (`installApi`), `test/renderer/helpers.tsx`, the `renderer-tz` Vitest project (`*.tz.test.tsx`, `TZ=America/New_York`), and the Playwright smoke that compares `Object.keys(window.desktop)` with `BRIDGE_KEYS`.

## Global Constraints

- Every Global Constraint of plans 23 and 24 holds: the renderer is sandboxed, has no network access, and the CSP strings in `protocol.ts` do not change. No token crosses the bridge. `shell.openExternal` is only for allowlisted URLs. Each renderer feature folder has one `api.ts` over `window.desktop.api.call` / `window.desktop.media`. Writes follow `useSubmit` semantics (one write per press; a retry after `network` reuses the key). Who may act comes from fresh server reads; the server stays the authority.
- Files never reach the renderer as paths. Main reads a file the user chose in the Windows file window. A drop sends the file's bytes. Prepared bytes stay in main behind a random token, and the renderer gets only the token, the type, the size and a small preview data URL.
- Limits are `MEDIA_RULES` from `@omni/booking-domain/profile`. Photos, backgrounds and gallery pictures are shrunk to 2000 px at JPEG 0.8, then 0.6. Image certificates are 3000 px at JPEG 0.85. Certificate previews are 800 px at JPEG 0.8. A dropped or chosen file over 50 MiB (`MAX_INPUT_BYTES = 52_428_800`) is refused before it is read in full. The type is sniffed from the bytes (`sniffContentType`); the file name and the declared type are ignored.
- Main fetches a remote link only when its origin equals `new URL(config.supabaseUrl).origin` and its path starts with `/storage/v1/object/sign/`. It follows no redirects (`redirect: 'error'`), times out after 15 s, and caps the size at 10 MiB. An image must sniff as JPEG or PNG, and a file as JPEG, PNG or PDF. The upload PUT goes only to an `upload_url` with the same origin and a path starting `/storage/v1/object/upload/sign/`.
- Map tiles: `https://tile.openstreetmap.org/{z}/{x}/{y}.png` with integers 0 ≤ z ≤ 19 and 0 ≤ x, y < 2^z. The `User-Agent` is `OmniStaffDesktop/<appVersion>`. There are at most 4 fetches at a time, an in-memory cache of at most 400 tiles, and no disk cache. The map always shows "© OpenStreetMap contributors", linked to `https://www.openstreetmap.org/copyright`.
- Copy: reuse the `@omni/strings` keys the phone screens use. New keys go in both `catalog.en.ts` and `catalog.he.ts`. Each task lists its new Hebrew strings in its report, and the last task collects them for the user's review.
- Visuals: load `frontend-design` before CSS. D143 applies (yellow is never text on white). Use logical properties for RTL and the plan 23 tokens.
- Synthetic fixtures only. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **The PC's time zone is not Jerusalem.** With the PC in `America/New_York`, a standing time created for Sunday 07:00 sends `07:00` Asia/Jerusalem wall time. Its listed next dates include 2026-10-25 and 2026-11-01 (around both DST changes) at 07:00 Jerusalem. Task 7, `standing.tz.test.tsx`.
2. **A signed link expired.** The 15-minute read link gets 400 or 403 from Storage. The image falls back to initials or a placeholder, re-reads its card or branch once, and shows the new link. It never loops. Task 2.
3. **A file that lies about itself.** A `.jpg` that is a PDF, a `.png` that is an `.exe`, an empty file, and a 60 MiB file are each refused with the right message before any reserve call. Task 3.
4. **The session ends mid-upload.** After sign-out, idle or revoke, prepared tokens are gone, an in-flight upload sends no save, and the next account cannot use the old tokens. Task 3.
5. **Pasted locations.** The phone parser's cases keep passing after the move: a place URL with both `!3d…!4d…` and `@…` takes the place's coordinates, and `maps.app.goo.gl` short links, out-of-range values and a lone number are refused with the phone's hint. A Google Maps link the desktop browser gives (`/maps/place/…/@lat,lng,17z/data=…`) parses. Task 11.

---

### Task 1: Bridge methods and the two new sections

**Files:**
- Modify: `apps/desktop/src/shared/bridge.ts` (`ALLOWED_METHODS`)
- Modify: `apps/desktop/src/renderer/app/routes.ts`, `app/Shell.tsx`, `app/Sidebar.tsx` (icons)
- Create: `renderer/members/MembersPage.tsx` and `renderer/branch/BranchPage.tsx` (empty shells for now), `renderer/members/api.ts`, `renderer/branch/api.ts`
- Test: `test/main/api-bridge.test.ts`, `test/renderer/shell.test.tsx` (or the existing routes/shell test)

**Interfaces:**
- Produces:
  - `ALLOWED_METHODS` adds `'listPackages', 'createPackage', 'extendPackageExpiry', 'reassignTrainer', 'standingSeries', 'createSeries', 'changeSeries', 'stopSeries', 'createCoupleRequest', 'withdrawCoupleRequest', 'deskAnswerCoupleRequest', 'unlinkCouple', 'team', 'card', 'saveCard', 'addCertificate', 'patchCertificate', 'removeCertificate', 'setVisibility', 'saveBranchInfo', 'saveBranchLocation', 'saveBranchGallery'`. `reserveUpload` stays OFF the list, because only main's media service reserves.
  - `SECTIONS = ['desk', 'calendar', 'members', 'branch', 'inbox', 'account']`. The labels are `members.title` and `tabs.branch`. Every staff role sees both.
  - `members/api.ts` and `branch/api.ts` wrap every method above, named after the client methods, as `appointments/api.ts` does.
  - Navigation: `openMember(memberId: string)` from a context the Shell provides. It switches to `members` with that member selected. Task 4 uses it from `DetailPane`.

- [ ] **Step 1: Write the failing tests.**
  - "reserveUpload is refused through api.call".
  - "standingSeries and saveBranchGallery are allowed".
  - "every role's sidebar lists Members and Branch in that order"; "the receptionist still has the desk first".
- [ ] **Step 2: Run them** (`npx -y pnpm@12.4.1 --filter @omni/desktop test -- api-bridge shell`). They should fail.
- [ ] **Step 3: Implement.** Add the sidebar icons in the existing icon style.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): member and branch methods on the bridge, two new sections`.

### Task 2: Remote images and files through main (D265)

**Files:**
- Create: `apps/desktop/src/main/media-fetch.ts`
- Modify: `src/shared/bridge.ts` (`CHANNELS.mediaImage`, `CHANNELS.mediaFile`, `DesktopBridge.media`, `BRIDGE_KEYS` adds `'media'`), `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/index.ts` (wiring)
- Create: `renderer/ui/RemoteImage.tsx`, `renderer/ui/useRemoteFile.ts`
- Test: `test/main/media-fetch.test.ts`, `test/renderer/remoteImage.test.tsx`

**Interfaces:**
- Produces:
  - `createMediaFetch(deps: { storageOrigin: string; fetch: typeof fetch; signedIn(): boolean }): { image(url: string): Promise<BridgeResult<string>>; file(url: string): Promise<BridgeResult<{ contentType: MediaContentType; bytes: Uint8Array }>> }`. An image resolves with a `data:image/jpeg|png;base64,…` URL. Refusals are `problemResult(400, 'INVALID_REQUEST')` for a link outside Storage, `problemResult(401, 'UNAUTHENTICATED')` when signed out, `problemResult(410, 'MEDIA_EXPIRED')` for a 400, 403 or 404 from Storage, and `{ ok: false, network: true }` for a timeout or network error.
  - `window.desktop.media.image(url)` and `window.desktop.media.file(url)`.
  - `<RemoteImage media: MediaRef | null alt fallback: ReactNode onExpired?: () => void className? />`. It caches data URLs in a module `Map` keyed by `media_id`, up to 100 entries, cleared when the session ends (`sessionKey` change, as `FeedbackProvider`). On `MEDIA_EXPIRED` it calls `onExpired` once per `media_id` and URL pair.
  - `useRemoteFile(media: MediaRef | null): { status: 'loading' | 'ready' | 'failed'; bytes?: Uint8Array; contentType?: MediaContentType }`.

- [ ] **Step 1: Write the failing tests** (main).
  - Refusals: "refuses another origin", "refuses `/storage/v1/object/public/`", "refuses `http://evil` with the same path", and "refuses a userinfo URL" (`https://x@<storage host>/…`).
  - "follows no redirect".
  - Size and type: "a 10 MiB + 1 body is refused"; "a PDF passed to image() is refused, but file() takes it".
  - "a 403 is MEDIA_EXPIRED"; "a hang ends after 15 s" (fake timers); "signed out is UNAUTHENTICATED".
- [ ] **Step 2: Write the failing tests** (renderer).
  - "RemoteImage shows the data URL".
  - "on MEDIA_EXPIRED shows the fallback and calls onExpired once; a new url for the same media_id loads".
  - "the cache is emptied when the session key changes".
- [ ] **Step 3: Run them.** They should fail.
- [ ] **Step 4: Implement.** Stream the body with a running byte count, as `fetchPhoto` caps it. In dev the storage origin is `http://127.0.0.1:54321`, so allow `http:` only when the configured origin itself is `http:` on loopback.
- [ ] **Step 5: Run `npx -y pnpm@12.4.1 test:desktop`**, the smoke `BRIDGE_KEYS` test included. All should pass. Then commit: `feat(desktop): signed Storage images and files through main`.

### Task 3: Choosing, checking and uploading files through main (D262)

**Files:**
- Create: `apps/desktop/src/main/media-upload.ts`
- Modify: `src/shared/bridge.ts` (`CHANNELS.mediaChoose`, `mediaFromBytes`, `mediaUpload`, `mediaDiscard`), `src/preload/index.ts`, `src/main/ipc.ts`, `src/main/index.ts` (the dialog, `nativeImage` and the session's API client; clear on session end)
- Create: `renderer/ui/FileDrop.tsx`, `renderer/ui/useUpload.ts`
- Test: `test/main/media-upload.test.ts`, `test/renderer/fileDrop.test.tsx`

**Interfaces:**
- Consumes: the session client's `reserveUpload` (main side; not on `ALLOWED_METHODS`).
- Produces:
  - `type FileKind = 'photo' | 'certificate' | 'preview'`. `photo` serves `staff_photo`, `staff_background`, `branch_background` and `branch_gallery`. `certificate` serves `certificate_file`, and `preview` serves `certificate_preview`.
  - `type PreparedRef = { token: string; contentType: MediaContentType; byteSize: number; thumbDataUrl: string | null }`. The thumb is a 400 px JPEG; it is null for a PDF.
  - `type Chosen = { file: PreparedRef; preview: PreparedRef | null; pdf: Uint8Array | null }`. An image certificate also gets its 800 px preview token. A PDF certificate gets `preview: null` and its bytes in `pdf`, so the renderer can draw page 1 (Task 9).
  - `media.choose(kind: Exclude<FileKind, 'preview'>): Promise<BridgeResult<Chosen | null>>`. It resolves null when the dialog is cancelled. The dialog filters are JPEG/PNG for photos, plus PDF for certificates.
  - `media.fromBytes(kind: FileKind, bytes: Uint8Array): Promise<BridgeResult<Chosen>>`.
  - `media.upload(token: string, purpose: MediaPurpose, role: ActingRole): Promise<BridgeResult<{ media_id: string }>>`. It refuses a purpose that does not fit the token's kind. It reserves fresh on every call and PUTs to the checked `upload_url`. A failed PUT is `problemResult(502, 'UPLOAD_FAILED')`.
  - `media.discard(token: string)`. Tokens also expire after 30 minutes, at most 24 are kept (the oldest goes first), and all are dropped at every session end.
  - Problem codes the renderer maps to the phone's strings: `MEDIA_TOO_LARGE`, `MEDIA_INVALID` (not JPEG, PNG or PDF, or a PDF for a photo), `UPLOAD_FAILED`.
  - `<FileDrop kind label current?: ReactNode onChosen(c: Chosen) disabled? />`. It is a "Choose file" button plus a drop area. A drop reads `file.arrayBuffer()` and calls `fromBytes`. A drop of several files takes the first and says so. Keyboard users use the button.
  - `useUpload(role)` gives `{ upload(ref: PreparedRef, purpose): Promise<string /* media_id */> }` and throws a `Failure`. A screen uploads only on Save (phone semantics).

- [ ] **Step 1: Write the failing tests** (main, with fakes for the dialog, `nativeImage`, `fetch` and the client).
  - Refusals by content: "a .jpg name with PDF bytes is a certificate, but refused as photo"; "EXE bytes are MEDIA_INVALID"; "an empty file is MEDIA_INVALID".
  - Size: "60 MiB is MEDIA_TOO_LARGE without reading it all" (from the dialog: stat first).
  - Shrinking: "a photo over 5 MiB after 0.8 retries at 0.6 and then is MEDIA_TOO_LARGE".
  - Uploads: "upload PUTs the prepared bytes to upload_url with the sniffed content-type"; "an upload_url on another origin is refused and nothing is PUT"; "a token from before sign-out is unknown"; "a staff_photo upload with a certificate token is refused".
- [ ] **Step 2: Write the failing renderer tests.** "button calls choose('photo')"; "a drop of a PNG calls fromBytes with its bytes"; "a refusal shows the phone's text".
- [ ] **Step 3: Run them.** They should fail.
- [ ] **Step 4: Implement.** Electron's `dialog.showOpenDialog` runs on the main window. Image certificates become JPEG, as on the phone.
- [ ] **Step 5: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): choose, check and upload files through main`.

### Task 4: Members section: list beside the member page (D261)

**Files:**
- Modify: `renderer/members/MembersPage.tsx`
- Create: `renderer/members/MemberList.tsx`, `renderer/members/MemberPane.tsx`, `renderer/members/useMember.ts`, `renderer/members/members.css`
- Modify: `renderer/calendar/DetailPane.tsx` (member and partner names become links that call `openMember`)
- Test: `test/renderer/members/members.test.tsx`

**Interfaces:**
- Consumes: Task 1's `openMember` and `members/api.ts`; `useActingRole`; `MemberSearch`'s debounce rule (250 ms).
- Produces:
  - `useMember(branchId, memberId, role): { member: Member | null; packages: Package[] | null; failure: Failure | null; reload(): void }`. Every write dialog calls `reload` after success and after a `VERSION_CONFLICT` (phone `refetchMemberOnConflict`).
  - `MemberPane` sections, in the phone `MemberPage` order: profile (name, phone, activity, form of address), packages (`PackagesSection` read part), trainer, consultant, partner, and standing times. Each has the action buttons the phone shows for the acting role. Tasks 5–7 open their dialogs from them.

- [ ] **Step 1: Write the failing tests.**
  - "a trainer sees only their trainees until All is on" (`members` gets `assigned_trainer_id` as on the phone).
  - "search after 250 ms".
  - "picking a member shows their page beside the list"; "arrow keys move in the list, Enter opens".
  - "an inactive member is marked" (D098).
  - "a receptionist sees no Change trainer button".
  - "DetailPane's member name opens the member page".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement.** The list scrolls on its own, and the page has a sticky header with the name. Load `frontend-design`.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): members section with the member page`.

### Task 5: Packages: add a package, extend expiry

**Files:**
- Create: `renderer/members/AddPackageDialog.tsx`, `renderer/members/ExtendExpiryDialog.tsx`
- Modify: `renderer/members/MemberPane.tsx`
- Test: `test/renderer/members/packages.test.tsx`

**Interfaces:**
- Consumes: `useSubmit`, `useMember().reload`, `members/api.ts` (`createPackage`, `extendPackageExpiry`).
- Produces: the two dialogs, opened from the packages section with the phone's role rules. Add is for a receptionist, consultant or manager; a personal package is consultant or manager only; extend is manager only.

- [ ] **Step 1: Write the failing tests**, ported from the phone tests of `AddPackageSheet` and `ExtendExpirySheet` (`apps/mobile/test/members/`).
  - "a receptionist cannot choose a personal package".
  - "expiry before today is refused locally".
  - "a VERSION_CONFLICT keeps the input and reloads the member".
  - "two presses send one createPackage".
  - "the D238 summary window shows after success".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting the two sheets. Dates use a date input in the Asia/Jerusalem date via `@omni/client-core` helpers, never `Date` local time.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): add package and extend expiry`.

### Task 6: Trainer and consultant reassignment, couples

**Files:**
- Create: `renderer/members/ReassignDialog.tsx`, `renderer/members/LinkPartnerDialog.tsx`, `renderer/members/CoupleRequestRow.tsx`, `renderer/members/UnlinkDialog.tsx`
- Modify: `renderer/members/MemberPane.tsx`; reuse `appointments/ConsultantDialog.tsx` for the consultant
- Test: `test/renderer/members/assignments.test.tsx`, `test/renderer/members/couples.test.tsx`

**Interfaces:**
- Consumes: `members/api.ts` (`reassignTrainer`, `consultantAssignments`, `reassignConsultant`, `couple`, `createCoupleRequest`, `withdrawCoupleRequest`, `deskAnswerCoupleRequest`, `unlinkCouple`), `MemberSearch` (to pick the partner).
- Produces: the dialogs, with the phone's role gates. Reassign is for a consultant or manager, with the D136 confirmation and the future-sessions note. The consultant change is for a receptionist, consultant or manager. A withdraw is for a consultant or manager, and the desk answer for a receptionist or manager (`CoupleRequestRow.tsx:42-43`).

- [ ] **Step 1: Write the failing tests.**
  - Reassignment: "reassign asks for confirmation and names both trainers"; "a trainer sees no reassign".
  - Couples: "link partner refuses the member themself and an already-linked member"; "a pending request row shows Withdraw to a consultant and the desk answer to a receptionist"; "unlink needs the reason the phone asks for".
  - "each success shows the summary window and reloads".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `ReassignSheet`, `LinkPartner`, `CoupleRequestRow` and `UnlinkSheet`.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): trainer and consultant reassignment, couples`.

### Task 7: Standing weekly times

**Files:**
- Create: `renderer/members/StandingSection.tsx`, `renderer/members/SeriesDialog.tsx`
- Move: `apps/mobile/src/members/slots.ts` and `skipText.ts` to `packages/client-core/src/standing.ts` when they are framework-free. The mobile files re-export, as plan 24 did with `slots`.
- Test: `test/renderer/members/standing.test.tsx`, `test/renderer/members/standing.tz.test.tsx`, plus the moved mobile tests keep passing

**Interfaces:**
- Consumes: `members/api.ts` (`standingSeries`, `createSeries`, `changeSeries`, `stopSeries`), `useMember`, `providers` for the trainer profile id (phone `useTrainerProfile`).
- Produces: a standing-times section listing each series (weekday, time, length, next dates, skipped dates with the phone's skip text). Create, Change and Stop each open `SeriesDialog` (a modal, per the D261 ruling). Only a manager or the member's assigned trainer sees the section's actions (phone `useStandingAccess`). Everyone else reads it, or does not see it, exactly as on the phone.

- [ ] **Step 1: Write the failing tests**, ported from the phone's `SeriesForm` tests.
  - "create sends weekday 0, 07:00 and the trainer profile".
  - "change from next week keeps the past"; "stop asks for confirmation".
  - "a consultant sees no actions".
  - "a series whose dates clash shows the server's skipped dates".
  - `standing.tz.test.tsx`: Review Focus 1.
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `StandingSection` and `SeriesForm` (462 lines; keep its validation and its messages).
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 test:app`.** All should pass. Then commit: `feat(desktop): standing weekly times`.

### Task 8: Branch section: branch page, team list, staff cards

**Files:**
- Modify: `renderer/branch/BranchPage.tsx`
- Create: `renderer/branch/TeamList.tsx`, `renderer/branch/StaffCard.tsx`, `renderer/branch/Gallery.tsx`, `renderer/branch/branch.css`, `renderer/branch/useBranch.ts`
- Modify: `src/main/links.ts` and `src/main/window.ts` (open handler: the branch's map links and staff social links)
- Test: `test/renderer/branch/branch.test.tsx`, `test/main/links.test.ts`

**Interfaces:**
- Consumes: `RemoteImage` (Task 2), `branch/api.ts` (`publicBranch`, `team`, `card`, `myCard`).
- Produces:
  - A Branch section with the branch page on one side (background, name, address, phones as text, WhatsApp, map links, gallery) and the team list. Choosing a person shows their card (`CardView`: photo, background, bio, social links, certificate tiles) beside it, the D261 layout. A manager's page shows Edit buttons for the branch info, location, gallery and any card. A trainer or consultant sees Edit on their own card. Tasks 10 and 11 fill these in.
  - `useBranch()` and `useCard(staffId)` with `reload()`. A `RemoteImage` `onExpired` calls the owning `reload` (Review Focus 2).
  - `isExternalHref(url: string): string | null` in `links.ts`. It returns the parsed href for an https link the domain's social link check accepts (`@omni/booking-domain/profile`), for the API's Google, Waze and Apple map links (exact hosts `www.google.com`, `maps.google.com`, `waze.com`, `www.waze.com`, `maps.apple.com`), and for `https://www.openstreetmap.org/copyright`. Otherwise it returns null. `tel:` links are not opened; phones show as text with a Copy button.

- [ ] **Step 1: Write the failing tests.**
  - "the team list shows each person's role and photo fallback initials".
  - "choosing a person shows their card beside the list".
  - "a hidden photo shows initials" (`photo_hidden`).
  - "the manager sees Edit on the branch and on every card; a trainer only on their own".
  - "an expired gallery image reloads the branch once".
  - `links.test.ts`: it accepts an instagram profile, a Waze link and the OSM copyright page. It refuses `javascript:`, `http://instagram.com/x`, `https://instagram.com.evil/x` and `file:///C:/x`.
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `BranchPage`, `TeamList`, `Gallery`, `ContactActions` and `CardView`. Certificate tiles open Task 9's viewer; until Task 9 lands, they are buttons with no action.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): branch page, team and staff cards`.

### Task 9: Certificate viewer and the PDF page-1 preview (D263)

**Files:**
- Modify: `apps/desktop/package.json` (add `"pdfjs-dist": "6.4.299"`), `pnpm-lock.yaml`
- Create: `renderer/pdf/pdf.ts` (load pdf.js with its worker bundled by Vite from `pdfjs-dist/build/pdf.worker.min.mjs?url`; `isEvalSupported: false`), `renderer/pdf/PdfViewer.tsx`, `renderer/pdf/renderPreview.ts`, `renderer/branch/CertificateDialog.tsx`
- Test: `test/renderer/pdf/pdf.test.ts`, `test/renderer/branch/certificate.test.tsx`

**Interfaces:**
- Consumes: `useRemoteFile` (Task 2), `media.fromBytes('preview', …)` (Task 3).
- Produces:
  - `renderPdfPage1(bytes: Uint8Array): Promise<Uint8Array>` (JPEG, 800 px wide, quality 0.8, 20 s timeout, `pdfUnreadable` on any failure, as the phone's `usePdfPreview`).
  - `<PdfViewer bytes />` with page back and forward, "page n of m", zoom in and out, and fit-to-width. It renders to canvas and saves nothing.
  - `<CertificateDialog certificate />`. It shows an image certificate (zoomable, through `RemoteImage`) or a PDF (`PdfViewer`), and the title.

- [ ] **Step 1: Write the failing tests** with a pdf.js fake at the `pdf.ts` seam.
  - "renders page 1 at 800 px and returns JPEG bytes"; "a corrupt PDF rejects with pdfUnreadable"; "a hang rejects after 20 s".
  - "the viewer pages forward and back and shows 'page 2 of 3'".
  - "an image certificate opens zoomable"; "a PDF certificate opens the viewer".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement.** In a production build the worker loads from `app://staff/`, which the CSP's `script-src 'self'` covers. If pdf.js needs `wasm-unsafe-eval` for an image codec, do not add it: such a page draws without that image, and the task reports it. Check the real-app behaviour in Task 12's walkthrough.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop` and `npx -y pnpm@12.4.1 --filter @omni/desktop build`.** Both should pass, and the build output should contain the worker file. Then commit: `feat(desktop): certificate viewer and PDF previews`.

### Task 10: Card editor: own card and the manager's

**Files:**
- Create: `renderer/branch/CardEditorDialog.tsx`, `renderer/branch/CertificateEditor.tsx`, `renderer/branch/SocialLinksField.tsx`, `renderer/branch/VisibilityDialog.tsx`
- Modify: `renderer/branch/StaffCard.tsx` (Edit opens the editor)
- Test: `test/renderer/branch/cardEditor.test.tsx`

**Interfaces:**
- Consumes: `FileDrop` and `useUpload` (Task 3), `renderPdfPage1` (Task 9), `branch/api.ts` (`saveCard`, `addCertificate`, `patchCertificate`, `removeCertificate`, `setVisibility`), `useCard().reload`.
- Produces: the phone `CardEditor` in a wide modal: photo, background, bio (`PROFILE_LIMITS.bioMax`), social links (domain checks), certificates (add with a title up to 120 characters, at most 12; rename; remove with confirmation), and visibility (card, photo, background, certificate). Files upload only on Save. A failed upload keeps the choice, and a retry reserves fresh (phone `useCardSave`). The editor has its own title when a manager edits someone else's card.

- [ ] **Step 1: Write the failing tests.**
  - "Save uploads the new photo then sends saveCard with photo_media_id".
  - "a failed upload keeps the chosen photo and sends no saveCard".
  - "a PDF certificate uploads the file and its rendered preview, then addCertificate with both ids".
  - "removing a certificate asks first".
  - "a bad instagram link is refused with the phone's text".
  - "visibility toggles send setVisibility".
  - "a VERSION_CONFLICT reloads the card and keeps the input".
  - "a manager editing another person's card sends their staffId".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `CardEditor`, `CertificateEditor`, `SocialLinks`, `VisibilitySheet` and `useCardSave`.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`.** All should pass. Then commit: `feat(desktop): card editor`.

### Task 11: Manager edits: branch info, gallery, location with paste and map (D264)

**Files:**
- Move: `apps/mobile/src/maps/parseMapsLink.ts` to `packages/client-core/src/parseMapsLink.ts` (exported from the index; the mobile file re-exports, as plan 24 did with `slots`), and its test to `packages/client-core/test/parseMapsLink.test.ts`
- Create: `renderer/branch/BranchInfoDialog.tsx`, `renderer/branch/GalleryDialog.tsx`, `renderer/branch/LocationDialog.tsx`, `renderer/branch/MapPicker.tsx`
- Create: `apps/desktop/src/main/tiles.ts`. Modify `src/shared/bridge.ts` (`CHANNELS.mapTile`, `DesktopBridge.map`, `BRIDGE_KEYS` adds `'map'`), `src/preload/index.ts` and `src/main/ipc.ts`.
- Modify: `apps/desktop/package.json` (`"leaflet": "1.9.4"`, `"@types/leaflet"` at the 1.9 line's current pinned version), `pnpm-lock.yaml`
- Test: `packages/client-core/test/parseMapsLink.test.ts` (moved, plus the desktop browser case), `apps/desktop/test/main/tiles.test.ts`, `test/renderer/branch/branchEdits.test.tsx`

**Interfaces:**
- Consumes: `FileDrop` and `useUpload`, `branch/api.ts` (`saveBranchInfo`, `saveBranchLocation`, `saveBranchGallery`), and `useBranch().reload`.
- Produces:
  - `parseMapsLink(input: string): ParsedMapsLink` from `@omni/client-core`, unchanged from the phone (reasons `short`, `unrecognised`, `range`).
  - `googleMapsCheckHref(lat, lng)` = `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>`. `isExternalHref` (Task 8) accepts it.
  - `createTiles(deps: { fetch; userAgent: string; signedIn(): boolean }): { tile(z: number, x: number, y: number): Promise<BridgeResult<string>> }`, following the Global Constraints rules. `window.desktop.map.tile(z, x, y)`.
  - `<MapPicker lat lng onPick(lat, lng) />`. It is a Leaflet map with a `GridLayer` whose `createTile` fills an `<img>` from `map.tile`, a `divIcon` pin (no image files), click to place, arrow-key pan and +/- zoom from the keyboard, and the OSM credit. It starts at the stored pin, or at the branch address area (Sarona, 32.0717, 34.7865) when there is none.
  - `LocationDialog`, ported from `edit-location.tsx`: the paste field, the latitude and longitude fields, and the map all set the same pin. It shows the check link. Save sends `saveBranchLocation` with `expected_version`, and Remove pin sends `location: null`.
  - `BranchInfoDialog` (address, phones, background upload) and `GalleryDialog` (up to `PROFILE_LIMITS.galleryMax`, add by `FileDrop`, remove, reorder with buttons, as on the phone).

- [ ] **Step 1: Write the failing tests.**
  - `parseMapsLink.test.ts`: the moved cases, plus the Review Focus 5 desktop browser link.
  - `tiles.test.ts`: "z 20 is refused", "x 2^z is refused", "a non-integer is refused", "sends the User-Agent", "a cached tile is not fetched again", "a fifth fetch waits for one of four", "signed out is refused".
  - Renderer:
    - "pasting a link moves the pin and enables Save"; "a short link shows the hint".
    - "a map click sets the coordinates".
    - "Save sends lat, lng and expected_version"; "Remove pin sends null".
    - "gallery refuses a ninth picture"; "info Save uploads the background first".
- [ ] **Step 2: Run them.** They should fail.
- [ ] **Step 3: Implement**, porting `edit-info.tsx`, `edit-gallery.tsx` and `edit-location.tsx` (plus `useBranchSave`). Leaflet's CSS is imported into the renderer bundle. Its default marker images are not used.
- [ ] **Step 4: Run `npx -y pnpm@12.4.1 test:desktop`, `npx -y pnpm@12.4.1 --filter @omni/client-core test` and `npx -y pnpm@12.4.1 typecheck`.** All should pass. Then commit: `feat(desktop): manager branch edits with the location map`.

### Task 12: Gate, walkthrough, review and docs

**Files:**
- Modify: `docs/STATUS.md`, `docs/WORKLOG.md`, `docs/FRONTEND_PLAN.md` (the desktop section), `docs/DECISIONS.md` (implementation notes for D261–D265), `FILE_MANIFEST.json`

- [ ] **Step 1: Run the full gate** and quote each count: `test` (domain), `test:db`, `test:api`, `test:app`, `test:desktop`, the desktop Playwright smoke, `typecheck`, `test:hooks`.
- [ ] **Step 2: Walk it** in a desktop build against the local stack (`VERIFY_MODE=dev`, synthetic manager, trainer, consultant and receptionist).
  - Members: open a member from the list and from the calendar; add a package; extend expiry; reassign the trainer; change the consultant; link a partner and answer the request; create, change and stop a standing time.
  - Cards: edit the own card with a photo by button and by drag-drop, and a PDF certificate (its preview appears); view the PDF in the viewer.
  - Branch edits: the info with a background, the gallery, and the location by paste and by map click (tiles load, the credit shows).
  - Leave the app for 16 minutes and confirm the images come back.
  - Record what passed and what failed.
- [ ] **Step 3: Get the whole-branch review.** An Opus reviewer covers the Review Focus and the diff since `feat/desktop-actions`. Fix the confirmed findings and re-run the gate.
- [ ] **Step 4: Update the docs.** The WORKLOG entry lists every new Hebrew string for the user's review, the walk results and open items. Stage the docs, then run `node scripts/update-manifest.mjs` and `git add FILE_MANIFEST.json`, then commit in a separate call.
- [ ] **Step 5: Push and open the PR** against `feat/desktop-actions` (it merges after #37 once Actions minutes return on 2026-11-01).
