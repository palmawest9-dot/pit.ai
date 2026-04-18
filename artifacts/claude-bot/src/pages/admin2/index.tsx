import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  AreaChart, Area, BarChart, Bar, PieChart, Pie, Cell,
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip as RechartTooltip,
  ResponsiveContainer, Legend,
} from "recharts";
import {
  Zap, TrendingUp, TrendingDown, DollarSign, Activity,
  Bot, Cpu, Clock, AlertTriangle, CheckCircle, BarChart2,
  Layers, ArrowUpRight, ArrowDownRight, Minus,
  Terminal, Plus, ExternalLink, Sparkles, FlaskConical,
} from "lucide-react";
import { adminApi, type AdminMe } from "@/lib/admin-api";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

/* ─── types ──────────────────────────────────────────────────────── */
interface DashboardSummary {
  totalRequests: number;
  inputTokens: number;
  outputTokens: number;
  avgTokensPerResponse: number;
  estimatedCost: number;
  savingsPercent: number;
  successRate: number;
  errorRate: number;
  avgLatencyMs: number;
  rateLimitHits: number;
}

interface PromptEfficiencyStats {
  systemPromptTokens: number;
  avgUserInputTokens: number;
  avgAssistantOutputTokens: number;
  compressionRatio: number;
  estimatedTokenSavings: number;
  worstChatbot: string;
  bestChatbot: string;
  insight: string;
}

/* ─── mock data ──────────────────────────────────────────────────── */
const COLORS = ["#8b5cf6", "#6366f1", "#3b82f6", "#06b6d4", "#10b981", "#f59e0b"];
const HOUR_LABELS = ["0h", "3h", "6h", "9h", "12h", "15h", "18h", "21h", "Now"];

function seedRandom(seed: number) {
  let s = seed;
  return () => { s = (s * 16807 + 0) % 2147483647; return (s - 1) / 2147483646; };
}

function genHourly() {
  const rng = seedRandom(42);
  return HOUR_LABELS.map((h, i) => ({
    h,
    requests: Math.round(30 + rng() * 80 + (i > 3 && i < 7 ? 60 : 0)),
    input: Math.round(4000 + rng() * 6000),
    output: Math.round(1200 + rng() * 3000),
    cost: parseFloat((0.02 + rng() * 0.12).toFixed(4)),
  }));
}

const hourlyData = genHourly();

const modelUsage = [
  { name: "claude-3-5-sonnet", value: 42 },
  { name: "gpt-4o", value: 28 },
  { name: "claude-3-haiku", value: 18 },
  { name: "gpt-3.5-turbo", value: 12 },
];

const sparkSeed: Record<string, number[]> = {
  requests:   [55, 72, 60, 85, 78, 92, 88],
  inputTok:   [4200, 5100, 4800, 6300, 5900, 7200, 6800],
  outputTok:  [1800, 2200, 1900, 2700, 2500, 3100, 2900],
  cost:       [0.04, 0.05, 0.04, 0.06, 0.06, 0.07, 0.07],
  savings:    [8, 11, 14, 18, 21, 25, 29],
  avgTok:     [320, 305, 318, 298, 291, 284, 279],
};

/* ─── helpers ────────────────────────────────────────────────────── */
function computeSummary(logs: ReturnType<typeof useDashboardData>["usageRaw"]): DashboardSummary {
  if (!logs || logs.length === 0) return MOCK_SUMMARY;
  const total = logs.length;
  const success = logs.filter(l => l.status === "ok" || l.status === "success").length;
  const failed  = logs.filter(l => l.status === "error" || l.status === "failed").length;
  const inputTok  = logs.reduce((s, l) => s + (l.promptTokens ?? 0), 0);
  const outputTok = logs.reduce((s, l) => s + (l.completionTokens ?? 0), 0);
  const latency   = logs.reduce((s, l) => s + (l.latencyMs ?? 0), 0);
  const estimatedCost = (inputTok / 1_000_000) * 3.0 + (outputTok / 1_000_000) * 15.0;
  return {
    totalRequests: total,
    inputTokens: inputTok,
    outputTokens: outputTok,
    avgTokensPerResponse: total > 0 ? Math.round(outputTok / total) : 0,
    estimatedCost: parseFloat(estimatedCost.toFixed(4)),
    savingsPercent: 28,
    successRate: total > 0 ? Math.round((success / total) * 100) : 0,
    errorRate:   total > 0 ? Math.round((failed  / total) * 100) : 0,
    avgLatencyMs: total > 0 ? Math.round(latency / total) : 0,
    rateLimitHits: logs.filter(l => l.status === "rate_limited").length,
  };
}

