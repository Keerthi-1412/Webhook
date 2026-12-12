#!/usr/bin/env bash
# Demo: creates an endpoint, sends a sample webhook and shows where to see it.

set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8787}"
ADMIN_TOKEN="${ADMIN_TOKEN:-dev-admin-token}"

step() { echo; echo "==> $1"; }

step "Checking that the stack is reachable at $BASE_URL ..."
if ! curl -fsS "$BASE_URL/healthz" >/dev/null; then
    echo "Could not reach $BASE_URL/healthz. Is the stack running?" >&2
    echo "Start it with: docker compose up --build   (or npm run dev:api for local dev)" >&2
    exit 1
fi
echo "Stack is up."

step "Creating a demo endpoint ..."
ENDPOINT_KEY="demo-$(date +%Y%m%d-%H%M%S)"
ENDPOINT=$(curl -fsS -X POST "$BASE_URL/api/endpoints" \
    -H "authorization: Bearer $ADMIN_TOKEN" \
    -H "content-type: application/json" \
    -d "{\"name\": \"Demo endpoint\", \"key\": \"$ENDPOINT_KEY\"}")

# Reads one field from JSON on stdin using node.
json_field() { node -e "process.stdout.write(String(JSON.parse(require('fs').readFileSync(0,'utf8'))['$1']))"; }

ENDPOINT_ID=$(echo "$ENDPOINT" | json_field id)
ENDPOINT_KEY=$(echo "$ENDPOINT" | json_field key)
ENDPOINT_NAME=$(echo "$ENDPOINT" | json_field name)
echo "Created endpoint '$ENDPOINT_NAME' (id: $ENDPOINT_ID, key: $ENDPOINT_KEY)"

INBOX_URL="$BASE_URL/in/$ENDPOINT_KEY"
echo "Inbox URL: $INBOX_URL"

step "Sending a sample webhook to the inbox ..."
INGEST_RESPONSE=$(curl -fsS -X POST "$INBOX_URL" \
    -H "content-type: application/json" \
    -d "{\"hello\": \"world\", \"sentAt\": \"$(date -u +%FT%TZ)\", \"source\": \"scripts/demo.sh\"}")
echo "Ingest response: $INGEST_RESPONSE"

step "Done."
echo "Inbox URL:        $INBOX_URL"
echo "Open the UI:      $BASE_URL  (enter admin token '$ADMIN_TOKEN' when prompted)"
echo "Endpoint detail:  $BASE_URL -> select '$ENDPOINT_NAME' to see the event"
echo "Inspect via API:  curl -H \"authorization: Bearer $ADMIN_TOKEN\" $BASE_URL/api/endpoints/$ENDPOINT_ID/events"
echo
