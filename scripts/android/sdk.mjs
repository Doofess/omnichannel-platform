#!/usr/bin/env node
// The Android toolchain this repo pins, one source for the installer (setup-sdk.mjs), the gate, CI and the session-start
// warning. The platform and build tools come from the app's Gradle file, so a bump there moves every user at once.
// `node scripts/android/sdk.mjs packages` prints the gate's SDK packages, one per line; `java-home` prints the folder of
// the Java 17 java17() finds, nothing when it is PATH's, and exits 1 when there is none. Node built-ins only.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import os from 'node:os';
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

/** Every SDK package setup-sdk.mjs installs: the gate's, adb, and the emulator with its image; null as gatePackages is. */
export function toolchainPackages(root) {
  const gate = gatePackages(root);
  return gate && [...gate, 'platform-tools', 'emulator', SYSTEM_IMAGE];
}

/** The folder the emulator keeps its virtual devices in, as avdmanager chooses it. */
export function avdHome(env = process.env) {
  return env.ANDROID_AVD_HOME || path.join(env.ANDROID_USER_HOME || path.join(os.homedir(), '.android'), 'avd');
}

/** True when the virtual device AVD names exists: its .ini and its folder, as avdmanager leaves them. */
export function avdExists(env = process.env) {
  const home = avdHome(env);
  return existsSync(path.join(home, `${AVD.name}.ini`)) && existsSync(path.join(home, `${AVD.name}.avd`));
}

/** The major version `java -version` reports for `java`, or null when it doesn't run or says no version. */
export function javaMajor(java) {
  const r = spawnSync(java, ['-version'], { encoding: 'utf8', windowsHide: true, timeout: 10_000 });
  if (r.error || r.status !== 0) return null;
  return /version "(\d+)/.exec(r.stderr)?.[1] ?? null;
}

/** The JDK setup-sdk.mjs installed, or null when it isn't there. */
function installedJdk(env) {
  const home = jdkHome(env);
  return home && existsSync(path.join(home, 'bin', 'java.exe')) ? home : null;
}

/**
 * The Java 17 the installer accepts and the gate runs: JAVA_HOME's, else PATH's (`home` null), else the JDK setup-sdk.mjs
 * installs; null when none is a 17. One lookup for setup-sdk.mjs, android-gate.sh (`java-home` below) and the
 * session-start warning, so the warning clears once the installer is satisfied (#260). `major` runs `java -version`.
 */
export function java17(env = process.env, major = javaMajor) {
  if (env.JAVA_HOME && major(path.join(env.JAVA_HOME, 'bin', 'java')) === '17') return { from: 'JAVA_HOME', home: env.JAVA_HOME };
  if (major('java') === '17') return { from: 'PATH', home: null };
  const home = installedJdk(env);
  return home ? { from: 'installed', home } : null;
}

/** True when java17 finds one; the installed JDK is looked for first, so most callers start no JVM. */
export function gateJavaReady(env = process.env) {
  return installedJdk(env) !== null || java17(env) !== null;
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
    const found = java17();
    if (!found) process.exit(1);
    if (found.home) process.stdout.write(`${found.home}\n`);
  } else {
    process.stderr.write('usage: node scripts/android/sdk.mjs packages|java-home\n');
    process.exit(2);
  }
}
