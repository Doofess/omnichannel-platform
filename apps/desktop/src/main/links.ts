// Which URLs the app may open in the user's browser. The renderer is sandboxed and untrusted, so main decides.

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
