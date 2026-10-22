import { DevSettings } from 'react-native';

/** Restarts the JS bundle so a changed layout direction takes effect. */
export async function reloadApp(): Promise<void> {
  if (__DEV__) {
    DevSettings.reload();
    return;
  }
  const Updates = await import('expo-updates');
  await Updates.reloadAsync();
}
