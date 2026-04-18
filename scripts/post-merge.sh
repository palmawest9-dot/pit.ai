#!/bin/bash
set -e

# Fire off the production schema push in the background immediately so it
# runs in parallel with `pnpm install`, which is the slow part (~15-18s).
NEON_PID=""
if [ -n "${NEON_DATABASE_URL:-}" ]; then
  echo "[post-merge] Starting prod schema push in background..."
  (
    cd lib/db
    export DATABASE_URL="$NEON_DATABASE_URL"
    timeout 17 pnpm exec drizzle-kit push --config ./drizzle.config.ts \
      && echo "[post-merge] Prod schema push complete." \
      || echo "[post-merge] Prod schema push timed out or failed — skipping."
  ) &
  NEON_PID=$!
fi

pnpm install --frozen-lockfile

# Push schema to the dev database (Replit-managed PostgreSQL).
pnpm --filter db push

# Wait for the background Neon push to finish (if it was started).
if [ -n "$NEON_PID" ]; then
  wait "$NEON_PID" || true
fi
