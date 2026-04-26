# Pit AI — Workspace Overview

## Project

Pit AI is a personal AI assistant platform consisting of:
- **React/Vite web chat UI** (`artifacts/claude-bot`) — conversations with Claude via the API
- **Express 5 API server** (`artifacts/api-server`) — auth, conversations, Telegram bot, PC agent WebSocket hub
- **Python Windows PC agent** (`artifacts/pc-agent-py`) — connects to the API server over WebSocket to execute mouse/keyboard/screen tools
- **VPS deployment scripts** (`vps/`) — setup + start scripts for the production server
- **Shared libraries** (`lib/`) — DB schema, Zod types, API client hooks, Anthropic integration helpers

Imported from GitHub: `FerDous-Ghost/pit-bot01` (branch: `pitbot`)

---

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM (env: `NEON_DATABASE_URL`)
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from `lib/api-spec/openapi.yaml`)
- **Build**: esbuild (bundled to `dist/index.mjs`)
- **Frontend**: React 19 + Vite 7 + TailwindCSS + shadcn/ui
- **AI**: Anthropic Claude (via AI Integrations proxy) + OpenRouter fallback
- **Telegram**: grammy bot (disabled in dev, enabled in production)
- **Voice**: Whisper (HuggingFace) + Google TTS

---

## Key Commands

```bash
pnpm install                                       # install all workspace deps
pnpm run typecheck                                 # full typecheck across all packages
pnpm --filter @workspace/api-spec run codegen      # regenerate API hooks and Zod schemas
pnpm --filter @workspace/db run push               # push DB schema (dev only, uses NEON_DATABASE_URL)
pnpm --filter @workspace/api-server run dev        # run API server locally (port from PORT env)
pnpm --filter @workspace/claude-bot run dev        # run React frontend (port 18689)
pnpm --filter @workspace/api-server run build:prod # PRODUCTION build: builds React frontend then API server
```

## API / Frontend Routing — Dev vs Production

**Development**: Two separate processes. The Vite dev server (port 18689) has a `/api` proxy in `vite.config.ts` that forwards all `/api/*` requests to the Express server on port 8080. Cookies are same-origin and work correctly.

**Production (deployed)**: The Express API server (`artifacts/api-server`) also serves the React frontend static files from `artifacts/claude-bot/dist/public`. This means **only the API server needs to be deployed** — it handles both the API (`/api/*`) and the UI (`/*`) from a single port. No proxy or cross-origin cookie issues regardless of where the app is deployed.

To build for production:
```bash
pnpm --filter @workspace/api-server run build:prod
# then start with: NODE_ENV=production pnpm --filter @workspace/api-server run start
```

---

## Artifacts & Workflows

| Artifact | Kind | Port | Preview |
|---|---|---|---|
| `artifacts/api-server` | api | `$PORT` (8080) | `/api` |
| `artifacts/claude-bot` | web | 18689 | `/` |
| `artifacts/mockup-sandbox` | design | 8081 | `/__mockup` |

---

## Required Environment Variables

Set these secrets before using AI or Telegram features:

| Variable | Purpose |
|---|---|
| `NEON_DATABASE_URL` | PostgreSQL connection string (dev) |
| `DATABASE_URL` | PostgreSQL connection string (prod) |
| `SESSION_SECRET` | Express session secret |
| `OPENROUTER_API_KEY` | OpenRouter API key (fallback AI models) |
| `AI_INTEGRATIONS_ANTHROPIC_BASE_URL` | Replit AI proxy base URL |
| `AI_INTEGRATIONS_ANTHROPIC_API_KEY` | Replit AI proxy API key |
| `TELEGRAM_BOT_TOKEN` | @PitMate_bot token (prod only) |
| `HF_API_TOKEN` | HuggingFace token for Whisper voice transcription |
| `AGENT_TOKEN` | Shared secret for PC agent WebSocket auth |
| `OWNER_EMAIL` | Email of the owner for admin-gated Telegram commands |
| `RESEND_API_KEY` | Resend email API key |

The server starts without most of these (logs warnings), except `PORT` and optionally `NEON_DATABASE_URL` for DB-backed routes.

> **Note for local dev**: When running workflows directly (not via Replit), ensure `PORT` is set for the API server and `BASE_PATH` is set for the claude-bot Vite frontend (defaults to `/` in most setups). Replit workflows inject these automatically via the artifact config.

