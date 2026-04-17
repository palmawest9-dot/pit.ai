import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Loader2, BarChart3, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { format, parseISO } from "date-fns";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  Cell,
} from "recharts";

type UserStats = {
  totalConversations: number;
  totalMessages: number;
  favoriteModel: string;
  messagesByModel: Array<{ model: string; count: number }>;
  dailyMessages: Array<{ date: string; count: number }>;
};

function shortModel(model: string): string {
  if (model === "none") return "None";
  const segments = model.split("/");
  const last = segments[segments.length - 1];
  return last.replace(/:free$/, "").replace(/-(\d)/, " $1");
}

function StatCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string | number;
  sub?: string;
}) {
  return (
    <div
      className="rounded-2xl px-5 py-4 flex flex-col gap-1"
      style={{
        background: "rgba(20, 20, 30, 0.5)",
        border: "1px solid rgba(168,85,247,0.18)",
        backdropFilter: "blur(24px)",
        WebkitBackdropFilter: "blur(24px)",
        boxShadow:
          "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(124,58,237,0.12)",
      }}
    >
      <p className="text-[11px] uppercase tracking-widest font-semibold text-white/35">
        {label}
      </p>
      <p className="text-2xl font-bold text-white tracking-tight leading-none">
        {value}
      </p>
      {sub && <p className="text-[11px] text-white/40 leading-snug">{sub}</p>}
    </div>
  );
}

const PURPLE_SHADES = [
  "#a855f7", "#9333ea", "#7c3aed", "#6d28d9", "#5b21b6",
  "#4c1d95", "#8b5cf6", "#c084fc",
];

