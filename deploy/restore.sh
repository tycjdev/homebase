#!/bin/sh
# Restore Homebase from a backup made by backup.sh.
#
#   ./deploy/restore.sh backups/homebase-20270105-020000.dump
#
# Nothing is thrown away: the current database is set aside under a new name, and the backup is
# loaded into a fresh one. If the backup is from an older version, the web service upgrades it as it starts.
set -eu

file="${1:-}"
if [ -z "$file" ] || [ ! -f "$file" ]; then
  echo "Usage: $0 path/to/homebase-YYYYmmdd-HHMMSS.dump" >&2
  exit 2
fi

PG_EXEC="${PG_EXEC:-docker compose exec -T db}"
DB_USER="${DB_USER:-homebase}"
DB_NAME="${DB_NAME:-homebase}"
COMPOSE="${COMPOSE:-docker compose}"
MANAGE_SERVICES="${MANAGE_SERVICES:-yes}"
stamp="$(date +%Y%m%d%H%M%S)"
new="${DB_NAME}_new_$stamp"
old="${DB_NAME}_before_$stamp"

# shellcheck disable=SC2086
$PG_EXEC pg_restore --list < "$file" > /dev/null || { echo "That file isn't a readable Homebase backup." >&2; exit 1; }

if [ "${ASSUME_YES:-no}" != "yes" ]; then
  printf 'The map will go back to %s. What is there now is kept aside as "%s". Type RESTORE to go on: ' "$file" "$old"
  read -r answer
  [ "$answer" = "RESTORE" ] || { echo "Nothing changed."; exit 1; }
fi

# Load the backup next to the running one first, so a bad file changes nothing.
# shellcheck disable=SC2086
$PG_EXEC psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -q -c "create database \"$new\" owner \"$DB_USER\";"
# shellcheck disable=SC2086
$PG_EXEC pg_restore -U "$DB_USER" -d "$new" --no-owner --exit-on-error < "$file"

if [ "$MANAGE_SERVICES" = "yes" ]; then
  $COMPOSE stop web worker
fi

# shellcheck disable=SC2086
$PG_EXEC psql -U "$DB_USER" -d postgres -v ON_ERROR_STOP=1 -q \
  -c "select pg_terminate_backend(pid) from pg_stat_activity where datname = '$DB_NAME' and pid <> pg_backend_pid();" \
  -c "alter database \"$DB_NAME\" rename to \"$old\";" \
  -c "alter database \"$new\" rename to \"$DB_NAME\";" > /dev/null

if [ "$MANAGE_SERVICES" = "yes" ]; then
  $COMPOSE start web worker
fi
echo "Restored $file. The database from before is kept as $old."
