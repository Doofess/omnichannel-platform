# Profile cards and branch information page: media storage, staff cards, branch page and team list — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:**
- Trainers and consultants keep a profile card (photo, background, bio, certificates with preview tiles, social links, opt-in phone and WhatsApp link) that signed-in members and staff of the branch can open (D207).
- Managers maintain a branch information page (background, gallery, address with verified map location and Google Maps/Waze/Apple Maps links, reception, customer service and WhatsApp numbers, this week's and next week's effective hours) that anyone can read before sign-in, plus a team list after sign-in (D208).
- API, database and storage only. Phone and Windows screens come with the other client screens (D228).

**Architecture:**
- **Storage.** One private Supabase Storage bucket `media`. Clients never read or list it directly: the API hands out a signed upload URL, then checks the uploaded object (size, declared type, magic bytes) when it is attached, and returns signed read URLs that expire after 15 minutes (D230). Each file is an `app.media_objects` row with a purpose and a state (`pending` → `attached` → `retired` → `removed`). A new worker step removes retired and abandoned objects.
- **Storage access** goes through an `ObjectStore` interface in `apps/api/src/media/store.ts`. `STORAGE_MODE=supabase` calls the Storage REST API with a server-only secret key. `memory` is for tests, the same way `VERIFY_MODE=fake` works for codes. No Supabase JS client is added.
- **Cards** are per staff member per branch (`app.staff_cards`), so a person who is both trainer and consultant has one card. Certificates are rows in `app.staff_certificates`. **Branch information** is one `app.branch_profiles` row per branch; the WhatsApp number stays in `app.branches.whatsapp_phone_e164`.
- **Public reads** run in a new `withPublic` transaction (role `app_api`, no actor settings) and call only SECURITY DEFINER functions that return public branch fields. RLS stays closed for an empty context. Pure rules (media limits, link validation, map and WhatsApp URLs, file sniffing) live in `packages/booking-domain/src/profile.ts`.

**Tech Stack:** PostgreSQL 17 (Supabase CLI local stack, Storage enabled), Supabase Storage REST API, Hono API (TypeScript), Drizzle `sql`, Zod, Temporal, Vitest.

**Spec:**
- `docs/DECISIONS.md`:
  - D207: trainer and consultant profile cards.
  - D208: branch information page.
  - D228–D231, recorded with this plan:
    - D228: plan 16 covers D207 and D208, API and storage only.
    - D229: certificates are JPEG, PNG or PDF, and the uploading device makes the preview image.
    - D230: all files in private storage, served through short-lived links, the public branch page included.
    - D231: the Claude proposals in D207/D208 are accepted (link platforms, eight gallery photos, no branch picker, audited contact and location edits).
- Rules carried over: D143 (colours; for the later screens), D146 (no public web pages), D150/D151 (branch hours), D202 (staff verified phone), D098 (inactive members keep reading).
- `docs/BRANCH_INFORMATION.md`: "Requested experience" and "Map and link plan" (verified pin, three explicit buttons, nothing sent automatically).
- Existing contracts these sit beside: `docs/pilot/DATA_MODEL_AND_API.md` §5.1 (wire rules) and §5.6 (provider and staff routes).

## Global Constraints

- **Migration:** one new file, `supabase/migrations/20261025000300_media_cards_branch_info.sql`, plus any later fix files. `.claude/rules/migrations.md` applies: SECURITY DEFINER with `search_path = ''`, REVOKE/GRANT on every new function, bare error codes. Find a policy's latest definition before redefining it: `grep -n "<name>" supabase/migrations/*.sql | tail -1`.
- **Media rules** (`MEDIA_RULES` in `profile.ts`; the bucket repeats the overall cap and types):

  | purpose | types | max bytes |
  |---|---|---|
  | `staff_photo`, `staff_background`, `branch_background`, `branch_gallery` | `image/jpeg`, `image/png` | 5 242 880 (5 MiB) |
  | `certificate_file` | `image/jpeg`, `image/png`, `application/pdf` | 10 485 760 (10 MiB) |
  | `certificate_preview` | `image/jpeg`, `image/png` | 1 048 576 (1 MiB) |

  Magic bytes: JPEG `FF D8 FF`, PNG `89 50 4E 47 0D 0A 1A 0A`, PDF `25 50 44 46 2D` (`%PDF-`).
- **Limits:** bio at most 1000 characters after trim; certificate title 1–120; at most 12 live certificates per card; at most 8 gallery photos; one link per platform. Signed read URLs live 900 s; signed upload URLs are Supabase's fixed 2 hours. A pending upload not attached within 24 hours is removed.
- **Link platforms (D231):** `instagram`, `facebook`, `tiktok`, `youtube`, `linkedin`, `x`, `threads`, `website`. Every URL must be `https:`. Allowed hosts, with or without `www.` or `m.`: instagram `instagram.com`; facebook `facebook.com`, `fb.com`; tiktok `tiktok.com`; youtube `youtube.com`, `youtu.be`; linkedin `linkedin.com`; x `x.com`, `twitter.com`; threads `threads.net`, `threads.com`. `website` is any `https:` host that is not an IP literal or `localhost`. Store the URL normalized by `new URL(...).href`, at most 300 characters.
- **New error codes**, added in `packages/booking-domain/src/errors.ts` (with status) and `packages/strings/src/errors.ts` (he and en; Hebrew per D204, `g(...)` where the form of address is known):
  - `MEDIA_INVALID` 400: wrong purpose, type or size; magic bytes or stored type do not match the declared type; not the actor's own pending upload.
  - `LINK_INVALID` 400: a social link fails its platform rule, with `field_errors` naming the index.
  - `MEDIA_NOT_UPLOADED` 409: attach called before the object exists.
  - `CERTIFICATE_LIMIT` 409: a 13th live certificate.
  - `STORAGE_UNAVAILABLE` 503: the store failed or timed out.
