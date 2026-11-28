#!/bin/bash
# =============================================================================
#  Start / restart the Pit AI Bot with PM2
# =============================================================================

set -e

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
ENV_FILE="$SCRIPT_DIR/.env"

if [ ! -f "$ENV_FILE" ]; then
  echo "[ERROR] .env file not found at $ENV_FILE"
  echo "  Copy vps/.env.example to vps/.env and fill in your values."
  exit 1
fi

# Load env vars
set -a
source "$ENV_FILE"
set +a

# Load nvm
export NVM_DIR="$HOME/.nvm"
source "$NVM_DIR/nvm.sh"

echo "============================================"
echo "  Building..."
echo "============================================"

cd "$ROOT_DIR"
pnpm install --frozen-lockfile
pnpm --filter @workspace/api-server run build:prod

echo "============================================"
echo "  Starting services with PM2..."
echo "============================================"

# Stop existing instances if any
pm2 delete pit-api 2>/dev/null || true
pm2 delete pit-web 2>/dev/null || true

# Start API server
pm2 start node \
  --name pit-api \
  --env-file "$ENV_FILE" \
  -- --enable-source-maps "$ROOT_DIR/artifacts/api-server/dist/index.mjs"

# Start frontend (optional — serves the web UI)
pm2 start pnpm \
  --name pit-web \
  --cwd "$ROOT_DIR" \
  --env-file "$ENV_FILE" \
  -- --filter @workspace/claude-bot run serve

pm2 save

echo ""
echo "============================================"
echo "  Bot is running!"
echo ""
pm2 list
echo ""
echo "  Useful commands:"
echo "    pm2 logs pit-api   — view API server logs"
echo "    pm2 logs pit-web   — view frontend logs"
echo "    pm2 restart pit-api — restart API server"
echo "    pm2 stop all        — stop everything"
echo "============================================"