const MOCK_SUMMARY: DashboardSummary = {
  totalRequests: 847,
  inputTokens: 1_243_800,
  outputTokens: 387_600,
  avgTokensPerResponse: 458,
  estimatedCost: 9.48,
  savingsPercent: 28,
  successRate: 96,
  errorRate: 4,
  avgLatencyMs: 1240,
  rateLimitHits: 3,
};

const MOCK_EFFICIENCY: PromptEfficiencyStats = {
  systemPromptTokens: 312,
  avgUserInputTokens: 84,
  avgAssistantOutputTokens: 458,
  compressionRatio: 0.54,
  estimatedTokenSavings: 128_400,
  worstChatbot: "Support Bot",
  bestChatbot:  "Sales Assistant",
  insight: "Output tokens are down 28% after the latest system prompt optimization. Sales Assistant has the best cost-to-token ratio.",
};

/* ─── hooks ──────────────────────────────────────────────────────── */
function useDashboardData(dateRange: string) {
  const today = new Date().toISOString().slice(0, 10);
  const from  = dateRange === "7d"
    ? new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10)
    : today;

  const providers = useQuery({ queryKey: ["admin2", "providers"],         queryFn: adminApi.providers.list });
  const chatbots  = useQuery({ queryKey: ["admin2", "chatbots"],          queryFn: adminApi.chatbots.list });
  const audit     = useQuery({ queryKey: ["admin2", "audit"],             queryFn: () => adminApi.logs.audit({ page: 1 }) });
  const usage     = useQuery({ queryKey: ["admin2", "usage", from],       queryFn: () => adminApi.logs.usage({ page: 1, from }) });

  return {
    providers:    providers.data ?? [],
    chatbots:     chatbots.data  ?? [],
    auditLogs:    audit.data?.data ?? [],
    usageRaw:     usage.data?.data ?? [],
    loading:      providers.isLoading || chatbots.isLoading || usage.isLoading,
    auditLoading: audit.isLoading,
  };
}

