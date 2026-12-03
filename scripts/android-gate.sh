#!/usr/bin/env bash
# Android gate: unit tests, lint, debug APK, then the generated-file drift checks.
# Full logs go to $GATE_LOG_DIR (same convention as scripts/gate.sh); only results are printed.
set -o pipefail
cd "$(dirname "$0")/.." || exit 2
# One Android gate at a time on this PC (#259): re-run this script inside the machine-wide 'android' slot.
# This bash by its Windows path, since cmd.exe (the helper's shell there) could otherwise find WSL's bash first.
case ",${OMNI_LOCK_HELD:-}," in
  *,android,*) ;;
  *)
    B="$BASH"; if command -v cygpath >/dev/null 2>&1; then B="$(cygpath -w "$BASH")"; fi
    exec node scripts/lock/slot.mjs android "$B" scripts/android-gate.sh "$@" ;;
esac
L="${GATE_LOG_DIR:-${TMPDIR:-/tmp}/omni-gate-$(basename "$PWD")}"
mkdir -p "$L" || exit 2
fail=0

SDK="${ANDROID_HOME:-$LOCALAPPDATA/Android/Sdk}"
if command -v cygpath >/dev/null 2>&1; then export ANDROID_HOME="$(cygpath -u "$SDK")"; else export ANDROID_HOME="$SDK"; fi
# The Java 17 `pnpm setup:android` accepts and the session-start warning looks for, by their one lookup (java17 in
# scripts/android/sdk.mjs): JAVA_HOME's, else PATH's, else the one setup:android installs.
if JH="$(node scripts/android/sdk.mjs java-home)"; then
  if [ -n "$JH" ]; then
    if command -v cygpath >/dev/null 2>&1; then JH="$(cygpath -u "$JH")"; fi
    export JAVA_HOME="$JH" PATH="$JH/bin:$PATH"
  else
    unset JAVA_HOME # PATH's Java 17: gradlew runs JAVA_HOME's java whenever it is set, and that one is not a 17
  fi
fi
# Match the version line, not line 1: a set JAVA_TOOL_OPTIONS makes java print "Picked up ..." first.
if ! java -version 2>&1 | grep -q 'version "17\.'; then echo "android: java 17 required"; java -version 2>&1 | grep version; exit 2; fi
# Robolectric 4.17 finds its android-all jar under the Maven cache by a URL path, so a space in the profile folder
# arrives as %20 and its native graphics runtime fails to load (UnsatisfiedLinkError in every Compose test, #260).
# Point it at the same folder by its space-free 8.3 short name; the folder must exist to have one.
if command -v cygpath >/dev/null 2>&1 && [ -n "${USERPROFILE:-}" ]; then
  M2="$USERPROFILE/.m2/repository"
  case "$M2" in *" "*)
    mkdir -p "$M2"; M2S="$(cygpath -d "$M2")"
    case "$M2S" in *" "*) echo "android: $M2 has a space and no short name; Robolectric's graphics tests will fail";; *)
      export JAVA_TOOL_OPTIONS="${JAVA_TOOL_OPTIONS:+$JAVA_TOOL_OPTIONS }-Dmaven.repo.local=$M2S";; esac;;
  esac
fi
if [ ! -f apps/android/local.properties ]; then
  if command -v cygpath >/dev/null 2>&1; then SD="$(cygpath -m "$ANDROID_HOME")"; else SD="$ANDROID_HOME"; fi
  SD="${SD//:/\\:}"   # properties files need the drive-letter colon escaped
  printf 'sdk.dir=%s\n' "$SD" >apps/android/local.properties
fi
if [ -z "${OMNI_SUPABASE_PUBLISHABLE_KEY:-}" ]; then
  K="$(npx supabase status -o env 2>/dev/null | grep PUBLISHABLE_KEY | head -1 | cut -d= -f2- | tr -d '"')"
  [ -n "$K" ] && export OMNI_SUPABASE_PUBLISHABLE_KEY="$K"
fi

# gradlew must be tracked executable, or ./gradlew fails with "Permission denied" on Linux/macOS.
if ! git ls-files -s apps/android/gradlew | grep -q '^100755 '; then
  echo "android: apps/android/gradlew is not tracked as 100755 (git update-index --chmod=+x)"; exit 2
fi

echo "logs: $L"
# The machine's zone, cores and the JVM's locale and encoding, so a failure only one machine shows can be compared (#260).
echo "android: env utc-offset=$(date +%z) cpus=$(nproc 2>/dev/null) $(java -XshowSettings:properties -version 2>&1 | grep -E '^ *(user\.(language|country)|file\.encoding) =' | tr -d ' ' | tr '\n' ' ')"
# An earlier run's results go first, so a build that fails before its tests run prints none of them as this run's
# (review of #240, finding 7). Not filtered by file age: Gradle keeps a test task's results when it is up to date.
rm -rf apps/android/app/build/test-results/testDebugUnitTest
if (cd apps/android && ./gradlew --no-daemon -q testDebugUnitTest lintDebug assembleDebug) >"$L/gate-android.log" 2>&1; then
  echo "android: tests ok"
else
  echo "android: tests FAILED"; grep -E "FAILED|^e:|error:|What went wrong" -A2 "$L/gate-android.log" | head -30; fail=1
fi
# Counts and each failing test by name: -q keeps them out of Gradle's output, and a CI log is all a reader may have.
node scripts/android/junit-summary.mjs apps/android/app/build/test-results/testDebugUnitTest
[ -f apps/android/app/build/outputs/apk/debug/app-debug.apk ] && echo "apk: apps/android/app/build/outputs/apk/debug/app-debug.apk" || { echo "apk missing"; fail=1; }

# Drift checks added by plan 26 tasks 2-4.
if [ -f scripts/openapi/check.mjs ]; then
  if node scripts/openapi/check.mjs >"$L/gate-android-drift.log" 2>&1; then echo "android: drift ok"; else echo "android: drift FAILED"; tail -10 "$L/gate-android-drift.log"; fail=1; fi
fi
if [ -f scripts/openapi/kotlin.mjs ]; then
  if node scripts/openapi/kotlin.mjs --check >"$L/gate-android-kotlin.log" 2>&1; then echo "android: kotlin models ok"; else echo "android: kotlin models FAILED"; tail -10 "$L/gate-android-kotlin.log"; fail=1; fi
fi
if [ -f packages/strings/scripts/generate-kotlin.ts ]; then
  if npx tsx packages/strings/scripts/generate-kotlin.ts --check >"$L/gate-android-strings.log" 2>&1; then echo "android: strings ok"; else echo "android: strings FAILED"; tail -10 "$L/gate-android-strings.log"; fail=1; fi
fi
# Calendar parity vectors (plan 27, Task 3).
if npx tsx scripts/android/calendar-vectors.ts --check >"$L/gate-android-vectors.log" 2>&1; then echo "android: calendar vectors ok"; else echo "android: calendar vectors FAILED"; tail -10 "$L/gate-android-vectors.log"; fail=1; fi
exit $fail
