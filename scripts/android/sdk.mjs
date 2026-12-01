#!/usr/bin/env node
// The Android toolchain this repo pins, one source for the installer (setup-sdk.mjs), the gate, CI and the session-start
// warning. The platform and build tools come from the app's Gradle file, so a bump there moves every user at once.
// `node scripts/android/sdk.mjs packages` prints the gate's SDK packages, one per line; `java-home` prints the JDK the
// installer puts in place, if it is there. Node built-ins only.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Temurin 17, the JDK the app's Gradle build targets (jvmTarget 17); SHA-256 as Adoptium publishes it.
export const JDK = {
  release: 'jdk-17.0.21.1+2',
  url: 'https://github.com/adoptium/temurin17-binaries/releases/download/jdk-17.0.21.1%2B2/OpenJDK17U-jdk_x64_windows_hotspot_17.0.21.1_2.zip',
  sha256: 'eafba0944f777abdc74d5aad16049c9b5a1275b6ce99e2939ba9f7f3e6f08c87',
};

// Command-line tools 23.0 for Windows; SHA-1 is the only checksum Google's repository index carries for it.
export const CMDLINE_TOOLS = {
  url: 'https://dl.google.com/android/repository/commandlinetools-win-16111833_latest.zip',
  sha1: '57d04f2d75eb8e8fffc5000a987e5de4b5a63e9d',
};

// The emulator's image: the app's targetSdk with Google APIs (Play services, for Maps and Firebase) and root access.
export const SYSTEM_IMAGE = 'system-images;android-36;google_apis;x86_64';
// The virtual device apps/android/README.md names.
export const AVD = { name: 'omni_pixel', device: 'pixel_7' };

/** The SDK folder the gate uses: ANDROID_HOME, else %LOCALAPPDATA%\Android\Sdk (Android Studio's default); null if neither. */
export function sdkRoot(env = process.env) {
  if (env.ANDROID_HOME) return env.ANDROID_HOME;
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'Android', 'Sdk') : null;
}

/** The JDK folder the installer uses when no Java 17 is on this PC; null without LOCALAPPDATA. */
export function jdkHome(env = process.env) {
  return env.LOCALAPPDATA ? path.join(env.LOCALAPPDATA, 'omni', 'jdk', JDK.release) : null;
}

/**
 * The SDK packages the gate's build pins (`compileSdk = N`, `buildToolsVersion = "x.y.z"` in the app's Gradle file),
 * as sdkmanager names them; null when the checkout has no Android app or the file says neither in that form.
 */
export function gatePackages(root) {
  let text;
  try {
    text = readFileSync(path.join(root, 'apps', 'android', 'app', 'build.gradle.kts'), 'utf8');
  } catch {
    return null;
  }
  const sdk = /^\s*compileSdk\s*=\s*(\d+)\s*$/m.exec(text)?.[1];
  const tools = /^\s*buildToolsVersion\s*=\s*"([\d.]+)"\s*$/m.exec(text)?.[1];
  if (!sdk || !tools) return null;
  return [`platforms;${platformDir(Number(sdk))}`, `build-tools;${tools}`];
}

// From API 37 Google names each platform by its minor level too (`android-37.0`); `compileSdk = 37` means 37.0.
function platformDir(api) {
  return api >= 37 ? `android-${api}.0` : `android-${api}`;
}

/** The packages that sdkmanager has not installed in `sdk` (it leaves a package.xml in each package's folder). */
export function missingPackages(sdk, packages) {
  return packages.filter((p) => !existsSync(path.join(sdk, ...p.split(';'), 'package.xml')));
}

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const what = process.argv[2];
  if (what === 'packages') {
    const pkgs = gatePackages(REPO);
    if (!pkgs) {
      process.stderr.write('apps/android/app/build.gradle.kts pins no compileSdk or buildToolsVersion in the form this reads\n');
      process.exit(1);
    }
    process.stdout.write(`${pkgs.join('\n')}\n`);
  } else if (what === 'java-home') {
    const home = jdkHome();
    if (home && existsSync(path.join(home, 'bin', 'java.exe'))) process.stdout.write(`${home}\n`);
  } else {
    process.stderr.write('usage: node scripts/android/sdk.mjs packages|java-home\n');
    process.exit(2);
  }
}
