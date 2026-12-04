#!/usr/bin/env bash
# Full local gate: typecheck, db, api, domain/packages, desktop, hooks (and Android with GATE_ANDROID=1). Run after
# `npx supabase db reset`, or with GATE_RESET=1, which resets the stack inside the gate's own hold of the 'supabase' slot.
# Full logs go to $GATE_LOG_DIR (default: a per-checkout folder under the temp dir); only failures and counts are printed.
set -o pipefail
cd "$(dirname "$0")/.." || exit 2
L="${GATE_LOG_DIR:-${TMPDIR:-/tmp}/omni-gate-$(basename "$PWD")}"
mkdir -p "$L" || exit 2
P="npx -y pnpm@12.4.1"

# One vitest project: failures and counts printed, its full log in $L; fails when the project does.
suite() {
  local ok=0
  if npx vitest run --project "$1" >"$L/gate-$1.log" 2>&1; then :; else ok=1; echo "$1 FAILED"; grep -E "FAIL|✗|×" "$L/gate-$1.log" | head -20; fi
  grep -E "^ +(Test Files|Tests) " "$L/gate-$1.log"
  return $ok
}

# The part of the gate that uses the local stack: with GATE_RESET=1 a reset, then its keys, then the db and api suites.
stack_suites() {
  # Guard reason: the reset sits in the same hold as the suites, so no other worktree's reset swaps in its migrations
  # between them; a failed reset stops the suites, which would otherwise test whatever schema the stack holds.
  if [ "${GATE_RESET:-0}" = "1" ]; then
    if npx supabase db reset >"$L/gate-reset.log" 2>&1; then echo "db reset ok"; else echo "db reset FAILED"; tail -20 "$L/gate-reset.log"; return 1; fi
  fi
  # The suites against the local Auth server (sign-in-real, auth-closed, desktop-auth) need the local stack's two keys,
  # which CI exports the same way (.github/workflows/ci.yml). Read here when unset and never printed; without them those
  # suites skip.
  if [ -z "${SUPABASE_SECRET_KEY:-}" ] || [ -z "${SUPABASE_PUBLISHABLE_KEY:-}" ]; then
    while IFS='=' read -r k v; do
      [ -n "${!k:-}" ] || export "$k=$v"
    done < <(npx supabase status -o env 2>/dev/null | tr -d '\r' | grep -E '^(PUBLISHABLE_KEY|SECRET_KEY)=' | sed -E 's/^/SUPABASE_/; s/"//g')
    [ -n "${SUPABASE_SECRET_KEY:-}" ] || echo "no keys from the local stack: the local Auth suites will skip"
  fi
  local ok=0
  suite db || ok=1
  suite api || ok=1
  return $ok
}

# The local stack is shared by every worktree on this PC (#251): its reset (GATE_RESET=1), key read and the db and api
# suites run in one hold of the machine-wide 'supabase' slot, so no other worktree resets or stops the stack between or
# during them. Only that part holds it: typecheck, domain, desktop and hooks need no stack, and holding the slot for them
# would make another worktree's db:* command wait minutes. Inside the slot already (a caller that holds it, or the
# helper's re-run below) it goes straight on.
# This bash goes to the helper by its Windows path, since cmd.exe (the helper's shell there) could otherwise find WSL's bash.
stack_in_slot() {
  case ",${OMNI_LOCK_HELD:-}," in
    *,supabase,*) stack_suites ;;
    *)
      local b="$BASH"; if command -v cygpath >/dev/null 2>&1; then b="$(cygpath -w "$BASH")"; fi
      node scripts/lock/slot.mjs supabase "$b" scripts/gate.sh --stack-suites ;;
  esac
}

# The helper's re-run of this script inside the slot: the stack part only.
if [ "${1:-}" = "--stack-suites" ]; then stack_in_slot; exit $?; fi

fail=0
echo "logs: $L"
if $P typecheck >"$L/gate-typecheck.log" 2>&1; then echo "typecheck ok"; else echo "typecheck FAILED"; tail -20 "$L/gate-typecheck.log"; fail=1; fi
stack_in_slot || fail=1
suite domain || fail=1
if $P test:desktop >"$L/gate-desktop.log" 2>&1; then :; else fail=1; echo "desktop FAILED"; grep -E "FAIL|×" "$L/gate-desktop.log" | head -20; fi
grep -E "^ +(Test Files|Tests) " "$L/gate-desktop.log"
if $P test:hooks >"$L/gate-hooks.log" 2>&1; then :; else fail=1; echo "hooks FAILED"; grep -E "^not ok|✖" "$L/gate-hooks.log" | head -20; fi
grep -E "^ℹ (tests|fail) " "$L/gate-hooks.log"
if [ "${GATE_ANDROID:-0}" = "1" ]; then bash scripts/android-gate.sh || fail=1; fi
exit $fail
