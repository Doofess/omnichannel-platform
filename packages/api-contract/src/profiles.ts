import { z } from 'zod';
import type { SocialPlatform } from '@omni/booking-domain';
import { PHONE_E164 } from './requests.js';

// Staff profile cards, the team list and the branch information page (plan 16; D207, D208, D228-D231).
// Request schemas are strict, responses tolerant (see envelope.ts).

// Values are repeated here, not imported: the mobile jest setup cannot load the domain's ESM-only dependencies through
// this module. The type checks below fail the build if the lists drift from packages/booking-domain/src/profile.ts.
export const SOCIAL_PLATFORMS = ['instagram', 'facebook', 'tiktok', 'youtube', 'linkedin', 'x', 'threads', 'website'] as const;
const _platformsMatch: SocialPlatform extends (typeof SOCIAL_PLATFORMS)[number] ? true : never = true;
void _platformsMatch;
const PROFILE_LIMITS = { bioMax: 1000, certificateTitleMax: 120, certificatesMax: 12, galleryMax: 8 } as const;
const SOCIAL_URL_MAX = 300;

const open = <const T extends readonly [string, ...string[]]>(known: T) => z.union([z.enum(known), z.string()]);

export const MEDIA_PURPOSES = [
  'staff_photo',
  'staff_background',
  'certificate_file',
  'certificate_preview',
  'branch_background',
  'branch_gallery',
  'member_photo',
] as const;
export const MEDIA_CONTENT_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export const CARD_ROLES = ['trainer', 'consultant'] as const;
export const VISIBILITY_TARGETS = ['card', 'photo', 'background', 'certificate'] as const;

const VERSION = z.number().int().min(0);
const REASON = z.string().trim().min(1).max(500);
const PHONE = z.string().regex(PHONE_E164, 'Must be an E.164 number.');

/** A file as the reader gets it: a signed read URL that expires (900 s), never a storage path. */
export const MediaRef = z.object({
  media_id: z.string(),
  url: z.string(),
  expires_at: z.string(),
  content_type: open(MEDIA_CONTENT_TYPES),
  byte_size: z.number().int(),
  /** D429: a signed link to the small version (JPEG, longest edge at most 480 px); null when the picture has none. The server always sends it. */
  small_url: z.string().nullable().optional(),
});
export type MediaRef = z.output<typeof MediaRef>;

/**
 * Asks for a signed upload URL. The device resizes and re-encodes photos and renders PDF previews (D229). For the four
 * picture purposes it may also reserve a small version (D429): a JPEG of at most 262,144 bytes, sent in the same call.
 */
export const UploadBody = z.strictObject({
  purpose: z.enum(MEDIA_PURPOSES),
  content_type: z.enum(MEDIA_CONTENT_TYPES),
  byte_size: z.number().int().min(1),
  small: z.strictObject({ content_type: z.enum(['image/jpeg']), byte_size: z.number().int().min(1) }).optional(),
});
export type UploadBody = z.output<typeof UploadBody>;

export const UploadResult = z.object({
  media_id: z.string(),
  upload_url: z.string(),
  expires_at: z.string(),
  /** Present when the request had `small`: the small version's own id and upload URL. */
  small: z.object({ media_id: z.string(), upload_url: z.string(), expires_at: z.string() }).optional(),
});
export type UploadResult = z.output<typeof UploadResult>;

export const SocialLink = z.object({ platform: open(SOCIAL_PLATFORMS), url: z.string() });
export type SocialLink = z.output<typeof SocialLink>;

const SocialLinkInput = z.strictObject({
  platform: z.enum(SOCIAL_PLATFORMS),
  url: z.string().trim().min(1).max(SOCIAL_URL_MAX),
});

export const Certificate = z.object({
  id: z.string(),
  title: z.string(),
  file: MediaRef,
  preview: MediaRef,
  position: z.number().int(),
  version: z.number().int(),
  /** Owner and manager views only. */
  hidden: z.boolean().optional(),
});
export type Certificate = z.output<typeof Certificate>;

/** The card's phone: the owner's verified number, shown only when the owner opted in (ruling 3). */
export const CardPhone = z.object({ e164: z.string(), whatsapp_url: z.string() });
export type CardPhone = z.output<typeof CardPhone>;

/**
 * A trainer or consultant card. A staff member who has not saved one yet reads as an empty card with `version: 0`.
 * `phone_visible`, `hidden`, `photo_hidden` and `background_hidden` appear only to the owner and managers.
 */
export const StaffCard = z.object({
  staff_id: z.string(),
  display_name: z.string(),
  roles: z.array(open(CARD_ROLES)),
  bio: z.string().nullable(),
  photo: MediaRef.nullable(),
  background: MediaRef.nullable(),
  certificates: z.array(Certificate),
  social_links: z.array(SocialLink),
  phone: CardPhone.nullable(),
  version: z.number().int(),
  /** False when Storage could not sign some files: editors then lock their photo and file controls (plan 17, ruling 2). */
  media_complete: z.boolean().default(true),
  phone_visible: z.boolean().optional(),
  hidden: z.boolean().optional(),
  photo_hidden: z.boolean().optional(),
  background_hidden: z.boolean().optional(),
});
export type StaffCard = z.output<typeof StaffCard>;

/** Saves the card; `expected_version: 0` creates it. `reason` is required when a manager edits someone else's card. */
export const CardBody = z.strictObject({
  bio: z.string().trim().max(PROFILE_LIMITS.bioMax).nullable().optional(),
  phone_visible: z.boolean().optional(),
  social_links: z
    .array(SocialLinkInput)
    .max(SOCIAL_PLATFORMS.length)
    .refine((links) => new Set(links.map((l) => l.platform)).size === links.length, 'One link per platform.')
    .optional(),
  photo_media_id: z.guid().nullable().optional(),
  background_media_id: z.guid().nullable().optional(),
  expected_version: VERSION,
  reason: REASON.optional(),
});
export type CardBody = z.output<typeof CardBody>;

