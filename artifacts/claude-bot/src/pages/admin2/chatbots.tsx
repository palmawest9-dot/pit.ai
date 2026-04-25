import { useState, useMemo, useEffect, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Copy, Power, Loader2, Search, TestTube2, X, CheckCircle2, XCircle, Circle } from "lucide-react";
import { adminApi, type Chatbot, type Provider, type AdminMe } from "@/lib/admin-api";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";
import { StatusBadge } from "@/components/admin2/StatusBadge";
import { FormSection } from "@/components/admin2/FormSection";
import { Pagination } from "@/components/admin2/Pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { PromptCard } from "@/components/code-block";

const PAGE_SIZE = 10;

const MODEL_MAX_TOKENS: Record<string, number> = {
  "claude-opus-4-5": 32768,
  "claude-opus-4": 32768,
  "claude-sonnet-4-5": 32768,
  "claude-sonnet-4": 32768,
  "claude-3-7-sonnet-20250219": 32768,
  "claude-3-5-sonnet-20241022": 8192,
  "claude-3-5-sonnet-20240620": 8192,
  "claude-3-5-haiku-20241022": 8192,
  "claude-3-opus-20240229": 4096,
  "claude-3-sonnet-20240229": 4096,
  "claude-3-haiku-20240307": 4096,
  "gpt-4o": 16384,
  "gpt-4o-mini": 16384,
  "gpt-4-turbo": 4096,
  "gpt-4": 4096,
  "gpt-3.5-turbo": 4096,
  "o1": 32768,
  "o1-mini": 65536,
  "o3": 100000,
  "o3-mini": 100000,
  "gemini-2.0-flash": 8192,
  "gemini-2.0-flash-lite": 8192,
  "gemini-1.5-pro": 8192,
  "gemini-1.5-flash": 8192,
  "gemini-1.0-pro": 2048,
};

const MODEL_MAX_TOKENS_PATTERNS: [RegExp, number][] = [
  [/claude-3-7|claude-opus-4|claude-sonnet-4/, 32768],
  [/claude-3-5|claude-3-haiku/, 8192],
  [/claude/, 4096],
  [/gpt-4o/, 16384],
  [/gpt-4/, 4096],
  [/gpt-3\.5/, 4096],
  [/o3/, 100000],
  [/o1-mini/, 65536],
  [/o1/, 32768],
  [/gemini-2/, 8192],
  [/gemini-1\.5/, 8192],
  [/gemini/, 2048],
  [/llama-3|llama3/, 8192],
  [/mistral|mixtral/, 32768],
  [/deepseek/, 8192],
];

function getModelMaxTokens(model: string): number | null {
  if (!model.trim()) return null;
  const lower = model.trim().toLowerCase();
  if (lower in MODEL_MAX_TOKENS) return MODEL_MAX_TOKENS[lower];
  for (const [re, val] of MODEL_MAX_TOKENS_PATTERNS) {
    if (re.test(lower)) return val;
  }
  return null;
}

type HealthStatus = { loading: boolean; ok?: boolean; error?: string };

function ProviderHealthDot({ status }: { status?: HealthStatus }) {
  if (!status) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-white/25">
        <Circle className="w-3 h-3" />
        <span>untested</span>
      </span>
    );
  }
  if (status.loading) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-white/40">
        <Loader2 className="w-3 h-3 animate-spin" />
        <span>checking…</span>
      </span>
    );
  }
  if (status.ok) {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] text-emerald-400">
        <CheckCircle2 className="w-3 h-3" />
        <span>reachable</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 text-[11px] text-red-400" title={status.error}>
      <XCircle className="w-3 h-3" />
      <span>unreachable</span>
    </span>
  );
}

type FormState = {
  name: string; slug: string; model: string; systemPrompt: string;
  welcomeMessage: string; providerId: string; fallbackProviderId: string;
  isActive: boolean; temperature: string; topP: string; maxTokens: string;
  allowedDomains: string[]; widgetThemeJson: string; webhookUrl: string;
};

