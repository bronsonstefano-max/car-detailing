#!/bin/bash
# Pictures on texts. Run from the repo root: bash tests/media.sh (port 8887)
cd "$(dirname "$0")/.." || exit 1
D=$(mktemp -d); PORT=8887; export PORT
pkill -f "port $PORT" 2>/dev/null; sleep 1
(npx wrangler dev --local --port $PORT --persist-to "$D/state" --var TWILIO_SID:AC1 --var TWILIO_TOKEN:tok --var TWILIO_FROM:+13055550000 --var TWILIO_API_BASE:http://127.0.0.1:9881 --var PUBLIC_URL:http://127.0.0.1:$PORT --var PASSWORD_BRONSON:pw --var META_KEY:k --var CRM_HOST:localhost > "$D/wrangler.log" 2>&1 &)
for i in $(seq 1 40); do curl -s --noproxy '*' -o /dev/null "http://127.0.0.1:$PORT/" && break; sleep 1; done
node tests/media.mjs; RC=$?
pkill -f "port $PORT" 2>/dev/null; pkill -f workerd 2>/dev/null
exit $RC
