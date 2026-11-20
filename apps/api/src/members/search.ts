/**
 * What people type or paste between a phone's digits: any white space (the no-break ones too), hyphens and dashes, dots,
 * brackets, and the direction marks WhatsApp and contact apps put around a copied number.
 */
const SEPARATORS = /[\s().\-\u00ad\u2010-\u2015\u2212\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;

/**
 * The E.164 prefix that a search term stands for when it is a phone as people write one (issue 142, D480), or null.
 * The separators are dropped first. A local number, 0 and more digits, gets +972 for its 0 (`050-970 0` gives
 * `+972509700`); a number with its plus keeps it (`+972 50-970` gives `+97250970`). The result holds one plus and
 * digits only.
 */
export function typedPhonePrefix(term: string): string | null {
  const bare = term.replace(SEPARATORS, '');
  if (/^0[0-9]+$/.test(bare)) return '+972' + bare.slice(1);
  if (/^\+[0-9]+$/.test(bare)) return bare;
  return null;
}
