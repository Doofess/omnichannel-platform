import type { HomeAddress } from '@omni/api-contract';
import type { Lang } from '@omni/strings';

/**
 * A stored home address as one line: street and house number, then the city in the reader's language (the English name in
 * English when there is one, else the Hebrew one), joined by ", ". A missing part is skipped; nothing at all gives "".
 */
export function addressLine(h: HomeAddress | null | undefined, lang: Lang): string {
  if (!h) return '';
  const blank = (s: string | null | undefined) => (s?.trim() ?? '');
  const street = [blank(h.street), blank(h.house_number)].filter((p) => p !== '').join(' ');
  const city = lang === 'en' ? blank(h.city_en) || blank(h.city_he) : blank(h.city_he) || blank(h.city_en);
  return [street, city].filter((p) => p !== '').join(', ');
}