---

## Library Packages

| Package | Path | Purpose |
|---|---|---|
| `@workspace/db` | `lib/db` | Drizzle schema + migrations |
| `@workspace/api-zod` | `lib/api-zod` | Zod validators generated from OpenAPI |
| `@workspace/api-client-react` | `lib/api-client-react` | React Query hooks generated from OpenAPI |
| `@workspace/api-spec` | `lib/api-spec` | OpenAPI spec + orval codegen config |
| `@workspace/integrations-anthropic-ai` | `lib/integrations-anthropic-ai` | Anthropic client helpers + batch processing |

---

## Memory Extraction

`artifacts/api-server/src/services/memory-service.ts` runs a small background extractor after each assistant reply to update what the bot knows about the user.

- The extractor is **provider-matched**: it routes through the same vendor that produced the reply, so a user chatting with GPT-4o or Gemini for privacy reasons never has their snippet sent to Anthropic.
  - Claude models → `claude-haiku-4-5` via the Anthropic integration
  - `openai/*` (excluding free OpenRouter models) → `gpt-4o-mini` via the OpenAI integration
  - `google/*` → `gemini-2.5-flash` via the Gemini integration
  - Free OpenRouter models / fallback → `openai/gpt-oss-120b:free` via OpenRouter
- Callers pass the active model id to `fireAndForgetMemoryUpdate(userId, userMessage, reply, replyModel)`. If `replyModel` is omitted it defaults to the Anthropic Haiku extractor (legacy behaviour).
- **Per-user opt-out**: `user_memories.auto_enabled` (boolean, default `true`) gates the silent extractor. When a user toggles it off, `fireAndForgetMemoryUpdate` skips extraction entirely (still increments `messageCount`) but the manual flows (`/memory set`, web Edit) keep working.
  - Web: `MemoryPanel` exposes a switch wired to `PATCH /api/memory { autoEnabled }`. `GET /api/memory` returns `{ memory, autoEnabled }`.
  - Telegram: `/memory off` and `/memory on` toggle it from the command line, and the `/memory` inline keyboard has a "Turn auto-learn on/off" button. The view also shows the current status.