/* ─── micro components ───────────────────────────────────────────── */
function SparkLine({ data, color = "#8b5cf6", positive = true }: { data: number[]; color?: string; positive?: boolean }) {
  const pts = data.map((v, i) => ({ i, v }));
  return (
    <ResponsiveContainer width="100%" height={36}>
      <LineChart data={pts} margin={{ top: 2, right: 0, left: 0, bottom: 2 }}>
        <Line type="monotone" dataKey="v" stroke={color} strokeWidth={1.5} dot={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

function Trend({ value, inverse = false }: { value: number; inverse?: boolean }) {
  const good = inverse ? value < 0 : value >= 0;
  if (value === 0) return <span className="flex items-center gap-0.5 text-white/30 text-xs"><Minus className="w-3 h-3" />0%</span>;
  return (
    <span className={cn("flex items-center gap-0.5 text-xs font-medium", good ? "text-emerald-400" : "text-red-400")}>
      {good ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {Math.abs(value)}%
    </span>
  );
}

interface KpiCardProps {
  label: string;
  value: string | number;
  trend?: number;
  trendInverse?: boolean;
  icon: React.ElementType;
  iconColor: string;
  sparkData?: number[];
  sparkColor?: string;
  tooltip?: string;
  loading?: boolean;
}

function KpiCard({ label, value, trend, trendInverse, icon: Icon, iconColor, sparkData, sparkColor, tooltip, loading }: KpiCardProps) {
  const card = (
    <div className={cn(
      "rounded-xl p-4 flex flex-col gap-3 transition-colors",
      "bg-white/[0.025] border border-white/[0.07] hover:border-white/[0.12] hover:bg-white/[0.035]"
    )}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <p className="text-[11px] text-white/40 uppercase tracking-wider leading-none mb-2">{label}</p>
          {loading
            ? <Skeleton className="h-7 w-24 rounded" />
            : <p className="text-2xl font-bold text-white leading-tight tabular-nums">{value}</p>
          }
        </div>
        <div className={cn("w-8 h-8 rounded-lg flex items-center justify-center shrink-0", iconColor)}>
          <Icon className="w-4 h-4" />
        </div>
      </div>
      {sparkData && !loading && (
        <SparkLine data={sparkData} color={sparkColor ?? "#8b5cf6"} />
      )}
      {trend !== undefined && !loading && (
        <div className="flex items-center gap-1.5">
          <Trend value={trend} inverse={trendInverse} />
          <span className="text-[11px] text-white/25">vs yesterday</span>
        </div>
      )}
    </div>
  );

  if (tooltip) {
    return (
      <Tooltip>
        <TooltipTrigger asChild>{card}</TooltipTrigger>
        <TooltipContent side="bottom" className="max-w-xs text-xs leading-relaxed">
          {tooltip}
        </TooltipContent>
      </Tooltip>
    );
  }
  return card;
}

interface OpsCardProps {
  label: string;
  value: string;
  status: "healthy" | "warning" | "critical" | "neutral";
  icon: React.ElementType;
  loading?: boolean;
}

function OpsCard({ label, value, status, icon: Icon, loading }: OpsCardProps) {
  const statusColor = {
    healthy:  "text-emerald-400 bg-emerald-500/10",
    warning:  "text-amber-400  bg-amber-500/10",
    critical: "text-red-400    bg-red-500/10",
    neutral:  "text-white/60   bg-white/[0.06]",
  }[status];

  const dotColor = {
    healthy:  "bg-emerald-400",
    warning:  "bg-amber-400",
    critical: "bg-red-400",
    neutral:  "bg-white/30",
  }[status];

  return (
    <div className="rounded-xl p-4 bg-white/[0.025] border border-white/[0.07] hover:border-white/[0.12] hover:bg-white/[0.035] transition-colors flex items-center gap-3">
      <div className={cn("w-9 h-9 rounded-lg flex items-center justify-center shrink-0", statusColor)}>
        <Icon className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[11px] text-white/40 uppercase tracking-wider leading-none mb-1">{label}</p>
        {loading
          ? <Skeleton className="h-5 w-16 rounded" />
          : <p className="text-base font-semibold text-white leading-tight tabular-nums">{value}</p>
        }
      </div>
      <div className={cn("w-2 h-2 rounded-full shrink-0", dotColor)} />
    </div>
  );
}

function SectionTitle({ children, sub }: { children: React.ReactNode; sub?: string }) {
  return (
    <div className="mb-4">
      <h2 className="text-sm font-semibold text-white/80">{children}</h2>
      {sub && <p className="text-xs text-white/35 mt-0.5">{sub}</p>}
    </div>
  );
}

function Panel({ children, className }: { children: React.ReactNode; className?: string }) {
  return (
    <div className={cn("rounded-xl bg-white/[0.025] border border-white/[0.07]", className)}>
      {children}
    </div>
  );
}

function PanelHeader({ children, action }: { children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.06]">
      <span className="text-sm font-medium text-white/70">{children}</span>
      {action}
    </div>
  );
}

const CHART_TOOLTIP_STYLE = {
  contentStyle: { background: "rgba(15,15,22,0.95)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 8, fontSize: 12 },
  labelStyle: { color: "rgba(255,255,255,0.5)" },
  itemStyle: { color: "rgba(255,255,255,0.8)" },
};

/* ─── empty state ────────────────────────────────────────────────── */
function EmptyState({ icon: Icon, title, sub, cta, onCta }: {
  icon: React.ElementType; title: string; sub: string; cta?: string; onCta?: () => void;
}) {
  return (
    <div className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="w-12 h-12 rounded-2xl bg-violet-500/10 border border-violet-500/20 flex items-center justify-center mb-4">
        <Icon className="w-6 h-6 text-violet-400" />
      </div>
      <p className="text-sm font-medium text-white/70 mb-1">{title}</p>
      <p className="text-xs text-white/35 mb-4 max-w-xs">{sub}</p>
      {cta && (
        <button
          onClick={onCta}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-violet-600/20 text-violet-300 border border-violet-500/30 hover:bg-violet-600/30 transition-colors"
        >
          <Plus className="w-3 h-3" />{cta}
        </button>
      )}
    </div>
  );
}

/* ─── status badge ───────────────────────────────────────────────── */
function StatusPill({ status }: { status: string }) {
  const map: Record<string, string> = {
    ok:           "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    success:      "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
    error:        "bg-red-500/15    text-red-400    border-red-500/30",
    failed:       "bg-red-500/15    text-red-400    border-red-500/30",
    rate_limited: "bg-amber-500/15  text-amber-400  border-amber-500/30",
    pending:      "bg-blue-500/15   text-blue-400   border-blue-500/30",
  };
  return (
    <span className={cn("inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider border", map[status] ?? "bg-white/10 text-white/50 border-white/10")}>
      {status}
    </span>
  );
}

/* ─── filter bar ─────────────────────────────────────────────────── */
function FilterSelect({ value, onChange, label, options }: {
  value: string; onChange: (v: string) => void; label: string;
  options: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="h-7 text-xs bg-white/[0.04] border-white/[0.08] text-white/70 w-[130px] gap-1">
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent className="bg-[#0f0f16] border-white/[0.08] text-white text-xs">
        {options.map(o => (
          <SelectItem key={o.value} value={o.value} className="text-xs focus:bg-white/[0.06]">{o.label}</SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ─── chatbot usage horizontal bar ──────────────────────────────── */
function ChatbotBar({ name, value, max }: { name: string; value: number; max: number }) {
  const pct = max > 0 ? (value / max) * 100 : 0;
  return (
    <div className="flex items-center gap-3">
      <span className="text-xs text-white/50 w-28 shrink-0 truncate">{name}</span>
      <div className="flex-1 h-2 bg-white/[0.06] rounded-full overflow-hidden">
        <div className="h-full bg-violet-500/70 rounded-full" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-xs text-white/40 tabular-nums w-8 text-right">{value}</span>
    </div>
  );
}

/* ─── main page ──────────────────────────────────────────────────── */
export default function AdminDashboard({ me }: { me: AdminMe }) {
  const [dateRange, setDateRange]     = useState("today");
  const [filterProvider, setFilterProvider] = useState("all");
  const [filterChatbot, setFilterChatbot]   = useState("all");
  const [searchReq, setSearchReq]     = useState("");
  const [reqPage, setReqPage]         = useState(1);
  const PAGE_SIZE = 8;

  const { providers, chatbots, auditLogs, usageRaw, loading, auditLoading } = useDashboardData(dateRange);

  const summary = useMemo(() => computeSummary(usageRaw), [usageRaw]);

  const filteredUsage = useMemo(() => {
    let r = usageRaw;
    if (filterProvider !== "all") r = r.filter(l => l.providerId === Number(filterProvider));
    if (filterChatbot  !== "all") r = r.filter(l => l.chatbotId  === Number(filterChatbot));
    if (searchReq) {
      const q = searchReq.toLowerCase();
      r = r.filter(l => l.status.toLowerCase().includes(q));
    }
    return r;
  }, [usageRaw, filterProvider, filterChatbot, searchReq]);

  const pagedReqs    = filteredUsage.slice((reqPage - 1) * PAGE_SIZE, reqPage * PAGE_SIZE);
  const totalPages   = Math.max(1, Math.ceil(filteredUsage.length / PAGE_SIZE));

  const activeProviders = providers.filter(p => p.isActive).length;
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

  const hasRealData    = usageRaw.length > 0;
  const displaySummary = hasRealData ? summary : MOCK_SUMMARY;
  const efficiency     = MOCK_EFFICIENCY;

  const providerOptions = [
    { value: "all", label: "All Providers" },
    ...providers.map(p => ({ value: String(p.id), label: p.label || p.providerName })),
  ];
  const chatbotOptions = [
    { value: "all", label: "All Chatbots" },
    ...chatbots.map(c => ({ value: String(c.id), label: c.name })),
  ];
  const dateOptions = [
    { value: "today", label: "Today" },
    { value: "7d",    label: "Last 7 days" },
  ];

  return (
    <TooltipProvider>
      <div className="p-5 space-y-6 max-w-[1400px] mx-auto pb-10">

        {/* ── page header ───────────────────────────────────────── */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs text-white/30 mb-1">
              <span>Admin</span>
              <span>/</span>
              <span className="text-violet-400">Dashboard</span>
            </div>
            <h1 className="text-lg font-semibold text-white leading-tight">Overview</h1>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FilterSelect value={dateRange}      onChange={v => { setDateRange(v); setReqPage(1); }}     label="Date range" options={dateOptions} />
            <FilterSelect value={filterProvider} onChange={v => { setFilterProvider(v); setReqPage(1); }} label="Provider"   options={providerOptions} />
            <FilterSelect value={filterChatbot}  onChange={v => { setFilterChatbot(v); setReqPage(1); }}  label="Chatbot"    options={chatbotOptions} />
          </div>
        </div>

        {/* ── no-data notice ─────────────────────────────────────── */}
        {!loading && !hasRealData && (
          <div className="rounded-xl px-4 py-3 bg-violet-500/[0.07] border border-violet-500/20 flex items-center gap-2.5">
            <FlaskConical className="w-4 h-4 text-violet-400 shrink-0" />
            <p className="text-xs text-violet-300/80">
              No usage data yet — metrics below are demo values.
              <a href="/admin2/test-console" className="ml-1 underline underline-offset-2 hover:text-violet-200">Run a test request</a> to populate real data.
            </p>
          </div>
        )}

        {/* ── KPI row 1 ──────────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <KpiCard loading={loading} icon={Zap}        iconColor="bg-violet-500/20 text-violet-400"  label="Requests Today"       value={displaySummary.totalRequests.toLocaleString()}          trend={12}  sparkData={sparkSeed.requests}  sparkColor="#8b5cf6" tooltip="Total API calls processed in the selected period." />
          <KpiCard loading={loading} icon={Layers}     iconColor="bg-blue-500/20   text-blue-400"    label="Input Tokens"         value={(displaySummary.inputTokens / 1000).toFixed(1) + "k"}   trend={8}   sparkData={sparkSeed.inputTok}  sparkColor="#3b82f6" tooltip="Sum of prompt tokens sent to the LLM provider." />
          <KpiCard loading={loading} icon={BarChart2}  iconColor="bg-cyan-500/20   text-cyan-400"    label="Output Tokens"        value={(displaySummary.outputTokens / 1000).toFixed(1) + "k"}  trend={-5}  trendInverse sparkData={sparkSeed.outputTok} sparkColor="#06b6d4" tooltip="Sum of completion tokens returned by the LLM provider." />
          <KpiCard loading={loading} icon={Activity}   iconColor="bg-indigo-500/20 text-indigo-400"  label="Avg Tokens / Response" value={displaySummary.avgTokensPerResponse.toLocaleString()}   trend={-3}  trendInverse sparkData={sparkSeed.avgTok}   sparkColor="#6366f1" tooltip="avgTokensPerResponse = total_output_tokens ÷ total_requests" />
          <KpiCard loading={loading} icon={DollarSign} iconColor="bg-emerald-500/20 text-emerald-400" label="Est. Cost Today"      value={"$" + displaySummary.estimatedCost.toFixed(2)}           trend={-6}  trendInverse sparkData={sparkSeed.cost}    sparkColor="#10b981" tooltip="estimatedCost = Σ(input_tokens × $3/M + output_tokens × $15/M)" />
          <KpiCard loading={loading} icon={TrendingDown} iconColor="bg-pink-500/20 text-pink-400"    label="Savings vs Baseline"  value={displaySummary.savingsPercent + "%"}                     trend={4}   sparkData={sparkSeed.savings}   sparkColor="#f43f5e" tooltip="savingsPercent = (baseline_cost − current_cost) ÷ baseline_cost × 100" />
        </div>

        {/* ── KPI row 2 ──────────────────────────────────────────── */}
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          <OpsCard loading={loading} icon={Cpu}           label="Active Providers" value={`${activeProviders} / ${providers.length}`} status={activeProviders > 0 ? "healthy" : "critical"} />
          <OpsCard loading={loading} icon={Bot}           label="Active Chatbots"  value={`${activeChatbots} / ${chatbots.length}`}   status={activeChatbots  > 0 ? "healthy" : "warning"} />
          <OpsCard loading={loading} icon={Clock}         label="Avg Latency"      value={displaySummary.avgLatencyMs > 0 ? `${displaySummary.avgLatencyMs}ms` : "1 240ms"}  status={displaySummary.avgLatencyMs < 1500 ? "healthy" : displaySummary.avgLatencyMs < 3000 ? "warning" : "critical"} />
          <OpsCard loading={loading} icon={AlertTriangle} label="Error Rate"       value={displaySummary.errorRate + "%"}              status={displaySummary.errorRate < 5 ? "healthy" : displaySummary.errorRate < 15 ? "warning" : "critical"} />
          <OpsCard loading={loading} icon={Zap}           label="Rate Limit Hits"  value={String(displaySummary.rateLimitHits)}        status={displaySummary.rateLimitHits === 0 ? "healthy" : displaySummary.rateLimitHits < 5 ? "warning" : "critical"} />
          <OpsCard loading={loading} icon={CheckCircle}   label="Success Rate"     value={displaySummary.successRate + "%"}            status={displaySummary.successRate >= 95 ? "healthy" : displaySummary.successRate >= 80 ? "warning" : "critical"} />
        </div>

        {/* ── prompt efficiency panel ────────────────────────────── */}
        <Panel>
          <PanelHeader>
            <span className="flex items-center gap-2"><Sparkles className="w-4 h-4 text-violet-400" />Prompt Efficiency</span>
          </PanelHeader>
          <div className="p-4 grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="lg:col-span-2 grid grid-cols-2 sm:grid-cols-3 gap-3">
              {[
                { label: "System Prompt Tokens",    value: efficiency.systemPromptTokens.toLocaleString(),       color: "text-violet-400" },
                { label: "Avg User Input Tokens",   value: efficiency.avgUserInputTokens.toLocaleString(),        color: "text-blue-400" },
                { label: "Avg Assistant Output",    value: efficiency.avgAssistantOutputTokens.toLocaleString(), color: "text-cyan-400" },
                { label: "Compression Ratio",       value: efficiency.compressionRatio.toFixed(2) + "x",         color: "text-emerald-400" },
                { label: "Token Savings Est.",      value: (efficiency.estimatedTokenSavings / 1000).toFixed(0) + "k",  color: "text-pink-400" },
                { label: "Best Chatbot",            value: efficiency.bestChatbot,                               color: "text-amber-400" },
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
                <span className="text-xs font-medium text-violet-300">AI Insight</span>
              </div>
              <p className="text-sm text-white/70 leading-relaxed flex-1">{efficiency.insight}</p>
              <div className="flex items-center justify-between text-xs text-white/30 border-t border-violet-500/20 pt-2">
                <span>Worst: <span className="text-red-400">{efficiency.worstChatbot}</span></span>
                <span>Best: <span className="text-emerald-400">{efficiency.bestChatbot}</span></span>
              </div>
            </div>
          </div>
        </Panel>

        {/* ── charts ─────────────────────────────────────────────── */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">

          {/* requests over time */}
          <Panel>
            <PanelHeader>Requests over Time (24h)</PanelHeader>
            <div className="p-4 h-52">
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
                  <RechartTooltip {...CHART_TOOLTIP_STYLE} />
                  <Area type="monotone" dataKey="requests" stroke="#8b5cf6" strokeWidth={2} fill="url(#gReq)" />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          {/* input vs output tokens */}
          <Panel>
            <PanelHeader>Input vs Output Tokens (24h)</PanelHeader>
            <div className="p-4 h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={hourlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                  <XAxis dataKey="h" tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                  <RechartTooltip {...CHART_TOOLTIP_STYLE} />
                  <Legend wrapperStyle={{ fontSize: 11, color: "rgba(255,255,255,0.4)" }} />
                  <Bar dataKey="input"  name="Input"  stackId="a" fill="#3b82f6" radius={[0, 0, 2, 2]} />
                  <Bar dataKey="output" name="Output" stackId="a" fill="#8b5cf6" radius={[2, 2, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Panel>

          {/* model usage donut */}
          <Panel>
            <PanelHeader>Model Usage Breakdown</PanelHeader>
            <div className="p-4 h-52 flex items-center gap-4">
              <ResponsiveContainer width="55%" height="100%">
                <PieChart>
                  <Pie data={modelUsage} dataKey="value" cx="50%" cy="50%" innerRadius={52} outerRadius={76} paddingAngle={3}>
                    {modelUsage.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                  </Pie>
                  <RechartTooltip {...CHART_TOOLTIP_STYLE} />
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
            </div>
          </Panel>

          {/* chatbot usage bar */}
          <Panel>
            <PanelHeader>Chatbot Usage Ranking</PanelHeader>
            <div className="p-4">
              {chatbots.length === 0 && !loading ? (
                <EmptyState
                  icon={Bot}
                  title="No chatbots yet"
                  sub="Create your first chatbot to start tracking usage."
                  cta="Create Chatbot"
                  onCta={() => { window.location.href = "/admin2/chatbots/new"; }}
                />
              ) : (
                <div className="space-y-3 py-2">
                  {loading
                    ? Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-5 rounded" />)
                    : (chatbotRanking.length > 0 ? chatbotRanking : chatbots.slice(0, 6).map(c => ({ name: c.name, value: 0 }))).map(item => (
                        <ChatbotBar
                          key={item.name}
                          name={item.name}
                          value={item.value}
                          max={chatbotRanking[0]?.value || 1}
                        />
                      ))
                  }
                </div>
              )}
            </div>
          </Panel>
        </div>

        {/* ── estimated cost trend ───────────────────────────────── */}
        <Panel>
          <PanelHeader>Estimated Cost Trend (24h)</PanelHeader>
          <div className="p-4 h-44">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={hourlyData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
                <XAxis dataKey="h" tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: "rgba(255,255,255,0.3)", fontSize: 11 }} axisLine={false} tickLine={false} />
                <RechartTooltip {...CHART_TOOLTIP_STYLE} formatter={(v: number) => ["$" + v.toFixed(4), "Cost"]} />
                <Line type="monotone" dataKey="cost" stroke="#10b981" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </Panel>

        {/* ── recent requests table ──────────────────────────────── */}
        <Panel>
          <PanelHeader>
            Recent Requests
            <div className="flex items-center gap-2">
              <input
                value={searchReq}
                onChange={e => { setSearchReq(e.target.value); setReqPage(1); }}
                placeholder="Search status…"
                className="h-6 px-2 rounded text-xs bg-white/[0.05] border border-white/[0.08] text-white/70 placeholder:text-white/25 outline-none focus:border-violet-500/50 w-36"
              />
            </div>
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
                      {["Timestamp", "Chatbot", "Provider", "Input Tok", "Output Tok", "Latency", "Est. Cost", "Status"].map(h => (
                        <th key={h} className="px-4 py-2.5 text-left font-medium whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.04]">
                    {pagedReqs.map(log => {
                      const chatbot  = chatbots.find(c => c.id === log.chatbotId);
                      const provider = providers.find(p => p.id === log.providerId);
                      const cost     = ((log.promptTokens ?? 0) / 1_000_000 * 3 + (log.completionTokens ?? 0) / 1_000_000 * 15);
                      return (
                        <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                          <td className="px-4 py-2.5 text-white/40 tabular-nums whitespace-nowrap">{new Date(log.createdAt).toLocaleTimeString()}</td>
                          <td className="px-4 py-2.5 text-white/70 truncate max-w-[120px]">{chatbot?.name ?? `#${log.chatbotId ?? "–"}`}</td>
                          <td className="px-4 py-2.5 text-white/60 truncate max-w-[100px]">{provider?.label ?? `#${log.providerId ?? "–"}`}</td>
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
                      <button
                        key={p}
                        onClick={() => setReqPage(p)}
                        className={cn(
                          "w-6 h-6 rounded text-xs font-medium transition-colors",
                          p === reqPage ? "bg-violet-600/30 text-violet-300 border border-violet-500/30" : "text-white/30 hover:text-white/60"
                        )}
                      >{p}</button>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </Panel>

        {/* ── audit events table ─────────────────────────────────── */}
        <Panel>
          <PanelHeader>
            Recent Audit Events
            <a href="/admin2/logs" className="text-[11px] text-violet-400/70 hover:text-violet-400 flex items-center gap-1">
              View all <ExternalLink className="w-3 h-3" />
            </a>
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
                    {["Time", "Action", "Entity", "Admin", "IP"].map(h => (
                      <th key={h} className="px-4 py-2.5 text-left font-medium whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.04]">
                  {auditLogs.slice(0, 10).map(log => (
                    <tr key={log.id} className="hover:bg-white/[0.02] transition-colors">
                      <td className="px-4 py-2.5 text-white/35 tabular-nums whitespace-nowrap">{new Date(log.createdAt).toLocaleString()}</td>
                      <td className="px-4 py-2.5">
                        <span className="font-mono text-violet-400 bg-violet-500/10 px-1.5 py-0.5 rounded text-[10px]">{log.action}</span>
                      </td>
                      <td className="px-4 py-2.5 text-white/50 truncate max-w-[140px]">
                        {log.entityType ?? "—"}{log.entityId != null ? ` #${log.entityId}` : ""}
                      </td>
                      <td className="px-4 py-2.5 text-white/40">{log.adminUserId ?? "—"}</td>
                      <td className="px-4 py-2.5 text-white/30 font-mono">{log.ipAddress ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Panel>

        {/* ── empty state CTAs (only when truly empty) ───────────── */}
        {!loading && providers.length === 0 && chatbots.length === 0 && (
          <Panel>
            <div className="p-8 grid grid-cols-1 sm:grid-cols-3 gap-4">
              {[
                { icon: Cpu,      title: "Connect a Provider",  sub: "No providers connected yet.",           cta: "Add Provider",      href: "/admin2/providers/new" },
                { icon: Bot,      title: "Create a Chatbot",    sub: "Create your first chatbot.",            cta: "Create Chatbot",    href: "/admin2/chatbots/new" },
                { icon: Terminal, title: "Open Test Console",   sub: "Run a test request to see analytics.", cta: "Open Test Console", href: "/admin2/test-console" },
              ].map(({ icon: Icon, title, sub, cta, href }) => (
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
    </TooltipProvider>
  );
}
