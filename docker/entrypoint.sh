#!/bin/sh
set -e
echo "Running migrations…"
node dist/db/migrate.js
echo "Starting API…"
exec node dist/index.js
