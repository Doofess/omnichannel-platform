// Structural scan of an uploaded JPEG or PNG for embedded metadata (D428, "any embedded metadata").
// An allowlist: only the JPEG APPn segments and PNG chunks listed below pass; everything else is refused.
// The JPEG markers that may appear at all are also a closed list, and the fixed-size parts have their size checked,
// so a spare segment or an oversized chunk cannot carry other data. What it does not look into: the contents of the
// tables, the colour profile and the pixel data themselves.
// Pure and dependency-free. It runs over untrusted bytes, so it never throws, never reads outside the
// input, always advances, and copies nothing (one pass over the input, no per-byte allocation).

export type ImageScan =
  | { ok: true; width: number | null; height: number | null }
  | { ok: false; reason: 'metadata'; found: string }
  | { ok: false; reason: 'malformed' };

/**
 * JPEG application segments that may stay: the payload must start with the listed identifier. JFIF must be the plain
 * 14-byte header without its optional thumbnail, and Adobe its fixed 12 bytes.
 */
export const JPEG_ALLOWED_APP: readonly { marker: number; id: string }[] = [
  { marker: 0xe0, id: 'JFIF\0' },
  { marker: 0xe2, id: 'ICC_PROFILE\0' },
  { marker: 0xee, id: 'Adobe' },
];

/** PNG chunk types that may stay. The fixed-size ones may not be longer than the format allows (PNG_MAX_LENGTH). */
export const PNG_ALLOWED_CHUNKS: readonly string[] = [
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'bKGD',
  'pHYs',
  'cICP',
];

const MALFORMED: ImageScan = { ok: false, reason: 'malformed' };

function metadata(found: string): ImageScan {
  return { ok: false, reason: 'metadata', found };
}

/** The byte at `at`, or -1 when `at` is outside the input. Every read goes through here. */
function byteAt(bytes: Uint8Array, at: number): number {
  return at >= 0 && at < bytes.length ? (bytes[at] as number) : -1;
}

/** Four chunk-type bytes as one number, or -1 when any byte is missing. */
function typeCode(bytes: Uint8Array, at: number): number {
  const a = byteAt(bytes, at);
  const b = byteAt(bytes, at + 1);
  const c = byteAt(bytes, at + 2);
  const d = byteAt(bytes, at + 3);
  if (a < 0 || b < 0 || c < 0 || d < 0) return -1;
  return a * 0x1000000 + b * 0x10000 + c * 0x100 + d;
}

function codeOf(type: string): number {
  return (
    type.charCodeAt(0) * 0x1000000 + type.charCodeAt(1) * 0x10000 + type.charCodeAt(2) * 0x100 + type.charCodeAt(3)
  );
}

function isLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a);
}

const PNG_ALLOWED_CODES: ReadonlySet<number> = new Set(PNG_ALLOWED_CHUNKS.map(codeOf));
const IHDR_CODE = codeOf('IHDR');
const IEND_CODE = codeOf('IEND');
const PNG_MAX_LENGTH: ReadonlyMap<number, number> = new Map(
  (
    [
      ['IHDR', 13],
      ['PLTE', 768],
      ['IEND', 0],
      ['tRNS', 256],
      ['gAMA', 4],
      ['cHRM', 32],
      ['sRGB', 1],
      ['sBIT', 4],
      ['bKGD', 6],
      ['pHYs', 9],
      ['cICP', 4],
    ] as const
  ).map(([type, max]) => [codeOf(type), max]),
);
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** True when the payload (starting at `at`, `available` bytes long) begins with the identifier. */
function startsWithId(bytes: Uint8Array, at: number, available: number, id: string): boolean {
  if (available < id.length) return false;
  for (let i = 0; i < id.length; i += 1) {
    if (byteAt(bytes, at + i) !== id.charCodeAt(i)) return false;
  }
  return true;
}

const JFIF_PAYLOAD = 14;
const ADOBE_PAYLOAD = 12;

/** True for an application segment on the allowlist, in the exact form the allowlist accepts. */
function allowedApp(bytes: Uint8Array, marker: number, payload: number, payloadLength: number): boolean {
  const entry = JPEG_ALLOWED_APP.find((e) => e.marker === marker && startsWithId(bytes, payload, payloadLength, e.id));
  if (!entry) return false;
  if (marker === 0xe0) {
    // Bytes 12 and 13 are the thumbnail's width and height; a thumbnail is a second picture inside the file.
    return payloadLength === JFIF_PAYLOAD && byteAt(bytes, payload + 12) === 0 && byteAt(bytes, payload + 13) === 0;
  }
  if (marker === 0xee) return payloadLength === ADOBE_PAYLOAD;
  return true;
}

/** Frame headers: SOF0-SOF15 without DHT (C4), the reserved JPG (C8) and DAC (CC). */
function isFrameHeader(marker: number): boolean {
  return marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
}

/** Table and scan segments a picture needs: DHT, DAC, DQT, DRI, SOS. */
function isTableOrScan(marker: number): boolean {
  return marker === 0xc4 || marker === 0xcc || marker === 0xdb || marker === 0xdd || marker === 0xda;
}

