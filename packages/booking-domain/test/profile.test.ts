import { describe, it, expect } from 'vitest';
import {
  MEDIA_RULES,
  PROFILE_LIMITS,
  SMALL_MEDIA,
  checkSmallUpload,
  smallPurposeOf,
  checkUploadRequest,
  sniffContentType,
  normalizeSocialLink,
  mapLinks,
  whatsappUrl,
  ERROR_HTTP_STATUS,
} from '../src/index.js';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('upload request rules (plan 16)', () => {
  it('rejects a type the purpose does not allow', () => {
    expect(checkUploadRequest('staff_photo', 'application/pdf', 1000)).toEqual({ ok: false, code: 'MEDIA_INVALID' });
  });
  it('accepts a certificate PDF at the 10 MiB cap and rejects one byte over', () => {
    expect(checkUploadRequest('certificate_file', 'application/pdf', 10_485_760)).toEqual({ ok: true });
    expect(checkUploadRequest('certificate_file', 'application/pdf', 10_485_761)).toEqual({ ok: false, code: 'MEDIA_INVALID' });
  });
  it('caps a certificate preview at 1 MiB', () => {
    expect(checkUploadRequest('certificate_preview', 'image/png', 1_048_576)).toEqual({ ok: true });
    expect(checkUploadRequest('certificate_preview', 'image/png', 1_048_577)).toEqual({ ok: false, code: 'MEDIA_INVALID' });
  });
  it('rejects empty, fractional, negative and non-finite sizes', () => {
    for (const n of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(checkUploadRequest('staff_photo', 'image/jpeg', n)).toEqual({ ok: false, code: 'MEDIA_INVALID' });
    }
  });
  it('holds the table of media rules', () => {
    for (const p of ['staff_photo', 'staff_background', 'branch_background', 'branch_gallery'] as const) {
      expect(MEDIA_RULES[p]).toEqual({ types: ['image/jpeg', 'image/png'], maxBytes: 5_242_880 });
    }
    expect(MEDIA_RULES.certificate_file).toEqual({ types: ['image/jpeg', 'image/png', 'application/pdf'], maxBytes: 10_485_760 });
    expect(MEDIA_RULES.certificate_preview).toEqual({ types: ['image/jpeg', 'image/png'], maxBytes: 1_048_576 });
  });
  it('exposes the limits', () => {
    expect(PROFILE_LIMITS).toEqual({
      bioMax: 1000,
      certificateTitleMax: 120,
      certificatesMax: 12,
      galleryMax: 8,
      readUrlTtlSeconds: 900,
      pendingTtlHours: 24,
    });
  });
});

describe('small picture versions (D429)', () => {
  const PICTURES = ['staff_photo', 'staff_background', 'branch_background', 'branch_gallery', 'member_photo'] as const;

  it('holds the small limits and a JPEG-only rule for each small purpose', () => {
    expect(SMALL_MEDIA).toEqual({ maxEdgePx: 480, maxBytes: 262_144 });
    for (const p of PICTURES) {
      expect(MEDIA_RULES[`${p}_small` as const]).toEqual({ types: ['image/jpeg'], maxBytes: 262_144 });
    }
  });

  it('smallPurposeOf names the small purpose of the five pictures and nothing else', () => {
    for (const p of PICTURES) expect(smallPurposeOf(p)).toBe(`${p}_small`);
    for (const p of ['certificate_file', 'certificate_preview', 'staff_photo_small', 'member_photo_small'] as const) {
      expect(smallPurposeOf(p)).toBeNull();
    }
  });

  it('checkSmallUpload accepts a JPEG of 1..262,144 bytes on a picture purpose only', () => {
    expect(checkSmallUpload('staff_photo', 'image/jpeg', 1)).toEqual({ ok: true });
    expect(checkSmallUpload('branch_gallery', 'image/jpeg', 262_144)).toEqual({ ok: true });
    const refused = { ok: false, code: 'MEDIA_INVALID' };
    expect(checkSmallUpload('staff_photo', 'image/jpeg', 262_145)).toEqual(refused);
    expect(checkSmallUpload('staff_photo', 'image/jpeg', 0)).toEqual(refused);
    expect(checkSmallUpload('staff_photo', 'image/jpeg', 1.5)).toEqual(refused);
    expect(checkSmallUpload('staff_photo', 'image/png', 100)).toEqual(refused);
    expect(checkSmallUpload('staff_photo', 'application/pdf', 100)).toEqual(refused);
    expect(checkSmallUpload('certificate_file', 'image/jpeg', 100)).toEqual(refused);
    expect(checkSmallUpload('certificate_preview', 'image/jpeg', 100)).toEqual(refused);
    expect(checkSmallUpload('staff_photo_small', 'image/jpeg', 100)).toEqual(refused);
  });
});

describe('sniffContentType', () => {
  it('recognises JPEG, PNG and PDF by magic bytes', () => {
    expect(sniffContentType(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffContentType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]))).toBe('image/png');
    expect(sniffContentType(bytes('%PDF-1.7'))).toBe('application/pdf');
  });
  it('returns null for anything else, including short and truncated heads', () => {
    expect(sniffContentType(bytes('MZ\x90\x00'))).toBeNull();
    expect(sniffContentType(new Uint8Array())).toBeNull();
    expect(sniffContentType(Uint8Array.from([0xff, 0xd8]))).toBeNull();
    expect(sniffContentType(Uint8Array.from([0x89, 0x50, 0x4e, 0x47]))).toBeNull();
    expect(sniffContentType(bytes('%PDF'))).toBeNull();
  });
});

