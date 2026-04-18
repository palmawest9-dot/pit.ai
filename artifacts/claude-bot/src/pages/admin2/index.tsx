import { useQuery } from "@tanstack/react-query";
import { Cpu, Bot, ClipboardList, Activity, MessageSquare } from "lucide-react";
import { adminApi } from "@/lib/admin-api";
import { Skeleton } from "@/components/ui/skeleton";
import type { AdminMe } from "@/lib/admin-api";

function StatCard({ icon: Icon, label, value, color }: { icon: React.ElementType; label: string; value: number | string; color: string }) {
  return (
    <div className="rounded-xl p-4 flex items-start gap-3" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
      <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${color}`}>
        <Icon className="w-4 h-4" />
      </div>
      <div>
        <p className="text-[11px] text-white/40 uppercase tracking-wider">{label}</p>
        <p className="text-2xl font-bold text-white leading-tight">{value}</p>
      </div>
    </div>
  );
}

export default function AdminDashboard({ me }: { me: AdminMe }) {
  const providers = useQuery({ queryKey: ["admin2", "providers"], queryFn: adminApi.providers.list });
  const chatbots = useQuery({ queryKey: ["admin2", "chatbots"], queryFn: adminApi.chatbots.list });
  const logs = useQuery({ queryKey: ["admin2", "logs", "audit"], queryFn: () => adminApi.logs.audit({ page: 1 }) });

  const today = new Date().toISOString().slice(0, 10);
  const usageToday = useQuery({
    queryKey: ["admin2", "logs", "usage-today"],
    queryFn: () => adminApi.logs.usage({ page: 1, from: today }),
  });

  const loading = providers.isLoading || chatbots.isLoading;

  return (
    <div className="p-6 max-w-4xl mx-auto">
      <div className="mb-6">
        <h1 className="text-xl font-semibold text-white">Dashboard</h1>
        <p className="text-sm text-white/40 mt-0.5">
          Signed in as <span className="text-white/70">{me.email}</span>{" "}
          <span className="text-white/25">·</span>{" "}
          <span className="text-violet-400/80 text-xs">{me.role}</span>
        </p>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-8">
        {loading ? (
          Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)
        ) : (
          <>
            <StatCard icon={Cpu} label="Providers" value={providers.data?.length ?? 0} color="bg-violet-500/20 text-violet-400" />
            <StatCard icon={Activity} label="Active Providers" value={providers.data?.filter(p => p.isActive).length ?? 0} color="bg-green-500/20 text-green-400" />
            <StatCard icon={Bot} label="Chatbots" value={chatbots.data?.length ?? 0} color="bg-blue-500/20 text-blue-400" />
            <StatCard icon={Bot} label="Active Chatbots" value={chatbots.data?.filter(c => c.isActive).length ?? 0} color="bg-cyan-500/20 text-cyan-400" />
            <StatCard
              icon={MessageSquare}
              label="Messages Today"
              value={usageToday.isLoading ? "…" : (usageToday.data?.data.length ?? 0)}
              color="bg-pink-500/20 text-pink-400"
            />
          </>
        )}
      </div>

      <div className="rounded-xl overflow-hidden" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center gap-2">
          <ClipboardList className="w-4 h-4 text-white/40" />
          <h2 className="text-sm font-medium text-white/70">Recent Audit Events</h2>
        </div>
        {logs.isLoading ? (
          <div className="p-4 space-y-2">
            {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 rounded-lg" />)}
          </div>
        ) : logs.data?.data.length === 0 ? (
          <p className="text-center text-white/30 text-sm py-10">No audit events yet.</p>
        ) : (
          <div className="divide-y divide-white/[0.04]">
            {logs.data?.data.slice(0, 10).map((log) => (
              <div key={log.id} className="flex items-center justify-between px-4 py-2.5 hover:bg-white/[0.02]">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="text-xs font-mono text-violet-400 bg-violet-500/10 px-1.5 py-0.5 rounded shrink-0">{log.action}</span>
                  <span className="text-xs text-white/50 truncate">
                    {log.entityType ?? "—"}{log.entityId != null ? ` #${log.entityId}` : ""}
                  </span>
                </div>
                <span className="text-[11px] text-white/30 shrink-0 ml-3">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
