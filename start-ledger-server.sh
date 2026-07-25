#!/bin/bash
# Daily Ledger — start the always-on server (macOS / Linux).
# Serves the ledger at http://localhost:8787/ , auto-polls Flabs for new
# patients, and pushes them into open ledgers. Ctrl+C to stop.
cd "$(dirname "$0")/flabs-fetch" || exit 1

# open the ledger in the browser once the server has bound the port
( sleep 2; command -v open >/dev/null && open "http://localhost:8787/" ) &

exec node server.js
