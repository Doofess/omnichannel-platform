import type { ThemePreference } from '../app/Providers';

const KEY = 'omni.desktop.theme';

/** The stored light/dark/system choice (D144); 'system' when nothing usable is stored or storage is unavailable. */
export function readThemePreference(): ThemePreference {
  try {
    const v = window.localStorage.getItem(KEY);
    return v === 'light' || v === 'dark' || v === 'system' ? v : 'system';
  } catch {
    return 'system';
  }
}

export function saveThemePreference(preference: ThemePreference): void {
  try {
    window.localStorage.setItem(KEY, preference);
  } catch {
    // The choice still applies for this run.
  }
}
