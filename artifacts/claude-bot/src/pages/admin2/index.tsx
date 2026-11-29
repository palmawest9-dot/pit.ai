import { useMemo, useState, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartTooltip,
  ResponsiveContainer, Legend,
} from "recharts";
import {
  Zap, TrendingDown, DollarSign, Activity,
  Bot, Cpu, Clock, AlertTriangle, CheckCircle, BarChart2,
  Layers,
  Terminal, Plus, ExternalLink, Sparkles, FlaskConical,
  RotateCcw, Power, Trash2, Loader2,
  KeyRound, Download, Bell, Radio, XCircle,
} from "lucide-react";
import { toast } from "sonner";
import { adminApi, type AdminMe, type Provider, type Chatbot, type UsageLog } from "@/lib/admin-api";
import { ProviderFormFields, RotateKeyDialog, type FormState } from "@/components/admin2/ProviderForm";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";
import { MaskedKey } from "@/components/admin2/MaskedKey";
import { cn } from "@/lib/utils";

/* ─── types ──────────────────────────────────────────────────────── */
interface DashboardSummary {
  totalRequests: number;
  inputTokens: number;
  outputTokens: number;
  avgTokensPerResponse: number;
  estimatedCost: number;
  successRate: number;
  errorRate: number;
  avgLatencyMs: number;
  /** Rows that actually measured a latency. 0 means "not measured", not "0ms". */
  latencySamples: number;
  rateLimitHits: number;
}

type HourlyPoint = { h: string; requests: number; input: number; output: number; cost: number };
type ModelPoint  = { name: string; value: number };

/* ─── real data derivation ───────────────────────────────────────── */
const COLORS = ["#8b5cf6", "#6366f1", "#3b82f6", "#06b6d4", "#10b981", "#f59e0b"];

function computeSummary(logs: UsageLog[]): DashboardSummary {
  const total     = logs.length;
  const success   = logs.filter(l => l.status === "ok" || l.status === "success").length;
  const failed    = logs.filter(l => l.status === "error" || l.status === "failed").length;
  const inputTok  = logs.reduce((s, l) => s + (l.promptTokens     ?? 0), 0);
  const outputTok = logs.reduce((s, l) => s + (l.completionTokens ?? 0), 0);
  // Rows logged before latency was recorded are null; counting them as 0ms
  // pulled the average to "0ms". Average the rows that measured it, and say
  // when nothing measured it at all.
  const measured  = logs.filter(l => typeof l.latencyMs === "number" && l.latencyMs > 0);
  const latency   = measured.reduce((s, l) => s + (l.latencyMs ?? 0), 0);
  const cost      = (inputTok / 1_000_000) * 3.0 + (outputTok / 1_000_000) * 15.0;
  return {
    totalRequests:        total,
    inputTokens:          inputTok,
    outputTokens:         outputTok,
    avgTokensPerResponse: total > 0 ? Math.round(outputTok / total) : 0,
    estimatedCost:        parseFloat(cost.toFixed(4)),
    successRate:          total > 0 ? Math.round((success / total) * 100) : 0,
    errorRate:            total > 0 ? Math.round((failed  / total) * 100) : 0,
    avgLatencyMs:         measured.length > 0 ? Math.round(latency / measured.length) : 0,
    latencySamples:       measured.length,
    rateLimitHits:        logs.filter(l => l.status === "rate_limited").length,
  };
}

function computeHourly(logs: UsageLog[]): HourlyPoint[] {
  const buckets: Record<number, HourlyPoint> = {};
  for (let h = 0; h < 24; h++) {
    buckets[h] = { h: `${h}h`, requests: 0, input: 0, output: 0, cost: 0 };
  }
  logs.forEach(l => {
    const h = new Date(l.createdAt).getHours();
    const b = buckets[h];
    if (!b) return;
    b.requests += 1;
    b.input    += l.promptTokens     ?? 0;
    b.output   += l.completionTokens ?? 0;
    b.cost     += ((l.promptTokens ?? 0) / 1_000_000) * 3 + ((l.completionTokens ?? 0) / 1_000_000) * 15;
  });
  return Object.values(buckets).map(b => ({ ...b, cost: parseFloat(b.cost.toFixed(5)) }));
}

