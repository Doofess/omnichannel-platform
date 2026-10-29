import { mapLinks } from '@omni/booking-domain';

/** `placeRef` names the Google place the link points at: `cid:<decimal>` or a place id; absent for a bare pin. */
export type ParsedMapsLink = { ok: true; lat: number; lng: number; placeRef?: string } | { ok: false; reason: 'short' | 'unrecognised' | 'range' };

const PATTERNS: RegExp[] = [
  // The place's own coordinates; a place URL's `@` is only the map's viewport centre, so this comes first.
  /!3d(-?\d{1,3}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/,
  /@(-?\d{1,3}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/,
  /[?&](?:q|query|ll|center)=\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)/,
  /^\s*(-?\d{1,3}(?:\.\d+)?)\s*,\s*(-?\d{1,3}(?:\.\d+)?)\s*$/,
];

/** The place a Google link names: the CID in `!1s0x<hex>:0x<hex>`, else a `query_place_id=` / `place_id:` id. */
function readPlaceRef(text: string): string | undefined {
  const cid = /!1s0x[0-9a-f]+:0x([0-9a-f]+)/i.exec(text);
  if (cid) return `cid:${BigInt(`0x${cid[1]}`).toString()}`;
  return /(?:query_place_id=|place_id:)([A-Za-z0-9_-]+)/.exec(text)?.[1];
}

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
    const placeRef = readPlaceRef(decoded);
    return placeRef ? { ok: true, lat, lng, placeRef } : { ok: true, lat, lng };
  }
  return { ok: false, reason: 'unrecognised' };
}

/** The Google Maps address for the "Check in Maps" button: the place when `placeRef` is known, else the pin. */
export function googleMapsCheckHref(lat: number, lng: number, placeRef?: string): string {
  return mapLinks({ lat, lng, placeId: placeRef ?? null, label: '' }).google;
}
