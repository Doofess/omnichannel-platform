import AsyncStorage from '@react-native-async-storage/async-storage';
import { reloadAppAsync } from 'expo';
import type { Lang } from '@omni/strings';

const ATTEMPT_KEY = 'direction-reload';
/** How long a recorded restart for a language counts as "just tried". */
const ATTEMPT_WINDOW_MS = 30_000;

let reloadingFor: Lang | null = null;

/** True when the last restart for this language was started so recently that the platform evidently refused it. */
async function triedRecently(lang: Lang): Promise<boolean> {
  try {
    const raw = await AsyncStorage.getItem(ATTEMPT_KEY);
    if (!raw) return false;
    const last = JSON.parse(raw) as { lang?: unknown; at?: unknown };
    return last.lang === lang && typeof last.at === 'number' && Date.now() - last.at < ATTEMPT_WINDOW_MS;
  } catch {
    return false;
  }
}

/**
 * Restarts the JS bundle so a changed layout direction takes effect. The Account screen and the root layout can
 * both ask for it after one language change; only the first call restarts. The attempt is also written to storage,
 * so a platform that keeps the old direction cannot send the restarted app into a restart loop.
 */
export async function reloadApp(lang: Lang): Promise<void> {
  if (reloadingFor === lang) return;
  reloadingFor = lang;
  try {
    if (await triedRecently(lang)) return;
    try {
      await AsyncStorage.setItem(ATTEMPT_KEY, JSON.stringify({ lang, at: Date.now() }));
    } catch {
      // Without the record the in-memory guard still holds for this run.
    }
    await reloadAppAsync('layout direction changed');
  } catch (error) {
    reloadingFor = null;
    await AsyncStorage.removeItem(ATTEMPT_KEY).catch(() => {});
    throw error;
  }
}
