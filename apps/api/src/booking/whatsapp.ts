/** A wa.me link: digits only (no plus, spaces or punctuation) and, when given, the message URL-encoded. */
export function waUrl(e164: string, text?: string): string {
  const base = `https://wa.me/${e164.replace(/\D/g, '')}`;
  return text === undefined ? base : `${base}?text=${encodeURIComponent(text)}`;
}
