#!/usr/bin/env bash
# Upgrade only the existing, isolated history acceptance stack. Never remove volumes.
set -Eeuo pipefail
cd "$(dirname "$0")/.."
PROJECT=fluentforge-history-uat
ENV_FILE=.env.history-uat.local
[[ -f "$ENV_FILE" ]] || { echo "Missing existing UAT environment: $ENV_FILE" >&2; exit 1; }
# Reject unexpectedly shared or publicly bound configurations without displaying secrets.
grep -qx 'APP_PORT=3101' "$ENV_FILE" || { echo 'Expected UAT port 3101' >&2; exit 1; }
grep -qx 'APP_BIND_ADDRESS=127.0.0.1' "$ENV_FILE" || { echo 'Expected loopback-only UAT bind' >&2; exit 1; }
OVERRIDE=".uat-$PROJECT.compose.local.yml"
# Old installations used docker-compose.uat-network.yml and locally edited image tags.
# Preserve their networking settings, but always isolate newly built images.
COMPOSE=(docker compose --env-file "$ENV_FILE" -f docker-compose.postgres.yml)
if [[ -f docker-compose.uat-network.yml ]]; then COMPOSE+=(-f docker-compose.uat-network.yml); fi
if [[ -f "$OVERRIDE" ]]; then COMPOSE+=(-f "$OVERRIDE"); fi
SAFE_OVERRIDE=$(mktemp "$PWD/.uat-history-update.XXXXXX.yml")
trap 'rm -f "$SAFE_OVERRIDE"' EXIT
cat > "$SAFE_OVERRIDE" <<'YAML'
services:
  app:
    image: fluentforge-app:fluentforge-history-uat
  migrate:
    image: fluentforge-migrate:fluentforge-history-uat
  processing-service:
    image: fluentforge-processing-service:fluentforge-history-uat
YAML
COMPOSE+=(-f "$SAFE_OVERRIDE" -p "$PROJECT")
"${COMPOSE[@]}" config --quiet
echo "[uat] Build new images before interrupting the running test instance."
"${COMPOSE[@]}" build app migrate processing-service
echo "[uat] Apply migrations to existing UAT database."
"${COMPOSE[@]}" up -d postgres
"${COMPOSE[@]}" run --rm --no-deps migrate
echo "[uat] Recreate only test services; explicitly reload PostgREST schema."
"${COMPOSE[@]}" up -d --no-build --force-recreate migrate postgrest processing-service app scheduler
for attempt in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:3101/api/ready 2>/dev/null | grep -q '"subjects":"ok"'; then
    echo "[uat] Database and subject schema ready."
    "${COMPOSE[@]}" ps
    exit 0
  fi
  sleep 2
done
echo "[uat] Subject schema not ready. No volumes were deleted." >&2
"${COMPOSE[@]}" logs --no-color --tail=70 migrate postgrest app >&2
exit 1
