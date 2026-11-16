# Media hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Stored media survives a database restore, pictures that carry embedded metadata are refused, every profile and branch picture has a small version, and Android keeps downloaded pictures on the device.

**Architecture:** Everything stays on the existing `app.media_objects` registry and the private `media` bucket. Retention is a time guard in the worker's candidate listing. The metadata rule is a pure byte scanner in `packages/booking-domain` that `verifyUpload` runs over a bounded whole-object read. A small version is a second registry row linked by `media_objects.small_media_id` and carried through every state change, so no slot table changes. Clients prove their output clean before the server enforces anything.

**Tech Stack:** PostgreSQL (Supabase CLI stack), TypeScript (Hono API, Zod contract, booking domain, Electron desktop), Kotlin and Jetpack Compose (`apps/android`), Vitest, Robolectric, Playwright for Electron.

**Spec:** the user's answers of 2026-11-16 (AskUserQuestion) to the media-storage audit of the same day, recorded as D427 (retired files kept 8 days), D428 (no embedded metadata), D429 (small version, 480 px, at most 262,144 bytes) and D430 (Android disk cache, 50 MB, erased at sign-out or account change) in `docs/DECISIONS.md`. The media model itself is `docs/pilot/DATA_MODEL_AND_API.md` (media section) and migration `20261025000300`.

## Global constraints
- Branch `feat/media-hardening` off `main`, in the worktree `.claude/worktrees/media-hardening`. Merge by PR with CI `check`, through the `pre-merge-review` skill. Never push to `main`.
- Never edit an applied migration. New files are `supabase/migrations/2026111600NN00_*.sql`, numbered after the newest one on `main` at the time.
- Migrations use `CREATE OR REPLACE` for the same signature. A changed signature means `DROP FUNCTION`, then re-issue its `REVOKE`/`GRANT EXECUTE`.
- SECURITY DEFINER functions set `search_path = ''` and schema-qualify everything, including `pg_catalog.now()`.
- Errors are bare codes. A new code goes into `packages/booking-domain/src/errors.ts`, both halves of `packages/strings/src/errors.ts`, and the catalogue in `docs/pilot/DATA_MODEL_AND_API.md` §6 (110 codes becomes 111).
- Tests come first: run each new test and see it fail before writing code.
- The local Supabase stack is shared with the user's emulator testing, so no task resets it. A task with a new migration applies it with `npx supabase migration up` and gets the SQL right before applying (try it in `psql` inside `BEGIN; ... ROLLBACK;`). If an applied migration of this branch must change, stop and report: Claude's main session runs the one reset, when the user is not testing, followed by `npx -y pnpm@12.4.1 seed:local`. Verification is `bash scripts/gate.sh`. Never stop the stack.
- pnpm always runs as `npx -y pnpm@12.4.1`.
- Android: Gradle only through `apps/android/gradlew`; the gate is `bash scripts/android-gate.sh`. Never edit `apps/android/app/src/main/kotlin/dev/omni/pilot/api/model/**` or the strings lookup. Regenerate with `openapi:generate`, `openapi:kotlin` and `strings:kotlin`.
- Hebrew is written only with the Edit tool or a Python script saved with Write, never a Bash heredoc. No `// draft copy` markers. New copy needs the user's approval, recorded in the D428 row.
- Docs keep their line endings (byte-preserving Python edits). Run `node scripts/update-manifest.mjs` after `git add`. DECISIONS rows stay in numeric order; WORKLOG is append-only; STATUS gets one line per task.
- Exact values:
  - pending files are cleaned after 24 h; retired files are kept 8 days;
  - picture cap 5,242,880 bytes, preview cap 1,048,576, certificate file cap 10,485,760;
  - small version: JPEG, longest edge 480 px, at most 262,144 bytes;
  - disk cache 52,428,800 bytes;
  - signed read URLs still last 900 s.
- Synthetic data only. Storage keys come from `npx supabase status -o env` and are never printed.
- Commit messages follow the repo style (`feat(api): ...`) and end with the session's attribution lines.

## Review focus (each pinned by a named test)
1. **Malformed JPEG input.** A truncated JPEG, a segment length of 0 or 1, a length past the end, EOI before SOS, or an empty file must be refused as MEDIA_INVALID, and the scanner must never throw. Test: Task 2, `every proper prefix of a valid JPEG and PNG is malformed and never throws`.
2. **Metadata hidden behind large allowed blocks.** APP1 after three 65,533-byte APP2 ICC segments, or a `tEXt` chunk after a 4 MiB IDAT, must still be found. Tests: Task 2, `APP1 after three 65,533-byte APP2 segments is found` and `tEXt after a 4 MiB IDAT is found`.
3. **Half-uploaded pairs.** If the small version is uploaded but the main one is not, or the reverse, neither is attached, both stay pending, and both are cleaned after 24 h. Test: Task 7, `a save whose main or small object is missing is MEDIA_NOT_UPLOADED and leaves both pending`.
4. **A restore inside the 8 days.** A row retired 7 days 23 hours ago keeps its object; one retired 8 days and 1 minute ago loses it. Test: Task 1, `a retired row is kept until 8 days have passed, then removed with its object`.
5. **The disk cache outliving its owner.** Pictures must not survive a sign-out, a session the auth kit ends itself, an account change, or a download that finishes after the wipe. Tests: Task 10, `a download that finishes after clear writes nothing to disk` and `another owner wipes the cache before reading`.

---

## Task 1: Retired files are kept 8 days (D427)
**Files**
- Create `supabase/migrations/20261116000100_media_retention.sql`.
- Modify `tests/integration/db/profile-cards.test.ts` (839-893), `apps/api/test/worker-media.test.ts` (20-63) and `tests/integration/db/support/fixtures.ts` (`seedMedia`, 725-748).
- Docs: `docs/DECISIONS.md`, `docs/INFRASTRUCTURE.md` (line 50 and lines 125-127), `docs/STATUS.md`.

