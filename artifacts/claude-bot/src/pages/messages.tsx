import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2, RefreshCw, Bot, Save, Check } from "lucide-react";

type MessageRow = {
  id: number;
  role: string;
  text: string;
  createdAt: string;
  conversationId: number;
  conversationTitle: string;
  telegramChatId: string | null;
  userId: number | null;
  telegramUsername: string | null;
};

type BotStatus = {
  running: boolean;
  mode: string;
  username: string | null;
  startedAt: string | null;
  tokenConfigured: boolean;
  totalMessages: number;
  totalChats: number;
  lastMessageAt: string | null;
  memoryEnabled: boolean;
  model: string | null;
  systemPromptLength: number;
  chatbotConfigured: boolean;
};

type BotConfig = {
  slug: string;
  model: string;
  systemPrompt: string;
  memoryEnabled: boolean;
  availableModels: string[];
  chatbotConfigured: boolean;
};

type MessagesResponse = {
  messages: MessageRow[];
  total: number;
  limit: number;
  offset: number;
};

export default function MessagesPage() {
  const [rows, setRows] = useState<MessageRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/messages?limit=200", {
        credentials: "same-origin",
      });
      if (res.status === 401 || res.status === 403) {
        setError("You must be signed in as an admin to view messages.");
        setRows([]);
        setTotal(0);
        return;
      }
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const body: MessagesResponse = await res.json();
      setRows(body.messages ?? []);
      setTotal(body.total ?? 0);
    } catch (err) {
      setError((err as Error).message || "Failed to load messages");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  return (
    <div
      className="min-h-dvh w-full"
      style={{ background: "hsl(240 15% 5%)" }}
      data-testid="page-messages"
    >
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 py-6 flex flex-col gap-4">
        <Link
          href="/"
          className="self-start text-xs text-white/35 hover:text-white/70 transition-colors"
        >
          ← Pit AI
        </Link>

        <header className="flex items-center justify-between gap-2 flex-wrap">
          <div>
            <h1 className="text-xl sm:text-2xl font-bold text-white">
              Telegram messages
            </h1>
            <p className="text-xs text-white/45 mt-0.5">
              {loading
                ? "Loading…"
                : `Showing ${rows.length} of ${total} (latest first)`}
            </p>
          </div>
          <button
            type="button"
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md bg-white/5 hover:bg-white/10 text-white/80 disabled:opacity-50 transition-colors"
            data-testid="button-refresh-messages"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
            Refresh
          </button>
        </header>

        {error && (
          <div
            className="text-sm text-red-300 bg-red-950/40 border border-red-800/40 rounded-md p-3"
            data-testid="text-messages-error"
          >
            {error}
          </div>
        )}

        {!error && <BotControls />}

        {!error && !loading && rows.length === 0 && (
          <p className="text-sm text-white/40 italic py-12 text-center">
            No Telegram messages yet. Send one to your bot.
          </p>
        )}

        <ul className="flex flex-col gap-2" data-testid="list-messages">
          {rows.map((m) => (
            <li
              key={m.id}
              className="rounded-md border border-white/10 bg-white/[0.03] p-3 flex flex-col gap-1.5"
              data-testid={`row-message-${m.id}`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-1.5 py-0.5 rounded font-mono ${
                      m.role === "user"
                        ? "bg-blue-500/20 text-blue-300"
                        : m.role === "assistant"
                        ? "bg-pink-500/20 text-pink-300"
                        : "bg-white/10 text-white/60"
                    }`}
                  >
                    {m.role}
                  </span>
                  <span className="text-white/40 font-mono">
                    chat {m.telegramChatId ?? "—"}
                    {m.telegramUsername ? ` · @${m.telegramUsername}` : ""}
                    {m.userId !== null
                      ? ` · uid ${m.userId}`
                      : " · unlinked"}
                  </span>
                </div>
                <time className="text-white/35 font-mono">
                  {new Date(m.createdAt).toLocaleString()}
                </time>
              </div>
              <p className="text-sm text-white/85 whitespace-pre-wrap break-words">
                {m.text}
              </p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ── Bot controls panel ──────────────────────────────────────────────────────

function BotControls() {
  const [status, setStatus] = useState<BotStatus | null>(null);
  const [config, setConfig] = useState<BotConfig | null>(null);
  const [model, setModel] = useState("");
  const [systemPrompt, setSystemPrompt] = useState("");
  const [memoryEnabled, setMemoryEnabled] = useState(true);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    setLoading(true);
    setErr(null);
    try {
      const [statusRes, configRes] = await Promise.all([
        fetch("/api/bot/status", { credentials: "same-origin" }),
        fetch("/api/bot/config", { credentials: "same-origin" }),
      ]);
      if (!statusRes.ok || !configRes.ok) {
        if (
          statusRes.status === 401 ||
          configRes.status === 401 ||
          statusRes.status === 403 ||
          configRes.status === 403
        ) {
          throw new Error("Sign in as an editor or higher to manage the bot.");
        }
        throw new Error(`HTTP ${statusRes.status}/${configRes.status}`);
      }
      const s: BotStatus = await statusRes.json();
      const c: BotConfig = await configRes.json();
      setStatus(s);
      setConfig(c);
      setModel(c.model);
      setSystemPrompt(c.systemPrompt);
      setMemoryEnabled(c.memoryEnabled);
    } catch (e) {
      setErr((e as Error).message || "Failed to load bot controls");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAll();
  }, []);

  const dirty =
    config !== null &&
    (model !== config.model ||
      systemPrompt !== config.systemPrompt ||
      memoryEnabled !== config.memoryEnabled);

  async function save() {
    if (!config) return;
    setSaving(true);
    setErr(null);
    try {
      const body: Record<string, unknown> = {};
      if (model !== config.model) body.model = model;
      if (systemPrompt !== config.systemPrompt) body.systemPrompt = systemPrompt;
      if (memoryEnabled !== config.memoryEnabled) body.memoryEnabled = memoryEnabled;
      const res = await fetch("/api/bot/config", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSavedAt(Date.now());
      await loadAll();
    } catch (e) {
      setErr((e as Error).message || "Save failed");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="rounded-md border border-white/10 bg-white/[0.03] p-4 flex items-center gap-2 text-xs text-white/55">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading bot controls…
      </div>
    );
  }

  if (!status || !config) return null;

  const modelOptions = Array.from(
    new Set([model, ...config.availableModels].filter(Boolean)),
  );

  return (
    <section
      className="rounded-md border border-white/10 bg-white/[0.03] p-4 flex flex-col gap-4"
      data-testid="panel-bot-controls"
    >
      {/* Status row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2">
          <Bot className="w-4 h-4 text-pink-300" />
          <h2 className="text-sm font-semibold text-white">Bot controls</h2>
        </div>
        <div className="flex items-center gap-2 text-[11px] flex-wrap">
          <StatusPill running={status.running} mode={status.mode} />
          {status.username && (
            <span className="text-white/40 font-mono">
              @{status.username}
            </span>
          )}
          <span className="text-white/30">
            {status.totalMessages} msgs · {status.totalChats} chats
          </span>
          {status.lastMessageAt && (
            <span className="text-white/30 font-mono">
              last {new Date(status.lastMessageAt).toLocaleString()}
            </span>
          )}
        </div>
      </div>

      {!status.tokenConfigured && (
        <p className="text-[11px] text-yellow-300/80">
          TELEGRAM_BOT_TOKEN not configured — the bot cannot start.
        </p>
      )}
      {status.tokenConfigured && !status.running && (
        <p className="text-[11px] text-yellow-300/80">
          Bot is configured but not running here. In dev the bot only runs in
          the deployed app to avoid 409 conflicts.
        </p>
      )}

      {/* Model + memory */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-white/55 uppercase tracking-wide">
            Default model
          </span>
          <select
            value={model}
            onChange={(e) => setModel(e.target.value)}
            className="bg-white/[0.04] border border-white/10 text-white text-sm rounded-md px-2 py-1.5 outline-none focus:border-pink-400/60"
            data-testid="select-bot-model"
          >
            {modelOptions.length === 0 && (
              <option value="">(no models — configure providers first)</option>
            )}
            {modelOptions.map((m) => (
              <option key={m} value={m} className="bg-[#0d0c14]">
                {m}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-md bg-white/[0.04] border border-white/10">
          <div className="flex flex-col">
            <span className="text-[11px] text-white/55 uppercase tracking-wide">
              Memory injection
            </span>
            <span className="text-xs text-white/45">
              {memoryEnabled ? "Per-user memory IS sent to the model" : "Memory globally disabled"}
            </span>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={memoryEnabled}
            onClick={() => setMemoryEnabled((v) => !v)}
            data-testid="toggle-memory-enabled"
            className={`w-10 h-5 rounded-full relative transition-colors ${
              memoryEnabled ? "bg-pink-500/70" : "bg-white/15"
            }`}
          >
            <span
              className={`absolute top-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                memoryEnabled ? "translate-x-5" : "translate-x-0.5"
              }`}
            />
          </button>
        </label>
      </div>

      {/* System prompt */}
      <label className="flex flex-col gap-1">
        <span className="text-[11px] text-white/55 uppercase tracking-wide">
          Active system prompt ({systemPrompt.length} chars)
        </span>
        <textarea
          value={systemPrompt}
          onChange={(e) => setSystemPrompt(e.target.value)}
          rows={6}
          spellCheck={false}
          className="bg-white/[0.04] border border-white/10 text-white text-sm rounded-md p-2 font-mono leading-relaxed outline-none focus:border-pink-400/60 resize-y min-h-[100px]"
          data-testid="textarea-system-prompt"
          placeholder="You are Pit AI, a helpful assistant…"
        />
      </label>

      {/* Save row */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="text-[11px] text-white/40">
          {err ? (
            <span className="text-red-300">{err}</span>
          ) : dirty ? (
            <span className="text-yellow-300/80">Unsaved changes</span>
          ) : savedAt ? (
            <span className="text-emerald-300/80 inline-flex items-center gap-1">
              <Check className="w-3 h-3" /> Saved
            </span>
          ) : (
            <span>No pending changes</span>
          )}
        </div>
        <button
          type="button"
          onClick={save}
          disabled={!dirty || saving}
          data-testid="button-save-bot-config"
          className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md bg-pink-500/80 hover:bg-pink-500 disabled:opacity-40 disabled:cursor-not-allowed text-white font-medium transition-colors"
        >
          {saving ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Save className="w-3.5 h-3.5" />
          )}
          Save changes
        </button>
      </div>
    </section>
  );
}

function StatusPill({ running, mode }: { running: boolean; mode: string }) {
  const ok = running;
  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono ${
        ok
          ? "bg-emerald-500/20 text-emerald-300"
          : "bg-white/10 text-white/55"
      }`}
      data-testid="pill-bot-status"
    >
      <span
        className={`w-1.5 h-1.5 rounded-full ${
          ok ? "bg-emerald-400 animate-pulse" : "bg-white/40"
        }`}
      />
      {ok ? `running · ${mode}` : "not running"}
    </span>
  );
}