function scanJpeg(bytes: Uint8Array): ImageScan {
  const n = bytes.length;
  if (byteAt(bytes, 0) !== 0xff || byteAt(bytes, 1) !== 0xd8) return MALFORMED;
  let at = 2;
  let width: number | null = null;
  let height: number | null = null;
  let sawScan = false;

  // Every pass of this loop consumes at least the FF and the marker byte, so `at` always grows.
  for (;;) {
    if (byteAt(bytes, at) !== 0xff) return MALFORMED; // also covers running out of bytes
    let m = at + 1;
    while (byteAt(bytes, m) === 0xff) m += 1; // fill bytes
    const marker = byteAt(bytes, m);
    if (marker < 0 || marker === 0x00 || marker === 0xd8) return MALFORMED;
    if (marker === 0xd9) {
      if (!sawScan || width === null) return MALFORMED; // needs a scan and a frame header
      return m + 1 < n ? metadata('TRAILING') : { ok: true, width, height };
    }
    at = m + 1;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue; // standalone, no length

    const length = byteAt(bytes, at) * 256 + byteAt(bytes, at + 1);
    if (byteAt(bytes, at) < 0 || byteAt(bytes, at + 1) < 0 || length < 2 || at + length > n) return MALFORMED;
    const payload = at + 2;
    const payloadLength = length - 2;

    if (marker >= 0xe0 && marker <= 0xef) {
      if (!allowedApp(bytes, marker, payload, payloadLength)) return metadata(`APP${marker - 0xe0}`);
    } else if (marker === 0xfe) {
      return metadata('COM');
    } else if (isFrameHeader(marker)) {
      // One frame per picture, with its real size: a second frame, or a zero size (the height may otherwise come
      // later, from a DNL segment), would let the size read here differ from the size a decoder draws.
      if (payloadLength < 5 || width !== null) return MALFORMED;
      height = byteAt(bytes, payload + 1) * 256 + byteAt(bytes, payload + 2);
      width = byteAt(bytes, payload + 3) * 256 + byteAt(bytes, payload + 4);
      if (width === 0 || height === 0) return MALFORMED;
    } else if (!isTableOrScan(marker)) {
      return MALFORMED; // reserved and extension markers (JPGn, DNL, DHP, EXP and the rest) have no place here
    }
    at += length;

    if (marker === 0xda) {
      sawScan = true;
      // Entropy-coded data: FF 00 and FF D0-D7 are data, a run of FF is fill, any other FF xx is the next marker.
      for (;;) {
        const ff = bytes.indexOf(0xff, at);
        if (ff < 0) return MALFORMED;
        let j = ff + 1;
        while (byteAt(bytes, j) === 0xff) j += 1;
        const next = byteAt(bytes, j);
        if (next < 0) return MALFORMED;
        if (next === 0x00 || (next >= 0xd0 && next <= 0xd7)) {
          at = j + 1;
          continue;
        }
        at = ff; // the marker step above skips the fill and reads the marker
        break;
      }
    }
  }
}

function scanPng(bytes: Uint8Array): ImageScan {
  const n = bytes.length;
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (byteAt(bytes, i) !== PNG_SIGNATURE[i]) return MALFORMED;
  }
  let at = PNG_SIGNATURE.length;
  let width: number | null = null;
  let height: number | null = null;
  let first = true;

  // Every pass consumes a whole chunk (at least 12 bytes), so `at` always grows.
  for (;;) {
    if (at + 8 > n) return MALFORMED;
    const length =
      byteAt(bytes, at) * 0x1000000 + byteAt(bytes, at + 1) * 0x10000 + byteAt(bytes, at + 2) * 0x100 + byteAt(bytes, at + 3);
    if (length > 0x7fffffff) return MALFORMED;
    const code = typeCode(bytes, at + 4);
    if (
      code < 0 ||
      !isLetter(byteAt(bytes, at + 4)) ||
      !isLetter(byteAt(bytes, at + 5)) ||
      !isLetter(byteAt(bytes, at + 6)) ||
      !isLetter(byteAt(bytes, at + 7))
    ) {
      return MALFORMED;
    }
    if (first !== (code === IHDR_CODE)) return MALFORMED; // IHDR comes first, and only once
    if (first && length !== 13) return MALFORMED;
    const max = PNG_MAX_LENGTH.get(code);
    if (max !== undefined && length > max) return MALFORMED;
    if (at + 12 + length > n) return MALFORMED; // chunk, with its 4 CRC bytes, must be complete
    if (!PNG_ALLOWED_CODES.has(code)) {
      return metadata(String.fromCharCode(byteAt(bytes, at + 4), byteAt(bytes, at + 5), byteAt(bytes, at + 6), byteAt(bytes, at + 7)));
    }
    if (first) {
      const data = at + 8;
      width = byteAt(bytes, data) * 0x1000000 + byteAt(bytes, data + 1) * 0x10000 + byteAt(bytes, data + 2) * 0x100 + byteAt(bytes, data + 3);
      height =
        byteAt(bytes, data + 4) * 0x1000000 + byteAt(bytes, data + 5) * 0x10000 + byteAt(bytes, data + 6) * 0x100 + byteAt(bytes, data + 7);
      if (width === 0 || height === 0) return MALFORMED;
      first = false;
    }
    at += 12 + length;
    if (code === IEND_CODE) return at < n ? metadata('TRAILING') : { ok: true, width, height };
  }
}

export function scanImage(bytes: Uint8Array, contentType: 'image/jpeg' | 'image/png'): ImageScan {
  if (contentType === 'image/jpeg') return scanJpeg(bytes);
  if (contentType === 'image/png') return scanPng(bytes);
  return MALFORMED;
}
