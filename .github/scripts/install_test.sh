#!/bin/bash
# Follows the guides on a clean machine: sample company, start, a real check, backup, restore, password reset.
set -euo pipefail
B=http://localhost:8090
J=$(mktemp)
say() { printf '\n== %s\n' "$*"; }
api() { # METHOD PATH [JSON]
  local csrf; csrf=$(awk '$6 == "homebase_csrf" { print $7 }' "$J")
  curl -sS --fail-with-body -b "$J" -c "$J" -X "$1" "$B/api$2" -H "x-csrf-token: $csrf" -H 'content-type: application/json' ${3:+-d "$3"}
}
healthy() {
  for _ in $(seq 1 60); do
    if [ "$(docker inspect -f '{{.State.Health.Status}}' homebase-web-1 homebase-worker-1 2>/dev/null | sort -u)" = healthy ]; then return 0; fi
    sleep 2
  done
  echo 'Not healthy'; exit 1
}
state() { api GET /status | jq -r ".systems[\"$1\"].state"; }

say 'Settings and first start'
cp .env.example .env
sed -i "s|^HOMEBASE_DB_PASSWORD=.*|HOMEBASE_DB_PASSWORD=$(openssl rand -hex 16)|" .env
docker compose up -d --build
healthy
curl -fsS "$B/" | grep -q '<title>'

say 'First account, one place, one system with a real check'
: > "$J"
api GET /session > /dev/null
api POST /setup '{"company":"Install test","name":"Test Admin","email":"admin@example.com","password":"Install-test-1"}' > /dev/null
place=$(api POST /places '{"name":"Office","kind":"office"}' | jq .id)
sys=$(api POST /systems "{\"name\":\"Homebase itself\",\"kind\":\"service\",\"place_id\":$place}" | jq .id)
api POST "/systems/$sys/checks" "{\"kind\":\"http\",\"target\":\"http://web:8090/health\"}" > /dev/null
ping=$(api POST /systems "{\"name\":\"Database\",\"kind\":\"database\",\"place_id\":$place}" | jq .id)
api POST "/systems/$ping/checks" "{\"kind\":\"ping\",\"target\":\"db\"}" > /dev/null
for _ in $(seq 1 30); do [ "$(state "$sys")$(state "$ping")" = upup ] && break; sleep 2; done
[ "$(state "$sys")$(state "$ping")" = upup ]

say 'Backup and restore'
sh deploy/backup.sh
api POST /places '{"name":"Added after the backup","kind":"office"}' > /dev/null
ASSUME_YES=yes sh deploy/restore.sh "$(ls backups/*.dump)"
healthy
[ "$(api GET /map | jq '.places | length')" = 1 ]

say 'Password reset from the server'
docker compose exec -T web python -m homebase.reset_password nobody@example.com && exit 1
printf '\nInstall test passed.\n'
