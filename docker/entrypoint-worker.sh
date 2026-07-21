#!/bin/sh
set -e
echo "Starting playfleet worker…"
exec node dist/worker/index.js