**Interfaces**
- `app.media_cleanup_candidates(p_limit integer)` keeps its signature, result columns, guard (`session_user <> 'app_worker_authenticator'` raises FORBIDDEN), `FOR UPDATE OF m SKIP LOCKED` and grants (`20261025000300` lines 705-723 and 757-758).
- The new WHERE clause: `(m.state = 'retired' AND m.retired_at < pg_catalog.now() - interval '8 days') OR (m.state = 'pending' AND m.created_at < pg_catalog.now() - interval '24 hours')`.
- New index: `CREATE INDEX media_objects_retired_at_idx ON app.media_objects (retired_at) WHERE state = 'retired'`.
- `seedMedia` gets a new option `retiredAgo?: string`, a Postgres interval used for `retired_at`.

**Steps**
- [ ] Failing DB test `a retired row is kept until 8 days have passed, then removed with its object`: rows retired 7 days 23 h ago and 8 days 1 min ago. Only the second is a candidate; a pending row 25 h old is still a candidate.
- [ ] Update the existing test `lists retired rows and pending rows older than 24 hours…` so its retired row is 9 days old. In `the worker changes only state and removed_at…`, the three retired rows also become 9 days old.
- [ ] Failing API test in `worker-media.test.ts`: `seedSet` adds `retiredRecent` (1 day) and `retiredOld` (9 days). `cleanMedia` removes `retiredOld` and the stale pending row; it keeps `retiredRecent` and its object (`store.has === true`).
- [ ] Write the migration: `CREATE OR REPLACE` with the same comment block, plus the new index.
- [ ] `retired_at` is always set when a row is retired. The CHECK `media_objects_state_columns` (lines 50-54) requires it, and the only writer, `retireMedia` (`apps/api/src/media/uploads.ts` 63-68), sets it. No change is needed; record this in the commit body.
- [ ] Run `npx supabase migration up && npx vitest run --project db tests/integration/db/profile-cards.test.ts && npx vitest run --project api apps/api/test/worker-media.test.ts`. All tests should pass.
- [ ] Docs:
  - Add DECISIONS rows D427-D430, sourced to the user's decisions of 2026-11-16, with Claude's rulings marked and "Built as task N of `docs/superpowers/plans/2026-11-16-media-hardening.md`".
  - In INFRASTRUCTURE, note that retired objects are kept 8 days, more than the 7-day PITR window, and that a restore leaves orphan objects (see Open points).
- [ ] Commit: `feat(db): keep replaced media 8 days so a 7-day restore never points at a deleted file (D427)`.

