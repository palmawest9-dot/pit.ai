import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { ArrowLeft, Loader2, ShieldAlert, RefreshCw } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useToast } from "@/hooks/use-toast";
import { format } from "date-fns";

type AdminStats = {
  totalMessages: number;
  totalUsers: number;
  activeUsers7d: number;
  topUsers: Array<{ email: string; count: number }>;
};

type AdminUser = {
  id: number;
  email: string;
  status: "pending" | "active" | "rejected";
  createdAt: string;
  approvedAt: string | null;
  rejectedAt: string | null;
  lastLoginAt: string | null;
  isOwner: boolean;
};

type Action = "approve" | "reject" | "revoke";

const STATUS_STYLES: Record<AdminUser["status"], { bg: string; color: string; label: string }> = {
  pending:  { bg: "rgba(234,179,8,0.12)",  color: "#facc15", label: "Pending"  },
  active:   { bg: "rgba(34,197,94,0.12)",  color: "#4ade80", label: "Active"   },
  rejected: { bg: "rgba(239,68,68,0.12)",  color: "#f87171", label: "Rejected" },
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    return format(new Date(iso), "MMM d, yyyy h:mm a");
  } catch {
    return "—";
  }
}

export default function AdminPage() {
  const { user, status } = useAuth();
  const [, setLocation] = useLocation();
  const { toast } = useToast();
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [adminStats, setAdminStats] = useState<AdminStats | null>(null);
  const [statsError, setStatsError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [pendingId, setPendingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isOwner = status === "authenticated" && user?.isOwner === true;

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const [usersRes, statsRes] = await Promise.all([
        fetch("/api/admin/users", { credentials: "same-origin" }),
        fetch("/api/admin/stats", { credentials: "same-origin" }),
      ]);
      if (usersRes.status === 403) {
        setError("forbidden");
        return;
      }
      if (!usersRes.ok) {
        setError(`Failed to load (${usersRes.status})`);
        return;
      }
      const data = (await usersRes.json()) as AdminUser[];
      setUsers(data);
      if (statsRes.ok) {
        setAdminStats((await statsRes.json()) as AdminStats);
        setStatsError(false);
      } else {
        setStatsError(true);
      }
    } catch {
      setError("Network error");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOwner) void load();
    else setLoading(false);
  }, [isOwner]);

  const runAction = async (id: number, action: Action) => {
    setPendingId(id);
    try {
      const res = await fetch(`/api/admin/users/${id}/${action}`, {
        method: "POST",
        credentials: "same-origin",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast({
          title: data?.error ?? `Failed to ${action} user`,
          variant: "destructive",
          duration: 3500,
        });
        return;
      }
      toast({ title: `User ${action}d`, duration: 2500 });
      await load();
    } catch {
      toast({ title: "Network error", variant: "destructive", duration: 3000 });
    } finally {
      setPendingId(null);
    }
  };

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

  if (!isOwner || error === "forbidden") {
    return (
      <div
        className="flex h-dvh w-full items-center justify-center px-4 relative overflow-hidden"
        style={{ background: "hsl(240 15% 5%)" }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse 60% 45% at 50% 40%, rgba(239,68,68,0.10), transparent 70%)",
          }}
        />
        <div
          className="relative max-w-md w-full rounded-2xl p-8 text-center overflow-hidden"
          style={{
            background: "rgba(20, 20, 30, 0.55)",
            border: "1px solid rgba(239,68,68,0.25)",
            backdropFilter: "blur(28px)",
            WebkitBackdropFilter: "blur(28px)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.06), 0 30px 80px rgba(239,68,68,0.18)",
          }}
        >
          <ShieldAlert className="w-10 h-10 text-red-400 mx-auto mb-3" />
          <h1 className="text-white font-semibold text-lg mb-1">403 — Forbidden</h1>
          <p className="text-sm text-white/55 mb-5">
            This page is only available to the owner account.
          </p>
          <button
            onClick={() => setLocation("/")}
            className="text-sm text-violet-300 hover:text-violet-200 hover:underline"
            data-testid="link-back-home"
          >
            ← Back to Pit AI
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-dvh w-full overflow-auto relative"
      style={{ background: "hsl(240 15% 5%)" }}
    >
      {/* Ambient halo */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 h-[420px]"
        style={{
          background:
            "radial-gradient(ellipse 60% 100% at 50% 0%, rgba(168,85,247,0.14), transparent 70%)",
        }}
      />

      <div className="relative max-w-5xl mx-auto px-4 sm:px-6 py-8">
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
              <h1 className="text-white font-semibold text-xl tracking-tight">User Management</h1>
              <p className="text-xs text-white/45 mt-0.5">
                Approve, reject, or revoke access for Pit AI accounts.
              </p>
            </div>
          </div>
          <button
            onClick={() => void load()}
            className="flex items-center gap-2 px-3 py-2 rounded-xl text-xs text-white/70 hover:text-white transition-all hover:brightness-110"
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

        {error && error !== "forbidden" && (
          <div
            className="mb-4 text-xs text-red-300 px-3 py-2 rounded-lg"
            style={{
              background: "rgba(239,68,68,0.10)",
              border: "1px solid rgba(239,68,68,0.25)",
              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
            }}
          >
            {error}
          </div>
        )}

        {/* Admin aggregate stats */}
        {statsError && (
          <div
            className="mb-4 text-xs text-yellow-300/80 px-3 py-2 rounded-lg"
            style={{
              background: "rgba(234,179,8,0.08)",
              border: "1px solid rgba(234,179,8,0.22)",
            }}
          >
            Usage stats unavailable — could not load aggregate data.
          </div>
        )}
        {adminStats && (
          <div className="mb-6">
            <p className="text-[11px] uppercase tracking-widest font-semibold text-white/30 mb-3 px-1">
              System Overview
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-4">
              {[
                { label: "Total messages", value: adminStats.totalMessages },
                { label: "Total users", value: adminStats.totalUsers },
                { label: "Active users (7d)", value: adminStats.activeUsers7d },
              ].map(({ label, value }) => (
                <div
                  key={label}
                  className="rounded-xl px-4 py-3 flex flex-col gap-0.5"
                  style={{
                    background: "rgba(20,20,30,0.5)",
                    border: "1px solid rgba(168,85,247,0.16)",
                    backdropFilter: "blur(20px)",
                    WebkitBackdropFilter: "blur(20px)",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
                  }}
                >
                  <p className="text-[10px] uppercase tracking-widest text-white/30">{label}</p>
                  <p className="text-xl font-bold text-white tracking-tight">{value}</p>
                </div>
              ))}
            </div>
            {adminStats.topUsers.length > 0 && (
              <div
                className="rounded-xl px-4 pt-4 pb-3"
                style={{
                  background: "rgba(20,20,30,0.5)",
                  border: "1px solid rgba(168,85,247,0.16)",
                  backdropFilter: "blur(20px)",
                  WebkitBackdropFilter: "blur(20px)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
                }}
              >
                <p className="text-[10px] uppercase tracking-widest text-white/30 mb-3">
                  Top users by messages (top 10)
                </p>
                <div className="space-y-2">
                  {adminStats.topUsers.map((u, i) => {
                    const maxCount = adminStats.topUsers[0]?.count ?? 1;
                    const pct = maxCount > 0 ? (u.count / maxCount) * 100 : 0;
                    return (
                      <div key={u.email}>
                        <div className="flex items-center justify-between mb-0.5">
                          <span className="text-xs text-white/70 truncate max-w-[220px]" title={u.email}>
                            {i + 1}. {u.email}
                          </span>
                          <span className="text-xs text-white/35 ml-2 shrink-0">
                            {u.count} msg{u.count !== 1 ? "s" : ""}
                          </span>
                        </div>
                        <div
                          className="w-full h-1 rounded-full overflow-hidden"
                          style={{ background: "rgba(255,255,255,0.05)" }}
                        >
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${pct}%`,
                              background: "rgba(168,85,247,0.7)",
                              transition: "width 0.4s ease",
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Table */}
        <div
          className="rounded-2xl overflow-hidden"
          style={{
            background: "rgba(20, 20, 30, 0.5)",
            border: "1px solid rgba(168,85,247,0.18)",
            backdropFilter: "blur(24px)",
            WebkitBackdropFilter: "blur(24px)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.06), 0 20px 60px rgba(124,58,237,0.18)",
          }}
        >
          {/* Desktop table */}
          <div className="hidden md:block">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-[11px] uppercase tracking-wider text-white/40">
                  <th className="text-left font-medium px-5 py-3">Email</th>
                  <th className="text-left font-medium px-3 py-3">Status</th>
                  <th className="text-left font-medium px-3 py-3">Signed up</th>
                  <th className="text-left font-medium px-3 py-3">Last login</th>
                  <th className="text-right font-medium px-5 py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users?.length ? users.map((u) => (
                  <UserRow
                    key={u.id}
                    user={u}
                    pending={pendingId === u.id}
                    onAction={(a) => runAction(u.id, a)}
                  />
                )) : (
                  <tr>
                    <td colSpan={5} className="text-center py-10 text-white/30 text-sm">
                      No users yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* Mobile cards */}
          <div className="md:hidden divide-y" style={{ borderColor: "rgba(255,255,255,0.05)" }}>
            {users?.length ? users.map((u) => (
              <UserCard
                key={u.id}
                user={u}
                pending={pendingId === u.id}
                onAction={(a) => runAction(u.id, a)}
              />
            )) : (
              <p className="text-center py-10 text-white/30 text-sm">No users yet.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function StatusPill({ status }: { status: AdminUser["status"] }) {
  const s = STATUS_STYLES[status];
  return (
    <span
      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold uppercase tracking-wider"
      style={{
        background: s.bg,
        color: s.color,
        border: `1px solid ${s.color}40`,
      }}
      data-testid={`status-${status}`}
    >
      <span
        className="inline-flex w-1.5 h-1.5 rounded-full"
        style={{ background: s.color, boxShadow: `0 0 6px ${s.color}` }}
      />
      {s.label}
    </span>
  );
}

function ActionButtons({
  user,
  pending,
  onAction,
}: {
  user: AdminUser;
  pending: boolean;
  onAction: (a: Action) => void;
}) {
  if (user.isOwner) {
    return <span className="text-[11px] text-white/30 italic">Owner</span>;
  }

  const btn = (label: string, action: Action, color: string) => (
    <button
      onClick={() => onAction(action)}
      disabled={pending}
      data-testid={`button-${action}-${user.id}`}
      className="px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-all disabled:opacity-40 hover:brightness-125 active:scale-[0.97]"
      style={{
        background: `${color}1f`,
        color,
        border: `1px solid ${color}55`,
        boxShadow: `inset 0 1px 0 rgba(255,255,255,0.06), 0 4px 12px ${color}22`,
      }}
    >
      {label}
    </button>
  );

  return (
    <div className="flex items-center justify-end gap-1.5 flex-wrap">
      {pending && <Loader2 className="w-3.5 h-3.5 animate-spin text-white/40 mr-1" />}
      {user.status === "pending" && (
        <>
          {btn("Approve", "approve", "#4ade80")}
          {btn("Reject", "reject", "#f87171")}
        </>
      )}
      {user.status === "active" && btn("Revoke", "revoke", "#f87171")}
      {user.status === "rejected" && btn("Re-approve", "approve", "#4ade80")}
    </div>
  );
}

function UserRow({
  user,
  pending,
  onAction,
}: {
  user: AdminUser;
  pending: boolean;
  onAction: (a: Action) => void;
}) {
  return (
    <tr
      className="border-t text-white/85"
      style={{ borderColor: "rgba(255,255,255,0.05)" }}
      data-testid={`row-user-${user.id}`}
    >
      <td className="px-5 py-3">
        <div className="font-medium truncate max-w-[260px]" title={user.email}>
          {user.email}
        </div>
        <div className="text-[10px] text-white/30">#{user.id}</div>
      </td>
      <td className="px-3 py-3">
        <StatusPill status={user.status} />
      </td>
      <td className="px-3 py-3 text-xs text-white/55 whitespace-nowrap">
        {formatDate(user.createdAt)}
      </td>
      <td className="px-3 py-3 text-xs text-white/55 whitespace-nowrap">
        {formatDate(user.lastLoginAt)}
      </td>
      <td className="px-5 py-3">
        <ActionButtons user={user} pending={pending} onAction={onAction} />
      </td>
    </tr>
  );
}

function UserCard({
  user,
  pending,
  onAction,
}: {
  user: AdminUser;
  pending: boolean;
  onAction: (a: Action) => void;
}) {
  return (
    <div className="px-4 py-4 space-y-2" data-testid={`card-user-${user.id}`}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-sm text-white truncate" title={user.email}>{user.email}</div>
          <div className="text-[10px] text-white/30">#{user.id}</div>
        </div>
        <StatusPill status={user.status} />
      </div>
      <div className="grid grid-cols-2 gap-2 text-[11px] text-white/50">
        <div>
          <div className="text-white/30 mb-0.5">Signed up</div>
          <div>{formatDate(user.createdAt)}</div>
        </div>
        <div>
          <div className="text-white/30 mb-0.5">Last login</div>
          <div>{formatDate(user.lastLoginAt)}</div>
        </div>
      </div>
      <div className="pt-1">
        <ActionButtons user={user} pending={pending} onAction={onAction} />
      </div>
    </div>
  );
}
