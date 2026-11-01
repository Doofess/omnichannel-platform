import type { Observance } from '@omni/api-contract';
import { en, formFor, he, t, type Lang, type StringKey } from '@omni/strings';

const ctx = (lang: Lang) => ({ lang, form: formFor(null) });
const has = (key: string, lang: Lang) => key in (lang === 'he' ? he : en);

/** True when both catalogs name this day: a newer server may send one this build has never heard of. */
export const isKnownObservance = (o: Pick<Observance, 'key'>) =>
  has(`observance.${o.key}`, 'he') && has(`observance.${o.key}`, 'en');

/** The catalog name plus the shift suffix, as the phone app's `observanceLabel`. */
export function observanceLabel(o: Pick<Observance, 'key' | 'shift'>, lang: Lang): string {
  const name = t(`observance.${o.key}` as StringKey, ctx(lang));
  return o.shift === 'none' ? name : `${name}${t(`observance.shift.${o.shift}` as StringKey, ctx(lang))}`;
}

/** The known observances that cover the civil day `day` (YYYY-MM-DD). */
export function observancesOn(day: string, list: readonly Observance[]): Observance[] {
  return list.filter((o) => isKnownObservance(o) && o.starts_on <= day && o.ends_on >= day);
}
