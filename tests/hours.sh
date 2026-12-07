#!/bin/bash
# Sending hours for the new-lead intro: the first text goes out the moment a lead comes in, at any hour; the rest wait for texting hours and business hours.
# Runs the CRM twice: once with texting hours that exclude "now" (night), once with texting hours open all day. Run from the repo root: bash tests/hours.sh (port 8899)
cd "$(dirname "$0")/.." || exit 1
RC=0
H=$(TZ=America/New_York date +%H); H=$((10#$H)); NIGHT="$(( (H + 3) % 24 ))-$(( (H + 4) % 24 ))"   # a one-hour window that does not include the current Eastern hour
for MODE in night open; do
  D=$(mktemp -d); PORT=8899; export D PORT MODE
  pkill -f "port $PORT" 2>/dev/null; sleep 1
  if [ "$MODE" = night ]; then HRS="$NIGHT"; else HRS="0-24"; fi
  (npx wrangler dev --local --test-scheduled --port $PORT --persist-to "$D/state" --var TWILIO_SID:AC1 --var TWILIO_TOKEN:tok --var TWILIO_FROM:+13055550000 --var TWILIO_API_BASE:http://127.0.0.1:9 --var TEXT_AUTO:1 --var TEXT_HOURS:$HRS --var PASSWORD_BRONSON:pw --var CRM_HOST:localhost > "$D/wrangler.log" 2>&1 &)
  for i in $(seq 1 40); do curl -s --noproxy '*' -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
  curl -s --noproxy '*' -c "$D/cj" -H 'Host: localhost' -d 'username=bronson&password=pw' "http://127.0.0.1:$PORT/login" -o /dev/null
  curl -s --noproxy '*' -b "$D/cj" -H 'Host: localhost' "http://127.0.0.1:$PORT/admin/automations/data" -o /dev/null
  node tests/hours.mjs || RC=1
  pkill -f "port $PORT" 2>/dev/null; pkill -f workerd 2>/dev/null
done
exit $RC
