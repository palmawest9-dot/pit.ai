#!/bin/bash
set -e
pnpm install --frozen-lockfile

# Push schema to the dev database (Replit-managed PostgreSQL).
pnpm --filter db push

# Also push to the production Neon database when its URL is available, so
# schema changes don't go live in code without the matching column changes
# in prod. Without this, the deployed bot crashes with "Failed query: ...
# column not found" until someone manually runs drizzle-kit push against
# NEON_DATABASE_URL.
if [ -n "${NEON_DATABASE_URL:-}" ]; then
  echo "[post-merge] Pushing schema to production (NEON_DATABASE_URL)..."
  ( cd lib/db && timeout 15 DATABASE_URL="$NEON_DATABASE_URL" pnpm exec drizzle-kit push --config ./drizzle.config.ts ) \
    || echo "[post-merge] Prod schema push timed out or failed — skipping."
else
  echo "[post-merge] NEON_DATABASE_URL not set — skipping prod schema push."
fi
