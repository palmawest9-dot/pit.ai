import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, Copy, Power, Loader2, Search, TestTube2 } from "lucide-react";
import { adminApi, type Chatbot, type Provider, type AdminMe } from "@/lib/admin-api";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

type FormState = {
  name: string; slug: string; model: string; systemPrompt: string;
  providerId: string; isActive: boolean; temperature: string; topP: string; maxTokens: string;
};

function ChatbotForm({ initial, providers, onSave, onCancel, saving }: {
  initial?: Chatbot; providers: Provider[];
  onSave: (d: FormState) => void; onCancel: () => void; saving: boolean;
}) {
  const [form, setForm] = useState<FormState>({
    name: initial?.name ?? "",
    slug: initial?.slug ?? "",
    model: initial?.model ?? "",
    systemPrompt: initial?.systemPrompt ?? "",
    providerId: initial?.providerId != null ? String(initial.providerId) : "",
    isActive: initial?.isActive ?? true,
    temperature: initial?.temperature != null ? String(initial.temperature) : "0.7",
    topP: initial?.topP != null ? String(initial.topP) : "",
    maxTokens: initial?.maxTokens != null ? String(initial.maxTokens) : "2048",
  });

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

  return (
    <div className="space-y-3 max-h-[70vh] overflow-y-auto pr-1">
      <div className="grid grid-cols-2 gap-3">
        {inp("Name", "name", "text", "My Chatbot")}
        {inp("Slug", "slug", "text", "my-chatbot")}
      </div>
      <div>
        <label className="block text-xs text-white/50 mb-1">Provider</label>
        <select className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-violet-500/50"
          value={form.providerId}
          onChange={(e) => setForm(f => ({ ...f, providerId: e.target.value }))}>
          <option value="">— None —</option>
          {providers.map(p => <option key={p.id} value={String(p.id)}>{p.label}</option>)}
        </select>
      </div>
      {inp("Model", "model", "text", "gpt-4o-mini")}
      <div>
        <label className="block text-xs text-white/50 mb-1">System Prompt</label>
        <textarea className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 resize-none"
          rows={4} placeholder="You are a helpful assistant..."
          value={form.systemPrompt}
          onChange={(e) => setForm(f => ({ ...f, systemPrompt: e.target.value }))} />
      </div>
      <div className="grid grid-cols-3 gap-3">
        <div>
          <label className="block text-xs text-white/50 mb-1">Temperature <span className="text-white/25">{form.temperature || "—"}</span></label>
          <input type="range" min="0" max="2" step="0.05"
            className="w-full accent-violet-500"
            value={form.temperature || "0.7"}
            onChange={(e) => setForm(f => ({ ...f, temperature: e.target.value }))} />
        </div>
        <div>
          <label className="block text-xs text-white/50 mb-1">Top-P <span className="text-white/25">{form.topP || "default"}</span></label>
          <input type="range" min="0" max="1" step="0.05"
            className="w-full accent-violet-500"
            value={form.topP || "1"}
            onChange={(e) => setForm(f => ({ ...f, topP: e.target.value }))} />
        </div>
        {inp("Max Tokens", "maxTokens", "number", "2048")}
      </div>
      <div className="flex items-center gap-2">
        <input type="checkbox" id="cbActive" checked={form.isActive}
          onChange={(e) => setForm(f => ({ ...f, isActive: e.target.checked }))} className="accent-violet-500" />
        <label htmlFor="cbActive" className="text-xs text-white/60">Active</label>
      </div>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving} className="border-white/20 text-white/70">Cancel</Button>
        <Button size="sm" onClick={() => onSave(form)} disabled={saving}>
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
          {initial ? "Save changes" : "Create"}
        </Button>
      </DialogFooter>
    </div>
  );
}

export default function ChatbotsPage({ me: _me }: { me: AdminMe }) {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const { data: chatbots, isLoading } = useQuery({ queryKey: ["admin2", "chatbots"], queryFn: adminApi.chatbots.list });
  const { data: providers = [] } = useQuery({ queryKey: ["admin2", "providers"], queryFn: adminApi.providers.list });

  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Chatbot | null | "new">(null);
  const [deleting, setDeleting] = useState<Chatbot | null>(null);
  const [saving, setSaving] = useState(false);
  const [delPending, setDelPending] = useState(false);
  const [toggling, setToggling] = useState<number | null>(null);
  const [duplicating, setDuplicating] = useState<number | null>(null);

  const providerMap = Object.fromEntries(providers.map(p => [p.id, p.label]));

  const filtered = useMemo(() => {
    if (!chatbots) return [];
    const q = search.toLowerCase();
    if (!q) return chatbots;
    return chatbots.filter(c => c.name.toLowerCase().includes(q) || c.slug.toLowerCase().includes(q) || (c.model ?? "").toLowerCase().includes(q));
  }, [chatbots, search]);

  const handleSave = async (form: FormState) => {
    setSaving(true);
    try {
      const body = {
        name: form.name, slug: form.slug, model: form.model,
        systemPrompt: form.systemPrompt || null,
        providerId: form.providerId ? Number(form.providerId) : null,
        isActive: form.isActive,
        temperature: form.temperature ? Number(form.temperature) : null,
        topP: form.topP ? Number(form.topP) : null,
        maxTokens: form.maxTokens ? Number(form.maxTokens) : null,
      };
      if (editing === "new") { await adminApi.chatbots.create(body); toast.success("Chatbot created"); }
      else if (editing) { await adminApi.chatbots.update(editing.id, body); toast.success("Chatbot updated"); }
      await qc.invalidateQueries({ queryKey: ["admin2", "chatbots"] });
      setEditing(null);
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

      {/* Search */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/25" />
        <input type="text" placeholder="Filter by name, slug, or model…" value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50" />
      </div>

      <div className="rounded-xl overflow-hidden" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        {isLoading ? (
          <div className="p-4 space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
        ) : !filtered.length ? (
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
                {filtered.map((c) => (
                  <tr key={c.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-3 font-medium text-white/90">{c.name}</td>
                    <td className="px-4 py-3 text-white/40 font-mono text-xs">{c.slug}</td>
                    <td className="px-4 py-3">
                      <div className="text-xs text-white/50">{c.providerId ? (providerMap[c.providerId] ?? `#${c.providerId}`) : "—"}</div>
                      <div className="text-[11px] text-white/30 font-mono">{c.model || "—"}</div>
                    </td>
                    <td className="px-4 py-3 text-xs text-white/40 font-mono">
                      {c.temperature != null ? c.temperature : "—"} / {c.topP != null ? c.topP : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <span className={`inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full ${c.isActive ? "text-green-400 bg-green-500/10" : "text-white/30 bg-white/[0.04]"}`}>
                        <span className={`w-1.5 h-1.5 rounded-full ${c.isActive ? "bg-green-400" : "bg-white/20"}`} />
                        {c.isActive ? "Active" : "Inactive"}
                      </span>
                    </td>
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
      </div>

      <Dialog open={!!editing} onOpenChange={(v) => { if (!v) setEditing(null); }}>
        <DialogContent className="max-w-lg bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
          <DialogHeader>
            <DialogTitle className="text-white">{editing === "new" ? "New Chatbot" : "Edit Chatbot"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <ChatbotForm
              initial={editing === "new" ? undefined : editing}
              providers={providers}
              onSave={handleSave}
              onCancel={() => setEditing(null)}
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