export default function StatsPage() {
  const { status } = useAuth();
  const [, setLocation] = useLocation();
  const [stats, setStats] = useState<UserStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/anthropic/stats", {
        credentials: "same-origin",
      });
      if (res.status === 401) {
        setError("unauthenticated");
        return;
      }
      if (!res.ok) {
        setError(`Failed to load stats (${res.status})`);
        return;
      }
      setStats((await res.json()) as UserStats);
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (status === "authenticated") void load();
    else if (status === "unauthenticated") {
      setLoading(false);
      setError("unauthenticated");
    }
  }, [status]);

  if (status === "loading" || loading) {
    return (
      <div
        className="flex h-dvh w-full items-center justify-center"
        style={{ background: "hsl(240 15% 5%)" }}
      >
        <Loader2 className="w-6 h-6 animate-spin text-white/40" />
      </div>
    );
  }

  if (error === "unauthenticated") {
    return (
      <div
        className="flex h-dvh w-full items-center justify-center px-4"
        style={{ background: "hsl(240 15% 5%)" }}
      >
        <div className="text-center">
          <BarChart3 className="w-10 h-10 text-violet-400 mx-auto mb-3" />
          <h1 className="text-white font-semibold text-lg mb-1">Sign in to view stats</h1>
          <button
            onClick={() => setLocation("/")}
            className="text-sm text-violet-300 hover:text-violet-200 hover:underline mt-2 block mx-auto"
          >
            ← Back to Pit AI
          </button>
        </div>
      </div>
    );
  }

  const maxDaily = Math.max(...(stats?.dailyMessages.map((d) => d.count) ?? [0]), 1);

  return (
    <div
      className="min-h-dvh w-full overflow-auto relative"
      style={{ background: "hsl(240 15% 5%)" }}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px]"
        style={{
          background:
            "radial-gradient(ellipse 60% 100% at 50% 0%, rgba(168,85,247,0.12), transparent 70%)",
        }}
      />

      <div className="relative max-w-4xl mx-auto px-4 sm:px-6 py-8">
        {/* Header */}
        <div className="flex items-center justify-between mb-6 flex-wrap gap-3">
          <div className="flex items-center gap-3">
            <button
              onClick={() => setLocation("/")}
              className="p-2 rounded-xl text-white/55 hover:text-white/95 transition-colors"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.08)",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
              }}
              data-testid="button-back"
              title="Back"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div>
              <h1 className="text-white font-semibold text-xl tracking-tight">
                Your Usage Stats
              </h1>
              <p className="text-xs text-white/45 mt-0.5">
                Messages and activity over the past 30 days
              </p>
            </div>
          </div>
          <button
            onClick={() => void load()}
            disabled={loading}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-white/70 hover:text-white transition-all hover:brightness-110 disabled:opacity-40"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.09)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
            }}
            data-testid="button-refresh"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>

        {error && error !== "unauthenticated" && (
          <div
            className="mb-4 text-xs text-red-300 px-3 py-2 rounded-lg"
            style={{
              background: "rgba(239,68,68,0.10)",
              border: "1px solid rgba(239,68,68,0.25)",
            }}
          >
            {error}
          </div>
        )}

        {stats && (
          <>
            {/* Summary cards */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-6">
              <StatCard
                label="Conversations"
                value={stats.totalConversations}
                sub="Total chats started"
              />
              <StatCard
                label="Messages sent"
                value={stats.totalMessages}
                sub="Your messages across all chats"
              />
              <StatCard
                label="Favourite model"
                value={
                  stats.favoriteModel === "none"
                    ? "—"
                    : shortModel(stats.favoriteModel)
                }
                sub={
                  stats.favoriteModel === "none"
                    ? "No messages yet"
                    : "Most-used model"
                }
              />
            </div>

            {/* Daily activity chart */}
            <div
              className="rounded-2xl px-5 pt-5 pb-4 mb-6"
              style={{
                background: "rgba(20, 20, 30, 0.5)",
                border: "1px solid rgba(168,85,247,0.18)",
                backdropFilter: "blur(24px)",
                WebkitBackdropFilter: "blur(24px)",
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(124,58,237,0.12)",
              }}
            >
              <p className="text-xs font-semibold text-white/55 mb-4 uppercase tracking-widest">
                Daily messages — last 30 days
              </p>
              {stats.totalMessages === 0 ? (
                <p className="text-sm text-white/30 text-center py-8">
                  No messages yet. Start a chat to see your activity here.
                </p>
              ) : (
                <ResponsiveContainer width="100%" height={180}>
                  <BarChart
                    data={stats.dailyMessages}
                    margin={{ top: 0, right: 0, bottom: 0, left: -20 }}
                    barCategoryGap="20%"
                  >
                    <XAxis
                      dataKey="date"
                      tick={{ fill: "rgba(255,255,255,0.25)", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: string) => {
                        try {
                          return format(parseISO(v), "MMM d");
                        } catch {
                          return v;
                        }
                      }}
                      interval={Math.floor(stats.dailyMessages.length / 6)}
                    />
                    <YAxis
                      allowDecimals={false}
                      tick={{ fill: "rgba(255,255,255,0.25)", fontSize: 10 }}
                      tickLine={false}
                      axisLine={false}
                      domain={[0, maxDaily]}
                    />
                    <Tooltip
                      cursor={{ fill: "rgba(168,85,247,0.08)" }}
                      contentStyle={{
                        background: "rgba(18,18,30,0.95)",
                        border: "1px solid rgba(168,85,247,0.35)",
                        borderRadius: "10px",
                        color: "rgba(255,255,255,0.85)",
                        fontSize: 12,
                        boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
                      }}
                      labelFormatter={(v: string) => {
                        try {
                          return format(parseISO(v), "MMMM d, yyyy");
                        } catch {
                          return v;
                        }
                      }}
                      formatter={(v: number) => [v, "Messages"]}
                    />
                    <Bar dataKey="count" radius={[4, 4, 0, 0]} maxBarSize={32}>
                      {stats.dailyMessages.map((entry, i) => (
                        <Cell
                          key={entry.date}
                          fill={
                            entry.count === 0
                              ? "rgba(168,85,247,0.15)"
                              : `rgba(168,85,247,${0.35 + 0.65 * (entry.count / maxDaily)})`
                          }
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>

            {/* Model breakdown */}
            {stats.messagesByModel.length > 0 && (
              <div
                className="rounded-2xl px-5 pt-5 pb-4"
                style={{
                  background: "rgba(20, 20, 30, 0.5)",
                  border: "1px solid rgba(168,85,247,0.18)",
                  backdropFilter: "blur(24px)",
                  WebkitBackdropFilter: "blur(24px)",
                  boxShadow:
                    "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(124,58,237,0.12)",
                }}
              >
                <p className="text-xs font-semibold text-white/55 mb-4 uppercase tracking-widest">
                  Messages by model
                </p>
                <div className="space-y-2.5">
                  {stats.messagesByModel.map((m, i) => {
                    const pct = stats.totalMessages > 0 ? (m.count / stats.totalMessages) * 100 : 0;
                    return (
                      <div key={m.model}>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-xs text-white/70 font-medium">
                            {shortModel(m.model)}
                          </span>
                          <span className="text-xs text-white/40">
                            {m.count} msg{m.count !== 1 ? "s" : ""} · {pct.toFixed(0)}%
                          </span>
                        </div>
                        <div
                          className="w-full h-1.5 rounded-full overflow-hidden"
                          style={{ background: "rgba(255,255,255,0.06)" }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              background: PURPLE_SHADES[i % PURPLE_SHADES.length],
                              boxShadow: `0 0 8px ${PURPLE_SHADES[i % PURPLE_SHADES.length]}66`,
                              transition: "width 0.6s ease",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