- **Who may do what:**
  - Read a card or the team list: any signed-in actor of the branch, members included (inactive ones too, D098), staff in any acting role.
  - Edit a card: its owner (`actor_staff_id() = staff_id`, any staff acting role) or a manager of the branch. A manager editing someone else's card sends `reason` (1–500 after trim) and is audited; owner edits are not audited.
  - Hide or unhide a card, its photo, its background or a certificate: managers only, with reason, audited.
  - Branch information writes: managers only, audited with before/after, and these are the only branch information writes.
- **Data and tooling.** Synthetic data only; pnpm as `npx -y pnpm@12.4.1 …`; wrap test commands in `timeout`. No live message is sent anywhere.
- **Gate after every task:** `npx supabase db reset >/dev/null 2>&1 && bash scripts/gate.sh` exits 0 (`set -o pipefail` when piping it).

## Rulings in this plan (Claude, not user-confirmed; listed in the PR)

1. **Who has a card.** A staff member with a live `trainer` or `consultant` grant in the branch. Reading the card of anyone else is `NOT_FOUND`. A card row is created on its first save; until then reads return an empty card with `version: 0`.
2. **Full name** is `staff_members.display_name`, changed through staff administration, not on the card.
3. **Phone.** The card's phone is the owner's account `verified_phone_e164`. Only the owner can switch `phone_visible` on; the owner or a manager can switch it off. When it is off, or the account has no verified phone, the card has `phone: null`. The WhatsApp link is `https://wa.me/<digits>` with no prefilled text. This is separate from the trainer contact preferences of D104, which stay unchanged.
4. **Hiding.** A hidden card is `NOT_FOUND` for everyone except its owner and managers, and is left out of the team list. A hidden photo, background or certificate is left out for others. The owner and managers see hidden items with `hidden: true`. Only a manager unhides. A new photo uploaded by the owner replaces the hidden one and shows; the manager can hide it again. Hiding sends no notice.
5. **Certificates.** Every certificate has a preview image, also for image files, so tiles never load a 10 MiB file. Deleting one sets `removed_at` and retires both media rows.
6. **Branch listing.** `GET /public/branches` lists branches whose `status` is active and that have a `branch_profiles` row. The pilot has one, so the app opens it directly; a picker waits for more branches.
7. **Map location.** A manager saving coordinates verifies them: `location_verified_by_staff_id` and `location_verified_at` are set in the same write. The page returns `location` and `map_links` only when coordinates are set; otherwise it returns the address alone. Links: Google `https://www.google.com/maps/search/?api=1&query=<lat>,<lng>` plus `&query_place_id=<id>` when a place id is stored; Waze `https://waze.com/ul?ll=<lat>,<lng>&navigate=yes`; Apple `https://maps.apple.com/?ll=<lat>,<lng>&q=<encoded branch name>`. Device testing of these links belongs to the screens plan.
8. **Hours on the page.** Fourteen days from the Sunday of the current Asia/Jerusalem week: `{local_date, weekday, closed, windows:[{local_start,local_end}], special}`. A special date shows its effective windows and `special: true`, never the manager's internal reason text.
9. **Public response caching.** `Cache-Control: public, max-age=60` on both public routes; the signed URLs inside outlive it.
10. **Upload ownership.** Only the account that created a pending upload can attach it. A media row attaches once, to one slot of the purpose it was created for; replacing or removing a slot retires the old media row in the same transaction.
11. **No image processing on the server.** Devices resize and re-encode photos (which drops EXIF location) and render PDF previews (D229); the server checks only size, type and magic bytes.

## Review Focus

1. **A member or a signed-out caller reaching files directly.** A Supabase user token (member or staff) or the anon key cannot list or download objects in `media` through the Storage API. Media of a hidden card or certificate gets no signed URL in any response. Tests in Tasks 2 and 4.
2. **Attaching an upload that is not what it claims.** A `.exe` uploaded as `image/png`, a 6 MiB photo declared as 1 MiB, a PDF uploaded as a `staff_photo`, and another account's pending upload all fail with `MEDIA_INVALID`, and the slot is unchanged. Tests in Tasks 3 and 4.
3. **Unauthenticated branch read leaking more than the page.** `GET /public/branches/:id` for an existing branch with no profile, for a random uuid and for a non-uuid all return `NOT_FOUND`/`INVALID_REQUEST` with no other branch data. The response never holds staff names, special-date reasons or member data. Tests in Task 5.
4. **Two managers editing the gallery at once.** Both send the same `expected_version`; one wins, the other gets `VERSION_CONFLICT`, and no photo is both retired and still in the gallery. Test in Task 5.
5. **A staff member losing the role.** After their trainer/consultant grant is revoked, their card is `NOT_FOUND` to members and they leave the team list, while the card data is kept. Test in Task 4.

