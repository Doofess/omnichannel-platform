export type ParsedMapsLink = { ok: true; lat: number; lng: number } | { ok: false; reason: 'short' | 'unrecognised' | 'range' };

const PATTERNS: RegExp[] = [
  // The place's own coordinates; a place URL's `@` is only the map's viewport centre, so this comes first.
  /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
  /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,
  /[?&](?:q|query|ll|center)=\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
  /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/,
];

/** Reads coordinates from a Google Maps link or plain "lat, lng" text. Short links need a network hop and are refused. */
export function parseMapsLink(input: string): ParsedMapsLink {
  const text = input.trim();
  if (/(?:maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(text)) return { ok: false, reason: 'short' };
  let decoded = text;
  try {
    decoded = decodeURIComponent(text);
  } catch {
    // A stray % keeps the raw text.
  }
  for (const pattern of PATTERNS) {
    const m = pattern.exec(decoded);
    if (!m) continue;
    const lat = Number(m[1]);
    const lng = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
      return { ok: false, reason: 'range' };
    }
    return { ok: true, lat, lng };
  }
  return { ok: false, reason: 'unrecognised' };
}

/** The Google Maps address that opens a pin, for the "Check in Maps" button. */
export function googleMapsCheckHref(lat: number, lng: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat},${lng}`;
}
