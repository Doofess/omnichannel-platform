#!/usr/bin/env node
// pnpm setup:android: puts this repo's Android toolchain on a Windows PC, and on a second run changes nothing.
// - a Java 17 (Temurin, into %LOCALAPPDATA%\omni\jdk\) unless one is on PATH or in JAVA_HOME;
// - the SDK command-line tools, then the gate's platform and build tools, platform-tools, the emulator and its image,
//   into the gate's SDK folder (ANDROID_HOME, else %LOCALAPPDATA%\Android\Sdk);
// - the virtual device omni_pixel, with the keyboard device apps/android/README.md explains.
// `--boot-check` then starts that device headless, waits for Android to finish booting and stops it again.
// Pins live in ./sdk.mjs. Downloads are checked against their published checksums before anything is moved into place.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { AVD, CMDLINE_TOOLS, JDK, SYSTEM_IMAGE, gatePackages, jdkHome, missingPackages, sdkRoot } from './sdk.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const bootCheck = process.argv.includes('--boot-check');

function fail(msg) {
  process.stderr.write(`setup:android: ${msg}\n`);
  process.exit(1);
}

// The SDK's sdkmanager and avdmanager are .bat files, which Node runs only through cmd.exe; every argument here is
// this script's own constant or path, quoted so the SDK path's spaces and the packages' semicolons stay one word.
function runBat(bat, args, { input, env } = {}) {
  const line = [bat, ...args].map((a) => `"${a}"`).join(' ');
  return spawnSync(line, { shell: true, input, env, encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
}

function javaMajor(java) {
  const r = spawnSync(java, ['-version'], { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) return null;
  return /version "(\d+)/.exec(r.stderr)?.[1] ?? null;
}

async function download(url, file, algo) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`GET ${url} failed: HTTP ${res.status}`);
  const hash = createHash(algo);
  const body = Readable.fromWeb(res.body);
  body.on('data', (chunk) => hash.update(chunk));
  await pipeline(body, fs.createWriteStream(file));
  return hash.digest('hex');
}

function tarCommand() {
  // Windows' own bsdtar reads zip; a GNU tar earlier on PATH (Git Bash) does not.
  const sys = path.join(process.env.SystemRoot || 'C:/Windows', 'System32', 'tar.exe');
  return fs.existsSync(sys) ? sys : 'tar';
}

/** Downloads `url`, checks it, extracts it beside `target` and moves its one top folder to `target`. */
async function installZip(url, algo, want, target, label) {
  const parent = path.dirname(target);
  fs.mkdirSync(parent, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(parent, '.install-'));
  try {
    const zip = path.join(tmp, 'download.zip');
    console.log(`${label}: downloading ${url}`);
    const got = await download(url, zip, algo);
    if (got !== want) throw new Error(`${label} failed its ${algo} check (pinned ${want}, downloaded ${got}); nothing was installed`);
    const stage = path.join(tmp, 'extract');
    fs.mkdirSync(stage);
    const r = spawnSync(tarCommand(), ['-xf', zip, '-C', stage], { encoding: 'utf8', windowsHide: true });
    if (r.status !== 0) throw new Error(`${label}: extracting failed: ${r.stderr || r.error?.message}`);
    const tops = fs.readdirSync(stage);
    if (tops.length !== 1) throw new Error(`${label}: expected one folder in the archive, found ${tops.join(', ')}`);
    fs.renameSync(path.join(stage, tops[0]), target);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

if (process.platform !== 'win32') fail('this installer is for Windows; CI installs the same packages with the runner\'s sdkmanager');
const sdk = sdkRoot();
if (!sdk) fail('neither ANDROID_HOME nor LOCALAPPDATA is set; cannot choose the SDK folder');
const gate = gatePackages(REPO);
if (!gate) fail('apps/android/app/build.gradle.kts pins no compileSdk or buildToolsVersion in the form sdk.mjs reads');

// 1. Java 17: sdkmanager, avdmanager and the gate all need it.
let javaHome = null;
if (process.env.JAVA_HOME && javaMajor(path.join(process.env.JAVA_HOME, 'bin', 'java')) === '17') {
  javaHome = process.env.JAVA_HOME;
  console.log(`java: 17 at ${javaHome} (JAVA_HOME)`);
} else if (javaMajor('java') === '17') {
  console.log('java: 17 on PATH');
} else {
  javaHome = jdkHome();
  if (fs.existsSync(path.join(javaHome, 'bin', 'java.exe'))) {
    console.log(`java: ${JDK.release} already at ${javaHome}`);
  } else {
    await installZip(JDK.url, 'sha256', JDK.sha256, javaHome, `java ${JDK.release}`);
    console.log(`java: ${JDK.release} installed at ${javaHome}`);
  }
}
const env = { ...process.env, ANDROID_HOME: sdk };
if (javaHome) {
  env.JAVA_HOME = javaHome;
  // Windows keeps one PATH under whatever case it was created with ('Path' as a rule).
  const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH') ?? 'Path';
  env[key] = `${path.join(javaHome, 'bin')};${env[key] ?? ''}`;
}

// 2. Command-line tools, where sdkmanager expects to find itself.
const tools = path.join(sdk, 'cmdline-tools', 'latest');
const sdkmanager = path.join(tools, 'bin', 'sdkmanager.bat');
const avdmanager = path.join(tools, 'bin', 'avdmanager.bat');
if (fs.existsSync(sdkmanager)) {
  console.log(`cmdline-tools: already at ${tools}`);
} else {
  await installZip(CMDLINE_TOOLS.url, 'sha1', CMDLINE_TOOLS.sha1, tools, 'cmdline-tools');
  console.log(`cmdline-tools: installed at ${tools}`);
}

// 3. SDK packages: only the missing ones, so a second run downloads nothing.
const wanted = ['platform-tools', 'emulator', ...gate, SYSTEM_IMAGE];
const missing = missingPackages(sdk, wanted);
if (missing.length === 0) {
  console.log(`sdk: ${wanted.join(', ')} already installed`);
} else {
  // The owner approved installing the SDK here (#260); its licences must be accepted before sdkmanager installs.
  const lic = runBat(sdkmanager, [`--sdk_root=${sdk}`, '--licenses'], { input: 'y\n'.repeat(50), env });
  if (lic.status !== 0) fail(`accepting the SDK licences failed:\n${(lic.stdout + lic.stderr).slice(-2000)}`);
  console.log(`sdk: installing ${missing.join(', ')}`);
  const r = runBat(sdkmanager, [`--sdk_root=${sdk}`, '--install', ...missing], { env });
  const still = missingPackages(sdk, wanted);
  if (r.status !== 0 || still.length) fail(`sdkmanager did not install ${still.join(', ') || 'everything'}:\n${(r.stdout + r.stderr).slice(-2000)}`);
  console.log('sdk: installed');
}

// 4. The virtual device, and its keyboard line on every run (README: without it the emulator's own buttons do nothing).
const avdHome = process.env.ANDROID_AVD_HOME || path.join(process.env.ANDROID_USER_HOME || path.join(os.homedir(), '.android'), 'avd');
const avdDir = path.join(avdHome, `${AVD.name}.avd`);
if (fs.existsSync(path.join(avdHome, `${AVD.name}.ini`)) && fs.existsSync(avdDir)) {
  console.log(`avd: ${AVD.name} already exists`);
} else {
  const r = runBat(avdmanager, ['create', 'avd', '-n', AVD.name, '-k', SYSTEM_IMAGE, '-d', AVD.device, '--force'], { input: 'no\n', env });
  if (r.status !== 0) fail(`avdmanager could not create ${AVD.name}:\n${(r.stdout + r.stderr).slice(-2000)}`);
  console.log(`avd: ${AVD.name} created (${AVD.device}, ${SYSTEM_IMAGE})`);
}
const config = path.join(avdDir, 'config.ini');
const text = fs.readFileSync(config, 'utf8');
if (/^hw\.keyboard\s*=\s*yes\s*$/m.test(text)) {
  console.log('avd: hw.keyboard=yes');
} else {
  const next = /^hw\.keyboard\s*=.*$/m.test(text) ? text.replace(/^hw\.keyboard\s*=.*$/m, 'hw.keyboard=yes') : `${text.replace(/\s*$/, '\n')}hw.keyboard=yes\n`;
  fs.writeFileSync(config, next);
  console.log('avd: hw.keyboard set to yes');
}

// 5. Can the emulator use the CPU's virtualisation? Without it the device won't boot in useful time.
const emulator = path.join(sdk, 'emulator', 'emulator.exe');
const accel = spawnSync(emulator, ['-accel-check'], { encoding: 'utf8', windowsHide: true, env });
const accelLine = (accel.stdout || '').split(/\r?\n/).find((l) => /accel|WHPX|AEHD|hypervisor/i.test(l) && !/^accel:?$/.test(l.trim()));
console.log(`emulator: ${accelLine?.trim() || `accel-check exited ${accel.status}`}`);

if (bootCheck) await boot();
console.log(`done: SDK at ${sdk}, device ${AVD.name}`);

// Starts omni_pixel headless on a console port of its own, waits for sys.boot_completed, then stops that emulator only.
async function boot() {
  const adb = path.join(sdk, 'platform-tools', 'adb.exe');
  const port = 5584;
  const serial = `emulator-${port}`;
  const started = Date.now();
  const child = spawn(emulator, ['-avd', AVD.name, '-port', String(port), '-no-window', '-no-audio', '-no-snapshot', '-no-boot-anim'], {
    env,
    stdio: 'ignore',
    windowsHide: true,
  });
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  const adbOut = (args) => spawnSync(adb, ['-s', serial, ...args], { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).stdout?.trim() ?? '';
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let booted = false;
  while (!exited && Date.now() - started < 300_000) {
    if (adbOut(['shell', 'getprop', 'sys.boot_completed']) === '1') {
      booted = true;
      break;
    }
    await wait(3000);
  }
  const secs = Math.round((Date.now() - started) / 1000);
  if (booted) console.log(`boot: ${AVD.name} booted in ${secs} s (Android ${adbOut(['shell', 'getprop', 'ro.build.version.release'])}, API ${adbOut(['shell', 'getprop', 'ro.build.version.sdk'])})`);
  // Stop only the emulator this run started: its own console port, then its own PID if it lingers.
  if (!exited) spawnSync(adb, ['-s', serial, 'emu', 'kill'], { windowsHide: true, timeout: 10_000 });
  for (let i = 0; i < 40 && !exited; i++) await wait(500);
  if (!exited) child.kill();
  if (!booted) fail(`${AVD.name} did not finish booting within ${secs} s`);
  console.log('boot: emulator stopped');
}