---

### Task 1: Profile rules, contract and error strings

**Files:**
- Create: `packages/booking-domain/src/profile.ts`, `packages/api-contract/src/profiles.ts`
- Modify: `packages/booking-domain/src/errors.ts`, `packages/booking-domain/src/index.ts`, `packages/api-contract/src/index.ts`, `packages/strings/src/errors.ts`
- Test: `packages/booking-domain/test/profile.test.ts` (new), `packages/booking-domain/test/errors.test.ts`

**Interfaces:**
- Produces (`profile.ts`):
  - `MediaPurpose = 'staff_photo' | 'staff_background' | 'certificate_file' | 'certificate_preview' | 'branch_background' | 'branch_gallery'`, `MediaContentType = 'image/jpeg' | 'image/png' | 'application/pdf'`, `MEDIA_RULES: Record<MediaPurpose, { types: readonly MediaContentType[]; maxBytes: number }>` with the Global Constraints values.
  - `checkUploadRequest(purpose, contentType, byteSize): { ok: true } | { ok: false; code: 'MEDIA_INVALID' }`.
  - `sniffContentType(head: Uint8Array): MediaContentType | null`.
  - `SocialPlatform` (the eight values) and `normalizeSocialLink(platform, url): { ok: true; url: string } | { ok: false }`.
  - `mapLinks({ lat, lng, placeId, label }): { google: string; waze: string; apple: string }` and `whatsappUrl(e164: string): string`, per Rulings 3 and 7.
  - `PROFILE_LIMITS = { bioMax: 1000, certificateTitleMax: 120, certificatesMax: 12, galleryMax: 8, readUrlTtlSeconds: 900, pendingTtlHours: 24 }`.
- Produces (`api-contract/src/profiles.ts`):
  - `MediaRef = { media_id, url, expires_at, content_type, byte_size }`.
  - `UploadBody = { purpose, content_type, byte_size }` and the response `{ media_id, upload_url, expires_at }`.
  - `StaffCard = { staff_id, display_name, roles: ('trainer'|'consultant')[], bio: string|null, photo: MediaRef|null, background: MediaRef|null, certificates: Certificate[], social_links: {platform,url}[], phone: { e164, whatsapp_url } | null, version }`. Owner and manager views add `phone_visible`, `hidden`, `photo_hidden` and `background_hidden`. `Certificate = { id, title, file: MediaRef, preview: MediaRef, position, version, hidden? }`.
  - `CardBody = { bio?: string|null, phone_visible?: boolean, social_links?: {platform,url}[], photo_media_id?: uuid|null, background_media_id?: uuid|null, expected_version: int >= 0, reason?: string }`. `expected_version: 0` creates the card.
  - `CertificateBody = { title, file_media_id, preview_media_id }`, `CertificatePatchBody = { title?, position?: int 1..12, expected_version }`, `CertificateDeleteBody = { expected_version, reason? }`.
  - `VisibilityBody = { target: 'card'|'photo'|'background'|'certificate', certificate_id?: uuid, hidden: boolean, reason, expected_version }`, where `certificate_id` is required exactly when the target is `certificate`.
  - `TeamMember = { staff_id, display_name, roles, photo: MediaRef|null }`.
  - `BranchInfo = { branch_id, name_he, name_en, address_he, address_en, location: {lat,lng}|null, map_links: {google,waze,apple}|null, phones: { reception, customer_service, whatsapp } (each `{ e164, tel_url }|null`), whatsapp_url: string|null, background: MediaRef|null, gallery: MediaRef[], hours: { timezone: 'Asia/Jerusalem', days: HoursDay[] }, version }`.
  - `BranchInfoBody = { address_he, address_en, reception_phone_e164: string|null, customer_service_phone_e164: string|null, whatsapp_phone_e164: string|null, background_media_id: uuid|null, expected_version: int >= 0 }`, `BranchLocationBody = { location: { lat: -90..90, lng: -180..180, google_place_id?: string (1..300) } | null, expected_version }`, `BranchGalleryBody = { media_ids: uuid[] (0..8, distinct), expected_version }`.
  - Every body is `z.strictObject`. Phones use the shared `PHONE_E164`.
  - The five error codes in Global Constraints.

- [ ] **Step 1: Write the failing tests**

```ts
// profile.test.ts
expect(checkUploadRequest('staff_photo', 'application/pdf', 1000)).toEqual({ ok: false, code: 'MEDIA_INVALID' });
expect(checkUploadRequest('certificate_file', 'application/pdf', 10_485_760)).toEqual({ ok: true });
expect(checkUploadRequest('certificate_preview', 'image/png', 1_048_577)).toEqual({ ok: false, code: 'MEDIA_INVALID' });
expect(sniffContentType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
expect(sniffContentType(new TextEncoder().encode('%PDF-1.7'))).toBe('application/pdf');
expect(sniffContentType(new TextEncoder().encode('MZ\x90\x00'))).toBeNull();
expect(normalizeSocialLink('instagram', 'https://www.instagram.com/coach.dana')).toEqual({ ok: true, url: 'https://www.instagram.com/coach.dana' });
expect(normalizeSocialLink('instagram', 'http://instagram.com/x').ok).toBe(false);
expect(normalizeSocialLink('instagram', 'https://instagram.com.evil.io/x').ok).toBe(false);
expect(normalizeSocialLink('x', 'https://twitter.com/dana').ok).toBe(true);
expect(normalizeSocialLink('website', 'https://127.0.0.1/').ok).toBe(false);
expect(normalizeSocialLink('website', 'javascript:alert(1)').ok).toBe(false);
expect(mapLinks({ lat: 32.0719, lng: 34.7872, placeId: null, label: "Gold's Gym" }).waze).toBe('https://waze.com/ul?ll=32.0719,34.7872&navigate=yes');
expect(mapLinks({ lat: 32.0719, lng: 34.7872, placeId: 'ChIJabc', label: 'x' }).google).toBe('https://www.google.com/maps/search/?api=1&query=32.0719,34.7872&query_place_id=ChIJabc');
expect(whatsappUrl('+972501234567')).toBe('https://wa.me/972501234567');
// errors.test.ts: the existing completeness test covers he/en for the five new codes once they exist
```

