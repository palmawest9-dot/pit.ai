#!/bin/bash
set -e

pnpm install --frozen-lockfile

# Push schema to the dev database with a timeout so we don't blow the
# 20-second post-merge budget. Capture output to detect actual changes.
DEV_PUSH_OUT=$(timeout 10 pnpm --filter db push 2>&1) || {
  echo "[post-merge] Dev schema push timed out or failed — skipping prod push."
  exit 0
}
echo "$DEV_PUSH_OUT"

# Only push to production if the dev push actually applied changes.
# Skip the slow Neon round-trip when nothing changed (the common case).
if echo "$DEV_PUSH_OUT" | grep -q "No changes detected"; then
  echo "[post-merge] Schema unchanged — skipping prod push."
elif [ -n "${NEON_DATABASE_URL:-}" ]; then
  echo "[post-merge] Schema changed — pushing to production (NEON_DATABASE_URL)..."
  (
    cd lib/db
    export DATABASE_URL="$NEON_DATABASE_URL"
    timeout 8 pnpm exec drizzle-kit push --config ./drizzle.config.ts
  ) && echo "[post-merge] Prod schema push complete." \
    || echo "[post-merge] Prod schema push failed — skipping."
else
  echo "[post-merge] NEON_DATABASE_URL not set — skipping prod schema push."
fi

# Seed AI providers, then the default chatbot.
# Both are non-fatal: they skip gracefully if env vars (API keys, encryption
# key) are not yet configured. Providers must be seeded before the chatbot.
echo "[post-merge] Seeding AI providers..."
pnpm --filter @workspace/scripts seed-providers 2>&1 || echo "[post-merge] Provider seed skipped (API keys or encryption key may not be set)."

echo "[post-merge] Seeding default chatbot..."
pnpm --filter @workspace/scripts seed-chatbot 2>&1 || echo "[post-merge] Chatbot seed skipped."
