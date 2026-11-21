// Pure rules for staff profile cards and the branch information page (plan 16; D207, D208, D229-D231):
// media limits, file sniffing, social link checks, map links and the WhatsApp link.

export { scanImage } from './image-scan.js';

/** D429: the purpose of a picture's small version, a registry row of its own (never requested by a client directly). */
export type SmallMediaPurpose =
  | 'staff_photo_small'
  | 'staff_background_small'
  | 'branch_background_small'
  | 'branch_gallery_small'
  | 'member_photo_small';

export type MediaPurpose =
  | 'staff_photo'
  | 'staff_background'
  | 'certificate_file'
  | 'certificate_preview'
  | 'branch_background'
  | 'branch_gallery'
  | 'member_photo'
  | SmallMediaPurpose;

export type MediaContentType = 'image/jpeg' | 'image/png' | 'application/pdf';

const IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;

/** D429: a small version is a JPEG whose longest edge is at most `maxEdgePx`, of at most `maxBytes`. */
export const SMALL_MEDIA = { maxEdgePx: 480, maxBytes: 262_144 } as const;

/** Allowed types and size cap per purpose. The storage bucket repeats the overall cap and type list. */
export const MEDIA_RULES: Record<MediaPurpose, { types: readonly MediaContentType[]; maxBytes: number }> = {
  staff_photo: { types: IMAGE_TYPES, maxBytes: 5_242_880 },
  staff_background: { types: IMAGE_TYPES, maxBytes: 5_242_880 },
  branch_background: { types: IMAGE_TYPES, maxBytes: 5_242_880 },
  branch_gallery: { types: IMAGE_TYPES, maxBytes: 5_242_880 },
  certificate_file: { types: ['image/jpeg', 'image/png', 'application/pdf'], maxBytes: 10_485_760 },
  certificate_preview: { types: IMAGE_TYPES, maxBytes: 1_048_576 },
  member_photo: { types: IMAGE_TYPES, maxBytes: 5_242_880 },
  member_photo_small: { types: ['image/jpeg'], maxBytes: SMALL_MEDIA.maxBytes },
  staff_photo_small: { types: ['image/jpeg'], maxBytes: SMALL_MEDIA.maxBytes },
  staff_background_small: { types: ['image/jpeg'], maxBytes: SMALL_MEDIA.maxBytes },
  branch_background_small: { types: ['image/jpeg'], maxBytes: SMALL_MEDIA.maxBytes },
  branch_gallery_small: { types: ['image/jpeg'], maxBytes: SMALL_MEDIA.maxBytes },
};

/** The purpose of the small version of a picture purpose; null for a certificate file or preview and for a small purpose. */
export function smallPurposeOf(purpose: MediaPurpose): SmallMediaPurpose | null {
  switch (purpose) {
    case 'staff_photo':
      return 'staff_photo_small';
    case 'staff_background':
      return 'staff_background_small';
    case 'branch_background':
      return 'branch_background_small';
    case 'branch_gallery':
      return 'branch_gallery_small';
    case 'member_photo':
      return 'member_photo_small';
    default:
      return null;
  }
}

/** True for the four small purposes. */
export const isSmallPurpose = (purpose: MediaPurpose): purpose is SmallMediaPurpose => purpose.endsWith('_small');

/** Checks the declared small version of an upload request (`purpose` is the main purpose) before any URL is issued. */
export function checkSmallUpload(
  purpose: MediaPurpose,
  contentType: string,
  byteSize: number,
): { ok: true } | { ok: false; code: 'MEDIA_INVALID' } {
  const small = smallPurposeOf(purpose);
  if (small === null) return { ok: false, code: 'MEDIA_INVALID' };
  return checkUploadRequest(small, contentType, byteSize);
}

export const PROFILE_LIMITS = {
  bioMax: 1000,
  certificateTitleMax: 120,
  certificatesMax: 12,
  galleryMax: 8,
  readUrlTtlSeconds: 900,
  pendingTtlHours: 24,
} as const;

/** Checks a declared upload before a signed upload URL is issued. */
export function checkUploadRequest(
  purpose: MediaPurpose,
  contentType: string,
  byteSize: number,
): { ok: true } | { ok: false; code: 'MEDIA_INVALID' } {
  const rule = MEDIA_RULES[purpose];
  if (
    !rule ||
    !(rule.types as readonly string[]).includes(contentType) ||
    !Number.isInteger(byteSize) ||
    byteSize < 1 ||
    byteSize > rule.maxBytes
  ) {
    return { ok: false, code: 'MEDIA_INVALID' };
  }
  return { ok: true };
}

const startsWith = (head: Uint8Array, magic: readonly number[]): boolean =>
  head.length >= magic.length && magic.every((b, i) => head[i] === b);

/** Names the file type from its first bytes; null when it is none of JPEG, PNG or PDF. */
export function sniffContentType(head: Uint8Array): MediaContentType | null {
  if (startsWith(head, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'application/pdf';
  return null;
}

export const SOCIAL_PLATFORMS = [
  'instagram',
  'facebook',
  'tiktok',
  'youtube',
  'linkedin',
  'x',
  'threads',
  'website',
] as const;
export type SocialPlatform = (typeof SOCIAL_PLATFORMS)[number];

const PLATFORM_HOSTS: Record<Exclude<SocialPlatform, 'website'>, readonly string[]> = {
  instagram: ['instagram.com'],
  facebook: ['facebook.com', 'fb.com'],
  tiktok: ['tiktok.com'],
  youtube: ['youtube.com', 'youtu.be'],
  linkedin: ['linkedin.com'],
  x: ['x.com', 'twitter.com'],
  threads: ['threads.net', 'threads.com'],
};

export const SOCIAL_URL_MAX = 300;

const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;

/** Checks one social link against its platform rule and returns the URL normalized by `new URL(...).href`. */
export function normalizeSocialLink(platform: SocialPlatform, url: string): { ok: true; url: string } | { ok: false } {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { ok: false };
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '') return { ok: false };
  if (parsed.href.length > SOCIAL_URL_MAX) return { ok: false };
  const host = parsed.hostname.toLowerCase().replace(/\.$/, '').replace(/^(www|m)\./, '');
  if (platform === 'website') {
    if (host === '' || host === 'localhost' || host.endsWith('.localhost')) return { ok: false };
    if (host.startsWith('[') || IPV4.test(host)) return { ok: false };
  } else {
    const allowed = PLATFORM_HOSTS[platform];
    if (!allowed || !allowed.includes(host)) return { ok: false };
  }
  return { ok: true, url: parsed.href };
}

/** Google Maps, Waze and Apple Maps links for a verified pin (plan 16 ruling 7); `placeId` is a Google place id or `cid:<digits>`. */
export function mapLinks(input: { lat: number; lng: number; placeId: string | null; label: string }): {
  google: string;
  waze: string;
  apple: string;
} {
  const { lat, lng, placeId, label } = input;
  const search = `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
  // A `cid:<digits>` reference opens the branch's own Google place; anything else after `cid:` is refused.
  const google = placeId?.startsWith('cid:')
    ? /^cid:\d+$/.test(placeId)
      ? `https://maps.google.com/?cid=${placeId.slice(4)}`
      : search
    : search + (placeId ? `&query_place_id=${encodeURIComponent(placeId)}` : '');
  return {
    google,
    waze: `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`,
    apple: `https://maps.apple.com/?ll=${lat},${lng}&q=${encodeURIComponent(label)}`,
  };
}

/** `https://wa.me/<digits>` with no prefilled text. */
export function whatsappUrl(e164: string): string {
  return `https://wa.me/${e164.replace(/\D/g, '')}`;
}
