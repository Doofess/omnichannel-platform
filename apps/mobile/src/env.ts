import Constants from 'expo-constants';

// Only public configuration lives here: the Supabase publishable key, never a service-role key.
// `process.env.EXPO_PUBLIC_*` must be written out in full so Metro can inline it into the bundle.
function required(name: string, value: string | undefined): string {
  if (!value) {
    throw new Error(`Missing ${name}. Copy apps/mobile/.env.example to apps/mobile/.env.local and fill it in.`);
  }
  return value;
}

const extra = (): Record<string, string | undefined> =>
  (Constants.expoConfig?.extra ?? {}) as Record<string, string | undefined>;

export const supabaseUrl = () =>
  required('EXPO_PUBLIC_SUPABASE_URL', process.env.EXPO_PUBLIC_SUPABASE_URL ?? extra().supabaseUrl);
export const supabasePublishableKey = () =>
  required(
    'EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? extra().supabasePublishableKey,
  );
export const apiUrl = () => required('EXPO_PUBLIC_API_URL', process.env.EXPO_PUBLIC_API_URL ?? extra().apiUrl);
export const pilotBranchId = () =>
  required('EXPO_PUBLIC_PILOT_BRANCH_ID', process.env.EXPO_PUBLIC_PILOT_BRANCH_ID ?? extra().pilotBranchId);

// Native sign-in needs a store-registered client (Google OAuth client, Apple capability). None exists in the
// foundation plan, so these read an optional `extra` flag that nothing sets; a later plan turns them on per build.
// True when the build carries a Google Maps key, so the Android pin picker can draw its map. Set in app.config.ts.
export const mapsPickerAvailable = (): boolean => (extra() as Record<string, unknown>).mapsPickerAvailable === true;

export const googleSignInEnabled = (): boolean => extra().googleSignInEnabled === 'true';
export const appleSignInEnabled = (): boolean => extra().appleSignInEnabled === 'true';
