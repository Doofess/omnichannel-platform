import type { Observance } from '@omni/api-contract';
import { en, formFor, he, t, type Lang, type StringKey } from '@omni/strings';
import type { PlainDate } from '../appointments/time';

const ctx = (lang: Lang) => ({ lang, form: formFor(null) });
const has = (key: string, lang: Lang) => key in (lang === 'he' ? he : en);

/** True when both catalogs have a name for this key: a newer server may send a day this build has never heard of. */
export const isKnownObservance = (o: Pick<Observance, 'key'>) => has(`observance.${o.key}`, 'he') && has(`observance.${o.key}`, 'en');

/** The name from the catalog plus the shift suffix: "(נדחה)" for a day moved later, "(הוקדם)" for one moved earlier. */
export function observanceLabel(o: Pick<Observance, 'key' | 'shift'>, lang: Lang): string {
  const name = t(`observance.${o.key}` as StringKey, ctx(lang));
  return o.shift === 'none' ? name : `${name}${t(`observance.shift.${o.shift}` as StringKey, ctx(lang))}`;
}

/** The Hebrew date to show beside `day` ("ט׳ באב"), or null: only an unshifted day the server flagged, with a string for it. */
export function hebrewDateFor(day: PlainDate | string, list: readonly Observance[], lang: Lang): string | null {
  const key = day.toString();
  for (const o of list) {
    if (o.shift !== 'none' || !o.show_hebrew_date || o.starts_on > key || o.ends_on < key) continue;
    const name = `observance.hebrewDate.${o.key}`;
    if (has(name, lang)) return t(name as StringKey, ctx(lang));
  }
  return null;
}
