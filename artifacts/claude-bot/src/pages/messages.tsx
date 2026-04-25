import { useEffect, useState } from "react";
import { Link } from "wouter";
import { Loader2, RefreshCw } from "lucide-react";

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