- [ ] **Step 2: Run, expect FAIL.** `timeout 600 npx -y pnpm@12.4.1 --filter @omni/booking-domain test`
- [ ] **Step 3: Implement** `profile.ts`, the contract module and the error entries. Host matching compares the lowercased hostname after removing a leading `www.` or `m.`, so `instagram.com.evil.io` fails.
- [ ] **Step 4: Run the domain and strings tests, expect PASS; `npx -y pnpm@12.4.1 typecheck`.**
- [ ] **Step 5: Commit:** `feat(domain): media, link and map rules for profile cards and the branch page`

---

### Task 2: Migration for media, staff cards, certificates and branch information

**Files:**
- Create: `supabase/migrations/20261025000300_media_cards_branch_info.sql`
- Modify: `tests/integration/db/support/fixtures.ts` (`seedMedia(branch, purpose, opts)` and `seedBranchProfile(branch)` helpers)
- Test: `tests/integration/db/profile-cards.test.ts` (new); then the whole db suite

**Interfaces:**
- Produces (schema):
  - **Bucket:** `INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES ('media', 'media', false, 10485760, ARRAY['image/jpeg','image/png','application/pdf']) ON CONFLICT (id) DO NOTHING`. No `storage.objects` policies, so user tokens and the anon key get nothing.
  - **`app.media_objects`:** `id`, `organization_id`, `branch_id`, `purpose` (CHECK the six values), `content_type` (CHECK the three), `declared_byte_size int` (1..10485760), `byte_size int NULL`, `object_path text` (CHECK `= organization_id || '/' || branch_id || '/' || purpose || '/' || id`), `state` (`pending|attached|retired|removed`), `uploaded_by_account_id`, `attached_at`, `retired_at`, `removed_at`, `created_at`, `updated_at`, `version`. CHECKs: `byte_size` is set exactly when the row is no longer pending (`attached_at` set). Unique `(organization_id, branch_id, id, purpose)` for the composite FKs below. Index `(state, created_at)` for the worker.
  - **`app.staff_cards`:** `id`, `organization_id`, `branch_id`, `staff_id`, `bio text NULL` (≤1000, nonblank when set), `photo_media_id`, `background_media_id`, `social_links jsonb NOT NULL DEFAULT '[]'` (CHECK an array of at most 8), `phone_visible boolean NOT NULL DEFAULT false`, `hidden_at`/`hidden_by_staff_id`, `photo_hidden_at`/`photo_hidden_by_staff_id`, `background_hidden_at`/`background_hidden_by_staff_id` (each pair both or neither), timestamps, `version`. Unique `(organization_id, branch_id, staff_id)`. Media FKs use `(organization_id, branch_id, photo_media_id, photo_purpose)`, with a generated constant `photo_purpose = 'staff_photo'` (likewise for the background), so the purpose cannot be wrong.
  - **`app.staff_certificates`:** `id`, `organization_id`, `branch_id`, `card_id`, `title` (1..120 after trim), `file_media_id` (purpose `certificate_file`), `preview_media_id` (purpose `certificate_preview`), `position int` (1..12), `hidden_at`/`hidden_by_staff_id`, `removed_at`, timestamps, `version`. Unique live position: `(card_id, position) WHERE removed_at IS NULL`, `DEFERRABLE` via a constraint trigger or reordering in one statement. A trigger refuses a 13th live row with `CERTIFICATE_LIMIT`.
  - **`app.branch_profiles`:** `id`, `organization_id`, `branch_id` (unique), `address_he`, `address_en` (1..300), `latitude numeric(9,6)`, `longitude numeric(9,6)` (ranges, both or neither), `google_place_id text NULL`, `location_verified_by_staff_id`, `location_verified_at` (set exactly when coordinates are set), `reception_phone_e164`, `customer_service_phone_e164` (E.164 or null), `background_media_id` (purpose `branch_background`), `gallery_media_ids uuid[] NOT NULL DEFAULT '{}'` (CHECK cardinality ≤ 8, no duplicates), timestamps, `version`.
  - **Attach guard:** a trigger on the four tables requires every referenced media row to be `attached`, in the same branch, of the right purpose (for the gallery array: `branch_gallery`), and not referenced by another live slot. A violation raises `MEDIA_INVALID`.
  - **RLS** (ENABLE and FORCE; GRANT SELECT, INSERT, UPDATE to `app_api`; no DELETE):
    - `media_objects`: select in the branch for staff, plus attached rows for the member actor (`actor_member_id() IS NOT NULL`). Insert is allowed when `uploaded_by_account_id = ctx_account()`, for staff of the branch only. Update for staff of the branch. A column guard keeps `object_path`, `purpose`, `content_type` and `uploaded_by_account_id` immutable.
    - `staff_cards`, `staff_certificates`: select for staff of the branch and the member actor. Insert/update when `actor_staff_id() = staff_id` (certificates via their card) or `actor_has_role('manager', true)`. A column guard allows the `*hidden*` columns to change only for a manager, and `phone_visible` to go from false to true only for the owner (`FORBIDDEN` otherwise).
    - `branch_profiles`: select for staff and the member actor of the branch; insert/update for `actor_has_role('manager', true)`.
    - `branches`: a new update policy for `actor_has_role('manager', true)` plus a column guard that allows only `whatsapp_phone_e164` to change through `app_api`.
  - **Definer functions** (`search_path = ''`, `STABLE`, REVOKE from public, GRANT to `app_api`):
    - `app.public_branches() RETURNS TABLE(branch_id uuid, name_he text, name_en text)`: active branches with a profile row.
    - `app.public_branch_info(p_branch_id uuid) RETURNS TABLE(...)`: the branch names, profile fields, `whatsapp_phone_e164`, and the background and gallery object paths, content types and byte sizes, in gallery order. It returns no row for a branch without a profile.
    - `app.public_branch_hours(p_branch_id uuid, p_from date, p_to date) RETURNS TABLE(kind text, weekday int, local_date date, closed boolean, local_start time, local_end time)`: regular windows (`kind = 'regular'`) and special dates with their windows (`kind = 'special'`) for a branch with a profile. It never returns `reason`.
    - `app.branch_team() RETURNS TABLE(staff_id uuid, display_name text, roles text[])`: staff with a live trainer or consultant grant in `ctx_branch()`, for any actor with `actor_session_ok()`.
    - `app.staff_card_phone(p_staff_id uuid) RETURNS text`: the owner's account `verified_phone_e164` when that staff member's card in `ctx_branch()` has `phone_visible`, for any actor with a session in the branch; otherwise null.
    - `app.media_cleanup_candidates(p_limit int)` for `app_worker`: `retired` rows plus `pending` rows older than 24 hours, `FOR UPDATE SKIP LOCKED`.

