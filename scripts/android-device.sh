#!/usr/bin/env bash
# The Android test app on a real phone (or the emulator), against this PC's local stack, in one command:
#   1. sets up the local Landmark branch with a synthetic manager (scripts/android/device-setup.mts);
#   2. builds and installs the debug app ("GymBro (dev)") pointed at 127.0.0.1;
#   3. forwards the phone's ports for the API (8790, or OMNI_DEVICE_API_PORT) and Supabase (54321) to this PC through adb;
#   4. runs the local API there with VERIFY_MODE=dev (code 123456, nothing is sent) until Ctrl+C.
# --new-account frees the manager phone from the local account that signed in with it before, so the next phone
# sign-in with it makes a new account.
# Local only: no cloud resource and no 1Password value. The local stack is shared by every worktree, so this script
# never starts, stops or resets it. The API port is not the usual 8787, which `wrangler dev` also takes by default.
set -euo pipefail
if [ $# -gt 1 ] || { [ $# -eq 1 ] && [ "$1" != --new-account ]; }; then
  echo "Usage: bash scripts/android-device.sh [--new-account]"; exit 2
fi
cd "$(dirname "$0")/.." || exit 2
L="${TMPDIR:-/tmp}/omni-android-device"
mkdir -p "$L"
PORT="${OMNI_DEVICE_API_PORT:-8790}"

SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
if command -v cygpath >/dev/null 2>&1; then SDK="$(cygpath -u "$SDK")"; fi
export ANDROID_HOME="$SDK"
ADB="$SDK/platform-tools/adb"
[ -x "$ADB" ] || [ -x "$ADB.exe" ] || { echo "adb not found in $SDK/platform-tools (install Android SDK Platform-Tools)"; exit 2; }
if ! java -version 2>&1 | head -1 | grep -q '"17\.'; then echo "java 17 required"; exit 2; fi

# 1. the API port must be free on both loopback addresses (the API runner checks again; this fails before the build)
if ! npx tsx apps/api/src/port-in-use.ts "$PORT"; then
  echo "Port $PORT is already in use on this PC. Stop that program, or pick another port: OMNI_DEVICE_API_PORT=8791"; exit 2
fi

# 2. the stack and its local keys (the CLI's published local defaults; never printed)
if ! ENVS="$(npx supabase status -o env 2>/dev/null)"; then
  echo "The local stack is not running. Start it with: npx -y pnpm@12.4.1 db:start"; exit 2
fi
val() { printf '%s\n' "$ENVS" | grep "^$1=" | head -1 | cut -d= -f2- | tr -d '"' || true; }
PUBLISHABLE="$(val PUBLISHABLE_KEY)"
SECRET="$(val SECRET_KEY)"
if [ -z "$PUBLISHABLE" ] || [ -z "$SECRET" ]; then echo "supabase status gave no keys"; exit 2; fi

# 3. exactly one authorised phone or emulator (ANDROID_SERIAL picks one when several are connected)
DEVICES="$("$ADB" devices | awk 'NR > 1 && NF >= 2 { print $2 }')"
if [ -z "${ANDROID_SERIAL:-}" ]; then
  if printf '%s\n' "$DEVICES" | grep -qx unauthorized; then
    echo "The phone has not allowed this PC yet: unlock it and accept the 'Allow USB debugging?' prompt."; exit 2
  fi
  n="$(printf '%s\n' "$DEVICES" | grep -cx device || true)"
  if [ "$n" -eq 0 ]; then
    echo "No phone found. On the phone: Settings > About phone > Software information, tap Build number 7 times;"
    echo "then Settings > Developer options > USB debugging on. Connect the cable and accept the prompt."; exit 2
  fi
  if [ "$n" -gt 1 ]; then echo "More than one device: set ANDROID_SERIAL to one of '$ADB devices'."; exit 2; fi
fi

# 4. the API role's local password, then the branch and its manager
npx tsx scripts/android/device-setup.mts "$@"

# 5. build and install (BuildConfig takes the URLs at build time)
if [ ! -f apps/android/local.properties ]; then
  if command -v cygpath >/dev/null 2>&1; then SD="$(cygpath -m "$ANDROID_HOME")"; else SD="$ANDROID_HOME"; fi
  printf 'sdk.dir=%s\n' "${SD//:/\\:}" >apps/android/local.properties
fi
echo "Building and installing the app (a few minutes the first time; log: $L/install.log)"
if ! (cd apps/android && OMNI_API_URL="http://127.0.0.1:$PORT" OMNI_SUPABASE_URL=http://127.0.0.1:54321 \
  OMNI_SUPABASE_PUBLISHABLE_KEY="$PUBLISHABLE" OMNI_PILOT_BRANCH_ID=58f26f81-aa11-4fc0-86d5-c71b0c313e2c \
  ./gradlew --no-daemon -q installDebug) >"$L/install.log" 2>&1; then
  echo "Install failed:"; grep -E "What went wrong|INSTALL_FAILED|error:" -A3 "$L/install.log" | head -20; exit 1
fi
echo "APK: apps/android/app/build/outputs/apk/debug/app-debug.apk"

# 6. the phone's 127.0.0.1 reaches this PC (adb drops it on every reconnect: run this script again)
"$ADB" reverse "tcp:$PORT" "tcp:$PORT" >/dev/null
"$ADB" reverse tcp:54321 tcp:54321 >/dev/null

# 7. the API, with fresh keys each run
# A key never starts with "/": Git Bash rewrites an environment value that looks like a POSIX path ("/abc" becomes
# "C:/Program Files/Git/abc") on its way to node, and the API then refuses PUSH_TOKEN_KEY (about one run in 64).
key() { node -e "const c=require('node:crypto');let k;do{k=c.randomBytes(32).toString('base64')}while(k[0]==='/');process.stdout.write(k)"; }
export PORT API_DATABASE_URL=postgresql://app_api_authenticator:local-only-app-api@127.0.0.1:54322/postgres
export SUPABASE_URL=http://127.0.0.1:54321 SUPABASE_SECRET_KEY="$SECRET" STORAGE_SECRET_KEY="$SECRET"
REQUEST_DIGEST_KEY="$(key)"; PUSH_TOKEN_KEY="$(key)"; VERIFY_CODE_KEY="$(key)"
export REQUEST_DIGEST_KEY PUSH_TOKEN_KEY VERIFY_CODE_KEY VERIFY_MODE=dev
unset VERCEL_ENV
cat <<'EOF'

On the phone, open "GymBro (dev)":
  - Sign in with phone 050-970-0001 and code 123456 (VERIFY_MODE=dev: nothing is sent). That number is the manager
    of Gold's Gym Landmark.
  - Fake gym data (trainers, members, appointments): in another window run npx -y pnpm@12.4.1 seed:local
  - Keep the phone connected; this window runs the API until Ctrl+C.

EOF
cd apps/api
exec npx tsx src/dev.ts
