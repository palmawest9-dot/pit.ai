# Pit AI

Pit AI is a self-hosted AI assistant you run on your own server. It combines a
React chat interface, an Express API server, an Anthropic-backed chat pipeline with
OpenRouter fallback, and a Telegram bot that talks to the same account and history.
There is also an optional Windows PC agent that lets the bot run desktop tools.

What it does:

- Chat in the browser with streaming responses, image attachments, voice input/output
  (Whisper transcription and Google TTS), and long-term memory.
- Chat with the same assistant from Telegram after linking your account with a
  6-digit code. Text, voice, photos and documents are supported there too.
- Manage AI providers, chatbots, users and spending limits from the admin panel
  (`/admin2`). Provider API keys are stored encrypted with AES-256-GCM.
- Expose user prompts publicly (`/prompts`) and keep an audit log of admin actions.

## Repository layout

| Path | What it is |
| --- | --- |
| `artifacts/claude-bot` | React 19 + Vite 7 + Tailwind/shadcn web UI |
| `artifacts/api-server` | Express 5 API, Telegram bot, WebSocket hub, admin panel API |
| `artifacts/pc-agent-py` | Optional Python agent for a Windows PC (desktop tools) |
| `lib/db` | Drizzle ORM schema and database client (PostgreSQL) |
| `lib/integrations-*` | Anthropic, OpenAI and Gemini client helpers |
| `lib/api-spec`, `lib/api-zod`, `lib/api-client-react` | OpenAPI contract and generated clients |
| `scripts` | One-off seed scripts (`seed-providers`, `seed-chatbot`) |
| `vps` | VPS setup and start scripts (PM2) |

## Requirements

- Node.js 22 or newer and pnpm 9+
- A PostgreSQL database (Neon serverless Postgres or any Postgres 14+ instance)
- An Anthropic API key, and a Telegram bot token if you want the bot

## Run locally

```bash
pnpm install

export NEON_DATABASE_URL="postgresql://user:pass@host:5432/pitai"
export APP_ENCRYPTION_KEY="$(node -e "console.log(require('crypto').randomBytes(32).toString('hex'))")"
export AI_INTEGRATIONS_ANTHROPIC_API_KEY="sk-ant-..."
export AI_INTEGRATIONS_ANTHROPIC_BASE_URL="https://api.anthropic.com"
export PORT=8080

# Create the tables, then seed the default providers and chatbot
pnpm --filter @workspace/db run push
pnpm --filter @workspace/scripts run seed-providers
pnpm --filter @workspace/scripts run seed-chatbot

# Terminal 1: API server (http://localhost:8080)
pnpm --filter @workspace/api-server run dev

# Terminal 2: web UI (http://localhost:18689, proxies /api to port 8080)
pnpm --filter @workspace/claude-bot run dev
```

Open http://localhost:18689 and sign up. The first account that matches the owner
email is approved immediately; with `APPROVAL_REQUIRED=true` every other signup waits
for the owner to approve it from Telegram. The Telegram bot only starts when
`NODE_ENV=production`, so locally the web chat is what you test.

## Deploy

**Single process (recommended).** The API server also serves the built web UI, so one
port is enough:

```bash
pnpm install --frozen-lockfile
pnpm --filter @workspace/db run push
pnpm --filter @workspace/api-server run build:prod
NODE_ENV=production PORT=8080 pnpm --filter @workspace/api-server run start
```

**VPS with PM2.** `vps/setup.sh` installs Node 22, pnpm, PostgreSQL and PM2, clones
the repo and installs dependencies; `vps/start.sh` builds and starts the bot under PM2
(`pm2 logs pit-api` for logs). Copy `vps/.env.example` to `vps/.env` first and fill it
in, then run `pnpm --filter @workspace/db run push` once. Put the server behind a
reverse proxy with HTTPS, and set `ALLOWED_ORIGINS` to the site origin.

Run `pnpm run typecheck` before deploying; `pnpm run build` runs the full workspace
typecheck plus every package build.

## Environment variables

Required:

| Variable | Purpose |
| --- | --- |
| `NEON_DATABASE_URL` *or* `DATABASE_URL` | PostgreSQL connection string used by the API, Drizzle and the seed scripts |
| `AI_INTEGRATIONS_ANTHROPIC_API_KEY` | Anthropic API key for the main chat model |
| `AI_INTEGRATIONS_ANTHROPIC_BASE_URL` | Anthropic endpoint, e.g. `https://api.anthropic.com` (a compatible proxy such as `https://api.xpiki.com` also works) |
| `TELEGRAM_BOT_TOKEN` | Bot token from @BotFather; the bot runs only when `NODE_ENV=production` |
| `APP_ENCRYPTION_KEY` | 64-character hex string (32 bytes) that encrypts stored provider keys: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"` |
| `PORT` | Port the API server listens on (for example `8080`) |

Optional:

| Variable | Purpose |
| --- | --- |
| `OPENROUTER_API_KEY` | Fallback model provider when the primary call fails |
| `AI_INTEGRATIONS_OPENAI_API_KEY`, `AI_INTEGRATIONS_OPENAI_BASE_URL` | OpenAI provider seeded into the admin panel (defaults to `https://api.openai.com/v1`) |
| `AI_INTEGRATIONS_GEMINI_API_KEY`, `AI_INTEGRATIONS_GEMINI_BASE_URL` | Gemini provider seeded into the admin panel (defaults to `https://generativelanguage.googleapis.com/v1beta/openai`) |
| `APPROVAL_REQUIRED` | `true` puts new signups in a pending state until the owner approves them in Telegram |
| `OWNER_EMAIL`, `OWNER_TELEGRAM_CHAT_ID` | Owner account email and the chat that receives approvals and alerts |
| `ALLOWED_ORIGINS` | Comma-separated origins allowed by CORS in production |
| `HF_API_TOKEN` | Hugging Face token for Whisper transcription |
| `LOG_LEVEL` | Pino log level (`info` by default) |

The seed scripts never store a loopback provider URL: a `localhost`/`127.0.0.1`
value in the `AI_INTEGRATIONS_*_BASE_URL` variables falls back to the public API
above, so re-running `seed-providers` repairs provider rows left over from the old
local model proxy.

## Documentation

- [docs.md](docs.md) — user guide and FAQ (sign-up, chatbots, providers, Telegram)

## License

MIT — see [LICENSE](LICENSE).