- [ ] **Step 1: Write the failing DB tests** (fixtures and actor sessions as in `member-admin.test.ts`):
  - The bucket exists and is private. A select on `storage.objects` as the `authenticated` and `anon` roles with an object present returns no rows (Review Focus 1).
  - A trainer inserts a pending `staff_photo` row for their own account. Inserting one with another account's id fails.
  - Attaching a pending media row to `staff_cards.photo_media_id` fails `MEDIA_INVALID`; an attached row of purpose `staff_background` in the photo slot fails on the FK; an attached `staff_photo` from another branch fails.
  - The owner saves their card. Another trainer's update of it fails. A manager updates it.
  - The owner sets `phone_visible` to true; a manager cannot (`FORBIDDEN`) but can set it to false. The owner cannot set `hidden_at`; a manager can.
  - The 13th live certificate fails `CERTIFICATE_LIMIT`. Removing one, then adding one, commits.
  - A member of the branch selects a card, a certificate and attached media; a member of another branch sees none.
  - `app.public_branch_info` returns no row for a branch without a profile, and the profile's fields for one with a profile, with no actor settings at all. `app.public_branch_hours` never exposes `reason`.
  - `app.branch_team()` lists a trainer and a consultant, lists a person holding both roles once with both roles, and drops a staff member after their grant is revoked (Review Focus 5).
  - `app.staff_card_phone` returns the verified phone only while `phone_visible` is on.
  - A manager updates `branches.whatsapp_phone_e164`; changing `name_he` through `app_api` fails `FORBIDDEN`.
- [ ] **Step 2: Run, expect FAIL.** `npx supabase db reset >/dev/null 2>&1 && timeout 900 npx -y pnpm@12.4.1 test:db -- profile-cards`
- [ ] **Step 3: Write the migration.** Load the `supabase-postgres-best-practices` skill first. Wrap every `app.actor_*()` call in RLS in `(SELECT ...)`, as the existing policies do.
- [ ] **Step 4: Run the full db suite;** existing tests stay green.
- [ ] **Step 5: Gate, commit:** `feat(db): media objects, staff cards, certificates and branch information`

---

### Task 3: Object store, upload route, attach check and media cleanup

**Files:**
- Create: `apps/api/src/media/store.ts`, `apps/api/src/media/uploads.ts`, `apps/api/src/media/sign.ts`, `apps/api/src/routes/media.ts`, `apps/api/src/worker/media.ts`
- Modify: `apps/api/src/env.ts`, `apps/api/src/app.ts` (deps and mount), `apps/api/src/dev.ts`, `apps/api/src/worker/main.ts` (step `media` after `receipts`), `apps/api/test/support/harness.ts` (memory store in `testApp`, exposed as `store`)
- Test: `apps/api/test/media.test.ts` (memory store), `apps/api/test/media-store.test.ts` (the Supabase store against the local stack), `apps/api/test/worker-media.test.ts`

