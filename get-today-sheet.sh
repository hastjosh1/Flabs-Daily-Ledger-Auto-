#!/bin/bash
cd "$(dirname "$0")/flabs-fetch" || exit
node fetch-today.js
if [ $? -eq 0 ]; then
  # start server in background
  nohup node server.js >/dev/null 2>&1 &
  open "../DailyLedger.html"
else
  echo ""
  echo "Something went wrong - read the message above."
  read -p "Press enter to continue"
fi
