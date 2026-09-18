#!/usr/bin/env bash
set -euo pipefail

: "${PUBLISHED_BUILDS_BUCKET:?PUBLISHED_BUILDS_BUCKET is required}"
PUBLISHED_BUILDS_PREFIX="${PUBLISHED_BUILDS_PREFIX:-apps}"
SYNC_INTERVAL_SECONDS="${SYNC_INTERVAL_SECONDS:-5}"

sync_current_builds() {
  aws s3 sync "s3://${PUBLISHED_BUILDS_BUCKET}/${PUBLISHED_BUILDS_PREFIX}/" /srv/apps \
    --exclude "*" \
    --include "*/current/*" \
    --include "*/current/*/*" \
    --exact-timestamps \
    --delete
}

sync_current_builds
while true; do
  sleep "${SYNC_INTERVAL_SECONDS}"
  sync_current_builds || echo "S3 build sync failed" >&2
done &

exec nginx -g 'daemon off;'
