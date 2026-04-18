#!/bin/bash
set -e

pnpm install --frozen-lockfile

# Push schema to the dev database (Replit-managed PostgreSQL).
# Capture output to detect whether schema actually changed.
DEV_PUSH_OUT=$(pnpm --filter db push 2>&1)
echo "$DEV_PUSH_OUT"

# Only push to production if the dev push actually applied changes.
# When the output contains "No changes detected" we skip the slow Neon round-trip.
if echo "$DEV_PUSH_OUT" | grep -q "No changes detected"; then
  echo "[post-merge] Schema unchanged — skipping prod push."
elif [ -n "${NEON_DATABASE_URL:-}" ]; then
  echo "[post-merge] Schema changed — pushing to production (NEON_DATABASE_URL)..."
  (
    cd lib/db
    export DATABASE_URL="$NEON_DATABASE_URL"
    pnpm exec drizzle-kit push --config ./drizzle.config.ts
  ) && echo "[post-merge] Prod schema push complete." \
    || echo "[post-merge] Prod schema push failed — skipping."
else
  echo "[post-merge] NEON_DATABASE_URL not set — skipping prod schema push."
fi
