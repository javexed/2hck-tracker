#!/bin/bash
# Starts the demo's own Postgres, then the tracker in its place. When the tracker is told to stop, so is Postgres.
set -euo pipefail
pg_ctl -D "$PGDATA" -l /tmp/postgres.log -w -t 30 start >/dev/null || { cat /tmp/postgres.log >&2; exit 1; }
node /app/server/dist/index.js &
app=$!
trap 'kill -TERM "$app" 2>/dev/null; wait "$app" 2>/dev/null; pg_ctl -D "$PGDATA" -m fast -w stop >/dev/null 2>&1; exit 0' TERM INT
wait "$app"
