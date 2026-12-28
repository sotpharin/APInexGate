#!/bin/sh
set -eu
mkdir -p /data
# The Worker restores SQLite, then writes this marker before Node opens the database.
i=0
while [ ! -f /data/.boot ] && [ "$i" -lt 150 ]; do
  sleep 0.2
  i=$((i + 1))
done
exec node dist-server/index.js