**Interfaces:**
- Consumes: Task 1 `MEDIA_RULES`, `checkUploadRequest`, `sniffContentType`, `PROFILE_LIMITS`; Task 2 `media_objects`, `app.media_cleanup_candidates`.
- Produces:
  - `interface ObjectStore { signUpload(path: string): Promise<{ url: string; expiresAt: string }>; stat(path: string): Promise<{ byteSize: number; contentType: string; head: Uint8Array } | null>; signReads(paths: readonly string[], ttlSeconds: number): Promise<Map<string, string>>; remove(paths: readonly string[]): Promise<void> }`.
  - `supabaseObjectStore({ url, secretKey, bucket: 'media', timeoutMs: 10_000 })` uses these endpoints, with `authorization: Bearer <secretKey>` and `apikey: <secretKey>`:
    - `POST /storage/v1/object/upload/sign/media/<path>`: the returned relative URL, prefixed with `SUPABASE_URL/storage/v1`.
    - `GET /storage/v1/object/authenticated/media/<path>` with `Range: bytes=0-15`: the total size from `Content-Range`, the type from `Content-Type`, 404 means null.
    - `POST /storage/v1/object/sign/media` with `{ expiresIn, paths }`.
    - `DELETE /storage/v1/object/media` with `{ prefixes }`.
    Any network error, timeout or 5xx throws `DomainError('STORAGE_UNAVAILABLE')`.
  - `memoryObjectStore()` returns an `ObjectStore` plus `put(path, bytes, contentType)` and `has(path)` for tests. Its URLs are `memory://<path>?…`.
  - Env: `STORAGE_MODE: 'supabase' | 'memory'`, required. `STORAGE_SECRET_KEY` is required when the mode is `supabase`, and `memory` is refused when `VERCEL_ENV` is set, the same way `VERIFY_MODE=dev` is refused there.
  - **`POST /api/v1/branches/:branch_id/media-uploads`** (K). Body `UploadBody`. Staff only: `branch_*` purposes need a manager; the others need a live trainer or consultant grant, or a manager. Response 201 `{ media_id, upload_url, expires_at }`, after inserting a `pending` row. Errors: `MEDIA_INVALID`, `FORBIDDEN`, `STORAGE_UNAVAILABLE`.
  - `verifyUpload(store, row): Promise<{ byteSize: number }>` in `uploads.ts`, called before the write transaction opens:
    - No object gives `MEDIA_NOT_UPLOADED`.
    - Size above the purpose maximum or above the declared size, a sniffed type unlike the declared one, or a stored `Content-Type` unlike the declared one, gives `MEDIA_INVALID`.
  - `attachMedia(tx, actor, mediaId, purpose, byteSize): Promise<{ objectPath: string }>`: locks the row `FOR UPDATE`. It must be `pending`, of that purpose, and uploaded by `actor.accountId`; otherwise `MEDIA_INVALID`. It sets `attached`, `byte_size` and `attached_at`. Also `retireMedia(tx, ids: string[])`.
  - `toMediaRefs(store, rows: { id, object_path, content_type, byte_size }[]): Promise<Map<string, MediaRef>>` in `sign.ts`: one `signReads` call per response, TTL 900 s, `expires_at` = now + 900 s.
  - Worker `cleanMedia(db, store, clock, limit = 100)`: removes the objects for the candidates, then marks them `removed`. A store failure leaves the rows for the next run and counts as a step error.

