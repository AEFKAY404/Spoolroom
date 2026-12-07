#!/usr/bin/env bash
# Full release regression. Every step's REAL exit status is recorded (never the status of an
# output filter); the script prints a summary and exits non-zero if any step failed.
#
#   scripts/release/verify.sh [--engine on|off]      (default: on)
#
#   on  — engine present: dev-server E2E and a production build that ships the engine.
#   off — engine-free: E2E on the dev server with the engine, then the production build is made
#         with the engine files moved out of the tree (SPOOLROOM_SLICING=off) and E2E runs in
#         engine-free mode (E2E_EXPECT_SLICING=off).
# Needs: local Supabase (Docker), PostgreSQL binaries for tests/db, the engine fetched locally.
set -uo pipefail
cd "$(dirname "$0")/../.."
MODE=on
[ "${1:-}" = "--engine" ] && MODE="${2:-on}"
LOG="${VERIFY_LOG_DIR:-$(mktemp -d)}"
mkdir -p "$LOG"
export SUPABASE_INTERNAL_IMAGE_REGISTRY="${SUPABASE_INTERNAL_IMAGE_REGISTRY:-docker.io}"
declare -a RESULTS=()
FAILED=0

# run <name> <command...>: full output to $LOG/<name>.log, key lines to the terminal.
run() {
  local name="$1"; shift
  echo "=== $name ($(date -u +%H:%M:%S))"
  "$@" > "$LOG/$name.log" 2>&1
  local status=$?
  grep -E "Test Files|Tests |✘|[0-9]+ (passed|failed|skipped|flaky)|problems?|error TS|Compiled|Failed|engine release|application deployment gate|engine activation gate" "$LOG/$name.log" | tail -8
  if [ $status -eq 0 ]; then RESULTS+=("PASS  $name"); else RESULTS+=("FAIL  $name (exit $status; $LOG/$name.log)"); FAILED=1; fi
}
stop_servers() { pkill -f "next-server" 2>/dev/null; pkill -f "next dev" 2>/dev/null; pkill -f "next start" 2>/dev/null; sleep 2; }
wait_up() { for _ in $(seq 1 60); do curl -fs -o /dev/null http://localhost:3000/login && return 0; sleep 2; done; return 1; }

stop_servers
[ -f public/engines/orcawasm/2.4.2-patch29-sr2/slicer-mt.wasm ] || { echo "engine not fetched: npm run engine:fetch" >&2; exit 2; }

run lint npm run lint
run typecheck bash -c 'rm -rf .next/types .next/dev/types; npm run typecheck'
run unit npx vitest run --project unit
run engine npx vitest run --project engine
run db bash -c './scripts/test-db.sh start >/dev/null && npx vitest run --project db'
run release-check npm run release:check
run supabase bash -c 'npx supabase start >/dev/null && npx supabase db reset'

run dev-server bash -c '(npm run dev -- -p 3000 > "$0/dev-server.out" 2>&1 &) ; for _ in $(seq 1 60); do curl -fs -o /dev/null http://localhost:3000/login && exit 0; sleep 2; done; exit 1' "$LOG"
run e2e-dev npx playwright test --trace off
stop_servers

if [ "$MODE" = off ]; then
  ASIDE="$(mktemp -d)"; mv public/engines "$ASIDE/engines"
  run build env SPOOLROOM_SLICING=off npm run build
else
  run build npm run build
fi
run bundle-scan bash -c '
  secrets=$(grep -rlE "sb_secret|service_role|SUPABASE_SERVICE" .next/static | wc -l)
  sw=$(find .next/static public -name "sw*.js" -o -name "service-worker*" | wc -l)
  wasm=$(find .next public -name "*.wasm" | wc -l)
  echo "secret-bearing files: $secrets · service workers: $sw · wasm files in build/public: $wasm"
  [ "$secrets" -eq 0 ] && [ "$sw" -eq 0 ] && { [ "'"$MODE"'" = on ] || [ "$wasm" -eq 0 ]; }'
run e2e-prod-reset npx supabase db reset
run prod-server bash -c '(npx next start -p 3000 > "$0/prod-server.out" 2>&1 &) ; for _ in $(seq 1 60); do curl -fs -o /dev/null http://localhost:3000/login && exit 0; sleep 2; done; exit 1' "$LOG"
if [ "$MODE" = off ]; then
  run e2e-prod env E2E_BASE_URL=http://localhost:3000 E2E_EXPECT_SLICING=off npx playwright test --trace off
else
  run e2e-prod env E2E_BASE_URL=http://localhost:3000 npx playwright test --trace off
fi
stop_servers
[ "$MODE" = off ] && mv "$ASIDE/engines" public/engines

echo
echo "=== summary (engine: $MODE; logs: $LOG)"
printf '%s\n' "${RESULTS[@]}"
exit $FAILED