function computeModelUsage(logs: UsageLog[], chatbots: Chatbot[]): ModelPoint[] {
  const chatbotModel: Record<number, string> = {};
  chatbots.forEach(c => { if (c.id != null) chatbotModel[c.id] = c.model || "unknown"; });
  const counts: Record<string, number> = {};
  logs.forEach(l => {
    // The model the row recorded answered it. Only rows logged before that
    // column existed fall back to the chatbot's configured model.
    const model =
      l.model?.trim() ||
      (l.chatbotId != null ? chatbotModel[l.chatbotId] : null) ||
      "unknown (logged before model ids were recorded)";
    counts[model] = (counts[model] ?? 0) + 1;
  });
  const total = logs.length || 1;
  return Object.entries(counts)
    .map(([name, count]) => ({ name, value: Math.round((count / total) * 100) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
}

function computeSparklines(logs: UsageLog[]): Record<string, number[]> {
  const days: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(Date.now() - i * 86400000);
    days.push(d.toISOString().slice(0, 10));
  }
  type DayBucket = { requests: number; inTok: number; outTok: number };
  const dayMap: Record<string, DayBucket> = {};
  days.forEach(d => { dayMap[d] = { requests: 0, inTok: 0, outTok: 0 }; });
  logs.forEach(l => {
    const day = new Date(l.createdAt).toISOString().slice(0, 10);
    if (dayMap[day]) {
      dayMap[day].requests += 1;
      dayMap[day].inTok    += l.promptTokens     ?? 0;
      dayMap[day].outTok   += l.completionTokens ?? 0;
    }
  });
  const out: Record<string, number[]> = { requests: [], inputTok: [], outputTok: [], cost: [], avgTok: [] };
  days.forEach(d => {
    const { requests, inTok, outTok } = dayMap[d];
    out.requests.push(requests);
    out.inputTok.push(inTok);
    out.outputTok.push(outTok);
    out.cost.push(parseFloat(((inTok / 1_000_000) * 3 + (outTok / 1_000_000) * 15).toFixed(5)));
    out.avgTok.push(requests > 0 ? Math.round(outTok / requests) : 0);
  });
  return out;
}

function computeEfficiency(logs: UsageLog[], chatbots: Chatbot[]) {
  const total = logs.length;
  if (total === 0) return null;
  const avgIn  = Math.round(logs.reduce((s, l) => s + (l.promptTokens     ?? 0), 0) / total);
  const avgOut = Math.round(logs.reduce((s, l) => s + (l.completionTokens ?? 0), 0) / total);
  const ratio  = avgIn > 0 ? parseFloat((avgOut / avgIn).toFixed(2)) : 0;

  // "Best" is the chatbot with the highest success rate; "most tokens" is the
  // one that spent the most output. Both need rows that were routed through a
  // chatbot — a plain chat is not, and six 0 bars say nothing.
  type BotStat = { name: string; requests: number; ok: number; out: number };
  const stats = new Map<number, BotStat>();
  const nameOf = (id: number) => chatbots.find(c => c.id === id)?.name ?? `chatbot #${id}`;
  logs.forEach(l => {
    if (l.chatbotId == null) return;
    const s = stats.get(l.chatbotId) ?? { name: nameOf(l.chatbotId), requests: 0, ok: 0, out: 0 };
    s.requests += 1;
    if (l.status === "ok" || l.status === "success") s.ok += 1;
    s.out += l.completionTokens ?? 0;
    stats.set(l.chatbotId, s);
  });
  const rated = [...stats.values()].map(s => ({ ...s, rate: s.ok / s.requests }));
  const bestStat  = rated.length > 0 ? [...rated].sort((a, b) => b.rate - a.rate || b.requests - a.requests)[0] : null;
  const tokenStat = rated.length > 0 ? [...rated].sort((a, b) => b.out - a.out)[0] : null;
  const systemPromptAvg = chatbots.length > 0
    ? Math.round(chatbots.reduce((s, c) => s + (c.systemPrompt?.length ?? 0) / 4, 0) / chatbots.length)
    : 0;

  return {
    avgIn, avgOut, ratio,
    best:  bestStat  ? `${bestStat.name} (${Math.round(bestStat.rate * 100)}%)` : "—",
    worst: tokenStat ? `${tokenStat.name} (${tokenStat.out.toLocaleString()} tok)` : "—",
    systemPromptTokens: systemPromptAvg,
    chatbotRequests: rated.reduce((s, b) => s + b.requests, 0),
  };
}


/* ─── hooks ──────────────────────────────────────────────────────── */
function useDashboardData(dateRange: string) {
  const today = new Date().toISOString().slice(0, 10);
  const from  = dateRange === "7d"
    ? new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
    : today;

  const providers = useQuery({ queryKey: ["admin2", "providers"],       queryFn: adminApi.providers.list });
  const chatbots  = useQuery({ queryKey: ["admin2", "chatbots"],        queryFn: adminApi.chatbots.list });
  const audit     = useQuery({ queryKey: ["admin2", "audit"],           queryFn: () => adminApi.logs.audit({ page: 1 }) });
  const usage     = useQuery({ queryKey: ["admin2", "usage", from],     queryFn: () => adminApi.logs.usage({ page: 1, pageSize: 100, from }) });

  return {
    providers:    providers.data ?? [],
    chatbots:     chatbots.data ?? [],
    auditLogs:    audit.data?.data ?? [],
    usageRaw:     (usage.data?.data ?? []) as UsageLog[],
    loading:      providers.isLoading || chatbots.isLoading || usage.isLoading,
    auditLoading: audit.isLoading,
  };
}

/* ─── micro components ───────────────────────────────────────────── */
function SparkLine({ data, color = "#8b5cf6" }: { data: number[]; color?: string }) {
  if (data.length < 2) return <div className="h-9" />;
  const pts = data.map((v, i) => ({ i, v }));
  return (
    <ResponsiveContainer width="100%" height={36}>
      <LineChart data={pts} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
        <Line type="monotone" dataKey="v" stroke={color} strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

interface KpiCardProps {
  label: string; value: string | number; icon: React.ElementType; iconColor: string;
  sparkData?: number[]; sparkColor?: string; tooltip?: string; loading?: boolean;
  badge?: React.ReactNode;
}
function KpiCard({ label, value, icon: Icon, iconColor, sparkData, sparkColor, tooltip, loading, badge }: KpiCardProps) {
  const card = (
    <div className="rounded-xl p-4 flex flex-col gap-3 bg-white/[0.025] border border-white/[0.07] hover:border-white/[0.12] hover:bg-white/[0.035] transition-colors">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 mb-2">
            <p className="text-[11px] text-white/40 uppercase tracking-wider leading-none">{label}</p>
            {badge}
          </div>
          {loading ? <Skeleton className="h-7 w-24 rounded" /> : <p className="text-2xl font-bold text-white leading-tight tabular-nums">{value}</p>}
        </div>
        <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", iconColor)}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
      {sparkData && !loading && <SparkLine data={sparkData} color={sparkColor ?? "#8b5cf6"} />}
    </div>
  );
  if (tooltip) return (
    <Tooltip>
      <TooltipTrigger asChild>{card}</TooltipTrigger>
      <TooltipContent side="bottom" className="max-w-xs text-xs leading-relaxed">{tooltip}</TooltipContent>
    </Tooltip>
  );
  return card;
}

function OpsCard({ label, value, status, icon: Icon, loading }: { label: string; value: string; status: "healthy"|"warning"|"critical"|"neutral"; icon: React.ElementType; loading?: boolean }) {
  const clr = { healthy: "text-emerald-400 bg-emerald-500/10", warning: "text-amber-400 bg-amber-500/10", critical: "text-red-400 bg-red-500/10", neutral: "text-white/60 bg-white/[0.06]" }[status];
  const dot = { healthy: "bg-emerald-400", warning: "bg-amber-400", critical: "bg-red-400", neutral: "bg-white/30" }[status];
  return (
    <div className="rounded-xl p-4 bg-white/[0.025] border border-white/[0.07] hover:border-white/[0.12] hover:bg-white/[0.035] transition-colors flex items-center gap-3">
      <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center shrink-0", clr)}><Icon className="w-4 h-4" /></div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-white/40 uppercase tracking-wider leading-none mb-1">{label}</p>
        {loading ? <Skeleton className="h-5 w-16 rounded" /> : <p className="text-base font-semibold text-white leading-tight tabular-nums">{value}</p>}
      </div>
      <div className={cn("w-2 h-2 rounded-full shrink-0", dot)} />
    </div>
  );
}

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return <div className={cn("rounded-xl bg-white/[0.025] border border-white/[0.07]", className)}>{children}</div>;
}

function PanelHeader({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
      <span className="text-sm font-medium text-white/70">{children}</span>
      {action}
    </div>
  );
}

const CHART_STYLE = {
  contentStyle: { background: "rgba(15,15,22,0.95)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 },
  labelStyle:   { color: "rgba(255,255,255,0.5)" },
  itemStyle:    { color: "rgba(255,255,255,0.8)" },
};

function EmptyState({ icon: Icon, title, sub, cta, onCta }: { icon: React.ElementType; title: string; sub: string; cta?: string; onCta?: () => void }) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="w-12 h-12 rounded-2xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center mb-4">
        <Icon className="w-6 h-6 text-violet-400" />
      </div>
      <p className="text-sm font-medium text-white/70 mb-1">{title}</p>
      <p className="text-xs text-white/35 mb-4 max-w-xs">{sub}</p>
      {cta && (
        <button onClick={onCta} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-violet-600/20 text-violet-300 border border-violet-500/30 hover:bg-violet-600/30 transition-colors">
          <Plus className="w-3 h-3" />{cta}
        </button>
      )}
    </div>
  );
}

function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    ok:           "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    success:      "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    error:        "bg-red-500/15     text-red-400     border-red-500/30",
    failed:       "bg-red-500/15     text-red-400     border-red-500/30",
    rate_limited: "bg-amber-500/15   text-amber-400   border-amber-500/30",
    pending:      "bg-blue-500/15    text-blue-400    border-blue-500/30",
  };
  return <span className={cn("inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border", map[status] ?? "bg-white/10 text-white/50 border-white/10")}>{status}</span>;
}

