#!/usr/bin/env bash
# Starts a throwaway PostgreSQL cluster, loads the Supabase shim + migrations into a
# template database, and prints the connection string. Used by `npm run test:db`.
#   scripts/test-db.sh start   -> starts (idempotent) and (re)builds the template
#   scripts/test-db.sh stop
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
DATA="${SPOOLROOM_TEST_PGDATA:-$ROOT/.tmp/pgdata}"
PORT="${SPOOLROOM_TEST_PGPORT:-54329}"
RUNAS=()
if [ "$(id -u)" = "0" ]; then RUNAS=(runuser -u postgres --); fi

cmd="${1:-start}"
if [ "$cmd" = "stop" ]; then
  "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$DATA" stop -m fast >/dev/null 2>&1 || true
  exit 0
fi

mkdir -p "$(dirname "$DATA")"
if [ ! -d "$DATA" ]; then
  mkdir -p "$DATA"
  [ "$(id -u)" = "0" ] && chown -R postgres "$(dirname "$DATA")"
  "${RUNAS[@]}" "$PGBIN/initdb" -D "$DATA" -U postgres -A trust >/dev/null
  cat >> "$DATA/postgresql.conf" <<CONF
port = $PORT
listen_addresses = '127.0.0.1'
unix_socket_directories = '$DATA'
fsync = off
synchronous_commit = off
full_page_writes = off
max_connections = 100
CONF
fi
if ! "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$DATA" status >/dev/null 2>&1; then
  "${RUNAS[@]}" "$PGBIN/pg_ctl" -D "$DATA" -l "$DATA/server.log" start -w >/dev/null
fi

PSQL=(psql -h 127.0.0.1 -p "$PORT" -U postgres -v ON_ERROR_STOP=1 -q)
"${PSQL[@]}" -d postgres -c "drop database if exists spoolroom_template with (force)" >/dev/null
"${PSQL[@]}" -d postgres -c "create database spoolroom_template" >/dev/null
"${PSQL[@]}" -d spoolroom_template -f "$ROOT/tests/db/supabase-shim.sql" >/dev/null
for f in "$ROOT"/supabase/migrations/*.sql; do
  "${PSQL[@]}" -d spoolroom_template -f "$f" >/dev/null
done
echo "postgres://postgres@127.0.0.1:$PORT/spoolroom_template"
