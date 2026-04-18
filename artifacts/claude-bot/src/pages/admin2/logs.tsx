import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { adminApi, type AuditLog, type UsageLog, type AdminMe, type Provider, type Chatbot } from "@/lib/admin-api";
import { Skeleton } from "@/components/ui/skeleton";

function Pagination({ page, hasMore, onPage }: { page: number; hasMore: boolean; onPage: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 border-t border-white/[0.06]">
      <span className="text-xs text-white/30">Page {page}</span>
      <div className="flex gap-1">
        <button disabled={page <= 1} onClick={() => onPage(page - 1)}
          className="p-1.5 rounded text-white/40 hover:text-white hover:bg-white/[0.06] disabled:opacity-30 transition-colors">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <button disabled={!hasMore} onClick={() => onPage(page + 1)}
          className="p-1.5 rounded text-white/40 hover:text-white hover:bg-white/[0.06] disabled:opacity-30 transition-colors">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function FilterBar({ filters, onChange }: { filters: Record<string, string>; onChange: (k: string, v: string) => void }) {
  const inp = (label: string, key: string, type = "text", ph = "") => (
    <div className="flex items-center gap-2">
      <label className="text-xs text-white/40 shrink-0">{label}</label>
      <input type={type} placeholder={ph} value={filters[key] ?? ""} onChange={(e) => onChange(key, e.target.value)}
        className="bg-white/[0.04] border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 w-40" />
    </div>
  );
  return (
    <div className="flex flex-wrap gap-3 px-4 py-3 border-b border-white/[0.06]">
      {inp("From", "from", "date")}
      {inp("To", "to", "date")}
      {inp("Action", "action", "text", "create")}
      {inp("Entity", "entityType", "text", "ai_provider")}
    </div>
  );
}

function AuditTable({ logs }: { logs: AuditLog[] }) {
  if (!logs.length) return <p className="text-center text-white/30 text-sm py-10">No audit events found.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-white/30">
            <th className="text-left px-4 py-3 font-medium">Action</th>
            <th className="text-left px-4 py-3 font-medium">Entity</th>
            <th className="text-left px-4 py-3 font-medium">Admin #</th>
            <th className="text-left px-4 py-3 font-medium">IP</th>
            <th className="text-left px-4 py-3 font-medium">Time</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {logs.map((log) => (
            <tr key={log.id} className="hover:bg-white/[0.02]">
              <td className="px-4 py-3">
                <span className="text-xs font-mono text-violet-300 bg-violet-500/10 px-1.5 py-0.5 rounded">{log.action}</span>
              </td>
              <td className="px-4 py-3 text-xs text-white/50">
                {log.entityType ?? "—"}{log.entityId != null ? ` #${log.entityId}` : ""}
              </td>
              <td className="px-4 py-3 text-xs text-white/40">{log.adminUserId ?? "—"}</td>
              <td className="px-4 py-3 text-xs text-white/30 font-mono">{log.ipAddress ?? "—"}</td>
              <td className="px-4 py-3 text-xs text-white/30">{new Date(log.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function UsageTable({ logs, chatbotMap, providerMap }: { logs: UsageLog[]; chatbotMap: Record<number, string>; providerMap: Record<number, string> }) {
  if (!logs.length) return <p className="text-center text-white/30 text-sm py-10">No usage events found.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-white/30">
            <th className="text-left px-4 py-3 font-medium">Status</th>
            <th className="text-left px-4 py-3 font-medium">Chatbot</th>
            <th className="text-left px-4 py-3 font-medium">Provider</th>
            <th className="text-left px-4 py-3 font-medium">Tokens</th>
            <th className="text-left px-4 py-3 font-medium">Latency</th>
            <th className="text-left px-4 py-3 font-medium">Time</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-white/[0.04]">
          {logs.map((log) => (
            <tr key={log.id} className="hover:bg-white/[0.02]">
              <td className="px-4 py-3">
                <span className={`text-[11px] font-medium px-2 py-0.5 rounded-full ${
                  log.status === "success" ? "text-green-400 bg-green-500/10" : "text-red-400 bg-red-500/10"
                }`}>{log.status}</span>
              </td>
              <td className="px-4 py-3 text-xs text-white/50">
                {log.chatbotId != null ? (chatbotMap[log.chatbotId] ?? `#${log.chatbotId}`) : "—"}
              </td>
              <td className="px-4 py-3 text-xs text-white/50">
                {log.providerId != null ? (providerMap[log.providerId] ?? `#${log.providerId}`) : "—"}
              </td>
              <td className="px-4 py-3 text-xs text-white/40">{log.promptTokens != null ? `${(log.promptTokens ?? 0) + (log.completionTokens ?? 0)}` : "—"}</td>
              <td className="px-4 py-3 text-xs text-white/40">{log.latencyMs != null ? `${log.latencyMs}ms` : "—"}</td>
              <td className="px-4 py-3 text-xs text-white/30">{new Date(log.createdAt).toLocaleString()}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function LogsPage({ me: _me }: { me: AdminMe }) {
  const [tab, setTab] = useState<"audit" | "usage">("audit");
  const [auditPage, setAuditPage] = useState(1);
  const [usagePage, setUsagePage] = useState(1);
  const [auditFilters, setAuditFilters] = useState<Record<string, string>>({});
  const [usageFilters, setUsageFilters] = useState<Record<string, string>>({});

  const { data: providers = [] } = useQuery<Provider[]>({ queryKey: ["admin2", "providers"], queryFn: adminApi.providers.list });
  const { data: chatbots = [] } = useQuery<Chatbot[]>({ queryKey: ["admin2", "chatbots"], queryFn: adminApi.chatbots.list });

  const providerMap: Record<number, string> = Object.fromEntries(providers.map(p => [p.id, p.label]));
  const chatbotMap: Record<number, string> = Object.fromEntries(chatbots.map(c => [c.id, c.name]));

  const updateAuditFilter = (k: string, v: string) => {
    setAuditFilters(f => ({ ...f, [k]: v }));
    setAuditPage(1);
  };
  const updateUsageFilter = (k: string, v: string) => {
    setUsageFilters(f => ({ ...f, [k]: v }));
    setUsagePage(1);
  };

  const auditQuery = useQuery({
    queryKey: ["admin2", "logs", "audit", auditPage, auditFilters],
    queryFn: () => adminApi.logs.audit({
      page: auditPage,
      action: auditFilters.action || undefined,
      entityType: auditFilters.entityType || undefined,
      from: auditFilters.from || undefined,
      to: auditFilters.to || undefined,
    }),
    enabled: tab === "audit",
  });

  const usageQuery = useQuery({
    queryKey: ["admin2", "logs", "usage", usagePage, usageFilters],
    queryFn: () => adminApi.logs.usage({
      page: usagePage,
      status: usageFilters.status || undefined,
      chatbotId: usageFilters.chatbotId ? Number(usageFilters.chatbotId) : undefined,
      providerId: usageFilters.providerId ? Number(usageFilters.providerId) : undefined,
      from: usageFilters.from || undefined,
      to: usageFilters.to || undefined,
    }),
    enabled: tab === "usage",
  });

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-white">Logs</h1>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 mb-4 p-1 rounded-xl w-fit" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        {(["audit", "usage"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)}
            className={`px-4 py-1.5 rounded-lg text-sm font-medium transition-all capitalize ${
              tab === t ? "bg-violet-600/30 text-violet-300 border border-violet-500/30" : "text-white/40 hover:text-white/60"
            }`}>
            {t} Logs
          </button>
        ))}
      </div>

      <div className="rounded-xl overflow-hidden" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        {tab === "audit" && (
          <>
            <FilterBar filters={auditFilters} onChange={updateAuditFilter} />
            {auditQuery.isLoading ? (
              <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}</div>
            ) : (
              <AuditTable logs={auditQuery.data?.data ?? []} />
            )}
            <Pagination page={auditPage} hasMore={(auditQuery.data?.data.length ?? 0) >= 25} onPage={setAuditPage} />
          </>
        )}
        {tab === "usage" && (
          <>
            <div className="flex flex-wrap gap-3 px-4 py-3 border-b border-white/[0.06]">
              <div className="flex items-center gap-2">
                <label className="text-xs text-white/40">From</label>
                <input type="date" value={usageFilters.from ?? ""} onChange={(e) => updateUsageFilter("from", e.target.value)}
                  className="bg-white/[0.04] border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-violet-500/50 w-36" />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-white/40">To</label>
                <input type="date" value={usageFilters.to ?? ""} onChange={(e) => updateUsageFilter("to", e.target.value)}
                  className="bg-white/[0.04] border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-violet-500/50 w-36" />
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-white/40">Status</label>
                <select value={usageFilters.status ?? ""} onChange={(e) => updateUsageFilter("status", e.target.value)}
                  className="border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-violet-500/50"
                  style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}>
                  <option value="" style={{ background: "hsl(240 15% 9%)" }}>All</option>
                  <option value="success" style={{ background: "hsl(240 15% 9%)" }}>Success</option>
                  <option value="error" style={{ background: "hsl(240 15% 9%)" }}>Error</option>
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-white/40">Chatbot</label>
                <select value={usageFilters.chatbotId ?? ""} onChange={(e) => updateUsageFilter("chatbotId", e.target.value)}
                  className="border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-violet-500/50"
                  style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}>
                  <option value="" style={{ background: "hsl(240 15% 9%)" }}>All</option>
                  {chatbots.map(c => <option key={c.id} value={String(c.id)} style={{ background: "hsl(240 15% 9%)" }}>{c.name}</option>)}
                </select>
              </div>
              <div className="flex items-center gap-2">
                <label className="text-xs text-white/40">Provider</label>
                <select value={usageFilters.providerId ?? ""} onChange={(e) => updateUsageFilter("providerId", e.target.value)}
                  className="border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white focus:outline-none focus:border-violet-500/50"
                  style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}>
                  <option value="" style={{ background: "hsl(240 15% 9%)" }}>All</option>
                  {providers.map(p => <option key={p.id} value={String(p.id)} style={{ background: "hsl(240 15% 9%)" }}>{p.label}</option>)}
                </select>
              </div>
            </div>
            {usageQuery.isLoading ? (
              <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 rounded-lg" />)}</div>
            ) : (
              <UsageTable logs={usageQuery.data?.data ?? []} chatbotMap={chatbotMap} providerMap={providerMap} />
            )}
            <Pagination page={usagePage} hasMore={(usageQuery.data?.data.length ?? 0) >= 25} onPage={setUsagePage} />
          </>
        )}
      </div>
    </div>
  );
}
