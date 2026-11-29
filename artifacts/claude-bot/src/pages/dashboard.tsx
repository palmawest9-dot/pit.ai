import { useEffect, useMemo, useState } from "react";
import { Link } from "wouter";
import {
  ArrowLeft,
  Loader2,
  MessageSquare,
  RefreshCw,
  User as UserIcon,
  Bot as BotIcon,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { MemoryPanel } from "@/components/memory-panel";

type Conversation = {
  id: number;
  title: string;
  model: string;
  chatbotSlug: string | null;
  telegramChatId: string | null;
  userId: number | null;
  createdAt: string;
};

type Message = {
  id: number;
  conversationId: number;
  role: string;
  content: string;
  stopped: boolean;
  imageData: string | null;
  imageMimeType: string | null;
  createdAt: string;
};

export default function DashboardPage() {
  const { user, status, refresh } = useAuth();

  // ── Auth gate ────────────────────────────────────────────────────────────
  if (status === "loading") {
    return (
      <div
        className="min-h-dvh flex items-center justify-center"
        style={{ background: "hsl(240 15% 5%)" }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-[#9aa1ac]" />
      </div>
    );
  }

  if (status === "unauthenticated" || !user) {
    return (
      <div
        className="min-h-dvh flex items-center justify-center px-4"
        style={{ background: "hsl(240 15% 5%)" }}
      >
        <div className="max-w-sm w-full bg-white/[0.04] border border-white/10 rounded-md p-6 flex flex-col gap-3 text-center">
          <h1 className="text-lg font-semibold text-white">My Dashboard</h1>
          <p className="text-sm text-[#b9bfc9]">
            Sign in to view your conversations and manage your memory.
          </p>
          <Link
            href="/"
            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-md bg-pink-500/80 hover:bg-pink-500 text-white text-sm font-medium transition-colors"
            data-testid="link-dashboard-signin"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Go sign in
          </Link>
        </div>
      </div>
    );
  }

  return <DashboardAuthed userEmail={user.email} onUnauthorized={refresh} />;
}

// ── Authed layout ──────────────────────────────────────────────────────────

function DashboardAuthed({
  userEmail,
  onUnauthorized,
}: {
  userEmail: string;
  onUnauthorized: () => Promise<void>;
}) {
  return (
    <div
      className="min-h-dvh text-white"
      style={{ background: "hsl(240 15% 5%)" }}
    >
      <div className="max-w-6xl mx-auto px-4 py-6 flex flex-col gap-5">
        {/* Header */}
        <header className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex flex-col">
            <h1 className="text-xl font-semibold tracking-tight">
              My Dashboard
            </h1>
            <p className="text-xs text-[#a6adb8]" data-testid="text-dashboard-user">
              Signed in as <span className="text-[#d3d7dd]">{userEmail}</span>
            </p>
          </div>
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md border border-white/10 text-[#d3d7dd] hover:text-white hover:bg-white/5 transition-colors"
            data-testid="link-back-to-chat"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to chat
          </Link>
        </header>

        {/* Memory section — reuses the existing MemoryPanel component */}
        <section
          className="rounded-md border border-white/10 bg-white/[0.02]"
          data-testid="section-memory"
        >
          <MemoryPanel onClose={() => {}} showClose={false} />
        </section>

        {/* Conversations + messages split */}
        <ConversationsSection onUnauthorized={onUnauthorized} />
      </div>
    </div>
  );
}

// ── Conversations + messages ───────────────────────────────────────────────

function ConversationsSection({
  onUnauthorized,
}: {
  onUnauthorized: () => Promise<void>;
}) {
  const [conversations, setConversations] = useState<Conversation[] | null>(
    null,
  );
  const [loadingConvs, setLoadingConvs] = useState(true);
  const [convError, setConvError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<number | null>(null);

  async function loadConversations() {
    setLoadingConvs(true);
    setConvError(null);
    try {
      const res = await fetch("/api/anthropic/conversations", {
        credentials: "same-origin",
      });
      if (res.status === 401) {
        // Session expired — let AuthContext re-evaluate so the page
        // flips to the unauthenticated sign-in card.
        await onUnauthorized();
        return;
      }
      if (!res.ok) throw new Error(`Couldn't load conversations (${res.status})`);
      const data: Conversation[] = await res.json();
      // Show newest first in the dashboard (the API returns asc).
      const sorted = [...data].sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime(),
      );
      setConversations(sorted);
      if (sorted.length > 0 && selectedId === null) {
        setSelectedId(sorted[0].id);
      }
    } catch (err) {
      setConvError((err as Error).message || "Failed to load conversations");
    } finally {
      setLoadingConvs(false);
    }
  }

  useEffect(() => {
    void loadConversations();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectedConversation = useMemo(
    () => conversations?.find((c) => c.id === selectedId) ?? null,
    [conversations, selectedId],
  );

  return (
    <section
      className="grid grid-cols-1 md:grid-cols-[280px_1fr] gap-4"
      data-testid="section-conversations"
    >
      {/* Conversation list */}
      <aside className="rounded-md border border-white/10 bg-[#141518] flex flex-col max-h-[70vh]">
        <header className="px-3 py-2.5 flex items-center justify-between border-b border-white/10">
          <div className="flex items-center gap-1.5">
            <MessageSquare className="w-3.5 h-3.5 text-pink-300" />
            <h2 className="text-xs font-semibold uppercase tracking-wide text-[#b9bfc9]">
              Conversations
            </h2>
          </div>
          <button
            type="button"
            onClick={loadConversations}
            disabled={loadingConvs}
            className="p-1 rounded hover:bg-white/5 text-[#a6adb8] hover:text-white/85 disabled:opacity-50"
            data-testid="button-refresh-conversations"
            aria-label="Refresh conversations"
          >
            {loadingConvs ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
          </button>
        </header>

        <div className="overflow-y-auto flex-1">
          {convError && (
            <p
              className="px-3 py-3 text-xs text-red-300"
              data-testid="text-conv-error"
            >
              {convError}
            </p>
          )}
          {!convError && !loadingConvs && conversations?.length === 0 && (
            <p className="px-3 py-6 text-xs text-[#9aa1ac] italic text-center">
              No conversations yet. Start chatting on the home page.
            </p>
          )}
          {conversations && conversations.length > 0 && (
            <ul className="flex flex-col">
              {conversations.map((c) => {
                const active = c.id === selectedId;
                return (
                  <li key={c.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(c.id)}
                      data-testid={`button-conversation-${c.id}`}
                      className={`w-full text-left px-3 py-2.5 border-b border-white/5 transition-colors ${
                        active
                          ? "bg-pink-500/10 border-l-2 border-l-pink-400"
                          : "hover:bg-white/[0.04] border-l-2 border-l-transparent"
                      }`}
                    >
                      <p
                        className={`text-sm truncate ${
                          active ? "text-white" : "text-white/85"
                        }`}
                      >
                        {c.title || "(untitled)"}
                      </p>
                      <p className="text-[11px] text-[#9aa1ac] mt-0.5 flex items-center gap-1.5">
                        <span className="font-mono">{c.model}</span>
                        <span>·</span>
                        <span>
                          {new Date(c.createdAt).toLocaleDateString()}
                        </span>
                        {c.telegramChatId && (
                          <>
                            <span>·</span>
                            <span className="text-pink-300/70">tg</span>
                          </>
                        )}
                      </p>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </aside>

      {/* Messages pane */}
      <MessagesPane
        conversation={selectedConversation}
        onUnauthorized={onUnauthorized}
      />
    </section>
  );
}

// ── Messages pane ──────────────────────────────────────────────────────────

function MessagesPane({
  conversation,
  onUnauthorized,
}: {
  conversation: Conversation | null;
  onUnauthorized: () => Promise<void>;
}) {
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Track only-the-latest fetch so a slow earlier response can never
  // overwrite a newer selection (race guard + cancellation).
  async function loadMessages(convId: number, signal?: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(
        `/api/anthropic/conversations/${convId}/messages`,
        { credentials: "same-origin", signal },
      );
      if (signal?.aborted) return;
      if (res.status === 401) {
        await onUnauthorized();
        return;
      }
      if (!res.ok) {
        if (res.status === 404) {
          setMessages([]);
          throw new Error("Conversation not found");
        }
        throw new Error(`Couldn't load messages (${res.status})`);
      }
      const data: Message[] = await res.json();
      if (signal?.aborted) return;
      setMessages(data);
    } catch (err) {
      if ((err as Error).name === "AbortError") return;
      setError((err as Error).message || "Failed to load messages");
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }

  useEffect(() => {
    if (!conversation) {
      setMessages(null);
      setError(null);
      return;
    }
    // Clear stale messages immediately so we never show another
    // conversation's content under the new header while loading.
    setMessages(null);
    setError(null);
    const controller = new AbortController();
    void loadMessages(conversation.id, controller.signal);
    return () => controller.abort();
  }, [conversation?.id]);

  return (
    <div
      className="rounded-md border border-white/10 bg-[#141518] flex flex-col max-h-[70vh] min-h-[400px]"
      data-testid="pane-messages"
    >
      <header className="px-3 py-2.5 border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex flex-col min-w-0">
          <h2 className="text-sm font-semibold text-white truncate">
            {conversation?.title || "Select a conversation"}
          </h2>
          {conversation && (
            <p className="text-[11px] text-[#9aa1ac] font-mono truncate">
              #{conversation.id} · {conversation.model}
              {conversation.telegramChatId &&
                ` · telegram ${conversation.telegramChatId}`}
            </p>
          )}
        </div>
        {conversation && (
          <button
            type="button"
            onClick={() => loadMessages(conversation.id)}
            disabled={loading}
            className="p-1 rounded hover:bg-white/5 text-[#a6adb8] hover:text-white/85 disabled:opacity-50"
            data-testid="button-refresh-messages"
            aria-label="Refresh messages"
          >
            {loading ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <RefreshCw className="w-3.5 h-3.5" />
            )}
          </button>
        )}
      </header>

      <div className="overflow-y-auto flex-1 p-3 flex flex-col gap-3">
        {!conversation && (
          <p className="text-xs text-[#9aa1ac] italic text-center py-12">
            Pick a conversation on the left to view its messages.
          </p>
        )}
        {conversation && loading && messages === null && (
          <div className="flex justify-center py-8">
            <Loader2 className="w-5 h-5 animate-spin text-[#9aa1ac]" />
          </div>
        )}
        {conversation && error && (
          <p className="text-xs text-red-300" data-testid="text-messages-error">
            {error}
          </p>
        )}
        {conversation && messages && messages.length === 0 && !error && (
          <p className="text-xs text-[#9aa1ac] italic text-center py-8">
            No messages in this conversation yet.
          </p>
        )}
        {messages?.map((m) => (
          <MessageBubble key={m.id} message={m} />
        ))}
      </div>
    </div>
  );
}

function MessageBubble({ message }: { message: Message }) {
  const isUser = message.role === "user";
  const isAssistant = message.role === "assistant";
  const Icon = isUser ? UserIcon : BotIcon;

  return (
    <div
      className="flex gap-2.5"
      data-testid={`message-${message.id}`}
    >
      <div
        className={`shrink-0 w-7 h-7 rounded-full flex items-center justify-center ${
          isUser
            ? "bg-blue-500/20 text-blue-200"
            : isAssistant
              ? "bg-pink-500/20 text-pink-200"
              : "bg-white/10 text-white/50"
        }`}
        aria-hidden
      >
        <Icon className="w-3.5 h-3.5" />
      </div>
      <div className="flex-1 min-w-0 flex flex-col gap-1">
        <div className="flex items-center gap-2 text-[10px] uppercase tracking-wide">
          <span
            className={`font-semibold ${
              isUser
                ? "text-blue-200"
                : isAssistant
                  ? "text-pink-200"
                  : "text-[#b9bfc9]"
            }`}
          >
            {message.role}
          </span>
          <span className="text-white/30 font-mono normal-case">
            {new Date(message.createdAt).toLocaleString()}
          </span>
          {message.stopped && (
            <span className="text-yellow-300/80 normal-case">stopped</span>
          )}
        </div>

        {message.imageData && message.imageMimeType && (
          <img
            src={`data:${message.imageMimeType};base64,${message.imageData}`}
            alt="attached"
            className="max-w-xs rounded border border-white/10"
          />
        )}

        <p
          className="text-sm leading-relaxed whitespace-pre-wrap break-words text-white/85"
          data-testid={`message-content-${message.id}`}
        >
          {message.content}
        </p>
      </div>
    </div>
  );
}
