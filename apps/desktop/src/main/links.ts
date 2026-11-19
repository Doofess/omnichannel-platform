// Which URLs the app may open in the user's browser. The renderer is sandboxed and untrusted, so main decides.

import { legalLinks } from '@omni/client-core/legal';
import { normalizeSocialLink, SOCIAL_PLATFORMS } from '@omni/booking-domain/profile';

const MAX_URL_LENGTH = 4096;

/**
 * True only for a WhatsApp chat link: https://wa.me/<6-15 digits>, optionally with one `text` parameter and
 * nothing else (no credentials, port, fragment or extra path).
 */
export function isWhatsAppChatUrl(url: string): boolean {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH) return false;
  // `new URL` trims leading and trailing control characters and spaces, strips tabs and newlines inside, and reads a
  // backslash as a slash: refuse all of those on the raw text, so what is checked is what was sent.
  for (let i = 0; i < url.length; i += 1) if (url.charCodeAt(i) <= 0x20) return false;
  if (url.includes('\\')) return false;
  // `new URL` drops an empty fragment or query, so refuse those on the raw text too.
  if (url.includes('#')) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' || parsed.host !== 'wa.me') return false;
  if (parsed.username !== '' || parsed.password !== '' || parsed.port !== '' || parsed.hash !== '') return false;
  if (!/^\/\d{6,15}$/.test(parsed.pathname)) return false;
  if (url.includes('?') && parsed.search === '') return false;
  if (parsed.search === '') return true;
  const keys = [...parsed.searchParams.keys()];
  return keys.length === 1 && keys[0] === 'text';
}

/** The address to hand the browser: the parsed, re-serialised URL of a valid chat link, else null. */
export function whatsAppChatHref(url: string): string | null {
  return isWhatsAppChatUrl(url) ? new URL(url).href : null;
}

const MAP_HOSTS = new Set(['www.google.com', 'maps.google.com', 'waze.com', 'www.waze.com', 'maps.apple.com']);
const GOOGLE_HOSTS = new Set(['www.google.com', 'maps.google.com']);
// Every platform with its own host list. `website` is left out: it accepts any host, so it would let
// `https://instagram.com.evil/x` through.
const SOCIAL_PLATFORMS_WITH_HOSTS = SOCIAL_PLATFORMS.filter((p) => p !== 'website');

/** The URL the text parses to, or null when it has anything `new URL` would quietly repair (see `isWhatsAppChatUrl`). */
function parseStrictHttps(url: string): URL | null {
  if (typeof url !== 'string' || url.length === 0 || url.length > MAX_URL_LENGTH) return null;
  for (let i = 0; i < url.length; i += 1) if (url.charCodeAt(i) <= 0x20) return null;
  if (url.includes('\\')) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' || parsed.username !== '' || parsed.password !== '' || parsed.port !== '') return null;
  return parsed;
}

/**
 * The address the browser may be given for a link in the app, else null. Allowed: a staff social profile on its
 * platform's own hosts (the domain's social link check), the API's Google, Waze and Apple map links, and the
 * OpenStreetMap copyright page. `tel:` and every other scheme or host is refused. The caller opens the returned
 * href, never the raw text.
 */
export function isExternalHref(url: string): string | null {
  const parsed = parseStrictHttps(url);
  if (!parsed) return null;
  if (MAP_HOSTS.has(parsed.host)) {
    // Google also serves redirects outside /maps; only its map links are opened, and the place link by CID.
    if (parsed.host === 'maps.google.com' && parsed.pathname === '/' && /^\?cid=\d{1,25}$/.test(parsed.search)) return parsed.href;
    return GOOGLE_HOSTS.has(parsed.host) && !parsed.pathname.startsWith('/maps') ? null : parsed.href;
  }
  // The two legal pages (D453): the exact address only, so no query, fragment or other path rides along.
  if (url === legalLinks.terms || url === legalLinks.privacy) return parsed.href;
  if (parsed.host === 'www.openstreetmap.org') {
    return parsed.pathname === '/copyright' && parsed.search === '' && parsed.hash === '' && !url.includes('?') && !url.includes('#')
      ? parsed.href
      : null;
  }
  for (const platform of SOCIAL_PLATFORMS_WITH_HOSTS) {
    const checked = normalizeSocialLink(platform, url);
    if (checked.ok) return checked.url;
  }
  return null;
}

/**
 * What the window open handler gives the browser for a link the renderer asked to open, else null. It is always the
 * parsed href of a link that passes its check: a wa.me chat link (the branch's own from the API, a trainer reminder)
 * or an allowed external address.
 */
export function externalTarget(url: string): string | null {
  return whatsAppChatHref(url) ?? isExternalHref(url);
}

/**
 * Hands [url] (already checked by `externalTarget`) to the system browser through [open] (`shell.openExternal`), and
 * never lets a failure escape: with no browser to take it the promise rejects, which would be an unhandled rejection in
 * the main process. Resolves to whether it opened. The renderer is not told, so Windows shows no note where the Android
 * app does (issue 135): the renderer opens links with `window.open`, which the window's open handler answers at once
 * with `deny` (`window.ts`), and nothing carries the later failure back.
 */
export async function openExternalSafely(url: string, open: (url: string) => Promise<void>): Promise<boolean> {
  try {
    await open(url);
    return true;
  } catch {
    return false;
  }
}
