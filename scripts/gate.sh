#!/usr/bin/env bash
# Full local gate: typecheck, db, api, domain/packages, desktop, hooks (and Android with GATE_ANDROID=1). Run after `npx supabase db reset`.
# Full logs go to $GATE_LOG_DIR (default: a per-checkout folder under the temp dir); only failures and counts are printed.
set -o pipefail
cd "$(dirname "$0")/.." || exit 2
# The db and api suites and the key read below use the local stack every worktree on this PC shares (#251): re-run this
# script inside the machine-wide 'supabase' slot, before any of them, so no other worktree resets or stops the stack
# mid-run. Inside the slot already (migrations.md's reset-then-gate hold) it goes straight on.
# This bash by its Windows path, since cmd.exe (the helper's shell there) could otherwise find WSL's bash first.
case ",${OMNI_LOCK_HELD:-}," in
  *,supabase,*) ;;
  *)
    B="$BASH"; if command -v cygpath >/dev/null 2>&1; then B="$(cygpath -w "$BASH")"; fi
    exec node scripts/lock/slot.mjs supabase "$B" scripts/gate.sh "$@" ;;
esac
L="${GATE_LOG_DIR:-${TMPDIR:-/tmp}/omni-gate-$(basename "$PWD")}"
mkdir -p "$L" || exit 2
P="npx -y pnpm@12.4.1"
fail=0
echo "logs: $L"
# The suites against the local Auth server (sign-in-real, auth-closed, desktop-auth) need the local stack's two keys, which
# CI exports the same way (.github/workflows/ci.yml). Read here when unset and never printed; without them those suites skip.
if [ -z "${SUPABASE_SECRET_KEY:-}" ] || [ -z "${SUPABASE_PUBLISHABLE_KEY:-}" ]; then
  while IFS='=' read -r k v; do
    [ -n "${!k:-}" ] || export "$k=$v"
  done < <(npx supabase status -o env 2>/dev/null | tr -d '\r' | grep -E '^(PUBLISHABLE_KEY|SECRET_KEY)=' | sed -E 's/^/SUPABASE_/; s/"//g')
  [ -n "${SUPABASE_SECRET_KEY:-}" ] || echo "no keys from the local stack: the local Auth suites will skip"
fi
if $P typecheck >"$L/gate-typecheck.log" 2>&1; then echo "typecheck ok"; else echo "typecheck FAILED"; tail -20 "$L/gate-typecheck.log"; fail=1; fi
for proj in db api domain; do
  if npx vitest run --project "$proj" >"$L/gate-$proj.log" 2>&1; then :; else fail=1; echo "$proj FAILED"; grep -E "FAIL|✗|×" "$L/gate-$proj.log" | head -20; fi
  grep -E "^ +(Test Files|Tests) " "$L/gate-$proj.log"
done
if $P test:desktop >"$L/gate-desktop.log" 2>&1; then :; else fail=1; echo "desktop FAILED"; grep -E "FAIL|×" "$L/gate-desktop.log" | head -20; fi
grep -E "^ +(Test Files|Tests) " "$L/gate-desktop.log"
if $P test:hooks >"$L/gate-hooks.log" 2>&1; then :; else fail=1; echo "hooks FAILED"; grep -E "^not ok|✖" "$L/gate-hooks.log" | head -20; fi
grep -E "^ℹ (tests|fail) " "$L/gate-hooks.log"
if [ "${GATE_ANDROID:-0}" = "1" ]; then bash scripts/android-gate.sh || fail=1; fi
exit $fail
