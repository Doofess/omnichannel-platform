/**
 * The invisible and direction marks that pasting brings into a search term: the direction marks and isolates WhatsApp
 * and contact apps put around a copied number, the Arabic letter mark, the zero-width space, the word joiner, the
 * zero-width no-break space and the soft hyphen. They are dropped from the whole term, names included (issue 150, D490),
 * and the route drops them from the stored names it compares the term with, since a pasted name is stored as pasted.
 */
export const INVISIBLE_MARKS = '\u00ad\u061c\u200b\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2060\u2066\u2067\u2068\u2069\ufeff';

const INVISIBLE = new RegExp(`[${INVISIBLE_MARKS}]`, 'g');

/**
 * What people type or paste between a phone's digits: any white space (the no-break ones too), hyphens and dashes (the
 * Hebrew maqaf too), dots and brackets. These stay in a name search: only the phone reading drops them.
 */
const SEPARATORS = /[\s().\-\u05be\u2010-\u2015\u2212]/g;

/**
 * The search term without its invisible and direction marks and then without the white space at either end (issue 150,
 * D490), so a pasted `<mark> <mark>` is not a search for a space; a term of marks and white space only becomes empty.
 */
export function searchTerm(term: string): string {
  return term.replace(INVISIBLE, '').trim();
}

/**
 * The E.164 prefix that a search term stands for when it is a phone as people write one (issue 142, D480; issue 150,
 * D490), or null. The invisible marks and the separators are dropped first. A leading 00 is the international prefix
 * and becomes the plus (`00972 50` gives `+97250`); a local number, 0 and more digits, gets +972 for its 0 (`050-970 0`
 * gives `+972509700`); a number with its plus keeps it (`+972 50-970` gives `+97250970`). Then the trunk 0 written
 * after +972 is dropped (`+972 (0)50` gives `+97250`). The result holds one plus and digits only.
 */
export function typedPhonePrefix(term: string): string | null {
  const bare = searchTerm(term).replace(SEPARATORS, '');
  let prefix: string;
  if (bare.startsWith('00')) prefix = '+' + bare.slice(2);
  else if (/^0[0-9]+$/.test(bare)) prefix = '+972' + bare.slice(1);
  else prefix = bare;
  if (!/^\+[0-9]+$/.test(prefix)) return null;
  return prefix.startsWith('+9720') ? '+972' + prefix.slice(5) : prefix;
}
