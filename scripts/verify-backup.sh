#!/usr/bin/env bash
# Checks a `supabase db dump` backup before a production migration (run where the backup is):
#   scripts/verify-backup.sh ~/spoolroom-backup-YYYYMMDD
# Prints file sizes and the number of rows each COPY block holds for the tables that matter;
# compare them with the counts you recorded before taking the backup. Prints no row contents.
set -euo pipefail
dir="${1:?backup directory}"
for f in roles.sql schema.sql data.sql; do
  [ -s "$dir/$f" ] || { echo "MISSING or EMPTY: $dir/$f"; exit 1; }
  printf "%-12s %10s bytes\n" "$f" "$(wc -c < "$dir/$f" | tr -d ' ')"
done
grep -q "CREATE TABLE.*public.\"\?filament_ledger" "$dir/schema.sql" || grep -q "filament_ledger" "$dir/schema.sql" || { echo "schema.sql has no filament_ledger table"; exit 1; }
echo "rows per table (COPY blocks in data.sql):"
awk '
  /^COPY / { t = $2; gsub(/"/, "", t); n = 0; inb = 1; next }
  inb && /^\\\.$/ { counts[t] = n; inb = 0; next }
  inb { n++ }
  END { for (t in counts) print counts[t], t }
' "$dir/data.sql" | sort -k2 | grep -E ' (auth\.users|public\.(households|household_members|profiles|printers|filament_spools|filament_ledger|spool_balances|filament_reservations|print_jobs|print_artifacts|quota_transfers|spool_allocation_policies|expenses))$' || true
echo "OK: files present and non-empty."
