# Pit AI — user guide and FAQ

Pit AI is your own AI assistant: a web chat plus a Telegram bot that share one account,
one memory and one conversation history.

## Sign up

1. Open the web app and choose **Sign up**.
2. Enter an email address and a password of at least 8 characters.
3. If the instance does not require approval you are signed in immediately and land in
   the chat. If an administrator turned approval on, your account shows as
   **pending**: the owner gets a Telegram message with Approve/Reject buttons and you
   get an email confirming the request. You can sign in once it is approved.
4. Sign-in later uses the same email and password. Sessions are cookie-based; use
   **Log out** on a shared computer.

Typical answers to "why can't I sign in?":

- **"Account pending approval"** — the owner has not approved the signup yet.
- **"This email was rejected"** — a rejected email is blocked for 24 hours.
- **"Email already registered"** — use the login form, or reset with the owner if you
  lost the password.
- **"Too many signup attempts"** — signup is rate limited per IP; wait a few minutes.

## Create a chatbot

Chatbots live in the admin panel and are managed by accounts with the editor or
superadmin role.

1. Open **`/admin2/chatbots`** and choose **New chatbot**.
2. Fill in:
   - **Name** and **slug** — the slug is the unique identifier used in links and the API.
   - **Provider** — the AI provider that answers (see below). **Fallback provider** is
     used automatically when the primary call fails.
   - **Model** — the model id to request, for example `claude-sonnet-4-6`.
   - **System prompt** — the assistant's instructions and personality.
   - **Welcome message** — shown at the start of a new conversation.
   - **Temperature**, **top-p** and **max tokens** — sampling and response-length limits.
   - **Active** — inactive chatbots are ignored by the bot and the API.
3. Save. Use **Test console** (`/admin2/test-console`) to send a message through the
   chatbot without opening a chat, and **Duplicate** to start a variant from an
   existing one.

If replies fail, check in this order: the chatbot is active, its provider is active and
has a key, the model id is one the provider lists, and the provider test passes.

## Connect a provider

Providers are stored once and shared by every chatbot.

1. Open **`/admin2/providers`** and choose **New provider**.
2. Enter:
   - **Provider name** — a short unique id, for example `anthropic`, `openai`,
     `gemini` or `openrouter`.
   - **Label** — what the admin panel shows.
   - **Base URL** — the API root, including the version path:
     - Anthropic: `https://api.anthropic.com` (or a compatible proxy)
     - OpenAI: `https://api.openai.com/v1`
     - Gemini (OpenAI-compatible endpoint): `https://generativelanguage.googleapis.com/v1beta/openai`
     - OpenRouter: `https://openrouter.ai/api/v1`
   - **API key** — pasted once. It is encrypted with AES-256-GCM and only ever shown
     masked afterwards.
   - **Default model** and the **models** list offered in the chatbot editor.
3. Choose **Test** — Pit AI calls the provider's model list with the stored key and
   reports the result without revealing the key.
4. Select the provider in a chatbot, or set it as that chatbot's fallback.

Notes:

- `localhost` / `127.0.0.1` base URLs only work on the machine running the model proxy.
  The seed scripts refuse to store them and fall back to the public API; fix any such
  row by editing the provider or re-running `pnpm --filter @workspace/scripts run seed-providers`.
- Rotating a key: edit the provider, paste the new key, save. Chatbots pick it up on
  the next request.
- Deleting a provider detaches it from chatbots (`set null`); set a new provider on
  those chatbots afterwards.

## Use the Telegram bot

1. In the web app sidebar, open the **Telegram** link panel and press **Generate code**.
   The panel shows a 6-digit code that is valid for 10 minutes.
2. Open the bot shown in the panel (the default handle is `@PitMate_bot`) and press
   **Start**.
3. Send `/link 123456` with your code. The bot replies "Account linked".
4. From then on every message you send in that chat — text, voice notes, photos and
   documents — goes to your Pit AI assistant with your history and memory. Voice notes
   are transcribed; photos and PDFs are read as attachments.

Commands: `/start` or `/help` for the short command list, `/link <code>` to link this
chat to your account, `/status` for bot and connection status.

Common questions:

- **"Please link your Pit AI account first"** — generate a fresh code and send
  `/link <code>`; codes are single use and expire after 10 minutes.
- **"This account is already linked to a different Telegram chat"** — one account, one
  chat. Unlink the other chat first or use a different account.
- **The bot is silent** — the bot process only runs in production with
  `TELEGRAM_BOT_TOKEN` set; check `pm2 logs pit-api` on the server.
- **Admin notifications** — the owner chat receives signup approvals, spending alerts at
  75% and 100% of the monthly budget, and error notices.

## FAQ

**Where do I see my conversations?** The web chat keeps them in the sidebar;
`/messages` lists Telegram conversations.

**Can I share a prompt?** Yes — `/prompts` is the public feed; a prompt page has a
stable link you can send to anyone.

**Who can open the admin panel?** Accounts with the viewer, editor or superadmin role
(`/admin2/admin-users` to manage roles). Viewers can read, editors can change providers
and chatbots, superadmins can delete and manage users.

**What happens to my provider keys?** They are encrypted at rest with
`APP_ENCRYPTION_KEY` and masked in every API response. If that key is lost the stored
keys cannot be decrypted and must be re-entered.