function TagInput({ domains, onChange }: { domains: string[]; onChange: (d: string[]) => void }) {
  const [input, setInput] = useState("");
  const add = () => {
    const v = input.trim().toLowerCase();
    if (!v) return;
    if (!domains.includes(v)) onChange([...domains, v]);
    setInput("");
  };
  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {domains.map((d) => (
          <span key={d} className="inline-flex items-center gap-1 text-xs bg-violet-500/15 text-violet-300 border border-violet-500/25 px-2 py-0.5 rounded-full">
            {d}
            <button onClick={() => onChange(domains.filter(x => x !== d))} className="hover:text-white ml-0.5">
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          placeholder="example.com"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === ",") { e.preventDefault(); add(); } }}
          className="flex-1 bg-white/[0.04] border border-white/10 rounded-lg px-3 py-1.5 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
        />
        <Button variant="outline" size="sm" onClick={add} type="button" className="border-white/20 text-white/60">Add</Button>
      </div>
      <p className="text-[11px] text-white/25 mt-1">Press Enter or comma to add. Leave empty to allow all.</p>
    </div>
  );
}

const HEALTH_STALE_MS = 60_000;

function useProviderHealth(providerId: number | null): HealthStatus | undefined {
  const { isFetching, data, isError, error } = useQuery({
    queryKey: ["admin2", "provider-health", providerId],
    queryFn: () => adminApi.providers.test(providerId!),
    enabled: providerId != null && providerId > 0,
    staleTime: HEALTH_STALE_MS,
    retry: false,
  });
  if (providerId == null || providerId <= 0) return undefined;
  if (isFetching && data === undefined) return { loading: true };
  if (isError) return { loading: false, ok: false, error: error instanceof Error ? error.message : "Failed" };
  if (data !== undefined) return { loading: false, ok: data.ok, error: data.error };
  return undefined;
}