describe('normalizeSocialLink', () => {
  it('accepts a platform URL and keeps it normalized', () => {
    expect(normalizeSocialLink('instagram', 'https://www.instagram.com/coach.dana')).toEqual({ ok: true, url: 'https://www.instagram.com/coach.dana' });
    expect(normalizeSocialLink('instagram', 'https://INSTAGRAM.com/x')).toEqual({ ok: true, url: 'https://instagram.com/x' });
    expect(normalizeSocialLink('x', 'https://twitter.com/dana').ok).toBe(true);
    expect(normalizeSocialLink('youtube', 'https://m.youtube.com/@dana').ok).toBe(true);
    expect(normalizeSocialLink('youtube', 'https://youtu.be/abc').ok).toBe(true);
    expect(normalizeSocialLink('facebook', 'https://fb.com/dana').ok).toBe(true);
    expect(normalizeSocialLink('threads', 'https://www.threads.com/@dana').ok).toBe(true);
    expect(normalizeSocialLink('linkedin', 'https://www.linkedin.com/in/dana').ok).toBe(true);
    expect(normalizeSocialLink('tiktok', 'https://www.tiktok.com/@dana').ok).toBe(true);
  });
  it('rejects plain http, look-alike hosts and the wrong platform host', () => {
    expect(normalizeSocialLink('instagram', 'http://instagram.com/x').ok).toBe(false);
    expect(normalizeSocialLink('instagram', 'https://instagram.com.evil.io/x').ok).toBe(false);
    expect(normalizeSocialLink('instagram', 'https://evilinstagram.com/x').ok).toBe(false);
    expect(normalizeSocialLink('instagram', 'https://facebook.com/x').ok).toBe(false);
    expect(normalizeSocialLink('instagram', 'https://user:pw@instagram.com/x').ok).toBe(false);
  });
  it('accepts a website on any public https host but not IP literals, localhost or other schemes', () => {
    expect(normalizeSocialLink('website', 'https://dana-fit.co.il/about').ok).toBe(true);
    expect(normalizeSocialLink('website', 'https://127.0.0.1/').ok).toBe(false);
    expect(normalizeSocialLink('website', 'https://[::1]/').ok).toBe(false);
    expect(normalizeSocialLink('website', 'https://localhost/').ok).toBe(false);
    expect(normalizeSocialLink('website', 'https://LOCALHOST./').ok).toBe(false);
    expect(normalizeSocialLink('website', 'javascript:alert(1)').ok).toBe(false);
    expect(normalizeSocialLink('website', 'not a url').ok).toBe(false);
    expect(normalizeSocialLink('website', '').ok).toBe(false);
  });
  it('rejects a normalized URL longer than 300 characters', () => {
    expect(normalizeSocialLink('website', 'https://example.com/' + 'a'.repeat(300)).ok).toBe(false);
  });
});

describe('map and WhatsApp links', () => {
  it('builds the Waze link', () => {
    expect(mapLinks({ lat: 32.0719, lng: 34.7872, placeId: null, label: "Gold's Gym" }).waze).toBe('https://waze.com/ul?ll=32.0719,34.7872&navigate=yes');
  });
  it('builds the Google link with and without a place id', () => {
    expect(mapLinks({ lat: 32.0719, lng: 34.7872, placeId: 'ChIJabc', label: 'x' }).google).toBe(
      'https://www.google.com/maps/search/?api=1&query=32.0719,34.7872&query_place_id=ChIJabc',
    );
    expect(mapLinks({ lat: 32.0719, lng: 34.7872, placeId: null, label: 'x' }).google).toBe('https://www.google.com/maps/search/?api=1&query=32.0719,34.7872');
  });
  it('opens a place by CID when the place id is a cid: reference', () => {
    expect(mapLinks({ lat: 32.0707449, lng: 34.7852374, placeId: 'cid:12055265098142397743', label: 'x' }).google).toBe(
      'https://maps.google.com/?cid=12055265098142397743',
    );
  });
  it('falls back to the coordinate search for a cid: reference that is not digits', () => {
    for (const bad of ['cid:', 'cid:12x', 'cid:-1', 'cid:1&q=evil', 'cid: 5']) {
      expect(mapLinks({ lat: 1, lng: 2, placeId: bad, label: 'x' }).google, bad).toBe('https://www.google.com/maps/search/?api=1&query=1,2');
    }
  });
  it('encodes the label in the Apple link', () => {
    expect(mapLinks({ lat: 32.0719, lng: 34.7872, placeId: null, label: 'Gym & Co' }).apple).toBe('https://maps.apple.com/?ll=32.0719,34.7872&q=Gym%20%26%20Co');
  });
  it('encodes a place id', () => {
    expect(mapLinks({ lat: 1, lng: 2, placeId: 'a b&c', label: 'x' }).google).toBe('https://www.google.com/maps/search/?api=1&query=1,2&query_place_id=a%20b%26c');
  });
  it('builds the wa.me link without plus and without text', () => {
    expect(whatsappUrl('+972501234567')).toBe('https://wa.me/972501234567');
  });
});

describe('profile error codes', () => {
  it('map to their statuses', () => {
    expect(ERROR_HTTP_STATUS.MEDIA_INVALID).toBe(400);
    expect(ERROR_HTTP_STATUS.MEDIA_HAS_METADATA).toBe(400);
    expect(ERROR_HTTP_STATUS.LINK_INVALID).toBe(400);
    expect(ERROR_HTTP_STATUS.MEDIA_NOT_UPLOADED).toBe(409);
    expect(ERROR_HTTP_STATUS.CERTIFICATE_LIMIT).toBe(409);
    expect(ERROR_HTTP_STATUS.STORAGE_UNAVAILABLE).toBe(503);
  });
});
