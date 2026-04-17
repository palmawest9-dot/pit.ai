#!/bin/bash
# =============================================================================
#  Pit AI Bot — VPS Setup Script (Ubuntu 20.04+ / Debian 11+)
# =============================================================================
#  Run as a non-root user with sudo privileges:
#    chmod +x setup.sh && ./setup.sh
# =============================================================================

set -e

echo "============================================"
echo "  Pit AI Bot — VPS Setup"
echo "============================================"

# ── 1. System packages ────────────────────────────────────────────────────────
echo "[1/6] Installing system packages..."
sudo apt-get update -qq
sudo apt-get install -y curl git build-essential postgresql postgresql-contrib

# ── 2. Node.js via nvm ───────────────────────────────────────────────────────
echo "[2/6] Installing Node.js 22 via nvm..."
if [ ! -d "$HOME/.nvm" ]; then
  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.39.7/install.sh | bash
fi
export NVM_DIR="$HOME/.nvm"
source "$NVM_DIR/nvm.sh"
nvm install 22
nvm use 22
nvm alias default 22
echo "Node.js version: $(node --version)"

# ── 3. pnpm ──────────────────────────────────────────────────────────────────
echo "[3/6] Installing pnpm..."
npm install -g pnpm@latest
echo "pnpm version: $(pnpm --version)"

# ── 4. PM2 (process manager) ─────────────────────────────────────────────────
echo "[4/6] Installing PM2..."
npm install -g pm2
pm2 startup systemd -u $USER --hp $HOME | tail -1 | sudo bash || true

# ── 5. Clone / update repo ───────────────────────────────────────────────────
echo "[5/6] Setting up project..."
REPO_DIR="$HOME/pit-ai"

if [ -d "$REPO_DIR" ]; then
  echo "  Repo already exists — pulling latest changes..."
  cd "$REPO_DIR"
  git pull
else
  echo "  Cloning repo..."
  # Replace with your actual GitHub repo URL:
  git clone https://github.com/FerDous-Ghost/Claude-Bot "$REPO_DIR"
  cd "$REPO_DIR"
fi

# ── 6. Install dependencies ───────────────────────────────────────────────────
echo "[6/6] Installing dependencies..."
pnpm install --frozen-lockfile

echo ""
echo "============================================"
echo "  Setup complete!"
echo ""
echo "  Next steps:"
echo "  1. Copy .env.example to .env and fill in your values:"
echo "       cp vps/.env.example vps/.env && nano vps/.env"
echo ""
echo "  2. Push the database schema:"
echo "       cd $REPO_DIR && source vps/.env && pnpm --filter @workspace/db run push"
echo ""
echo "  3. Start the bot:"
echo "       cd $REPO_DIR && ./vps/start.sh"
echo "============================================"