- [ ] **Step 1: Write the failing tests:**
  - `media.test.ts`: a trainer requests a `staff_photo` upload and gets 201 with a pending row; a receptionist requesting `staff_photo` and a trainer requesting `branch_gallery` get `FORBIDDEN`; `image/gif` and an oversize declared size get `MEDIA_INVALID`; replaying with the same Idempotency-Key returns the same `media_id`.
  - `verifyUpload` and `attachMedia` called directly with the memory store and a test transaction: bytes `MZ…` declared as `image/png` → `MEDIA_INVALID`; 6 MiB under a 1 MiB declaration → `MEDIA_INVALID`; a PDF as `staff_photo` is refused at request time; a missing object → `MEDIA_NOT_UPLOADED`; another account's pending row → `MEDIA_INVALID` (Review Focus 2).
  - `media-store.test.ts` against the local stack (read the secret key from `npx supabase status -o env`, the `SERVICE_ROLE_KEY` line; fail, don't skip, when it is missing): sign an upload, `PUT` a small PNG to the URL, `stat` returns size, type and head, `signReads` returns a URL that downloads the same bytes, `remove` makes `stat` null. Downloading through `GET /storage/v1/object/media/<path>` with the anon key or a test user's token gives 400/404 (Review Focus 1).
  - `worker-media.test.ts`: a retired row and a 25-hour-old pending row are removed from the store and marked `removed`; a 1-hour-old pending row is kept; a failing store leaves both rows.
- [ ] **Step 2: Run, expect FAIL.** `timeout 900 npx -y pnpm@12.4.1 --filter @omni/api test -- media worker-media`
- [ ] **Step 3: Implement.** `dev.ts` uses `STORAGE_MODE=supabase` with the local stack's key, read through the same `op run`/env path as the other local secrets. Never print the key.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): media uploads through a private bucket, attach checks and cleanup`

---

### Task 4: Staff card API

**Files:**
- Create: `apps/api/src/cards/load.ts`, `apps/api/src/cards/save.ts`, `apps/api/src/cards/certificates.ts`, `apps/api/src/routes/cards.ts`
- Modify: `apps/api/src/app.ts` (mount)
- Test: `apps/api/test/cards.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 contract and `normalizeSocialLink`, `whatsappUrl`, `PROFILE_LIMITS`; Task 3 `verifyUpload`, `attachMedia`, `retireMedia`, `toMediaRefs`; Task 2 `app.branch_team()`, `app.staff_card_phone()`.
- Produces:
  - `loadCard(tx, actor, staffId): Promise<CardRow | null>`, which is null when the staff member is not on `branch_team()` or the card is hidden from this actor. The projection (Ruling 4) is built with `toMediaRefs`.
  - **`GET B/staff/:staff_id/card`** → `{ card: StaffCard }`. Any signed-in actor of the branch. `NOT_FOUND` per Rulings 1 and 4.
  - **`PATCH B/staff/:staff_id/card`** (K), body `CardBody` → `{ card }`.
    - Every new `*_media_id` goes through `verifyUpload` before the transaction and `attachMedia` inside it, and the replaced media row is retired.
    - Links: each one through `normalizeSocialLink`, with `LINK_INVALID` and `field_errors` like `social_links.2.url`, and a duplicate platform as `INVALID_REQUEST`.
    - A manager editing another's card needs `reason`, and an audit row `staff_card.update` records which fields changed, not their values.
    - Errors: `VERSION_CONFLICT`, `FORBIDDEN`, `NOT_FOUND`, `MEDIA_INVALID`, `MEDIA_NOT_UPLOADED`, `LINK_INVALID`.
  - **`POST B/staff/:staff_id/card/certificates`** (K), body `CertificateBody` → 201 `{ certificate, card }`. Both media are verified and attached; the new certificate takes position = live count + 1. A card that does not exist yet is created. `CERTIFICATE_LIMIT`.
  - **`PATCH B/staff/:staff_id/card/certificates/:certificate_id`** (K), body `CertificatePatchBody`: a new position shifts the others so live positions stay 1..n.
  - **`POST B/staff/:staff_id/card/certificates/:certificate_id/remove`** (K), body `CertificateDeleteBody`: sets `removed_at`, retires both media and closes the position gap. A manager removing from someone else's card sends a reason and is audited.
  - **`POST B/staff/:staff_id/card/visibility`** (K), body `VisibilityBody`: managers only; the audit action is `staff_card.hide` or `staff_card.unhide` with the target.
  - **`GET B/team`** → `{ items: TeamMember[] }` (`okList`, no cursor; ordered by display name). Cards hidden from the actor are left out; a hidden photo is `photo: null`.

- [ ] **Step 1: Write the failing API tests:**
  - A trainer saves their card with bio, two links and a photo (uploaded to the memory store), and gets the card with a `photo.url`. A member of the branch reads it, with no `phone_visible` or `hidden` fields; an inactive member reads it too.
  - `phone_visible: true` set by the owner shows `phone.e164` = the account's verified phone and `whatsapp_url`; a manager sending `phone_visible: true` gets `FORBIDDEN`.
  - A receptionist (no trainer/consultant grant) has no card: `GET` returns `NOT_FOUND`, and a trainer editing another trainer's card gets `FORBIDDEN`.
  - A manager edits another trainer's bio without a reason → `INVALID_REQUEST`; with one → 200, plus one audit row.
  - Links `https://instagram.com.evil.io/x` → `LINK_INVALID` with `field_errors['social_links.0.url']`; two `instagram` links → `INVALID_REQUEST`.
  - Certificates: add a PDF file with a PNG preview → 201, and the card lists it with both URLs. The 13th → `CERTIFICATE_LIMIT`. Moving #3 to position 1 renumbers to 1..n. Removing one leaves no gap, and its media rows are `retired`.
  - Uploading a fake PNG (Review Focus 2) as the photo → `MEDIA_INVALID`, and the card's photo is unchanged.
  - A manager hides the photo: a member gets `photo: null` and no URL for that object anywhere in the body (search the JSON for the object path's media id); the owner sees `photo_hidden: true`. A hidden card → member `NOT_FOUND`, gone from `GET team`, still readable by the owner (Review Focus 1).
  - After the trainer's grant is revoked, the member gets `NOT_FOUND` and the team list drops them (Review Focus 5).
  - A stale `expected_version` → `VERSION_CONFLICT` with `current_version`.
- [ ] **Step 2: Run, expect FAIL.** `timeout 900 npx -y pnpm@12.4.1 --filter @omni/api test -- cards`
- [ ] **Step 3: Implement.** Lock the card row `FOR UPDATE` (or create it on `expected_version: 0`, where a concurrent create loses with `VERSION_CONFLICT`), then the media rows in id order.
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): staff profile cards, certificates, hiding and team list`

---

### Task 5: Branch information API (public read and manager edits)

**Files:**
- Create: `apps/api/src/branch-info/load.ts`, `apps/api/src/branch-info/save.ts`, `apps/api/src/routes/branch-info.ts`
- Modify: `apps/api/src/db/client.ts` (`withPublic`), `apps/api/src/app.ts` (`PUBLIC_ROUTES` gains the two public GETs; mount)
- Test: `apps/api/test/branch-info.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 `mapLinks`, `whatsappUrl`, contract; Task 2 definer functions and tables; Task 3 media helpers; `effectiveWindows` from `packages/booking-domain/src/branch-hours.ts`.
- Produces:
  - `withPublic<T>(db, fn: (tx) => Promise<T>): Promise<T>`: one read-only transaction (`set transaction read only`, `set local role app_api`) with no `app.*` settings.
  - `PUBLIC_ROUTES` gains `GET /api/v1/public/branches` and `GET /api/v1/public/branches/:branch_id`. The matcher must accept the uuid segment and nothing else under `/public/`.
  - **`GET /api/v1/public/branches`** → `{ items: { branch_id, name_he, name_en }[] }`.
  - **`GET /api/v1/public/branches/:branch_id`** → `{ branch: BranchInfo }`. Hours per Ruling 8, computed from `public_branch_hours` with `effectiveWindows`. Both routes send `Cache-Control: public, max-age=60` (Ruling 9). A non-uuid id is `INVALID_REQUEST`; an unknown branch or one without a profile is `NOT_FOUND`.
  - **`PUT B/branch-info`** (K), managers, body `BranchInfoBody` → `{ branch: BranchInfo }`. `expected_version: 0` creates the profile. It also writes `branches.whatsapp_phone_e164`, swaps the background (verify, attach, retire the old one) and writes audit `branch_info.update` with redacted before/after (phones in full, since they are public).
  - **`PUT B/branch-info/location`** (K), managers, body `BranchLocationBody`: it sets or clears the coordinates and the verification fields together (Ruling 7), with audit `branch_info.location`.
  - **`PUT B/branch-info/gallery`** (K), managers, body `BranchGalleryBody`: new ids are verified and attached, ids that were removed are retired, the order is kept, and the audit action is `branch_info.gallery`.
  - Every write requires a profile version match; one that does not match gives `VERSION_CONFLICT`.

- [ ] **Step 1: Write the failing API tests:**
  - With no token: `GET /public/branches` lists the seeded branch once its profile exists, and not before. `GET /public/branches/:id` returns names, addresses, the three phones with `tel:` URLs, `whatsapp_url`, `background.url`, the gallery in order and 14 hour days from this week's Sunday. A special closure shows `closed: true, special: true`, and its `reason` text appears nowhere in the body (Review Focus 3).
  - Without coordinates: `location` and `map_links` are null. After a manager saves the location: the three links match `mapLinks`, and the profile records the verifying manager.
  - `GET /public/branches/not-a-uuid` → `INVALID_REQUEST`; a random uuid and a branch without a profile → `NOT_FOUND`; `GET /public/anything-else` → `UNAUTHENTICATED` (Review Focus 3). The response JSON never contains a staff display name.
  - A trainer `PUT branch-info` → `FORBIDDEN`. A manager with a stale version → `VERSION_CONFLICT`. Each write leaves one audit row with the right action.
  - Gallery: 9 ids → `INVALID_REQUEST`; a duplicate id → `INVALID_REQUEST`; a `staff_photo` media id → `MEDIA_INVALID`. Replacing [a, b, c] with [c, a] retires b.
  - Two managers send `PUT gallery` concurrently with the same version: one gets 200, the other `VERSION_CONFLICT`, and every retired media id is absent from the final gallery (Review Focus 4).
  - A signed-in member also reads the public route (any caller may).
- [ ] **Step 2: Run, expect FAIL.** `timeout 900 npx -y pnpm@12.4.1 --filter @omni/api test -- branch-info`
- [ ] **Step 3: Implement.** The current week's Sunday comes from Temporal in `Asia/Jerusalem`, as booking code does elsewhere (`grep -rn "Asia/Jerusalem" apps/api/src/booking | head`).
- [ ] **Step 4: Run, expect PASS; typecheck.**
- [ ] **Step 5: Gate, commit:** `feat(api): public branch information page and manager edits`

---

### Task 6: Docs

**Files:**
- Modify: `docs/pilot/DATA_MODEL_AND_API.md` (new §5.8 "Profile cards, branch information and media" with the routes above; the five codes in §6; tables in §2.2), `docs/INFRASTRUCTURE.md` (bucket `media`; the new `STORAGE_MODE` and `STORAGE_SECRET_KEY` settings, with the secret in 1Password and in staging's Vercel env, set by the operator at deploy), `docs/pilot/LAUNCH_READINESS.md` (a new item: on-device checks of map links and file previews, and image moderation by managers), `docs/STATUS.md`, `docs/WORKLOG.md`, `FILE_MANIFEST.json`
- Rules: `.claude/rules/docs.md` (byte-preserving edits; after `git add`, `node scripts/update-manifest.mjs`)

- [ ] **Step 1: Write the doc changes,** each route row in the §5.6 table format.
- [ ] **Step 2: `git add` the docs, `node scripts/update-manifest.mjs`, then the gate.**
- [ ] **Step 3: Commit:** `docs: plan 16 profile cards and branch page built`

---

## Not in this plan

- Phone and Windows screens for cards, the branch page and the team list (D228); device PDF preview rendering and image resizing belong there.
- D209 account photos, provider phone prefill, Microsoft sign-in and activity avatars; the D209 default card photo arrives with it.
- Announcements, member hours popups beyond this page, prices (D208).
- Deploying to staging: the operator adds `STORAGE_SECRET_KEY` and `STORAGE_MODE=supabase` to staging first, through `/staging-deploy`.
