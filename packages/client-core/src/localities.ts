import type { Locality } from '@omni/api-contract';

/** The most localities a city search shows at once. */
export const CITY_MATCH_MAX = 50;

type Lang = 'he' | 'en';

/** The name a reader sees: the English name in English when there is one, otherwise the Hebrew name. */
export function localityName(l: Locality, lang: Lang): string {
  return lang === 'en' && l.name_en !== null ? l.name_en : l.name_he;
}

/**
 * What two spellings of a name share: lower case; the maqaf and the en dash are `-`; the geresh and gershayim marks
 * are `'` and `"`; no spaces around a `-`; runs of spaces collapse; no space at either end. The Kotlin port applies
 * the same rules (cases in `packages/client-core/test/locality-vectors.json`).
 */
export function searchKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/[־–]/g, '-')
    .replace(/׳/g, "'")
    .replace(/״/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/ ?- ?/g, '-')
    .trim();
}

const keys = (l: Locality): string[] => (l.name_en === null ? [searchKey(l.name_he)] : [searchKey(l.name_he), searchKey(l.name_en)]);

const byShownName = (lang: Lang) => (a: Locality, b: Locality) => {
  const x = localityName(a, lang);
  const y = localityName(b, lang);
  return x < y ? -1 : x > y ? 1 : a.code - b.code;
};

/**
 * The localities whose Hebrew or English name contains the typed text. Names that start with it come first, then the
 * others; each group is ordered by the name shown in `lang` (UTF-16 order), then by code. An empty key matches nothing.
 */
export function matchLocalities(list: readonly Locality[], query: string, lang: Lang, limit: number = CITY_MATCH_MAX): Locality[] {
  const key = searchKey(query);
  if (key === '') return [];
  const starts: Locality[] = [];
  const inside: Locality[] = [];
  for (const l of list) {
    const k = keys(l);
    if (k.some((n) => n.startsWith(key))) starts.push(l);
    else if (k.some((n) => n.includes(key))) inside.push(l);
  }
  const order = byShownName(lang);
  return [...starts.sort(order), ...inside.sort(order)].slice(0, limit);
}

/**
 * The one locality whose Hebrew or English name equals the typed text by search key, for text that was typed and not
 * picked (D507). Null when the key is empty, when nothing matches, or when two different localities match.
 */
export function exactLocality(list: readonly Locality[], text: string): Locality | null {
  const key = searchKey(text);
  if (key === '') return null;
  let found: Locality | null = null;
  for (const l of list) {
    if (!keys(l).includes(key)) continue;
    if (found !== null && found.code !== l.code) return null;
    found = l;
  }
  return found;
}
