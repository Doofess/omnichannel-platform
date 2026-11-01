#!/usr/bin/env bash
# Full local gate: typecheck, db, api, domain/packages, desktop, hooks (and Android with GATE_ANDROID=1). Run after `npx supabase db reset`.
# Full logs go to $GATE_LOG_DIR (default: a per-checkout folder under the temp dir); only failures and counts are printed.
set -o pipefail
cd "$(dirname "$0")/.." || exit 2
L="${GATE_LOG_DIR:-${TMPDIR:-/tmp}/omni-gate-$(basename "$PWD")}"
mkdir -p "$L" || exit 2
P="npx -y pnpm@12.4.1"
fail=0
echo "logs: $L"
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