function ChatbotForm({ initial, providers, onSave, onCancel, saving }: {
  initial?: Chatbot; providers: Provider[];
  onSave: (d: FormState) => void; onCancel: () => void; saving: boolean;
}) {
  const [form, setForm] = useState<FormState>({
    name: initial?.name ?? "",
    slug: initial?.slug ?? "",
    model: initial?.model ?? "",
    systemPrompt: initial?.systemPrompt ?? "",
    welcomeMessage: initial?.welcomeMessage ?? "",
    providerId: initial?.providerId != null ? String(initial.providerId) : "",
    fallbackProviderId: initial?.fallbackProviderId != null ? String(initial.fallbackProviderId) : "",
    isActive: initial?.isActive ?? true,
    temperature: String(initial?.temperature ?? "0.7"),
    topP: String(initial?.topP ?? "1"),
    maxTokens: String(initial?.maxTokens ?? "32768"),
    allowedDomains: (() => {
      try { return JSON.parse(initial?.allowedDomainsJson ?? "[]") as string[]; } catch { return []; }
    })(),
    widgetThemeJson: (() => {
      try { return JSON.stringify(JSON.parse(initial?.widgetThemeJson ?? "{}"), null, 2); } catch { return "{}"; }
    })(),
    webhookUrl: initial?.webhookUrl ?? "",
  });
  const [themeError, setThemeError] = useState(false);

  const primaryHealth = useProviderHealth(form.providerId ? Number(form.providerId) : null);
  const fallbackHealth = useProviderHealth(form.fallbackProviderId ? Number(form.fallbackProviderId) : null);

  const selectedProvider = providers.find(p => String(p.id) === form.providerId);
  const availableModels: string[] = Array.isArray(selectedProvider?.models) ? selectedProvider.models : [];

  const modelMax = getModelMaxTokens(form.model);

  const handleProviderChange = (key: "providerId" | "fallbackProviderId", value: string) => {
    if (key === "providerId") {
      const selected = providers.find(p => String(p.id) === value);
      setForm(f => ({ ...f, [key]: value, ...(selected?.defaultModel ? { model: selected.defaultModel } : {}) }));
    } else {
      setForm(f => ({ ...f, [key]: value }));
    }
  };

  const inp = (label: string, key: keyof FormState, type = "text", ph = "") => (
    <div>
      <label className="block text-xs text-white/50 mb-1">{label}</label>
      <input type={type} placeholder={ph}
        className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
        value={String(form[key])}
        onChange={(e) => setForm(f => ({ ...f, [key]: e.target.value }))}
      />
    </div>
  );

  const validateAndSave = () => {
    try { JSON.parse(form.widgetThemeJson); setThemeError(false); }
    catch { setThemeError(true); toast.error("Widget theme is not valid JSON"); return; }
    onSave(form);
  };

  return (
    <div className="space-y-5 max-h-[72vh] overflow-y-auto pr-1">
      <FormSection title="Identity">
        <div className="grid grid-cols-2 gap-3">
          {inp("Name", "name", "text", "My Chatbot")}
          {inp("Slug", "slug", "text", "my-chatbot")}
        </div>
        {inp("Welcome Message", "welcomeMessage", "text", "Hi! How can I help you today?")}
        <div className="flex items-center gap-2">
          <input type="checkbox" id="cbActive" checked={form.isActive}
            onChange={(e) => setForm(f => ({ ...f, isActive: e.target.checked }))} className="accent-violet-500" />
          <label htmlFor="cbActive" className="text-xs text-white/60">Active</label>
        </div>
      </FormSection>

      <FormSection title="AI Configuration">
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-white/50 mb-1">Provider</label>
            <select className="w-full border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-500/50"
              style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}
              value={form.providerId}
              onChange={(e) => handleProviderChange("providerId", e.target.value)}>
              <option value="" style={{ background: "hsl(240 15% 9%)" }}>— None —</option>
              {providers.map(p => <option key={p.id} value={String(p.id)} style={{ background: "hsl(240 15% 9%)" }}>{p.label}</option>)}
            </select>
            <div className="mt-1 h-4">
              {form.providerId && <ProviderHealthDot status={primaryHealth} />}
            </div>
          </div>
          <div>
            <label className="block text-xs text-white/50 mb-1">Fallback Provider</label>
            <select className="w-full border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-500/50"
              style={{ background: "hsl(240 15% 9%)", colorScheme: "dark" }}
              value={form.fallbackProviderId}
              onChange={(e) => handleProviderChange("fallbackProviderId", e.target.value)}>
              <option value="" style={{ background: "hsl(240 15% 9%)" }}>— None —</option>
              {providers.map(p => <option key={p.id} value={String(p.id)} style={{ background: "hsl(240 15% 9%)" }}>{p.label}</option>)}
            </select>
            <div className="mt-1 h-4">
              {form.fallbackProviderId && <ProviderHealthDot status={fallbackHealth} />}
            </div>
          </div>
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1">Model</label>
          <input
            list="chatbot-model-list"
            placeholder={availableModels.length ? "Select or type a model…" : "gpt-4o-mini"}
            className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
            value={form.model}
            onChange={(e) => setForm(f => ({ ...f, model: e.target.value }))}
          />
          <datalist id="chatbot-model-list">
            {availableModels.map(m => <option key={m} value={m} />)}
          </datalist>
          {availableModels.length === 0 && form.providerId && (
            <p className="text-[11px] text-white/25 mt-1">No models configured for this provider yet. Type any model name.</p>
          )}
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1">System Prompt</label>
          <textarea className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 resize-none"
            rows={4} placeholder="You are a helpful assistant..."
            value={form.systemPrompt}
            onChange={(e) => setForm(f => ({ ...f, systemPrompt: e.target.value }))} />
          {form.systemPrompt.trim() && (
            <div className="mt-2">
              <PromptCard
                title="Preview"
                code={form.systemPrompt}
                maxHeight={200}
              />
            </div>
          )}
        </div>
        <div className="grid grid-cols-3 gap-3">
          <div>
            <label className="block text-xs text-white/50 mb-1">Temperature <span className="text-white/30">{form.temperature}</span></label>
            <input type="range" min="0" max="2" step="0.05" className="w-full accent-violet-500"
              value={form.temperature}
              onChange={(e) => setForm(f => ({ ...f, temperature: e.target.value }))} />
          </div>
          <div>
            <label className="block text-xs text-white/50 mb-1">Top-P <span className="text-white/30">{form.topP}</span></label>
            <input type="range" min="0" max="1" step="0.05" className="w-full accent-violet-500"
              value={form.topP}
              onChange={(e) => setForm(f => ({ ...f, topP: e.target.value }))} />
          </div>
          <div>
            <div className="flex items-center justify-between mb-1">
              <label className="text-xs text-white/50">Max Tokens</label>
              {modelMax != null && (
                <button
                  type="button"
                  onClick={() => setForm(f => ({ ...f, maxTokens: String(modelMax) }))}
                  className="text-[11px] text-violet-400 hover:text-violet-300 transition-colors"
                >
                  Use max ({modelMax.toLocaleString()})
                </button>
              )}
            </div>
            <input type="number" min="1" placeholder="32768"
              className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
              value={String(form.maxTokens)}
              onChange={(e) => setForm(f => ({ ...f, maxTokens: e.target.value }))}
            />
            <p className="text-[11px] text-white/25 mt-1">
              {modelMax != null
                ? `Model maximum: ${modelMax.toLocaleString()} tokens`
                : "Set to the maximum your model supports for full responses."}
            </p>
          </div>
        </div>
      </FormSection>

      <FormSection title="Access Control" description="Restrict which domains can embed this chatbot.">
        <TagInput domains={form.allowedDomains} onChange={(d) => setForm(f => ({ ...f, allowedDomains: d }))} />
      </FormSection>

      <FormSection title="Widget Theme" description="JSON object for widget visual customization.">
        <textarea
          className={`w-full bg-white/[0.04] border rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none font-mono resize-none ${
            themeError ? "border-red-500/40" : "border-white/10 focus:border-violet-500/50"
          }`}
          rows={5}
          value={form.widgetThemeJson}
          onChange={(e) => { setForm(f => ({ ...f, widgetThemeJson: e.target.value })); setThemeError(false); }}
          placeholder='{"primaryColor": "#7c3aed"}'
        />
        {themeError && <p className="text-xs text-red-400 mt-1">Invalid JSON</p>}
      </FormSection>

      <FormSection title="Integrations">
        {inp("Webhook URL", "webhookUrl", "url", "https://hooks.example.com/chatbot")}
      </FormSection>

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving} className="border-white/20 text-white/70">Cancel</Button>
        <Button size="sm" onClick={validateAndSave} disabled={saving}>
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
          {initial ? "Save changes" : "Create"}
        </Button>
      </DialogFooter>
    </div>
  );
}

