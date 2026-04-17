====================================================
  Pit AI Bot — VPS Deployment Guide
====================================================

ARCHITECTURE
------------
  VPS (Linux)
    ├── API server (port 8080)  — bot logic, Telegram, WebSocket hub
    └── Web UI  (port 4173)     — chat interface

  Your Windows PC
    └── pc_agent.py             — connects to VPS, executes tools

REQUIREMENTS
------------
- Ubuntu 20.04+ or Debian 11+ VPS
- At least 1 GB RAM
- Your own Anthropic API key (https://console.anthropic.com)
- Domain or public IP for the VPS

====================================================
  STEP-BY-STEP SETUP
====================================================

1. SSH into your VPS
   ssh user@your-vps-ip

2. Upload or clone the project
   If using Git:
     git clone https://github.com/FerDous-Ghost/Claude-Bot ~/pit-ai

   If uploading files manually, copy the entire project folder to ~/pit-ai

3. Run the setup script (one time only)
   cd ~/pit-ai
   chmod +x vps/setup.sh
   ./vps/setup.sh

4. Configure your environment
   cp vps/.env.example vps/.env
   nano vps/.env

   Fill in these required values:
     AI_INTEGRATIONS_ANTHROPIC_API_KEY  — your Anthropic API key
     OPENROUTER_API_KEY                  — from openrouter.ai/keys
     TELEGRAM_BOT_TOKEN                  — from @BotFather
     DATABASE_URL                        — your database connection string
     AGENT_TOKEN                         — any long random secret string

5. Push the database schema
   cd ~/pit-ai
   source vps/.env
   pnpm --filter @workspace/db run push

6. Start the bot
   chmod +x vps/start.sh
   ./vps/start.sh

7. Check it's working
   pm2 logs pit-api
   You should see: "Server listening" and "Bot @YourBot is running"

====================================================
  PC AGENT SETUP
====================================================

On your Windows PC, edit pc_agent's config.json:

  {
    "SERVER_URL": "your-vps-ip-or-domain:8080",
    "AGENT_TOKEN": "same-value-as-in-.env"
  }

Then run: python pc_agent.py

The bot will show "PC Agent: CONNECTED" in Telegram /status

====================================================
  USEFUL COMMANDS
====================================================

View logs:
  pm2 logs pit-api

Restart the bot:
  pm2 restart pit-api

Stop everything:
  pm2 stop all

Update and restart:
  cd ~/pit-ai && git pull && ./vps/start.sh

Auto-start on VPS reboot:
  pm2 save
  (The setup script already configured this)

====================================================
  FIREWALL
====================================================

Allow the API server port through your firewall:
  sudo ufw allow 8080/tcp
  sudo ufw allow 4173/tcp   (only if you want the web UI publicly accessible)
  sudo ufw enable

====================================================
  NOTES
====================================================

- Anthropic API key: On Replit, the Anthropic connection is handled
  automatically. On a VPS you need your own key. Set:
    AI_INTEGRATIONS_ANTHROPIC_BASE_URL=https://api.anthropic.com
    AI_INTEGRATIONS_ANTHROPIC_API_KEY=sk-ant-your-key

- Database: You can reuse your existing Neon database (just copy the
  NEON_DATABASE_URL from Replit and use it as DATABASE_URL here).
  Or set up a local PostgreSQL database on the VPS.

====================================================
