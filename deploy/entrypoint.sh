#!/bin/sh
set -e
cd /app
case "$1" in
  web)
    alembic upgrade head
    exec uvicorn homebase.main:app --host 0.0.0.0 --port 8090 --proxy-headers --no-server-header \
      --forwarded-allow-ips="${HOMEBASE_TRUSTED_PROXIES:-127.0.0.1,172.16.0.0/12}"
    ;;
  worker)
    exec python -m homebase.worker
    ;;
  demo)
    # Fills an empty Homebase with a made-up company. Refuses if anyone has signed up.
    alembic upgrade head
    shift
    exec python -m homebase.demo "$@"
    ;;
  *)
    exec "$@"
    ;;
esac
