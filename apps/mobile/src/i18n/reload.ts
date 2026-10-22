import { DevSettings } from 'react-native';

let reloading = false;

/**
 * Restarts the JS bundle so a changed layout direction takes effect. The Account screen and the root layout can
 * both ask for it after one language change; only the first call restarts.
 */
export async function reloadApp(): Promise<void> {
  if (reloading) return;
  reloading = true;
  if (__DEV__) {
    DevSettings.reload();
    return;
  }
  try {
    const Updates = await import('expo-updates');
    await Updates.reloadAsync();
  } catch (error) {
    reloading = false;
    throw error;
  }
}
