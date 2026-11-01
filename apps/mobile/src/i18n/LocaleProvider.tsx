import type { Form } from '@omni/booking-domain';
import type { Me } from '@omni/api-contract';
import { formFor, t as translate, type FormOfAddress, type Lang, type StringKey } from '@omni/strings';
import { getLocales } from 'expo-localization';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { I18nManager } from 'react-native';

type LocaleValue = {
  lang: Lang;
  form: Form;
  isRTL: boolean;
  t: (k: StringKey, args?: Record<string, string | number>) => string;
  /** Copy that names a member takes that member's form_of_address, not the viewer's (D149, D152). */
  tAbout: (
    formOfAddress: string | null | undefined,
    k: StringKey,
    args?: Record<string, string | number>,
  ) => string;
};

const LocaleContext = createContext<LocaleValue | null>(null);

/** Before sign-in the language follows the device: Hebrew for he/iw, otherwise English. */
export function deviceLang(): Lang {
  const code = getLocales()[0]?.languageCode?.toLowerCase() ?? '';
  return code.startsWith('he') || code.startsWith('iw') ? 'he' : 'en';
}

/**
 * The language the layout direction follows: the account's once it is known, the device's when signed out, and
 * null while either is still loading (applying the device language then would flip a signed-in English account).
 */
export function directionLang(state: { ready: boolean; signedIn: boolean; language?: Lang }, device: Lang): Lang | null {
  if (!state.ready) return null;
  if (!state.signedIn) return device;
  return state.language ?? null;
}

/** Sets the layout direction for a language. Returns true when the app must reload for it to apply. */
export function applyDirection(lang: Lang): boolean {
  const rtl = lang === 'he';
  I18nManager.allowRTL(rtl);
  I18nManager.forceRTL(rtl);
  return I18nManager.isRTL !== rtl;
}

export function LocaleProvider({
  me,
  children,
}: {
  me?: Pick<Me, 'language' | 'form_of_address'> | null;
  children: ReactNode;
}) {
  const lang: Lang = me?.language ?? deviceLang();
  const form = formFor(me?.form_of_address);
  const value = useMemo<LocaleValue>(
    () => ({
      lang,
      form,
      isRTL: lang === 'he',
      t: (k, args) => translate(k, { lang, form }, args),
      tAbout: (f, k, args) => translate(k, { lang, form: formFor(f as FormOfAddress | null | undefined) }, args),
    }),
    [lang, form],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

export function useLocale(): LocaleValue {
  const v = useContext(LocaleContext);
  if (!v) throw new Error('useLocale must be used inside LocaleProvider');
  return v;
}