interface ChatbotsPageProps { me: AdminMe; initialEditing?: "new" | string; }

export default function ChatbotsPage({ me: _me, initialEditing }: ChatbotsPageProps) {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const { data: chatbots, isLoading } = useQuery({ queryKey: ["admin2", "chatbots"], queryFn: adminApi.chatbots.list });
  const { data: providers = [] } = useQuery({ queryKey: ["admin2", "providers"], queryFn: adminApi.providers.list });

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Chatbot | null | "new">(null);
  const [deleting, setDeleting] = useState<Chatbot | null>(null);
  const [saving, setSaving] = useState(false);
  const [delPending, setDelPending] = useState(false);
  const [toggling, setToggling] = useState<number | null>(null);
  const [duplicating, setDuplicating] = useState<number | null>(null);
  const [providerHealth, setProviderHealth] = useState<Record<number, HealthStatus>>({});
  const healthCheckedRef = useRef(false);

  const providerMap = Object.fromEntries(providers.map(p => [p.id, p.label]));

  useEffect(() => {
    if (!providers.length || healthCheckedRef.current) return;
    healthCheckedRef.current = true;
    const init: Record<number, HealthStatus> = {};
    providers.forEach(p => { init[p.id] = { loading: true }; });
    setProviderHealth(init);
    providers.forEach(async (p) => {
      try {
        const res = await adminApi.providers.test(p.id);
        setProviderHealth(prev => ({ ...prev, [p.id]: { loading: false, ok: res.ok, error: res.error } }));
      } catch (e) {
        setProviderHealth(prev => ({ ...prev, [p.id]: { loading: false, ok: false, error: e instanceof Error ? e.message : "Failed" } }));
      }
    });
  }, [providers]);

  useEffect(() => {
    if (!initialEditing || !chatbots) return;
    if (initialEditing === "new") { setEditing("new"); return; }
    const id = Number(initialEditing);
    const found = chatbots.find(c => c.id === id);
    if (found) setEditing(found);
  }, [initialEditing, chatbots]);

  const filtered = useMemo(() => {
    if (!chatbots) return [];
    const q = search.toLowerCase();
    if (!q) return chatbots;
    return chatbots.filter(c => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q) || (c.model ?? "").toLowerCase().includes(q));
  }, [chatbots, search]);

  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

  const closeEditing = () => {
    setEditing(null);
    if (initialEditing) setLocation("/admin2/chatbots");
  };

  const handleSave = async (form: FormState) => {
    setSaving(true);
    try {
      let parsedTheme: unknown = {};
      try { parsedTheme = JSON.parse(form.widgetThemeJson); } catch { parsedTheme = {}; }
      const body = {
        name: form.name, slug: form.slug, model: form.model,
        systemPrompt: form.systemPrompt,
        welcomeMessage: form.welcomeMessage,
        providerId: form.providerId ? Number(form.providerId) : null,
        fallbackProviderId: form.fallbackProviderId ? Number(form.fallbackProviderId) : null,
        isActive: form.isActive,
        temperature: Number(form.temperature),
        topP: Number(form.topP),
        maxTokens: form.maxTokens ? Number(form.maxTokens) : 32768,
        allowedDomainsJson: JSON.stringify(form.allowedDomains),
        widgetThemeJson: JSON.stringify(parsedTheme),
        webhookUrl: form.webhookUrl || null,
      };
      if (editing === "new") { await adminApi.chatbots.create(body); toast.success("Chatbot created"); }
      else if (editing) { await adminApi.chatbots.update(editing.id, body); toast.success("Chatbot updated"); }
      await qc.invalidateQueries({ queryKey: ["admin2", "chatbots"] });
      closeEditing();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setDelPending(true);
    try {
      await adminApi.chatbots.delete(deleting.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "chatbots"] });
      toast.success("Chatbot deleted");
      setDeleting(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setDelPending(false); }
  };

  const handleToggle = async (c: Chatbot) => {
    setToggling(c.id);
    try {
      await adminApi.chatbots.toggle(c.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "chatbots"] });
      toast.success(c.isActive ? "Chatbot disabled" : "Chatbot enabled");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setToggling(null); }
  };

  const handleDuplicate = async (c: Chatbot) => {
    setDuplicating(c.id);
    try {
      await adminApi.chatbots.duplicate(c.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "chatbots"] });
      toast.success("Chatbot duplicated");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setDuplicating(null); }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-white">Chatbots</h1>
          <p className="text-sm text-white/40 mt-0.5">{chatbots?.length ?? 0} configured</p>
        </div>
        <Button size="sm" onClick={() => setEditing("new")}><Plus className="w-4 h-4 mr-1" />New Chatbot</Button>
      </div>

      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/25" />
        <input type="text" placeholder="Filter by name, slug, or model…" value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50" />
      </div>

      <div className="rounded-xl overflow-hidden" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        {isLoading ? (
          <div className="p-4 space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
        ) : !paginated.length ? (
          <p className="text-center text-white/30 text-sm py-12">{search ? "No matches." : "No chatbots yet."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-white/30">
                  <th className="text-left px-4 py-3 font-medium">Name</th>
                  <th className="text-left px-4 py-3 font-medium">Slug</th>
                  <th className="text-left px-4 py-3 font-medium">Provider / Model</th>
                  <th className="text-left px-4 py-3 font-medium">Temp / Top-P</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {paginated.map((c) => (
                  <tr key={c.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-medium text-white/90">{c.name}</td>
                    <td className="px-4 py-3 text-white/40 font-mono text-xs">{c.slug}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-1.5 text-xs text-white/50">
                        {c.providerId && (() => {
                          const h = providerHealth[c.providerId];
                          if (!h) return <span className="w-2 h-2 rounded-full bg-white/20 flex-shrink-0" title="Not checked" />;
                          if (h.loading) return <Loader2 className="w-2.5 h-2.5 text-white/30 animate-spin flex-shrink-0" />;
                          return h.ok
                            ? <span className="w-2 h-2 rounded-full bg-emerald-400 flex-shrink-0" title="Provider reachable" />
                            : <span className="w-2 h-2 rounded-full bg-red-400 flex-shrink-0" title={h.error ?? "Provider unreachable"} />;
                        })()}
                        {c.providerId ? (providerMap[c.providerId] ?? `#${c.providerId}`) : "—"}
                      </div>
                      <div className="text-[11px] text-white/30 font-mono">{c.model || "—"}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-white/40 font-mono">
                      {c.temperature} / {c.topP}
                    </td>
                    <td className="px-4 py-3"><StatusBadge active={c.isActive} /></td>
                    <td className="px-4 py-3">
                      <div className="flex items-center justify-end gap-1">
                        <button onClick={() => setLocation(`/admin2/test-console?chatbotId=${c.id}`)} title="Test in console"
                          className="p-1.5 rounded-lg text-white/40 hover:text-green-400 hover:bg-green-500/10 transition-colors">
                          <TestTube2 className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => handleToggle(c)} disabled={toggling === c.id} title={c.isActive ? "Disable" : "Enable"}
                          className="p-1.5 rounded-lg text-white/40 hover:text-amber-400 hover:bg-amber-500/10 transition-colors disabled:opacity-40">
                          {toggling === c.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                        </button>
                        <button onClick={() => handleDuplicate(c)} disabled={duplicating === c.id} title="Duplicate"
                          className="p-1.5 rounded-lg text-white/40 hover:text-blue-400 hover:bg-blue-500/10 transition-colors disabled:opacity-40">
                          {duplicating === c.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Copy className="w-3.5 h-3.5" />}
                        </button>
                        <button onClick={() => setEditing(c)} title="Edit"
                          className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.06] transition-colors">
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button onClick={() => setDeleting(c)} title="Delete"
                          className="p-1.5 rounded-lg text-white/40 hover:text-red-400 hover:bg-red-500/10 transition-colors">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
      </div>

      <Dialog open={!!editing} onOpenChange={(v) => { if (!v) closeEditing(); }}>
        <DialogContent className="max-w-xl bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
          <DialogHeader>
            <DialogTitle className="text-white">{editing === "new" ? "New Chatbot" : "Edit Chatbot"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <ChatbotForm
              initial={editing === "new" ? undefined : editing}
              providers={providers}
              onSave={handleSave}
              onCancel={closeEditing}
              saving={saving}
            />
          )}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={!!deleting}
        title={`Delete "${deleting?.name}"?`}
        description="This chatbot will be permanently removed."
        confirmLabel="Delete"
        loading={delPending}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}