/** `reason` is required when a manager adds to someone else's card (audited). */
export const CertificateBody = z.strictObject({
  title: z.string().trim().min(1).max(PROFILE_LIMITS.certificateTitleMax),
  file_media_id: z.guid(),
  preview_media_id: z.guid(),
  reason: REASON.optional(),
});
export type CertificateBody = z.output<typeof CertificateBody>;

export const CertificatePatchBody = z.strictObject({
  title: z.string().trim().min(1).max(PROFILE_LIMITS.certificateTitleMax).optional(),
  position: z.number().int().min(1).max(PROFILE_LIMITS.certificatesMax).optional(),
  expected_version: VERSION,
  /** Required when a manager edits someone else's certificate (audited). */
  reason: REASON.optional(),
});
export type CertificatePatchBody = z.output<typeof CertificatePatchBody>;

export const CertificateDeleteBody = z.strictObject({
  expected_version: VERSION,
  reason: REASON.optional(),
});
export type CertificateDeleteBody = z.output<typeof CertificateDeleteBody>;

/** A manager hides or unhides a card, its photo, its background or one certificate; `certificate_id` goes with `certificate` only. */
export const VisibilityBody = z
  .strictObject({
    target: z.enum(VISIBILITY_TARGETS),
    certificate_id: z.guid().optional(),
    hidden: z.boolean(),
    reason: REASON,
    expected_version: VERSION,
  })
  .refine((b) => (b.target === 'certificate') === (b.certificate_id !== undefined), {
    message: 'certificate_id is required exactly when the target is certificate.',
    path: ['certificate_id'],
  });
export type VisibilityBody = z.output<typeof VisibilityBody>;

export const TeamMember = z.object({
  staff_id: z.string(),
  display_name: z.string(),
  roles: z.array(open(CARD_ROLES)),
  photo: MediaRef.nullable(),
  /** As on the card: these two appear only to the card's owner and to managers (D432: the Windows app keeps no hidden picture). */
  hidden: z.boolean().optional(),
  photo_hidden: z.boolean().optional(),
});
export type TeamMember = z.output<typeof TeamMember>;

export const BranchPhone = z.object({ e164: z.string(), tel_url: z.string(), whatsapp_url: z.string() });
export type BranchPhone = z.output<typeof BranchPhone>;

/** One local date of the branch hours; a special date shows its effective windows, never the manager's reason. */
export const HoursDay = z.object({
  local_date: z.string(),
  weekday: z.number().int().min(0).max(6),
  closed: z.boolean(),
  windows: z.array(z.object({ local_start: z.string(), local_end: z.string() })),
  special: z.boolean(),
});
export type HoursDay = z.output<typeof HoursDay>;

/** The branch page; readable before sign-in. `location` and `map_links` are null until a manager verifies a pin. */
export const BranchInfo = z.object({
  branch_id: z.string(),
  name_he: z.string(),
  name_en: z.string(),
  address_he: z.string(),
  address_en: z.string(),
  location: z.object({ lat: z.number(), lng: z.number(), google_place_id: z.string().nullable() }).nullable(),
  map_links: z.object({ google: z.string(), waze: z.string(), apple: z.string() }).nullable(),
  phones: z.object({
    customer_service: BranchPhone.nullable(),
    whatsapp: BranchPhone.nullable(),
  }),
  whatsapp_url: z.string().nullable(),
  background: MediaRef.nullable(),
  gallery: z.array(MediaRef),
  hours: z.object({ timezone: z.literal('Asia/Jerusalem'), days: z.array(HoursDay) }),
  version: z.number().int(),
  /** False when Storage could not sign some files; the editor then locks the background and gallery (plan 17, ruling 2). */
  media_complete: z.boolean().default(true),
});
export type BranchInfo = z.output<typeof BranchInfo>;

/**
 * A manager saves address, the two numbers and the background; `expected_version: 0` creates the page. Leaving
 * `background_media_id` out keeps the stored background; `null` removes it.
 */
export const BranchInfoBody = z.strictObject({
  address_he: z.string().trim().min(1).max(300),
  address_en: z.string().trim().min(1).max(300),
  customer_service_phone_e164: PHONE.nullable(),
  whatsapp_phone_e164: PHONE.nullable(),
  background_media_id: z.guid().nullable().optional(),
  expected_version: VERSION,
});
export type BranchInfoBody = z.output<typeof BranchInfoBody>;

/** Saving coordinates verifies them (ruling 7); `null` clears the pin. */
export const BranchLocationBody = z.strictObject({
  location: z
    .strictObject({
      lat: z.number().min(-90).max(90),
      lng: z.number().min(-180).max(180),
      google_place_id: z.string().min(1).max(300).optional(),
    })
    .nullable(),
  expected_version: VERSION,
});
export type BranchLocationBody = z.output<typeof BranchLocationBody>;

/** Replaces the whole gallery, in order. */
export const BranchGalleryBody = z.strictObject({
  media_ids: z
    .array(z.guid())
    .max(PROFILE_LIMITS.galleryMax)
    .refine((ids) => new Set(ids.map((i) => i.toLowerCase())).size === ids.length, 'Photos must be distinct.'),
  expected_version: VERSION,
});
export type BranchGalleryBody = z.output<typeof BranchGalleryBody>;
