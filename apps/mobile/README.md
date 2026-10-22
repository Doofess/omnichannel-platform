# @omni/mobile

Expo SDK 58 (React Native 0.88, expo-router) app for every role on Android and iOS. Pilot scope: appointments and notifications.

## Provisional identifiers

App name `GymBro (dev)` and Android package / iOS bundle id `dev.omni.pilot` are placeholders. Final IDs are chosen before store setup and must be recorded here. No Expo, EAS, Firebase, Google or Apple account exists yet.

## Configuration

Copy `.env.example` to `.env.local` (gitignored). The app only ever holds the Supabase publishable key. From the Android emulator the host machine is `10.0.2.2`, so local Supabase is `http://10.0.2.2:54321` and the API is `http://10.0.2.2:3000`. Set `APP_VARIANT=development` to allow cleartext HTTP to those addresses (Android `usesCleartextTraffic`, via `expo-build-properties`).

## Running on an Android emulator

1. Install Android Studio, a JDK 17, and the Android SDK; create a virtual device in Device Manager.
2. Set `ANDROID_HOME` (Windows: `%LOCALAPPDATA%\Android\Sdk`) and add `platform-tools` to `PATH`.
3. Start the emulator, then from this folder run `APP_VARIANT=development npx expo run:android`. This generates `android/` (gitignored, never committed).
4. Local Supabase and the API must be running on the host (`pnpm db:start`).

## Tests and checks

- `pnpm --filter @omni/mobile test` runs Jest (jest-expo, Testing Library). Asynchronous `render`/`fireEvent` are awaited.
- `npx tsc -p apps/mobile/tsconfig.json` typechecks.
- `npx expo export --platform android --output-dir "$TEMP/omni-export"` proves Metro bundles the workspace packages without a device.

## Notes

- Metro resolution: the shared packages import siblings as `./x.js` pointing at `./x.ts`. `metro.config.js` retries those as `.ts`/`.tsx`. Workspace packages resolve under pnpm's isolated install, so `nodeLinker: hoisted` was not needed.
- `@react-native-async-storage/async-storage` is pinned to 2.2.0, the version Expo SDK 58 bundles.
- Direction: Hebrew is RTL. A change of direction needs one app reload (`src/i18n/reload.ts`).
- Account deletion (S-06) is not in this plan: the API has no route for it yet. Sign-out ends the server session and clears this device.