## Task 2: Metadata scanner (D428), effort: high
**Files**
- Create `packages/booking-domain/src/image-scan.ts`, `packages/booking-domain/test/image-scan.test.ts` and `tests/integration/db/support/image-bytes.ts` (builders shared with the API tests).
- Modify `packages/booking-domain/src/index.ts` (export the new module) and `packages/booking-domain/src/profile.ts` (re-export `scanImage`, so the desktop's `@omni/booking-domain/profile` import gets it).

**Interfaces**
```ts
export type ImageScan =
  | { ok: true; width: number | null; height: number | null }
  | { ok: false; reason: 'metadata'; found: string }   // 'APP1', 'APP2', ..., 'COM', a PNG chunk type, or 'TRAILING'
  | { ok: false; reason: 'malformed' };
// Allowlists (the user's "any embedded metadata", 2026-11-16): everything not listed is refused.
export const JPEG_ALLOWED_APP: readonly { marker: number; id: string }[];
//   0xE0 'JFIF\0', 0xE2 'ICC_PROFILE\0', 0xEE 'Adobe' (the payload must start with the id)
export const PNG_ALLOWED_CHUNKS: readonly string[];
//   IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP sBIT bKGD pHYs cICP
export function scanImage(bytes: Uint8Array, contentType: 'image/jpeg' | 'image/png'): ImageScan;
// test builders (image-bytes.ts)
export function jpegBytes(o?: { width?: number; height?: number; segments?: { marker: number; payload: Uint8Array }[]; size?: number }): Uint8Array;
export function pngBytes(o?: { width?: number; height?: number; chunks?: { type: string; data: Uint8Array }[]; size?: number }): Uint8Array;
```
The builders insert `segments` after APP0 and `chunks` after IDAT, and `size` pads the entropy data or IDAT to an exact length.

The algorithm, written out where the signature does not settle it:
- **JPEG**
  - The file must start with SOI (FF D8); then `at = 2`.
  - Each step:
    - the byte at `at` must be FF, and further FF fill bytes are skipped;
    - a marker of 00, D8 or D9 means malformed;
    - markers 01 and D0-D7 are standalone (no length);
    - otherwise the 2-byte length must be at least 2 and `at + 2 + length <= n`;
    - an APPn marker (E0-EF) passes only when it is on the allowlist and its payload starts with the listed id; any other APPn, and COM (FE), gives a metadata result named after the marker (`APP1`, `APP13`, `COM`, ...);
    - SOFn markers (C0-CF except C4, C8, CC) set the height and width;
    - SOS (DA): skip its header by its length, then walk the entropy data: `FF 00` and `FF D0`-`FF D7` are data, further FF bytes are fill, any other `FF xx` is the next marker and goes back to the step above (a progressive file has several scans with tables, and possibly APPn or COM, between them);
    - EOI (D9) after at least one SOS ends the picture: bytes after it give a metadata result with found `TRAILING`; EOI before any SOS is malformed.
  - Running out of bytes before EOI is malformed.
- **PNG**
  - The 8-byte signature must be there, and the first chunk must be IHDR with length 13; it gives the width and height.
  - Each chunk: the length is at most 0x7FFFFFFF, the type is 4 ASCII letters, and `at + 12 + length <= n`.
  - A type not on the allowlist gives a metadata result named after the chunk (`tEXt`, `eXIf`, a private chunk's own name).
  - IEND ends the picture: bytes after it give a metadata result with found `TRAILING`. Running out of bytes before IEND is malformed.
- Every index read is bounds-checked, and the scanner never throws.
- Tightened while building (Claude, 2026-11-16), same allowlist idea:
  - JPEG: the JFIF segment must be the plain 14-byte header with no thumbnail and the Adobe segment its fixed 12 bytes, else they are found as `APP0` / `APP14`; the only other segments allowed are the frame header (one per file, with a non-zero size), DHT, DAC, DQT, DRI and SOS, and any other marker (JPGn, DNL, DHP, EXP, reserved ones) is malformed.
  - PNG: IHDR appears once, IEND is empty, a zero width or height is malformed, and the fixed-size chunks may not exceed their format size (PLTE 768, tRNS 256, gAMA 4, cHRM 32, sRGB 1, sBIT 4, bKGD 6, pHYs 9, cICP 4).
  - Not looked into: the contents of tables, of the colour profile and of the pixel data.

**Steps**
- [ ] Failing tests:
  - `a JPEG with APP0 JFIF, APP2 ICC, APP14 Adobe, DQT, SOF0 640x480, DHT and SOS is ok with 640x480`
  - `APP1 Exif, APP1 XMP, APP13 and COM each give metadata with found APP1, APP1, APP13, COM`
  - `an APP2 that is not ICC_PROFILE (MPF), an APP0 JFXX thumbnail, APP3 and APP15 are each found`
  - `bytes after EOI are found as TRAILING`
  - `APP1 after three 65,533-byte APP2 segments is found`
  - `fill bytes before a marker are skipped and APP1 after them is found`
  - `a COM between the scans of a progressive JPEG is found`
  - `FF 00 and restart markers inside the entropy data are not taken for markers`
  - malformed cases, each expected to give `{ok:false, reason:'malformed'}`: no SOI, a length of 0 and of 1, a length past the end, EOI before SOS, no SOS, a non-FF byte at a marker position, 0 and 1 bytes of input
  - `a PNG with IHDR 300x200, PLTE, IDAT and IEND is ok with 300x200`
  - `eXIf, tEXt, zTXt, iTXt, tIME and a private chunk (prVt) are each found`
  - `a PNG with tRNS, gAMA, cHRM, sRGB, iCCP, sBIT, bKGD, pHYs and cICP is ok`
  - `bytes after IEND are found as TRAILING`
  - `tEXt after a 4 MiB IDAT is found`
  - PNG malformed cases: first chunk not IHDR, a length of 0x80000000, a type with a non-letter, no IEND, a cut inside the CRC
  - `every proper prefix of a valid JPEG and PNG is malformed and never throws` (loops over every prefix length; only the whole file is ok)
- [ ] Implement.
- [ ] Run `npx vitest run --project domain packages/booking-domain/test/image-scan.test.ts` (passes), then `npx -y pnpm@12.4.1 typecheck`.
- [ ] Commit: `feat(domain): scan JPEG and PNG structure for embedded metadata (D428)`.

## Task 3: Bounded whole-object read and the local scan tool, effort: high
**Files**
- Modify `apps/api/src/media/store.ts`: the interface (7-16), the Supabase store (beside `stat`, 86-116), the disabled store (168-173) and the memory store (184-218).
- Modify the tests `apps/api/test/media-store.test.ts` and `apps/api/test/media.test.ts` (`disabledObjectStore`, 336-346).
- Create `scripts/media-scan.mts`.

**Interfaces**
- `read(path: string, maxBytes: number): Promise<{ contentType: string; bytes: Uint8Array } | 'tooLarge' | null>`, added to `ObjectStore`.
- It sends a GET with no Range and reuses `stat`'s handling of 400 and 404 for a missing object.
- If Content-Length is over `maxBytes`, it cancels the body and answers `'tooLarge'`. It also counts bytes while reading and cancels with `'tooLarge'` at `maxBytes + 1`, whatever the headers say. Network failures give STORAGE_UNAVAILABLE.

**Steps**
- [ ] Failing tests:
  - Local stack: `read returns the whole object and its stored type`; `read of a missing object is null`; `read with maxBytes one under the size is tooLarge`.
  - Stubbed fetch (`vi.stubGlobal`): `a body without Content-Length is cut at maxBytes + 1`.
  - `memoryObjectStore.read honours maxBytes and fail()`; the existing "every method rejects" test also covers `read`.
  - `a second PUT to a used signed upload URL is refused`. This pins Open point 7; if it fails, stop and raise it.
- [ ] Implement.
- [ ] Write `scripts/media-scan.mts`:
  - It connects as owner to `postgresql://postgres:postgres@127.0.0.1:54322/postgres` (the same constant as `scripts/android/device-setup.mts`). It reads `SUPABASE_URL`, which must be `http://127.0.0.1:54321` or it refuses, and `STORAGE_SECRET_KEY` from the environment.
  - `--minutes N` (default 60) picks the image rows created in that window.
  - For each, it runs `read` and `scanImage` and prints `purpose media_id bytes WxH ok | metadata:<found> | malformed` plus the marker list. It exits 1 if any row is not ok.
- [ ] Run `npx vitest run --project api apps/api/test/media-store.test.ts apps/api/test/media.test.ts`. All tests should pass.
- [ ] Commit: `feat(api): bounded whole-object read and a local media scan tool`.

## Task 4: Prove that the shipped clients send clean pictures (no server change)
Expected output, from reading the code:
- **Android.** `MediaPrep.encode` (284-310) calls `Bitmap.compress(JPEG)` on a fresh `Bitmap.createBitmap(ARGB_8888)` (render, 266-270). That bitmap is sRGB and has no gain map. Skia's encoder writes ICC (APP2) only for a non-sRGB colour space, and XMP only for an Ultra HDR gain map, so the expected output is `APP0 DQT SOF0 DHT SOS`.
- **Windows.** `toJpeg` (`apps/desktop/src/main/index.ts` 61-77) calls `nativeImage.toJPEG`, Chromium's JPEG codec on a decoded bitmap. It is expected to write JFIF only.

None of this can be proved from source alone, hence these steps.

Results (Claude, 2026-11-16), markers in file order, every output scanned `ok`:
- Android, unit tests with native graphics (photo, certificate file, certificate preview, PDF preview): `E0 E2 DB DB C0 C4 C4 C4 C4 DA`. The encoder does write a colour profile (APP2 `ICC_PROFILE`), unlike the reading above; the allowlist passes it. A certificate picture always goes out as a JPEG.
- Android, the installed app on the emulator `omni_pixel` (Android 16): a gallery picture saved from a 3000x2000 source carrying EXIF with GPS, XMP and a comment reached storage as 2000x1333, 196,752 bytes, `E0 E2 DB DB C0 C4 C4 C4 C4 DA`, read back by `scripts/media-scan.mts`. One real save was made, not five: every Android purpose goes through the same encoder call and gave the same list in the unit tests.
- Windows, the real Electron binary in the e2e test (both encode paths, at 2000 and 800 px): `E0 DB DB C0 C4 C4 C4 C4 DA`. `toJpeg` is not exported, so the test repeats its calls; the rotation step (`orientBitmap`) is not exercised, the encoder call after it is. No save was made by hand from the Windows app: the e2e test runs the same encoder in the same binary.

The rule the clients must meet is Task 2's allowlist, not only the three markers named in the test titles below: each Android test also asserts that every APPn marker before the first scan is APP0 `JFIF`, APP2 `ICC_PROFILE` or APP14 `Adobe` and that nothing follows EOI; the Windows e2e test and `media-scan.mts` use `scanImage` itself.

**Files**
- Create `apps/android/app/src/test/kotlin/dev/omni/pilot/upload/JpegMarkers.kt`: a test-only walker, `fun jpegMarkersBeforeScan(bytes: ByteArray): List<Int>`.
- Create `apps/desktop/e2e/jpeg-clean.spec.ts`.
- Modify `apps/android/app/src/test/kotlin/dev/omni/pilot/upload/MediaPrepTest.kt` (`@GraphicsMode(NATIVE)`, line 32).

**Steps**
- [ ] Android tests:
  - `a photo from a JPEG with EXIF GPS, XMP and a comment has no APP1, APP13 or COM before SOS`. Extend the `jpegWithExif` helper (58-70) with `TAG_XMP` and a spliced COM segment.
  - `an image certificate file and its preview have no APP1, APP13 or COM`
  - `a PDF certificate preview has no APP1, APP13 or COM`
- [ ] Windows e2e: launch through `_electron` as `launch.spec.ts` does. `electronApp.evaluate(({ nativeImage }) => …)` builds a 3000x2000 bitmap, writes it with `toJPEG(90)`, and splices in APP1 Exif with GPS, APP1 XMP and a COM. It then runs both encode paths of `toJpeg`: `resize` then `toJPEG(80)`, and `createFromBitmap` then `toJPEG(80)`, both at 2000 and 800 px. The test asserts that `scanImage(out, 'image/jpeg').ok` is true and that `nativeImage.createFromBuffer(out)` is not empty.
- [ ] Run `bash scripts/android-gate.sh` and `npx -y pnpm@12.4.1 --filter @omni/desktop test:e2e`. Both should pass.
- [ ] Real apps against the local stack (Claude's main session, on the emulator `omni_pixel` and the Windows app; the source pictures are synthetic files that carry EXIF GPS, XMP and a comment, pushed to the emulator with adb):
  - Run `bash scripts/android-device.sh`. On the phone, save a staff photo from such a picture, a gallery picture, a branch background, an image certificate and a PDF certificate.
  - Repeat the same five saves from the Windows app (`npx -y pnpm@12.4.1 desktop:dev` against the local API with `STORAGE_MODE=supabase`).
  - Then run `STORAGE_SECRET_KEY="$(npx supabase status -o env | grep '^SECRET_KEY=' | cut -d= -f2- | tr -d '"')" SUPABASE_URL=http://127.0.0.1:54321 npx tsx scripts/media-scan.mts --minutes 60`. Every row should print `ok`.
  - Record the marker lists per client in WORKLOG.
- [ ] **Gate.** If any row is not `ok`, fix that client's encoder first (strip the segments after encoding) and repeat. Task 5 does not start until both clients pass.
- [ ] Commit: `test(android,desktop): prove prepared pictures carry no metadata segments (D428)`.

## Task 5: The server refuses metadata (D428), effort: high
**Files**
- Modify `apps/api/src/media/uploads.ts` (`verifyUpload`, 24-35), `packages/booking-domain/src/errors.ts` (after line 15) and `packages/strings/src/errors.ts` (both halves).
- Modify the tests `apps/api/test/media.test.ts` (75, 165-218), `apps/api/test/cards.test.ts` (80-85) and `apps/api/test/branch-info.test.ts` (86): replace the 8-byte PNG heads with `pngBytes` and `jpegBytes`.
- Regenerate the Android strings.
- Docs: `docs/pilot/DATA_MODEL_AND_API.md` (676, 680, 682-692, 698, 718).

**Interfaces**
- New error code `MEDIA_HAS_METADATA: 400`.
- `verifyUpload(store, row)` keeps its signature:
  - A row declared `application/pdf` keeps today's `stat` path.
  - An image row calls `store.read(path, Math.min(MEDIA_RULES[purpose].maxBytes, declared_byte_size))`:
    - `null` is MEDIA_NOT_UPLOADED;
    - `'tooLarge'` is MEDIA_INVALID;
    - otherwise the existing size, sniff and content-type checks run on `bytes`, then `scanImage`: `malformed` is MEDIA_INVALID and `metadata` is MEDIA_HAS_METADATA.
- The pending row is never touched, so the 24-hour cleanup removes it.
- Copy, approved by the user on 2026-11-16 (AskUserQuestion: "Shorter, with what to do"), with one word changed by Claude to the impersonal form the user's wording rule of 2026-11-03 asks for:
  - HE: `התמונה לא התקבלה כי היא כוללת מידע נסתר. ניתן לבחור תמונה אחרת.`
  - EN: `The picture was not accepted because it carries hidden information. You can choose another picture.`

**Steps**
- [ ] Failing tests:
  - `a JPEG with an APP1 Exif segment is MEDIA_HAS_METADATA and the row stays pending`
  - `a PNG with tEXt after IDAT is MEDIA_HAS_METADATA`
  - `a truncated JPEG is MEDIA_INVALID`
  - `a JPEG with JFIF, ICC APP2 and Adobe APP14 is accepted`
  - `a PDF certificate is never read whole` (spy on `read`)
  - `a 10,485,760-byte clean certificate JPEG is accepted and one with COM is refused`
  - `an object larger than declared stops reading at the declared size and is MEDIA_INVALID`
  - In cards: `saving a photo whose object carries EXIF answers 400 MEDIA_HAS_METADATA, leaves the card unchanged and the upload pending`
- [ ] Implement, then run `npx -y pnpm@12.4.1 strings:kotlin`.
- [ ] Run `bash scripts/gate.sh` and `bash scripts/android-gate.sh`. All should pass.
- [ ] Commit: `feat(api): refuse uploaded pictures that carry embedded metadata (D428)`.

## Task 6: Small-version rows in the database (D429), effort: high
**Files**
- Create `supabase/migrations/20261116000200_media_small_versions.sql`.
- Modify `tests/integration/db/profile-cards.test.ts` and `tests/integration/db/support/fixtures.ts` (`MediaPurposeName` 713, and `seedMedia` gets a `small?: { state?: … }` option that returns `smallId`).

**Interfaces**
- The purpose CHECK is dropped and re-added with `staff_photo_small`, `staff_background_small`, `branch_background_small` and `branch_gallery_small`.
- New column `small_media_id uuid`.
- New column `small_purpose text GENERATED ALWAYS AS (purpose || '_small') STORED`.
- New FK `media_objects_small_fk (organization_id, branch_id, small_media_id, small_purpose)` to `media_objects_org_branch_id_purpose_key`. Because the purpose list is closed, certificate rows and small rows can never have a small row of their own.
- `CHECK (small_media_id <> id)`, and `UNIQUE INDEX media_objects_small_key ON (small_media_id) WHERE small_media_id IS NOT NULL`.
- `CREATE OR REPLACE app.guard_media_update()` (body from lines 347-376) adds `small_media_id` to app_api's never-changes list.
- `DROP` and re-create `app.public_branch_info(uuid)`, starting from `20261025000400`. It adds `background_small_object_path text` as the last column, and each gallery JSON object gains `small_object_path`. Both are null unless the small row is attached. Re-issue `REVOKE ALL … FROM PUBLIC; GRANT EXECUTE … TO app_api`.

**Steps**
- [ ] Failing DB tests:
  - `a main row may point at a pending small row of its purpose and branch`
  - `a small of another purpose, of another branch, for a certificate, or the row itself is refused` (23503 or 23514)
  - `two main rows cannot share a small` (23505)
  - `app_api cannot change small_media_id` (FORBIDDEN)
  - `a small row cannot sit in a card slot or in the gallery` (23503 or MEDIA_INVALID)
  - `public_branch_info returns small paths, null when none or not attached`
  - `a retired main and its retired small both become cleanup candidates after 8 days`
- [ ] Write the migration.
- [ ] Run `npx supabase migration up && npx vitest run --project db` (passes), then `bash scripts/gate.sh`. The API still passes, because `select *` picks up the new columns harmlessly.
- [ ] Commit: `feat(db): link a small version to each picture row (D429)`.

## Task 7: The API stores and serves small versions (D429), effort: high
**Files**
- Modify `packages/api-contract/src/profiles.ts` (MediaRef 35-42, UploadBody 45-50, UploadResult 52-57), `packages/booking-domain/src/profile.ts` (MEDIA_RULES 17-24) and `apps/api/src/routes/media.ts` (22-57).
- Modify `apps/api/src/cards/save.ts` (`prepareMedia` 48-81, `lockMedia` 115-120, `attachAll` 123-134) and `apps/api/src/media/uploads.ts` (`attachMedia`, `retireMedia`).
- Modify `apps/api/src/media/sign.ts` (7-55), `apps/api/src/cards/load.ts` (`mediaRows` 103-111, `readTeam` 241-258) and `apps/api/src/branch-info/load.ts` (InfoRow 38-55, render 168-217).
- Regenerate `packages/api-contract/openapi.json` and the Kotlin models.
- Tests: `apps/api/test/media.test.ts`, `cards.test.ts`, `branch-info.test.ts`, `contract-responses.test.ts` and `packages/api-contract/test/contract.test.ts`.
- Docs: DATA_MODEL_AND_API (676, 680).

**Interfaces**
- Contract:
  - `MediaRef.small_url: z.string().nullable().optional()`. The server always sends it.
  - `UploadBody.small: z.strictObject({ content_type: z.enum(['image/jpeg']), byte_size: z.number().int().min(1) }).optional()`.
  - `UploadResult.small: z.object({ media_id, upload_url, expires_at }).optional()`.
  - Generated Kotlin names are whatever the generator emits; expected: `UploadBodySmall`, `UploadResultSmall`.
- Domain:
  - `type SmallMediaPurpose`, added to `MediaPurpose`.
  - `SMALL_MEDIA = { maxEdgePx: 480, maxBytes: 262_144 } as const`, and `MEDIA_RULES[<p>_small] = { types: ['image/jpeg'], maxBytes: 262_144 }`.
  - `smallPurposeOf(p: MediaPurpose): SmallMediaPurpose | null` returns non-null for the four picture purposes only.
  - `checkSmallUpload(purpose, contentType, byteSize)`.
- Upload route: `small` on any other purpose is MEDIA_INVALID. It inserts the small row first, then the main row with `small_media_id`, and signs both. A store failure rolls back both rows.
- `verifyUpload`: for a `_small` purpose, also MEDIA_INVALID when the scan's `max(width, height)` is over 480 or null.
- `Prepared` becomes `{ bytes: Map<string, number>; small: Map<string, string> }`: main id to small id, with small sizes in `bytes`. A main row whose small is missing, not pending, or uploaded by another account is MEDIA_INVALID; a small object never uploaded is MEDIA_NOT_UPLOADED.
- `lockMedia(tx, ids)` locks the given rows and their small rows, in id order.
- `attachAll` attaches mains and smalls in id order.
- `retireMedia(tx, ids)` also retires `small_media_id` of the given ids, in the same statement, with the same `retired_at`.
- `MediaReadRow.small_object_path?: string | null` is optional, because operation rows stored before this change lack it.
- `toMediaRefs` signs both paths in one call. `small_url` is null when the small path is missing or has no link; `complete` counts main rows only.

**Steps**
- [ ] Failing tests:
  - `an upload with small gives two pending rows linked by small_media_id and a small upload_url`
  - `small on certificate_file, a PNG small, and a small of 262,145 bytes are refused` (MEDIA_INVALID or INVALID_REQUEST)
  - `a replay with the same key returns the same two ids`
  - `a small whose longest edge is 481 px is MEDIA_INVALID`
  - `a small with APP1 is MEDIA_HAS_METADATA`
  - `saving a photo attaches it and its small; card, team list and member reads carry small_url`
  - `replacing a photo retires it and its small at the same retired_at`
  - `a save whose main or small object is missing is MEDIA_NOT_UPLOADED and leaves both pending`
  - `a hidden photo gives a member neither url nor small_url`
  - `an upload without small still saves and reads small_url null`
  - `gallery add and remove carry smalls; the public page gives gallery small_url`
  - `renderCard of a stored row without small_object_path gives small_url null`
- [ ] Implement, then run `openapi:generate` and `openapi:kotlin`.
- [ ] Run `bash scripts/gate.sh` and `bash scripts/android-gate.sh`. All should pass, with the regenerated models compiling.
- [ ] Commit: `feat(api): accept, attach, retire and sign small picture versions (D429)`.

## Task 8: Android makes, uploads and shows small versions (D429)
**Files**
- Modify `upload/Prepared.kt` (14), `upload/MediaPrep.kt` (constants 40-49, `photo` 70-86, `discard` 180-182), `upload/MediaUploader.kt` (37-57), `media/RemoteImages.kt` (44-79) and `media/RemoteImage.kt` (25-64).
- Modify the call sites `branch/TeamList.kt:118`, `branch/StaffCardScreen.kt:205`, `branch/BranchPage.kt:141`, `branch/edit/GalleryEditScreen.kt:115` and `branch/edit/PictureSlot.kt:74` (non-wide only).
- Tests: `upload/MediaPrepTest.kt`, `MediaUploaderTest.kt`, `media/RemoteImagesTest.kt` and `RemoteImageTest.kt`.

**Interfaces**
- `PreparedFile(..., val small: PreparedFile? = null)`.
- `SMALL_EDGE = 480`, `SMALL_CAP = 262_144L`, `SMALL_QUALITIES = intArrayOf(80, 60)`. The small is rendered from the finished file, as `certificateImage` does at 103-109. If the small fails, the photo fails too.
- `MediaUploader.upload` sends `UploadBody(small = …)`. It checks both URLs with `isUploadUrl` before any PUT, then PUTs the small and then the main file, and returns the main `media_id`.
- `enum class ImageVariant { Small, Full }`. `RemoteImages.load(mediaId, variant, url, targetPx)` keys its memory cache by `"$mediaId/$variant"`.
- `RemoteImage(..., smallUrl: String? = null)` uses the small version when `smallUrl != null && targetPx <= SMALL_TARGET_MAX_PX`, where `SMALL_TARGET_MAX_PX = 360`.

**Steps**
- [ ] Failing tests:
  - `a photo has a small JPEG of at most 480 px and 262,144 bytes with no APP1, APP13 or COM`
  - `a photo with a small reserves once and PUTs the small, then the photo`
  - `a refused small URL makes no PUT at all`
  - `a failed small PUT is UploadFailed and the photo is not sent`
  - `small and full of one media id are cached apart`
  - `a 132 px avatar loads small_url, an 800 px background loads url, no small_url falls back to url`
- [ ] Implement, then run `bash scripts/android-gate.sh` (passes).
- [ ] On the emulator (Task 4 setup), save a photo, then run `media-scan.mts`: both rows should be `ok`, and the small 480 px or less.
- [ ] Commit: `feat(android): make, upload and show small picture versions (D429)`.

## Task 9: Windows makes, uploads and shows small versions (D429)
**Files**
- Modify `apps/desktop/src/main/media-upload.ts` (`Held` 68, photo branch 132-137, `upload` 188-233), `src/renderer/ui/RemoteImage.tsx` and `src/renderer/ui/imageCache.ts`.
- Modify the call sites `TeamList.tsx:44`, `StaffCard.tsx:145`, `Gallery.tsx:23`, `GalleryDialog.tsx:148`, `CardEditorDialog.tsx:182` and `BranchInfoDialog.tsx:184`.
- Modify `e2e/jpeg-clean.spec.ts` and the tests `test/main/media-upload.test.ts` and `test/renderer/...RemoteImage`.

**Interfaces**
- `Held.small: Uint8Array | null`. For a photo, the small is `shrink(sized.jpeg, 480, [0.8, 0.6], SMALL_MEDIA.maxBytes)`.
- `upload` reserves with `small`, checks both URLs with `allowedStorageLink` before any PUT, then PUTs the small and then the photo. Its result to the renderer stays `{ media_id }`.
- `RemoteImage` gets a new prop `variant?: 'small' | 'full'` (default `'full'`). The cache key is `${media_id}:${variant}`, and the source is `small_url ?? url`.

**Steps**
- [ ] Failing tests:
  - `a photo carries a 480 px small within 262,144 bytes`
  - `upload reserves with small and PUTs the small, then the photo`
  - `a small upload_url on another origin is refused and nothing is PUT`
  - `a certificate reserves without small`
  - `variant small loads small_url, caches under media_id:small and falls back to url`
  - e2e: the 480 px path scans ok
- [ ] Run `npx -y pnpm@12.4.1 --filter @omni/desktop test` and `test:e2e`. Both should pass.
- [ ] Real-app save, then `media-scan.mts`: both rows `ok`.
- [ ] Commit: `feat(desktop): make, upload and show small picture versions (D429)`.

## Task 10: Android keeps downloaded pictures on disk (D430), effort: high
**Files**
- Create `media/DiskImageCache.kt`, `media/ImageCacheBinding.kt` and the tests `media/DiskImageCacheTest.kt` and `ImageCacheBindingTest.kt`.
- Modify `media/RemoteImages.kt` (its KDoc, 39-43, says nothing goes to disk) and `AppGraph.kt` (62-63, 106-107).
- Docs: the D430 row, and `docs/STATUS.md`. Append the WORKLOG handoff for the whole plan.

**Interfaces**
- `class DiskImageCache(dir: File, maxBytes: Long = 52_428_800L, io: CoroutineDispatcher = Dispatchers.IO)`, with:
  - `suspend fun get(owner: String, mediaId: String, v: ImageVariant): ByteArray?`
  - `suspend fun put(owner: String, mediaId: String, v: ImageVariant, bytes: ByteArray, isCurrent: () -> Boolean)`
  - `suspend fun wipe()`
- The cache lives in `cacheDir/images/`:
  - File names are `<uuid>.s` or `<uuid>.f`. An id that is not a lowercase UUID is never written.
  - An `owner` file holds the SHA-256 hex of the auth user id; a different owner wipes everything first.
  - Writes go to a temp file and are renamed into place.
  - It is least-recently-used by read time, under one `Mutex`. `put` checks `isCurrent()` inside the mutex.
- `RemoteImages(http, disk: DiskImageCache? = null, owner: () -> String? = { null }, …)` reads memory, then disk, then the network. With no owner, it never touches the disk. `clear()` bumps the generation, empties memory and wipes the disk.
- `fun clearPicturesOnSessionEnd(sessionEnded: Flow<Boolean>, images: RemoteImages, scope: CoroutineScope)`. AppGraph wires it in, because a session the auth kit ends never runs the `addOnSignedOut` hooks (`AuthRepository.kt` 52-74 against 124-145).
- The owner comes from `(authRepository.session.value as? SessionStatus.Authenticated)?.userId`.

**Steps**
- [ ] Failing tests:
  - `a picture read once is served from disk by a new instance with no request`
  - `small and full are separate files`
  - `past the cap the least recently read go first`
  - `clear erases every file, the owner file included`
  - `another owner wipes the cache before reading`
  - `with no signed-in owner nothing is read from or written to disk`
  - `a download that finishes after clear writes nothing to disk`
  - `a media id that is not a UUID is never written`
  - `a corrupt file gives a fresh download and is replaced`
  - `a session the kit ends clears the pictures`
- [ ] Implement, then run `bash scripts/android-gate.sh` (passes).
- [ ] Device check:
  1. Open the team list.
  2. Kill the app, turn on airplane mode, open the list again: the avatars show.
  3. Sign out and check that `run-as <pkg> ls cache/images` is empty.
- [ ] Commit: `feat(android): keep downloaded pictures in a 50 MB private disk cache (D430)`.

## Task 11: Windows keeps downloaded pictures on the PC (D432), effort: high
Added on 2026-11-16 after the user's question and choice (D432). It follows Task 9.

**Files**
- Create `apps/desktop/src/main/image-cache.ts` and the test `test/main/image-cache.test.ts`.
- Modify `src/main/media-fetch.ts` (`image`), `src/main/ipc.ts`, `src/preload/index.ts`, `src/shared/bridge.ts`, `src/main/index.ts` (wiring), `src/renderer/ui/RemoteImage.tsx` and its call sites, and their tests.

**Interfaces**
- `createDiskImageCache(dir: string, crypto: RememberedCrypto, options?: { maxBytes?: number; now?: () => number }): DiskImageCache`, default `maxBytes` 52,428,800, with:
  - `get(org: string, objectId: string): Promise<Uint8Array | null>`
  - `put(org: string, objectId: string, bytes: Uint8Array): Promise<void>`
  - `drop(objectId: string): Promise<void>`
  - `wipe(): Promise<void>`
- The cache lives in `<userData>/images/`:
  - `key.bin` holds a random 32-byte key, wrapped by `crypto` (safeStorage in production). A key that cannot be read wipes the folder and makes a new one.
  - `owner` holds the organization id. `get` and `put` for another organization wipe everything first.
  - A picture is one file named `<uuid>`: 12-byte nonce, AES-256-GCM ciphertext, 16-byte tag, with the file name as additional data. A file that does not decrypt is deleted and reads as missing.
  - An id or organization that is not a lowercase UUID is never read or written.
  - Writes go to a temp file and are renamed into place. All calls run one after another on one queue.
  - Least recently read goes first once the stored bytes pass the cap; a read updates the file's time.
- `storedObject(trusted: string | null, url: string): { org: string; objectId: string } | null` in `media-fetch.ts` reads the organization and object id from the signed link's path (`<org>/<branch>/<purpose>/<id>`), only for a link `allowedStorageLink` accepts.
- `MediaFetch.image(url, keep?: boolean)`: with `keep === true` and a readable object, disk first (no request), else download, check as today, then `put`. With `keep` false or missing, download as today and `drop` any stored copy of that object.
- Bridge: `media.image(url: string, keep?: boolean)`. The renderer never passes an id to the cache.
- `RemoteImage` gets `keep?: boolean` (default `false`). Call sites pass `keep` for staff photos, card backgrounds, certificate previews, the branch background and gallery pictures, and pass `false` when the card is hidden or the picture's own hidden mark is set (`hidden`, `photo_hidden`, `background_hidden`).
- `index.ts` wipes the cache at start and after a remembered person is removed when `remembered.list()` is empty.
- The renderer's in-memory cache and its clearing at session end stay as they are.

**Steps**
- [ ] Failing tests:
  - `a kept picture is served from disk by a new instance with no request`
  - `the stored file is not the picture's bytes and does not decrypt under another name`
  - `a link from another organization wipes the cache before reading`
  - `past the cap the least recently read go first`
  - `a file that fails to decrypt is deleted and downloaded again`
  - `an unreadable key wipes the folder and starts a new one`
  - `an object id that is not a UUID is never written`
  - `keep false downloads, stores nothing and deletes a stored copy`
  - `a put that was waiting when the cache is wiped for another organization writes nothing under the old one`
  - `with no one remembered the cache is wiped at start`
  - `a hidden photo and a picture on a hidden card are loaded with keep false`
  - `a link outside the storage origin never reaches the cache`
- [ ] Implement, then run `npx -y pnpm@12.4.1 --filter @omni/desktop test`, `test:e2e` and `typecheck`.
- [ ] Commit: `feat(desktop): keep downloaded pictures in a 50 MB encrypted disk cache (D432)`.

## Rulings on the open points (Claude, 2026-11-16; folded into the tasks above)
- Point 1: every image upload is scanned, certificates included, capped at its purpose maximum.
- Points 2 and 3: the user chose "any embedded metadata", so Task 2 builds an allowlist, not a refuse list: APP0 `JFIF\0`, APP2 `ICC_PROFILE\0` and APP14 `Adobe` pass; every other APPn and COM is refused; the walk goes through the entropy data to EOI and bytes after EOI are refused. PNG follows the same idea: an allowlist of the chunks needed to draw the picture, and bytes after IEND are refused. Task 2 is written this way.
- Point 4: a save with a missing main or small object is refused.
- Point 5: the small version serves avatars, the team list, gallery tiles and edit thumbnails only; headers and full-screen views use the full picture.
- Point 6: the owner marker plus the `sessionEnded` wiring, as in Task 10.
- Point 11: the code `MEDIA_HAS_METADATA` and the copy in Task 5 are approved.
- Points 7 to 10 stand as written.

## Open points
1. **Certificate pictures.** The brief lists 5 MiB pictures and 1 MiB previews only, but `certificate_file` also takes JPEG/PNG up to 10,485,760 bytes (`profile.ts` 22). Recommendation: scan every image upload, capped at its purpose maximum (Task 5 does this).
2. **JPEG refuse list.** The ruling refuses only APP1, APP13 and COM. APP3-APP12, APP15, an APP2 that is not ICC (MPF, which can embed a second image) and APP0 JFXX thumbnails would all pass. Recommendation: switch to an allowlist by identifier: APP0 `JFIF\0`, APP2 `ICC_PROFILE\0`, APP14 `Adobe`, and refuse every other APPn and COM. Both clients are expected to emit APP0 only (Task 4 confirms). Decided: the user's answer "Any embedded metadata" (2026-11-16) makes it the allowlist, and Task 2 builds it.
3. **Stopping at the first SOS.** A progressive JPEG may legally carry APPn or COM between scans, and bytes can follow EOI. Recommendation: walk the entropy data (skip FF00 and RSTn) through to EOI and refuse trailing bytes. This is cheap at 10 MiB or less. Decided by the same answer; Task 2 walks to EOI.
4. **Main uploaded, small missing.** The plan refuses the save (MEDIA_NOT_UPLOADED), so the client retries the missing PUT. The alternative is to attach the main row and drop the small. Recommendation: refuse, so no main row ever points at a small that is not there.
5. **Backgrounds stay full size.** The card hero and branch background render at about 800 px (`targetPx = 800`), where a 480 px small would look soft. Recommendation: use the small only for avatars, the team list, gallery tiles and edit thumbnails (target 360 px or less); full-width headers and anything opened full screen use the full picture.
6. **Sessions the kit ends.** D430 says "erased at sign-out", but a session the auth kit ends itself (refused refresh, revoked, 90 days unused) does not run the sign-out hooks. The same gap already exists for the memory cache and the acting role. Recommendation: the owner marker plus `sessionEnded` wiring (Task 10). Whether the other hooks should also run on a kit-ended session is a separate question.
7. **Swap after verification.** `verifyUpload` reads the object before the attach transaction. If Storage accepted a second PUT to the same signed URL, verified bytes could be replaced. Task 3 pins that the second PUT is refused on the local stack. If it is accepted, sign uploads with `upsert` explicitly off before Task 5.
8. **Orphans after a restore.** D427 covers rows that come back after a restore, but objects uploaded after the restore point stay in the bucket with no row, and `storage.objects` metadata rolls back with the database. Recommendation: a restore-runbook step that lists the bucket against `app.media_objects`, in INFRASTRUCTURE V-BACKUP. Out of scope here.
9. **Load in the prepare transaction.** `prepare` runs inside its own `withActor` transaction (`ops/idempotency.ts` 241), so a gallery save now holds a connection while it reads up to 8 x 5 MiB plus smalls, all in memory. Accepted as bounded; revisit if staging shows timeouts.
10. **D430 replaces an earlier rule.** It replaces plan 37 ruling 1 ("nothing is written to disk", `RemoteImages.kt` 39-43) on Android. The D430 row must say so, and that Windows keeps memory-only.
11. **Copy and error code.** `MEDIA_HAS_METADATA` and its Hebrew and English text need the user's approval before merge.

## Before the pull request
- [ ] Claude's main session, when the user is not testing on the emulator: `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh && npx -y pnpm@12.4.1 seed:local`, then `bash scripts/android-gate.sh`. The reset proves the migrations apply from nothing, as CI does; the seed puts the emulator's data and branch pictures back.
- [ ] WORKLOG handoff, STATUS lines, `node scripts/update-manifest.mjs`, then the PR through the `pre-merge-review` skill.
