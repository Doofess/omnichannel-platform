import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Brand, ThemeName } from '@omni/client-core/theme';
import { formFor, t, type FormOfAddress, type Lang, type StringContext, type StringKey } from '@omni/strings';
import type { DesktopBridge } from '../../shared/bridge';
import { rememberedBrand } from './brand';
import { FeedbackProvider } from '../ui/FeedbackDialog';
import { clearImageCache } from '../ui/imageCache';
import { applyThemeVars } from '../ui/tokens.css';
import '../ui/base.css';

export type ThemePreference = 'light' | 'dark' | 'system';
export type LocaleSource = { language: Lang; form_of_address: FormOfAddress | null };

/** window.desktop, exposed by the preload script. */
export function useBridge(): DesktopBridge {
  return window.desktop;
}

type LocaleValue = {
  lang: Lang;
  dir: 'rtl' | 'ltr';
  form: StringContext['form'];
  t: (key: StringKey, args?: Record<string, string | number>) => string;
  /** Copy about another person in their own form of address (a member's `form_of_address`), as the phone's `tAbout`. */
  tAbout: (form: string | null | undefined, key: StringKey, args?: Record<string, string | number>) => string;
};
const LocaleContext = createContext<LocaleValue | null>(null);

export function useLocale(): LocaleValue {
  const v = useContext(LocaleContext);
  if (!v) throw new Error('LocaleProvider is missing');
  return v;
}
export function useT(): LocaleValue['t'] {
  return useLocale().t;
}

/** Before sign-in there is no profile, so the OS locale decides: he* gives Hebrew, everything else English. */
function osLang(): Lang {
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('he') ? 'he' : 'en';
}

export function LocaleProvider({ me, children }: { me?: LocaleSource | null | undefined; children: ReactNode }) {
  const lang = me?.language ?? osLang();
  const form = formFor(me?.form_of_address);
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
  }, [lang, dir]);
  const value = useMemo<LocaleValue>(
    () => ({
      lang,
      dir,
      form,
      t: (key, args) => t(key, { lang, form }, args),
      tAbout: (about, key, args) => t(key, { lang, form: formFor(about as FormOfAddress | null | undefined) }, args),
    }),
    [lang, dir, form],
  );
  return <LocaleContext.Provider value={value}>{children}</LocaleContext.Provider>;
}

const DARK_QUERY = '(prefers-color-scheme: dark)';
const ThemeContext = createContext<ThemeName>('light');
export function useTheme(): ThemeName {
  return useContext(ThemeContext);
}

// Outside a ThemeProvider the look is GymBro's, so nothing rendered without one shows another company's logo (D540).
const BrandContext = createContext<Brand>('gymbro');
export function useBrand(): Brand {
  return useContext(BrandContext);
}

function systemTheme(): ThemeName {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches ? 'dark' : 'light';
}

export function ThemeProvider({
  preference = 'system',
  brand = 'golds',
  children,
}: {
  preference?: ThemePreference | undefined;
  brand?: Brand | undefined;
  children: ReactNode;
}) {
  const [system, setSystem] = useState<ThemeName>(systemTheme);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia(DARK_QUERY);
    const onChange = () => setSystem(mq.matches ? 'dark' : 'light');
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  const theme: ThemeName = preference === 'system' ? system : preference;
  useLayoutEffect(() => {
    const root = document.documentElement;
    applyThemeVars(root, theme, brand);
    root.dataset.theme = theme;
    root.dataset.brand = brand;
    root.style.colorScheme = theme;
  }, [theme, brand]);
  useLayoutEffect(() => {
    void window.desktop?.window.setTitleBarTheme(theme)?.catch(() => {});
  }, [theme]);
  return (
    <ThemeContext.Provider value={theme}>
      <BrandContext.Provider value={brand}>{children}</BrandContext.Provider>
    </ThemeContext.Provider>
  );
}

export function Providers({
  me,
  themePreference,
  sessionKey,
  brand,
  children,
}: {
  me?: LocaleSource | null | undefined;
  /** The look on show (brandOf, D459); without it, the PC's remembered look. */
  brand?: Brand | undefined;
  themePreference?: ThemePreference | undefined;
  /** The signed-in account id, or null: a change closes the summary window and empties the image cache. */
  sessionKey?: string | null | undefined;
  children: ReactNode;
}) {
  // Emptied while rendering, not in an effect: a picture that remounts under the new key must not find the old one.
  const imagesOf = useRef(sessionKey);
  if (imagesOf.current !== sessionKey) {
    imagesOf.current = sessionKey;
    clearImageCache();
  }
  return (
    <ThemeProvider preference={themePreference} brand={brand ?? rememberedBrand()}>
      <LocaleProvider me={me}>
        <FeedbackProvider sessionKey={sessionKey}>{children}</FeedbackProvider>
      </LocaleProvider>
    </ThemeProvider>
  );
}
