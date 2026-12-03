#!/bin/bash
# Text automations only text leads that came in AFTER they were switched on. Run from the repo root: bash tests/automations.sh (port 8898)
cd "$(dirname "$0")/.." || exit 1
D=$(mktemp -d); PORT=8898; export D PORT
pkill -f "port $PORT" 2>/dev/null; sleep 1
# the Twilio address points at a closed port, so every send "fails" fast: what matters is which leads the automation picks
(npx wrangler dev --local --test-scheduled --port $PORT --persist-to "$D/state" --var TWILIO_SID:AC1 --var TWILIO_TOKEN:tok --var TWILIO_FROM:+13055550000 --var TWILIO_API_BASE:http://127.0.0.1:9 --var TEXT_AUTO:1 --var TEXT_HOURS:0-24 --var AUTO_DIAL_ANYTIME:1 --var PASSWORD_BRONSON:pw --var CRM_HOST:localhost > "$D/wrangler.log" 2>&1 &)
for i in $(seq 1 40); do curl -s --noproxy '*' -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
curl -s --noproxy '*' -c "$D/cj" -H 'Host: localhost' -d 'username=bronson&password=pw' "http://127.0.0.1:$PORT/login" -o /dev/null
curl -s --noproxy '*' -b "$D/cj" -H 'Host: localhost' "http://127.0.0.1:$PORT/admin/automations/data" -o /dev/null
node tests/automations.mjs; RC=$?
pkill -f "port $PORT" 2>/dev/null; pkill -f workerd 2>/dev/null
exit $RC
