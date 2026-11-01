import type { ExpoConfig } from 'expo/config';

const isDevelopment = process.env.APP_VARIANT === 'development';
// Injected by `op run --env-file .env.op`; never committed. Without it the Android map picker is hidden.
const mapsKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY;

// App name and Android package are provisional; final IDs are chosen before store setup (see README).
const config: ExpoConfig = {
  name: 'GymBro (dev)',
  slug: 'omni-pilot',
  version: '0.0.0',
  orientation: 'portrait',
  icon: './assets/images/icon.png',
  scheme: 'omnipilot',
  userInterfaceStyle: 'automatic',
  android: {
    package: 'dev.omni.pilot',
    adaptiveIcon: {
      backgroundColor: '#FFC800',
      foregroundImage: './assets/images/android-icon-foreground.png',
      backgroundImage: './assets/images/android-icon-background.png',
      monochromeImage: './assets/images/android-icon-monochrome.png',
    },
  },
  ios: { bundleIdentifier: 'dev.omni.pilot' },
  plugins: [
    'expo-router',
    'expo-localization',
    [
      'expo-image-picker',
      { photosPermission: 'Allow access to photos to add them to your profile or the branch page.' },
    ],
    ['expo-splash-screen', { backgroundColor: '#FFFFFF', image: './assets/images/splash-icon.png', imageWidth: 76 }],
    ...(mapsKey ? [['react-native-maps', { androidGoogleMapsApiKey: mapsKey }] as [string, object]] : []),
    ...(isDevelopment ? [['expo-build-properties', { android: { usesCleartextTraffic: true } }] as [string, object]] : []),
  ],
  experiments: { typedRoutes: true },
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabasePublishableKey: process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    apiUrl: process.env.EXPO_PUBLIC_API_URL,
    pilotBranchId: process.env.EXPO_PUBLIC_PILOT_BRANCH_ID,
    mapsPickerAvailable: Boolean(mapsKey),
  },
};

export default config;