- **Two memory accessors** (intentional split — don't merge):
  - `getMemory(userId)` — gated by the global `bot.memory_enabled` admin toggle. Use **only** for prompt-injection sites (chat routes, telegram). Returns `""` when the toggle is off so no provider sees memory in prompts.
  - `getStoredMemory(userId)` — bypasses the global toggle and reads the raw row. Use for **user-facing surfaces** (`/api/memory` GET/PATCH, the dashboard, Telegram `/memory` view) so the user always sees what's actually saved on their own row, even when prompt injection is globally disabled.

---

## User Dashboard (/dashboard)

End-user dashboard at `artifacts/claude-bot/src/pages/dashboard.tsx`. Reuses existing endpoints (`GET /api/anthropic/conversations`, `GET /api/anthropic/conversations/:id/messages`, `/api/memory` GET/PUT/PATCH/DELETE) — no backend changes were needed. Embeds the shared `MemoryPanel` (with new `showClose?: boolean` prop, default `true`; passes `false` from the dashboard so no dead close button appears). Conversation switches use `AbortController` + immediate `setMessages(null)` to prevent stale-content races. Mid-session 401s call `useAuth().refresh()` to flip the page back to the sign-in card. Sidebar nav exposes a "Dashboard" button between Memory and Stats.

## Prompt Library (/prompts)

Reusable prompt collection at `artifacts/claude-bot/src/pages/prompts.tsx`. Two sources are merged at render time: user-saved prompts (newest first) followed by the curated `MOCK_PROMPTS` set. User-saved prompts are tagged `isUser` and get a violet "Saved" badge in the list + a Delete button on the detail page (uses `window.confirm`).

**Send to Chat**: detail view has a "Send to Chat" CTA that hands the prompt off via a URL query param: `setLocation('/?prompt=' + encodeURIComponent(prompt.content))`. `WelcomeScreen` (in `chat-area.tsx`) reads `?prompt=` once on mount, calls `setInput`, focuses the textarea with caret at end + auto-resize, then strips just the `prompt` param via `history.replaceState` (preserves any other params/hash). Pre-fills only — never auto-sends. Multi-line content survives because `encodeURIComponent` round-trips newlines. URL prompt overrides any restored `GUEST_DRAFT_KEY` draft.

**Save as Prompt** (assistant messages → library): `MessageActionBar` in `chat-area.tsx` renders a `Bookmark` button on completed assistant messages when an `onSaveAsPrompt` callback is passed. `ChatArea` (conversation view) holds `{open, content}` dialog state and mounts a single `SaveAsPromptDialog` (`artifacts/claude-bot/src/components/save-as-prompt-dialog.tsx`) at the bottom of its `<main>`. **Storage is the Postgres `user_prompts` table** (per-user, FK→`users.id` ON DELETE CASCADE) accessed via `/api/prompts` (GET/POST/PATCH/DELETE; auth required, ownership enforced via `WHERE user_id = req.userId`). The client wrapper at `artifacts/claude-bot/src/lib/user-prompts.ts` exposes `addUserPrompt`, `updateUserPrompt`, `removeUserPrompt` (all **async** — they `await` the API), plus the synchronous `findDuplicateContent` and `useUserPrompts()` hook backed by a module-level cache + listener `Set`. The hook also tracks `useAuth().status` and resets+refetches the cache when auth flips (sign-in / sign-out / account switch) so users never see another user's prompts. **Note**: unsaved dialog edits are intentionally discarded if the user navigates away mid-edit (the dialog unmounts with the conversation `<main>`). **Anonymous visitors** see only the curated `MOCK_PROMPTS` — `/api/prompts` returns 401, the cache stays empty, and the UI degrades gracefully.

**localStorage → DB migration**: existing devices have prompts in `localStorage[pit_user_prompts]` from before this feature was server-backed. After the first successful authenticated load, `maybeMigrateLocalStorage()` POSTs each legacy entry individually. Partial-failure-safe: failed entries stay in `localStorage` for the next attempt; the migration flag `pit_user_prompts_migrated_v1` is set to `true` only on a clean run. Malformed entries (missing/non-string `title` or `content`) are dropped silently — they would have failed server-side validation anyway. The category allow-list is duplicated between `lib/user-prompts.ts` (client) and `routes/user-prompts.ts` (server, `PROMPT_CATEGORY_IDS`) with a comment in each pointing to the other; keep them in sync.

**Usage tracking**: `user_prompts` carries `usage_count` (integer, default 0) and `last_used_at` (timestamptz, nullable — `null` means never used). Each "Send to Chat" click on a saved prompt fires `POST /api/prompts/:id/use`, which performs a single atomic UPDATE: `SET usage_count = usage_count + 1, last_used_at = NOW() WHERE id = ? AND user_id = ?`. Single statement = no read-modify-write race; concurrent clicks from multiple tabs/devices never lose increments. The endpoint's idempotency is intentional in shape only — every POST counts as one use, so clients must not retry on success. Mock prompts (string ids like `"code-review"`) skip the API call entirely (`recordPromptUsage()` no-ops on non-numeric ids). Client behavior is fire-and-forget: `handleSendToChat` calls `recordPromptUsage()` then immediately navigates; the function optimistically bumps the in-memory cache so the UI reflects the new count without waiting, and silently swallows network failures (the next refresh reconciles). The list page exposes a sort `<select>` with three modes: **Newest** (default — preserves the historical "user prompts newest-first, then mocks" order), **Most used** (`usageCount` desc, tie-break by `createdAt` desc), and **Recently used** (`lastUsedAt` desc with nulls last). Mock prompts have `usageCount=0` / `lastUsedAt=null` / `createdAt=0` so they sort to the bottom of usage-based modes. Per-card and detail-header rows show "Used N times · Last used Xm ago" via a small `formatRelativeTime` helper (no `Intl.RelativeTimeFormat` dependency to keep bundle size flat).

**Favorites (pinned prompts)**: `user_prompts` carries `is_favorite` (boolean, default false). Surfaced through the existing `PATCH /api/prompts/:id` endpoint — `UpdatePromptBody` accepts an optional `isFavorite: boolean` and `serialize()` returns it on every prompt. No new server route was needed. Each list-card (only on user-saved rows) and the detail action row render a `Star` toggle backed by `setPromptFavorite(id, next)` in `lib/user-prompts.ts`, which optimistically flips the cache, awaits the PATCH, and rolls back to the previous value on failure (or drops the row if the server returns 404). A module-level `favoriteInFlight: Set<string>` drops overlapping toggles on the SAME prompt to avoid the rapid-double-click race where a failed click #1 could roll back over a successful click #2; toggles on different prompts never block each other. The list header has a `Favorites (N)` toggle pill (amber when active, matching the filled-star treatment) that filters the list to favorites only via `favoritesOnly` state. Across all sort modes, favorites bubble to the top via a stable secondary sort: `[...sorted].sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite))` — `Array.prototype.sort` has been stable since ES2019, so within-group ordering (newest / most-used / recently-used) is preserved. The secondary sort is skipped when `favoritesOnly=true` (every visible row would already be a favorite) and when the visible set has zero favorites (no-op pass). Mock prompts can't be favorited — they have no DB row to persist the flag, so `setPromptFavorite()` no-ops on non-numeric ids and the star button is conditionally rendered only when `prompt.isUser`. **HTML constraint**: the card star is rendered as a SIBLING of the card button (both inside a `relative` wrapper), not nested inside it, because the HTML spec disallows nested `<button>` elements. The card title row gets `pr-9` to leave clearance for the absolute-positioned star at `top-2.5 right-2.5`. Empty-state copy is `favoritesOnly`-aware ("No favorite prompts yet. Tap the star on a card to pin it.").

**Edit / Delete saved prompts**: the same `SaveAsPromptDialog` component supports both create and edit modes via an optional `editingPrompt?: UserPrompt` prop. When set, it pre-fills title/description/content/category from the existing prompt, switches the header to "Edit prompt" with a `Pencil` icon, and routes Save through `updateUserPrompt(id, patch)` instead of `addUserPrompt`. The user-prompt detail page in `prompts.tsx` mounts the dialog at the page level (not inside the detail view) so it survives detail/list view switches; an "Edit" button next to "Delete" opens it. Delete still uses `window.confirm` with a clear undo warning. **Duplicate prevention**: the dialog subscribes to `useUserPrompts()` and computes a `duplicate` against trimmed content (excluding `editingPrompt.id` so re-saving an unchanged edit is allowed); when a match is found, an inline amber warning names the existing prompt and the Save button is disabled.

**Trending sort on the public feed**: `GET /api/prompts/public` accepts `?sort=newest|votes|trending` (zod-validated, defaults to `newest`, invalid values silently fall back to `newest` so stale bookmarks never break). Server returns `{ prompts, sort }` so the client can echo back the resolved value if needed. Sort modes:
- `newest`   — `created_at DESC` (preserves original feed contract).
- `votes`    — `COUNT(prompt_votes.user_id) DESC`, tie-break `created_at DESC`.
- `trending` — `COUNT(prompt_votes.user_id) + recent_usage_weight DESC`, tie-break `created_at DESC`. `recent_usage_weight = LEAST(usage_count, 5)` only when `last_used_at > NOW() - INTERVAL '7 days'`, else 0. The `LEAST(_, 5)` cap stops a single hyperactive prompt from drowning out actual upvotes; the 7-day window decays cold prompts back to vote-only ranking with no scheduled cleanup needed. Score is computed inline in the `ORDER BY` (not exposed in the payload — readers don't need the formula). Note `usage_count` is owner-driven (only the owner's "Send to Chat" clicks fire `POST /prompts/:id/use`); for ranking purposes that's a fine "this prompt is being actively used" proxy. Client wrapper `fetchPublicPromptFeed(sort)` in `lib/user-prompts.ts` accepts an optional sort, defaults to `newest`. Page adds a `<select>` dropdown (top-right of the feed list) with three options; changing it refetches via the `useEffect` dependency on `sort`. The `cancelled` flag drops late responses from a previous sort that would otherwise clobber the current one. The shared sort-mode union `PUBLIC_FEED_SORTS` is duplicated between client and server with cross-references in both files; keep them in sync when adding a new mode.

**Prompt upvotes (public prompts only)**: separate `prompt_votes` table — composite primary key `(user_id, prompt_id)` doubles as the uniqueness guard so a user can't double-vote, plus a secondary index on `prompt_id` for the COUNT(*) GROUP BY the feed runs. Both FKs ON DELETE CASCADE: deleting a user or a prompt cleans up their/its votes. `POST /api/prompts/:id/vote` and `DELETE /api/prompts/:id/vote` both live on the **authed** `user-prompts.ts` router (require auth). Both are idempotent — POST uses `INSERT ... ON CONFLICT DO NOTHING`, DELETE returning zero rows is treated as success — and both return the authoritative `{voteCount, hasVoted}` so the client can replace its optimistic guess in one round-trip. Both gate strictly on `is_public = true` and collapse missing/private/invalid into a single 404 (no probing for private rows). The public feed and detail endpoints (`GET /api/prompts/public[/:id]`) now LEFT JOIN `prompt_votes` with `COUNT(prompt_votes.user_id)::int` for the visible tally and `COALESCE(BOOL_OR(prompt_votes.user_id = $caller), false)` for `hasVoted`. The caller id is read opportunistically via the new `getOptionalUserId(req)` helper in `src/lib/optional-auth.ts` — missing/expired/inactive sessions just fall through to `false` (anonymous viewers see real counts but never `hasVoted: true`). For anon viewers the SQL passes a sentinel `0` (safe — `users.id` is `serial`, starts at 1) so the `BOOL_OR` collapses cleanly. **Privacy**: voter identities are never exposed; only the aggregate count + the calling user's own membership. Client wrapper `setPromptVote(id, next)` in `lib/user-prompts.ts` mirrors the favorite/public toggle pattern; vote buttons live on each feed card and the detail action row using `useAuthModal().requireAuth(action, {intro})` for unauthed clicks (modal opens, action runs after sign-in). Optimistic flip + per-id in-flight guard + rollback on error; on 404 the row is dropped (feed) or collapsed to the missing state (detail). Mock prompts (non-numeric ids) no-op in the client.

**Public prompt feed (`/prompts/public`)**: anonymous browsable index of every shared prompt. `GET /api/prompts/public` (no auth, mounted in the same `user-prompts-public.ts` router that's already above the `requireAuth` wall) returns rows ordered `created_at DESC`, payload trimmed to `{id, title, description, content, category}` exactly like the single-prompt endpoint. `content` IS included in the list payload — the prompt is already public, and bundling the body lets each card's "Use this prompt" button work without a follow-up GET. No pagination yet (small dataset; layer in `?limit=&cursor=` if it grows past a few hundred). Client wrapper `fetchPublicPromptFeed()` in `lib/user-prompts.ts` is intentionally **uncached** — owners share/unshare frequently and a module-level cache would make those toggles look broken to the next visitor. Page lives at `artifacts/claude-bot/src/pages/public-prompt-feed.tsx` with explicit loading / error / empty / ready states; layout is `grid-cols-1 sm:grid-cols-2 lg:grid-cols-3`. Each card: colored category badge (palette mirrored from `pages/prompts.tsx` — kept duplicated rather than importing the auth-aware module into a public page), title, line-clamp-3 description, "Use this prompt" sibling button (NOT nested inside the card link — HTML disallows nested interactive elements). Card click → `/prompts/:id/public`; Use button → `setLocation('/?prompt=' + encodeURIComponent(content))` (no `recordPromptUsage` — viewer ≠ owner). Wouter route in `App.tsx` is `/prompts/public` BEFORE `/prompts/:id/public` BEFORE `/prompts`; the two public routes are disjoint by segment count (the detail route has 3 segments, the feed has 2) so order is for readability. The 404 empty-state on `/prompts/:id/public` now links to `/prompts/public` instead of `/prompts` — anonymous viewers would have hit an auth wall on the latter.

**Public sharing (`/prompts/:id/public`)**: `user_prompts` carries `is_public` (boolean, default false). The owner toggles it via the same `PATCH /api/prompts/:id` endpoint — `UpdatePromptBody` accepts an optional `isPublic: boolean` and `serialize()` returns it on every prompt. Anonymous read access lives in a separate router file `artifacts/api-server/src/routes/user-prompts-public.ts` that exposes only `GET /api/prompts/public/:id`; it's mounted in `routes/index.ts` **above** the `requireAuth` middleware that gates the rest of the user-prompts router (see the comment in `routes/index.ts` — moving it back below the wall would break sharing). The public endpoint returns a deliberately trimmed payload — `{id, title, description, content, category}` only, never owner id / usage stats / favorite or public flags / timestamps — and collapses "private", "non-existent", and "invalid id" into a single 404 so anonymous callers can't probe for the existence of private rows. Client wrapper `setPromptPublic(id, next)` mirrors `setPromptFavorite` exactly: optimistic flip, PATCH in the background, rollback on failure, drop the row on 404, per-id `publicInFlight: Set<string>` lock to defuse the rapid-double-click race. `fetchPublicPrompt(id)` is a one-shot anonymous GET that returns `null` on 404 / non-numeric id (no caching — viewers may not even be authenticated). The public viewer page lives at `artifacts/claude-bot/src/pages/public-prompt.tsx` and is wired into `App.tsx` BEFORE the `/prompts` route (wouter exact-matches `/prompts` so order is technically safe, but the explicit ordering documents intent). It renders title + description + a `PromptCard` (which already has built-in copy) + a "Use this prompt" CTA that hands content off via the same `?prompt=` URL-param contract used by Send to Chat — but it does **NOT** call `recordPromptUsage` because the viewer typically isn't the owner. Loading / 404 / error states are explicit. The owner's `PromptDetail` action row gets a Share toggle (Globe2 icon when public, Lock when private, sky-blue active treatment to differentiate from the amber Favorite toggle) and, when public, an inline `ShareUrlRow` panel renders a read-only input pre-selected on focus + Copy button with a 1.5s "Copied" check-state. The shareable URL is built via `new URL(\`prompts/${id}/public\`, document.baseURI).toString()` so it respects the artifact's BASE_URL prefix — no manual `window.location.origin` concatenation. Mock prompts are no-ops (non-numeric id → no DB row to share). Prior-art parity: like favorites, the public flag flows through the same PATCH endpoint with no new authenticated route; ownership is enforced inside the existing `WHERE user_id = req.userId` so non-owners hit 404 indistinguishable from "missing".

**Prompt categories**: every prompt has a `category: PromptCategory` field — one of `general | coding | writing | marketing | research | analysis` (exported as `PROMPT_CATEGORIES` const + `PromptCategory` type from `user-prompts.ts`). The dialog has a category dropdown next to the description input; the `/prompts` page has a `<select>` filter beside the search input that shows per-category counts ("Coding (5)") plus an "All categories (N)" option. Each card and the detail header render a colored `CategoryBadge` (per-category style map lives in `prompts.tsx`). **Backward-compat for legacy localStorage**: the old `isValid()` predicate was replaced with a `normalize()` function in the read path that fills missing/unknown categories with `DEFAULT_CATEGORY` ("general"), so prompts saved before this feature load and display correctly; the next add/update/remove rewrites the array with categories persisted, completing the upgrade transparently. `findDuplicateContent` still keys on trimmed content only — category is intentionally not part of duplicate identity.

## Admin Panel (/admin2)

The admin dashboard at `/admin2/*` in `artifacts/claude-bot` is a separate React SPA gated by `AdminGuard`.

### Architecture notes
- **Auth guard endpoint**: `AdminGuard` calls `GET /api/admin2/me` (not `/api/me`). This returns `{ adminUserId, role, userId, email }` and drives access control in the frontend.
- **Role hierarchy**: `viewer` → `editor` → `superadmin`. Role checks are enforced server-side via `requireAdmin(minRole)` middleware on every `/api/admin2/*` route.
- **Sub-routes**: Providers and Chatbots have URL-driven modal states — navigating to `/admin2/providers/new` or `/admin2/providers/:id` opens the create/edit dialog and closes it on cancel/save.
- **Data flow**: All admin data fetching uses React Query + typed wrappers in `artifacts/claude-bot/src/lib/admin-api.ts`.
- **Shared components**: `StatusBadge`, `MaskedKey`, `FormSection`, `Pagination`, `ConfirmDialog` are in `artifacts/claude-bot/src/components/admin2/`.

### Pages
| Route | Page |
|---|---|
| `/admin2` | Dashboard (stats cards) |
| `/admin2/providers` | AI Provider CRUD, API key management |
| `/admin2/chatbots` | Chatbot config CRUD (all DB fields inc. domains, widget theme) |
| `/admin2/settings` | App settings grouped by prefix |
| `/admin2/admin-users` | Admin user management (email-based add, role change) |
| `/admin2/logs` | Audit + usage logs with filters |
| `/admin2/test-console` | Live prompt test against any provider/chatbot |

---

## Production hardening

The following pre-launch hardening lives in `artifacts/api-server/src/app.ts` + `lib/auth.ts` + `lib/client-ip.ts`. Touch carefully — every item is load-bearing for at least one common attack class.

**Trust proxy**: `app.set("trust proxy", 1)` runs before any IP-using middleware. This makes `req.ip` reflect the right-most untrusted hop in `X-Forwarded-For` (i.e. the real client behind one proxy — Replit's edge in dev, the deployment proxy in prod). All app code reads `req.ip` via `lib/client-ip.ts#getClientIp` and never touches `x-forwarded-for` directly. Removing the central helper or directly reading the header would re-open IP spoofing for the rate-limit / audit code paths.

**CORS allowlist**: replaces the old `cors({ credentials: true })` (which reflected ANY Origin and allowed credentials — textbook CSRF-equivalent footgun). New rules:
- Requests with no `Origin` header (curl, server-to-server, same-origin top-level navigation): allowed.
- `Origin` in `ALLOWED_ORIGINS` env (comma-separated): allowed with credentials.
- In dev (`NODE_ENV !== "production"`): also allow localhost / 127.0.0.1 on any port and `*.replit.dev` / `*.repl.co` / `*.replit.app`. Production deploys MUST list their canonical origin in `ALLOWED_ORIGINS`.
- Anything else: denied via `cb(null, false)` — the cors package omits `Access-Control-Allow-Origin` so the browser blocks the response. We deliberately do NOT throw an `Error` (would bubble as a 500 and leak our policy to non-browser callers).

**Helmet**: `helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false })`. Defaults turned off:
- `contentSecurityPolicy` — the SPA inlines hashed scripts/styles via Vite; adding a CSP without auditing every script/style source would white-screen production. Tracked as a follow-up.
- `crossOriginEmbedderPolicy` — `require-corp` breaks third-party assets (avatar URLs, embedded media) and Vite's HMR client.

The remaining helmet defaults are kept and verified live: HSTS (1y, includeSubDomains), `X-Content-Type-Options: nosniff`, `X-Frame-Options: SAMEORIGIN`, `Referrer-Policy: no-referrer`, `X-XSS-Protection: 0` (legacy XSS auditor explicitly off — modern browsers ignore it and old ones had bypasses), COOP/CORP `same-origin`.

**Hashed session tokens**: cookie value is 32 bytes of randomness (base64url). Only its SHA-256 (also base64url) lives in the DB column `sessions.token_hash`. SHA-256 is correct here (NOT bcrypt) because the input has 256 bits of entropy — pre-image resistance is the only protection that matters; the brute-force/rainbow-table threat bcrypt defends against is irrelevant for high-entropy inputs. Same approach as GitHub PATs and Stripe API keys. A DB read leak (backup theft, SQL injection) can no longer be replayed as valid cookies.

Migration / backward compatibility:
- `sessions.token` is now nullable; new column `sessions.token_hash` is unique-indexed.
- `getSessionByToken(plain)` matches `token_hash = sha256(plain) OR token = plain` so sessions issued before the migration keep working (no forced logout).
- `createSession` writes `tokenHash` only and leaves `token = NULL`.
- After 30 days (`SESSION_DAYS` in `lib/auth.ts`) all legacy plaintext sessions will have expired; the `token` column can then be dropped in a follow-up.
- Rollback: revert `lib/auth.ts` (no schema rollback needed — the nullable `token` column is harmless to keep).

## DB Schema

Key tables in `lib/db/src/schema/index.ts`:
- `users` — user accounts with owner-approval status
- `conversations` — AI conversation threads per user
- `messages` — individual messages in conversations
- `settings` — per-user system prompt / model preferences
- `telegramLinks` — links Telegram chat IDs to user accounts
- `reminders` — scheduled reminder tasks (for future Task #4)
- `ai_providers` — AI provider config including `defaultModel` (string) and `models` (JSON string array of supported models shown in chatbot combobox)