function FilterSelect({ value, onChange, label, options }: { value: string; onChange: (v: string) => void; label: string; options: { value: string; label: string }[] }) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-7 text-xs bg-white/[0.04] border-white/[0.08] text-white/70 w-[130px] gap-1">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent className="bg-[#0f0f16] border-white/[0.08] text-white text-xs">
        {options.map(o => <SelectItem key={o.value} value={o.value} className="text-xs focus:bg-white/[0.06]">{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

function ChatbotBar({ name, value, max }: { name: string; value: number; max: number }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-white/50 w-28 shrink-0 truncate">{name}</span>
      <div className="flex-1 h-2 bg-white/[0.06] rounded-full overflow-hidden">
        <div className="h-full bg-violet-500/70 rounded-full transition-all" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-white/40 tabular-nums w-8 text-right">{value}</span>
    </div>
  );
}

/* ─── empty chart placeholder ────────────────────────────────────── */
function ChartEmpty({ label }: { label: string }) {
  return (
    <div className="h-full flex flex-col items-center justify-center gap-2">
      <BarChart2 className="w-8 h-8 text-white/10" />
      <p className="text-xs text-white/25">{label}</p>
    </div>
  );
}

/* ─── main page ──────────────────────────────────────────────────── */
export default function AdminDashboard({ me }: { me: AdminMe }) {
  const [dateRange,      setDateRange]      = useState("today");
  const [filterProvider, setFilterProvider] = useState("all");
  const [filterChatbot,  setFilterChatbot]  = useState("all");
  const [searchReq,      setSearchReq]      = useState("");
  const [reqPage,        setReqPage]        = useState(1);
  const PAGE_SIZE = 8;

  /* provider management state */
  const qc = useQueryClient();
  const [editing,    setEditing]    = useState<Provider | "new" | null>(null);
  const [rotating,   setRotating]   = useState<Provider | null>(null);
  const [deleting,   setDeleting]   = useState<Provider | null>(null);
  const [saving,     setSaving]     = useState(false);
  const [delPending, setDelPending] = useState(false);
  const [toggling,   setToggling]   = useState<number | null>(null);

  type TestStatus = { loading: boolean; ok?: boolean; latencyMs?: number; httpStatus?: number; error?: string };
  const [testStatus,      setTestStatus]      = useState<Record<number, TestStatus>>({});
  const [checkingAll,     setCheckingAll]     = useState(false);
  const [lastChecked,     setLastChecked]     = useState<Record<number, number>>({});
  const [lastCheckAllAt,  setLastCheckAllAt]  = useState<number | null>(null);
  const [now,             setNow]             = useState(() => Date.now());
  const AUTO_REFRESH_MS = 60_000;

  const { providers, chatbots, auditLogs, usageRaw, loading, auditLoading } = useDashboardData(dateRange);

  const { data: budgetStatus } = useQuery({
    queryKey: ["admin2", "budget-status"],
    queryFn: adminApi.budget.status,
    staleTime: 60_000,
  });
  const budgetPct = budgetStatus?.budget && budgetStatus.budget > 0
    ? budgetStatus.currentCost / budgetStatus.budget
    : null;

  /* derived real data */
  const summary      = useMemo(() => computeSummary(usageRaw),               [usageRaw]);
  const hourlyData   = useMemo(() => computeHourly(usageRaw),                [usageRaw]);
  const modelUsage   = useMemo(() => computeModelUsage(usageRaw, chatbots),  [usageRaw, chatbots]);
  const sparklines   = useMemo(() => computeSparklines(usageRaw),            [usageRaw]);
  const efficiency   = useMemo(() => computeEfficiency(usageRaw, chatbots),  [usageRaw, chatbots]);
  const hasRealData  = usageRaw.length > 0;

  const filteredUsage = useMemo(() => {
    let r = usageRaw;
    if (filterProvider !== "all") r = r.filter(l => l.providerId === Number(filterProvider));
    if (filterChatbot  !== "all") r = r.filter(l => l.chatbotId  === Number(filterChatbot));
    if (searchReq) { const q = searchReq.toLowerCase(); r = r.filter(l => l.status.toLowerCase().includes(q)); }
    return r;
  }, [usageRaw, filterProvider, filterChatbot, searchReq]);

  const pagedReqs  = filteredUsage.slice((reqPage - 1) * PAGE_SIZE, reqPage * PAGE_SIZE);
  const totalPages = Math.max(1, Math.ceil(filteredUsage.length / PAGE_SIZE));

  const exportCsv = () => {
    const headers = ["Timestamp","Chatbot","Provider","Input Tokens","Output Tokens","Latency (ms)","Est. Cost","Status"];
    const rows = filteredUsage.map(log => {
      const cb   = chatbots.find(c => c.id === log.chatbotId);
      const prv  = providers.find(p => p.id === log.providerId);
      const cost = ((log.promptTokens ?? 0) / 1_000_000 * 3) + ((log.completionTokens ?? 0) / 1_000_000 * 15);
      return [
        new Date(log.createdAt).toISOString(),
        cb?.name  ?? (log.chatbotId  != null ? `#${log.chatbotId}`  : ""),
        prv?.label ?? (log.providerId != null ? `#${log.providerId}` : ""),
        log.promptTokens     ?? "",
        log.completionTokens ?? "",
        log.latencyMs        ?? "",
        cost > 0 ? cost.toFixed(7) : "0",
        log.status,
      ].map(v => `"${String(v).replace(/"/g, '""')}"`).join(",");
    });
    const csv  = [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement("a");
    a.href     = url;
    a.download = `usage-logs-${dateRange}-${new Date().toISOString().slice(0,10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeProviders = providers.filter(p => p.isActive).length;
  // "Active" is an admin toggle; a row with no key cannot answer anything. Say
  // configured, so 4/4 with two keyless rows stops reading as healthy.
  const configuredProviders = providers.filter(p => p.isActive && p.apiKeyMasked).length;
  const activeChatbots  = chatbots.filter(c => c.isActive).length;

  const chatbotUsageMap = useMemo(() => {
    const m: Record<number, number> = {};
    usageRaw.forEach(l => { if (l.chatbotId != null) m[l.chatbotId] = (m[l.chatbotId] ?? 0) + 1; });
    return m;
  }, [usageRaw]);

  const chatbotRanking = useMemo(() => {
    const list = chatbots.map(c => ({ name: c.name, value: chatbotUsageMap[c.id] ?? 0 }));
    list.sort((a, b) => b.value - a.value);
    return list.slice(0, 6);
  }, [chatbots, chatbotUsageMap]);

  const timeLabel = dateRange === "7d" ? "7 days" : "today";

  /* provider handlers */
  const handleSave = async (form: FormState) => {
    setSaving(true);
    try {
      if (editing === "new") {
        await adminApi.providers.create(form);
        toast.success("Provider created");
      } else if (editing) {
        await adminApi.providers.update(editing.id, form);
        toast.success("Provider updated");
      }
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      setEditing(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed to save"); }
    finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setDelPending(true);
    try {
      await adminApi.providers.delete(deleting.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      toast.success("Provider deleted");
      setDeleting(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setDelPending(false); }
  };

  const handleToggle = async (p: Provider) => {
    setToggling(p.id);
    try {
      await adminApi.providers.toggle(p.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      toast.success(p.isActive ? "Provider disabled" : "Provider enabled");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setToggling(null); }
  };

  const handleTest = async (p: Provider) => {
    setTestStatus(s => ({ ...s, [p.id]: { loading: true } }));
    const t0 = Date.now();
    try {
      const res = await adminApi.providers.test(p.id);
      const latencyMs = Date.now() - t0;
      setTestStatus(s => ({ ...s, [p.id]: { loading: false, ok: res.ok, latencyMs, httpStatus: res.status, error: res.error } }));
    } catch (e) {
      setTestStatus(s => ({ ...s, [p.id]: { loading: false, ok: false, error: e instanceof Error ? e.message : "Failed" } }));
    } finally {
      setLastChecked(lc => ({ ...lc, [p.id]: Date.now() }));
    }
  };

  const handleCheckAll = async () => {
    if (providers.length === 0) return;
    setCheckingAll(true);
    setLastCheckAllAt(Date.now());
    await Promise.all(providers.map(p => handleTest(p)));
    setCheckingAll(false);
  };

  /* ref so the auto-refresh interval always calls the latest handleCheckAll */
  const handleCheckAllRef = useRef(handleCheckAll);
  useEffect(() => { handleCheckAllRef.current = handleCheckAll; });

  /* tick every second → updates "X s ago" display */
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  /* track in-flight state via ref so interval callback sees the latest value */
  const checkingAllRef = useRef(false);
  useEffect(() => { checkingAllRef.current = checkingAll; }, [checkingAll]);

  /* auto-refresh interval — only fires when page is visible and no cycle is running */
  useEffect(() => {
    if (providers.length === 0) return;
    const id = setInterval(() => {
      if (document.visibilityState === "visible" && !checkingAllRef.current) {
        handleCheckAllRef.current();
      }
    }, AUTO_REFRESH_MS);
    return () => clearInterval(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providers.length]);

  const providerOptions = [{ value: "all", label: "All Providers" }, ...providers.map(p => ({ value: String(p.id), label: p.label || p.providerName }))];
  const chatbotOptions  = [{ value: "all", label: "All Chatbots"  }, ...chatbots.map(c => ({ value: String(c.id), label: c.name }))];
  const dateOptions     = [{ value: "today", label: "Today" }, { value: "7d", label: "Last 7 days" }];

  return (
    <TooltipProvider>
      <div className="p-5 space-y-6 max-w-[1400px] mx-auto pb-10">

        {/* ── page header ──────────────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-white/30 mb-1">
              <span>Admin</span><span>/</span><span className="text-violet-400">Dashboard</span>
            </div>
            <h1 className="text-lg font-semibold text-white leading-tight">Overview</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect value={dateRange}      onChange={v => { setDateRange(v); setReqPage(1); }}      label="Date range" options={dateOptions} />
            <FilterSelect value={filterProvider} onChange={v => { setFilterProvider(v); setReqPage(1); }} label="Provider"   options={providerOptions} />
            <FilterSelect value={filterChatbot}  onChange={v => { setFilterChatbot(v); setReqPage(1); }}  label="Chatbot"    options={chatbotOptions} />
          </div>
        </div>

        {/* ── no-data notice ───────────────────────────────────────── */}
        {!loading && !hasRealData && (
          <div className="rounded-xl px-4 py-3 bg-violet-500/[0.07] border border-violet-500/20 flex items-center gap-2.5">
            <FlaskConical className="w-4 h-4 text-violet-400 shrink-0" />
            <p className="text-xs text-violet-300/80">
              No usage data yet — all metrics show zero until you make your first request.{" "}
              <a href="/admin2/test-console" className="underline underline-offset-2 hover:text-violet-200">Run a test request →</a>
            </p>
          </div>
        )}

        {/* ── KPI row 1 ────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <KpiCard loading={loading} icon={Zap}        iconColor="bg-violet-500/20 text-violet-400"   label="Total Requests"        value={summary.totalRequests.toLocaleString()}                       sparkData={sparklines.requests}  sparkColor="#8b5cf6" tooltip="Total API calls processed in the selected period." />
          <KpiCard loading={loading} icon={Layers}     iconColor="bg-blue-500/20   text-blue-400"     label="Input Tokens"          value={summary.inputTokens >= 1000 ? (summary.inputTokens/1000).toFixed(1)+"k" : String(summary.inputTokens)}   sparkData={sparklines.inputTok}  sparkColor="#3b82f6" tooltip="Sum of prompt tokens sent to the LLM provider." />
          <KpiCard loading={loading} icon={BarChart2}  iconColor="bg-cyan-500/20   text-cyan-400"     label="Output Tokens"         value={summary.outputTokens >= 1000 ? (summary.outputTokens/1000).toFixed(1)+"k" : String(summary.outputTokens)}  sparkData={sparklines.outputTok} sparkColor="#06b6d4" tooltip="Sum of completion tokens returned by the LLM provider." />
          <KpiCard loading={loading} icon={Activity}   iconColor="bg-indigo-500/20 text-indigo-400"   label="Avg Tokens / Response"  value={summary.avgTokensPerResponse.toLocaleString()}               sparkData={sparklines.avgTok}    sparkColor="#6366f1" tooltip="avgTokensPerResponse = total_output_tokens ÷ total_requests" />
          <KpiCard loading={loading} icon={DollarSign} iconColor={budgetPct != null && budgetPct >= 1 ? "bg-red-500/20 text-red-400" : budgetPct != null && budgetPct >= 0.75 ? "bg-amber-500/20 text-amber-400" : "bg-emerald-500/20 text-emerald-400"} label="Est. Cost" value={"$" + summary.estimatedCost.toFixed(summary.estimatedCost < 0.01 ? 5 : 2)} sparkData={sparklines.cost} sparkColor={budgetPct != null && budgetPct >= 1 ? "#ef4444" : budgetPct != null && budgetPct >= 0.75 ? "#f59e0b" : "#10b981"} tooltip={`estimatedCost = Σ(input_tokens × $3/M + output_tokens × $15/M)${budgetStatus?.budget ? `\n\nMonthly budget: $${budgetStatus.budget.toFixed(2)} · ${((budgetPct ?? 0) * 100).toFixed(1)}% used` : ""}`} badge={budgetPct != null && budgetPct >= 0.75 ? (
            <span className={cn("inline-flex items-center gap-0.5 px-1 py-0.5 rounded text-[10px] font-semibold leading-none", budgetPct >= 1 ? "bg-red-500/20 text-red-400" : "bg-amber-500/20 text-amber-400")}>
              <Bell className="w-2 h-2" />{budgetPct >= 1 ? "Over" : "≥75%"}
            </span>
          ) : undefined} />
          <KpiCard loading={loading} icon={TrendingDown} iconColor="bg-pink-500/20 text-pink-400"     label="Success Rate"           value={summary.successRate + "%"}                                   sparkData={sparklines.requests}  sparkColor="#f43f5e" tooltip="Percentage of requests that completed successfully." />
        </div>

        {/* ── KPI row 2 ────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <OpsCard loading={loading} icon={Cpu}           label="Configured Providers" value={`${configuredProviders} / ${providers.length}`} status={configuredProviders > 0 ? "healthy" : providers.length > 0 ? "critical" : "neutral"} />
          <OpsCard loading={loading} icon={Bot}           label="Active Chatbots"  value={`${activeChatbots} / ${chatbots.length}`}   status={activeChatbots  > 0 ? "healthy" : chatbots.length  > 0 ? "warning"  : "neutral"} />
          <OpsCard loading={loading} icon={Clock}         label="Avg Latency"      value={summary.latencySamples > 0 ? `${summary.avgLatencyMs}ms` : "—"} status={summary.latencySamples === 0 ? "neutral" : summary.avgLatencyMs < 1500 ? "healthy" : summary.avgLatencyMs < 3000 ? "warning" : "critical"} />
          <OpsCard loading={loading} icon={AlertTriangle} label="Error Rate"       value={summary.errorRate + "%"} status={!hasRealData ? "neutral" : summary.errorRate < 5 ? "healthy" : summary.errorRate < 15 ? "warning" : "critical"} />
          <OpsCard loading={loading} icon={Zap}           label="Rate Limit Hits"  value={String(summary.rateLimitHits)} status={!hasRealData ? "neutral" : summary.rateLimitHits === 0 ? "healthy" : summary.rateLimitHits < 5 ? "warning" : "critical"} />
          <OpsCard loading={loading} icon={CheckCircle}   label="Requests OK"      value={summary.successRate + "%"} status={!hasRealData ? "neutral" : summary.successRate >= 95 ? "healthy" : summary.successRate >= 80 ? "warning" : "critical"} />
        </div>

        {/* ── prompt efficiency panel ───────────────────────────────── */}
        {(efficiency || !hasRealData) && (
          <Panel>
            <PanelHeader><span className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-violet-400" />Prompt Efficiency</span></PanelHeader>
            <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
                {[
                  { label: "System Prompt Tokens",   value: efficiency ? efficiency.systemPromptTokens.toLocaleString() : "0",   color: "text-violet-400" },
                  { label: "Avg User Input Tokens",  value: efficiency ? efficiency.avgIn.toLocaleString()               : "0",   color: "text-blue-400"   },
                  { label: "Avg Assistant Output",   value: efficiency ? efficiency.avgOut.toLocaleString()              : "0",   color: "text-cyan-400"   },
                  { label: "Compression Ratio",      value: efficiency ? efficiency.ratio.toFixed(2) + "x"               : "0.00x", color: "text-emerald-400"},
                  { label: "Best Chatbot",           value: efficiency ? efficiency.best                                 : "—",   color: "text-amber-400"  },
                  { label: "Highest Token Usage",    value: efficiency ? efficiency.worst                                : "—",   color: "text-red-400"    },
                ].map(({ label, value, color }) => (
                  <div key={label} className="rounded-lg p-3 bg-white/[0.02] border border-white/[0.05]">
                    <p className="text-[10px] text-white/35 uppercase tracking-wider mb-1">{label}</p>
                    <p className={cn("text-sm font-semibold truncate", color)}>{value}</p>
                  </div>
                ))}
              </div>
              <div className="rounded-lg p-4 bg-violet-500/[0.06] border border-violet-500/20 flex flex-col justify-between gap-3">
                <div className="flex items-center gap-2 mb-1">
                  <TrendingDown className="w-4 h-4 text-violet-400 shrink-0" />
                  <span className="text-xs font-medium text-violet-300">Insight</span>
                </div>
                {efficiency ? (
                  <>
                    <p className="text-sm text-white/70 leading-relaxed flex-1">
                      Avg output is <strong className="text-white">{efficiency.avgOut}</strong> tokens per response
                      (ratio {efficiency.ratio}x input).{" "}
                      {efficiency.best !== "—" && <>Best-performing chatbot: <strong className="text-emerald-400">{efficiency.best}</strong>.</>}
                    </p>
                    <div className="flex items-center justify-between text-xs text-white/30 border-t border-violet-500/20 pt-2">
                      {efficiency.chatbotRequests > 0 ? (
                        <>
                          <span>Most tokens: <span className="text-red-400">{efficiency.worst}</span></span>
                          <span>Most reliable: <span className="text-emerald-400">{efficiency.best}</span></span>
                        </>
                      ) : (
                        <span>No request was routed through a chatbot yet — chat usage is counted above but not per chatbot.</span>
                      )}
                    </div>
                  </>
                ) : (
                  <p className="text-sm text-white/40 leading-relaxed">Run requests to see prompt efficiency analysis.</p>
                )}
              </div>
            </div>
          </Panel>
        )}

        {/* ── charts ───────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Panel>
            <PanelHeader>Requests over Time ({timeLabel})</PanelHeader>
            <div className="p-4 h-52">
              {!hasRealData ? <ChartEmpty label="No request data yet" /> : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={hourlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <defs>
                      <linearGradient id="gReq" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor="#8b5cf6" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                    <XAxis dataKey="h" tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <RechartTooltip {...CHART_STYLE} />
                    <Area type="monotone" dataKey="requests" stroke="#8b5cf6" strokeWidth={2} fill="url(#gReq)" />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader>Input vs Output Tokens ({timeLabel})</PanelHeader>
            <div className="p-4 h-52">
              {!hasRealData ? <ChartEmpty label="No token data yet" /> : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={hourlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                    <XAxis dataKey="h" tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                    <RechartTooltip {...CHART_STYLE} />
                    <Legend wrapperStyle={{ fontSize: 11, color: "rgba(255,255,255,0.4)" }} />
                    <Bar dataKey="input"  name="Input"  stackId="a" fill="#3b82f6" radius={[0, 0, 2, 2]} />
                    <Bar dataKey="output" name="Output" stackId="a" fill="#8b5cf6" radius={[2, 2, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader>Model Usage Breakdown</PanelHeader>
            <div className="p-4 h-52 flex items-center gap-4">
              {!hasRealData || modelUsage.length === 0 ? <ChartEmpty label="No model data yet" /> : (
                <>
                  <ResponsiveContainer width="55%" height="100%">
                    <PieChart>
                      <Pie data={modelUsage} dataKey="value" cx="50%" cy="50%" innerRadius={52} outerRadius={76} paddingAngle={3}>
                        {modelUsage.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                      </Pie>
                      <RechartTooltip {...CHART_STYLE} />
                    </PieChart>
                  </ResponsiveContainer>
                  <div className="flex-1 space-y-2">
                    {modelUsage.map((m, i) => (
                      <div key={m.name} className="flex items-center gap-2">
                        <div className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: COLORS[i % COLORS.length] }} />
                        <span className="text-xs text-white/60 truncate flex-1">{m.name}</span>
                        <span className="text-xs font-medium text-white/80">{m.value}%</span>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          </Panel>

          <Panel>
            <PanelHeader>Chatbot Usage Ranking</PanelHeader>
            <div className="p-4">
              {chatbots.length === 0 && !loading ? (
                <EmptyState icon={Bot} title="No chatbots yet" sub="Create your first chatbot to start tracking usage." cta="Create Chatbot" onCta={() => { window.location.href = "/admin2/chatbots/new"; }} />
              ) : loading ? (
                <div className="space-y-3 py-2">
                  {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-5 rounded" />)}
                </div>
              ) : chatbotRanking.every(r => r.value === 0) ? (
                <p className="text-xs text-white/40 leading-relaxed py-2">
                  No request was routed through a chatbot in {timeLabel}. Chat messages count in the totals above;
                  this ranking fills in as soon as a chatbot answers.
                </p>
              ) : (
                <div className="space-y-3 py-2">
                  {chatbotRanking.map(item => (
                    <ChatbotBar key={item.name} name={item.name} value={item.value} max={Math.max(chatbotRanking[0]?.value ?? 0, 1)} />
                  ))}
                </div>
              )}
            </div>
          </Panel>
        </div>

        {/* ── cost trend ───────────────────────────────────────────── */}
        <Panel>
          <PanelHeader>Estimated Cost Trend ({timeLabel})</PanelHeader>
          <div className="p-4 h-44">
            {!hasRealData ? <ChartEmpty label="No cost data yet" /> : (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={hourlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                  <XAxis dataKey="h" tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <RechartTooltip {...CHART_STYLE} formatter={(v: number) => ["$" + v.toFixed(5), "Cost"]} />
                  <Line type="monotone" dataKey="cost" stroke="#10b981" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            )}
          </div>
        </Panel>

        {/* ── recent requests table ─────────────────────────────────── */}
        <Panel>
          <PanelHeader action={
            <div className="flex items-center gap-2">
              <input value={searchReq} onChange={e => { setSearchReq(e.target.value); setReqPage(1); }} placeholder="Search status…"
                className="h-6 px-2 rounded text-xs bg-white/[0.05] border border-white/[0.08] text-white/70 placeholder:text-white/25 outline-none focus:border-violet-500/50 w-36" />
              <button
                onClick={exportCsv}
                disabled={filteredUsage.length === 0}
                title="Export CSV"
                className="flex items-center gap-1.5 h-6 px-2 rounded text-xs font-medium bg-white/[0.05] border border-white/[0.08] text-white/50 hover:text-white/80 hover:bg-white/[0.08] hover:border-violet-500/40 transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
              >
                <Download className="w-3 h-3" />
                Export CSV
              </button>
            </div>
          }>
            Recent Requests
          </PanelHeader>
          {loading ? (
            <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 rounded" />)}</div>
          ) : pagedReqs.length === 0 ? (
            <EmptyState icon={Terminal} title="No requests found" sub="Run a test request to generate analytics." cta="Open Test Console" onCta={() => { window.location.href = "/admin2/test-console"; }} />
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.05] text-white/30 uppercase tracking-wider text-[10px]">
                      {["Timestamp","Chatbot","Provider","Input Tok","Output Tok","Latency","Est. Cost","Status"].map(h => (
                        <th key={h} className="px-4 py-2.5 text-left font-medium whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {pagedReqs.map(log => {
                      const cb  = chatbots.find(c => c.id === log.chatbotId);
                      const prv = providers.find(p => p.id === log.providerId);
                      const cost = ((log.promptTokens ?? 0) / 1_000_000 * 3) + ((log.completionTokens ?? 0) / 1_000_000 * 15);
                      return (
                        <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-2.5 text-white/40 tabular-nums whitespace-nowrap">{new Date(log.createdAt).toLocaleTimeString()}</td>
                          <td className="px-4 py-2.5 text-white/70 truncate max-w-[120px]">{cb?.name  ?? `#${log.chatbotId  ?? "–"}`}</td>
                          <td className="px-4 py-2.5 text-white/60 truncate max-w-[100px]">{prv?.label ?? `#${log.providerId ?? "–"}`}</td>
                          <td className="px-4 py-2.5 text-white/60 tabular-nums">{log.promptTokens ?? "–"}</td>
                          <td className="px-4 py-2.5 text-white/60 tabular-nums">{log.completionTokens ?? "–"}</td>
                          <td className="px-4 py-2.5 text-white/60 tabular-nums">{log.latencyMs != null ? `${log.latencyMs}ms` : "–"}</td>
                          <td className="px-4 py-2.5 text-emerald-400/80 tabular-nums">{cost > 0 ? `$${cost.toFixed(5)}` : "–"}</td>
                          <td className="px-4 py-2.5"><StatusPill status={log.status} /></td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center justify-between px-4 py-2.5 border-t border-white/[0.05]">
                  <span className="text-xs text-white/30">{filteredUsage.length} requests</span>
                  <div className="flex items-center gap-1">
                    {Array.from({ length: totalPages }, (_, i) => i + 1).map(p => (
                      <button key={p} onClick={() => setReqPage(p)} className={cn("w-6 h-6 rounded text-xs font-medium transition-colors", p === reqPage ? "bg-violet-600/30 text-violet-300 border border-violet-500/30" : "text-white/30 hover:text-white/60")}>{p}</button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </Panel>

        {/* ── audit events table ───────────────────────────────────── */}
        <Panel>
          <PanelHeader>
            Recent Audit Events
            <a href="/admin2/logs" className="text-[11px] text-violet-400/70 hover:text-violet-400 flex items-center gap-1">View all <ExternalLink className="w-3 h-3" /></a>
          </PanelHeader>
          {auditLoading ? (
            <div className="p-4 space-y-2">{Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 rounded" />)}</div>
          ) : auditLogs.length === 0 ? (
            <EmptyState icon={Activity} title="No audit events yet" sub="Admin actions like provider creation and chatbot updates will appear here." />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-white/[0.05] text-white/30 uppercase tracking-wider text-[10px]">
                    {["Time","Action","Entity","Admin","IP"].map(h => <th key={h} className="px-4 py-2.5 text-left font-medium whitespace-nowrap">{h}</th>)}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {auditLogs.slice(0, 10).map(log => (
                    <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-2.5 text-white/35 tabular-nums whitespace-nowrap">{new Date(log.createdAt).toLocaleString()}</td>
                      <td className="px-4 py-2.5"><span className="font-mono text-violet-400 bg-violet-500/10 px-1.5 py-0.5 rounded text-[10px]">{log.action}</span></td>
                      <td className="px-4 py-2.5 text-white/50 truncate max-w-[140px]">{log.entityType ?? "—"}{log.entityId != null ? ` #${log.entityId}` : ""}</td>
                      <td className="px-4 py-2.5 text-white/40">{log.adminUserId ?? "—"}</td>
                      <td className="px-4 py-2.5 text-white/30 font-mono">{log.ipAddress ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* ── API keys / providers panel ────────────────────────────── */}
        <Panel>
          <PanelHeader action={
            <div className="flex items-center gap-2">
              {providers.length > 0 && (() => {
                const nextCheckIn = lastCheckAllAt != null
                  ? Math.max(0, Math.round((AUTO_REFRESH_MS - (now - lastCheckAllAt)) / 1000))
                  : null;
                return (
                  <div className="flex items-center gap-1.5">
                    {nextCheckIn != null && !checkingAll && (
                      <span className="text-[10px] text-white/25 tabular-nums">
                        next in {nextCheckIn}s
                      </span>
                    )}
                    <button
                      onClick={handleCheckAll}
                      disabled={checkingAll}
                      className="flex items-center gap-1.5 h-7 px-2.5 rounded text-xs font-medium bg-white/[0.05] border border-white/[0.08] text-white/50 hover:text-violet-300 hover:bg-violet-500/10 hover:border-violet-500/30 transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {checkingAll ? <Loader2 className="w-3 h-3 animate-spin" /> : <Radio className="w-3 h-3" />}
                      Check all
                    </button>
                  </div>
                );
              })()}
              <Button size="sm" className="h-7 text-xs" onClick={() => setEditing("new")}>
                <Plus className="w-3.5 h-3.5 mr-1" />Add Provider
              </Button>
            </div>
          }>
            <span className="flex items-center gap-2"><KeyRound className="w-4 h-4 text-violet-400" />API Keys &amp; Providers</span>
          </PanelHeader>

          {loading ? (
            <div className="p-4 space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
          ) : providers.length === 0 ? (
            <EmptyState icon={KeyRound} title="No providers yet" sub="Add your first AI provider to start using chatbots." cta="Add Provider" onCta={() => setEditing("new")} />
          ) : (
            <div className="divide-y divide-white/[0.04]">
              {providers.map(p => {
                const ts = testStatus[p.id];
                return (
                <div key={p.id} className="flex items-center gap-4 px-4 py-3 hover:bg-white/[0.02] transition-colors">
                  {/* status dot: on means able to answer, so a keyless row is amber */}
                  <div
                    className={cn(
                      "w-2 h-2 rounded-full shrink-0 mt-0.5",
                      !p.isActive ? "bg-white/20" : p.apiKeyMasked ? "bg-emerald-400" : "bg-amber-400"
                    )}
                    title={!p.isActive ? "disabled" : p.apiKeyMasked ? "configured" : "no key"}
                  />

                  {/* info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-medium text-white/90">{p.label}</span>
                      <span className="text-[10px] text-white/30 font-mono">{p.providerName}</span>
                      {p.defaultModel && <span className="text-[10px] text-violet-400/70 bg-violet-500/10 px-1.5 py-0.5 rounded">{p.defaultModel}</span>}
                      {!p.isActive && <span className="text-[10px] text-white/30 bg-white/[0.05] px-1.5 py-0.5 rounded">disabled</span>}
                      {p.isActive && !p.apiKeyMasked && (
                        <span className="text-[10px] text-amber-300/80 bg-amber-500/10 px-1.5 py-0.5 rounded">enabled · no key</span>
                      )}
                      {/* inline test status badge */}
                      {ts && (
                        ts.loading ? (
                          <span className="inline-flex items-center gap-1 text-[10px] text-white/40 bg-white/[0.05] px-1.5 py-0.5 rounded">
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />testing…
                          </span>
                        ) : ts.ok ? (
                          <span className="inline-flex items-center gap-1 text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-1.5 py-0.5 rounded">
                            <CheckCircle className="w-2.5 h-2.5" />
                            OK{ts.latencyMs != null ? ` · ${ts.latencyMs}ms` : ""}
                            {ts.httpStatus != null ? ` · HTTP ${ts.httpStatus}` : ""}
                          </span>
                        ) : (
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex items-center gap-1 text-[10px] text-red-400 bg-red-500/10 border border-red-500/20 px-1.5 py-0.5 rounded cursor-default">
                                <XCircle className="w-2.5 h-2.5" />Unreachable
                              </span>
                            </TooltipTrigger>
                            <TooltipContent className="text-xs max-w-xs break-words">
                              {ts.error ?? "Connection failed"}
                            </TooltipContent>
                          </Tooltip>
                        )
                      )}
                      {/* last-checked timestamp */}
                      {lastChecked[p.id] != null && !ts?.loading && (
                        <span className="text-[10px] text-white/25 tabular-nums">
                          {Math.round((now - lastChecked[p.id]) / 1000)}s ago
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-3 mt-1">
                      <MaskedKey value={p.apiKeyMasked} />
                      <span className="text-[10px] text-white/25 font-mono truncate hidden sm:block">{p.baseUrl}</span>
                    </div>
                  </div>

                  {/* actions */}
                  <div className="flex items-center gap-1 shrink-0">
                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button onClick={() => handleTest(p)} disabled={ts?.loading}
                          className="p-1.5 rounded-lg text-white/40 hover:text-cyan-400 hover:bg-cyan-500/10 transition-colors disabled:opacity-40">
                          {ts?.loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Radio className="w-3.5 h-3.5" />}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="text-xs">Test connection</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button onClick={() => setRotating(p)}
                          className="p-1.5 rounded-lg text-white/40 hover:text-violet-400 hover:bg-violet-500/10 transition-colors">
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="text-xs">Change API key</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button onClick={() => handleToggle(p)} disabled={toggling === p.id}
                          className="p-1.5 rounded-lg text-white/40 hover:text-amber-400 hover:bg-amber-500/10 transition-colors disabled:opacity-40">
                          {toggling === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="text-xs">{p.isActive ? "Disable" : "Enable"}</TooltipContent>
                    </Tooltip>

                    <Tooltip>
                      <TooltipTrigger asChild>
                        <button onClick={() => setDeleting(p)}
                          className="p-1.5 rounded-lg text-white/40 hover:text-red-400 hover:bg-red-500/10 transition-colors">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </TooltipTrigger>
                      <TooltipContent className="text-xs">Delete provider</TooltipContent>
                    </Tooltip>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </Panel>

        {/* ── empty onboarding CTAs ─────────────────────────────────── */}
        {!loading && providers.length === 0 && chatbots.length === 0 && (
          <Panel>
            <div className="p-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { icon: Cpu,      title: "Connect a Provider",  sub: "No providers connected yet.",          href: "/admin2/providers/new", cta: "Add Provider"      },
                { icon: Bot,      title: "Create a Chatbot",    sub: "Create your first chatbot.",           href: "/admin2/chatbots/new",  cta: "Create Chatbot"    },
                { icon: Terminal, title: "Open Test Console",   sub: "Run a request to see analytics.",      href: "/admin2/test-console",  cta: "Open Test Console" },
              ].map(({ icon: Icon, title, sub, href, cta }) => (
                <div key={title} className="rounded-xl p-5 bg-white/[0.02] border border-white/[0.06] flex flex-col items-center text-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center">
                    <Icon className="w-5 h-5 text-violet-400" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-white/80">{title}</p>
                    <p className="text-xs text-white/35 mt-1">{sub}</p>
                  </div>
                  <a href={href} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-violet-600/20 text-violet-300 border border-violet-500/30 hover:bg-violet-600/30 transition-colors">
                    <Plus className="w-3 h-3" />{cta}
                  </a>
                </div>
              ))}
            </div>
          </Panel>
        )}

      </div>

      {/* ── dialogs ──────────────────────────────────────────────── */}
      <Dialog open={!!editing} onOpenChange={v => { if (!v) setEditing(null); }}>
        <DialogContent className="max-w-lg bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
          <DialogHeader>
            <DialogTitle className="text-white">{editing === "new" ? "New Provider" : "Edit Provider"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <ProviderFormFields
              initial={editing === "new" ? undefined : editing}
              onSave={handleSave}
              onCancel={() => setEditing(null)}
              saving={saving}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        title={`Delete "${deleting?.label}"?`}
        description="This will permanently remove the provider and its encrypted API key. Any chatbots using it may stop working."
        confirmLabel="Delete"
        loading={delPending}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />

      {rotating && <RotateKeyDialog provider={rotating} onClose={() => setRotating(null)} />}

    </TooltipProvider>
  );
}
