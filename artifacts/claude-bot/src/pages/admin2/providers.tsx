import { useState, useMemo, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useLocation } from "wouter";
import { toast } from "sonner";
import { Plus, Pencil, Trash2, RotateCcw, Power, TestTube2, Loader2, Eye, EyeOff, Check, X, Search } from "lucide-react";
import { adminApi, type Provider, type AdminMe } from "@/lib/admin-api";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";
import { StatusBadge } from "@/components/admin2/StatusBadge";
import { MaskedKey } from "@/components/admin2/MaskedKey";
import { Pagination } from "@/components/admin2/Pagination";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter,
} from "@/components/ui/dialog";

const PAGE_SIZE = 10;

type FormState = {
  providerName: string; label: string; baseUrl: string;
  defaultModel: string; isActive: boolean; notes: string; apiKey: string;
};

const EMPTY_FORM: FormState = {
  providerName: "", label: "", baseUrl: "", defaultModel: "", isActive: true, notes: "", apiKey: "",
};

function ProviderForm({ initial, onSave, onCancel, saving }: {
  initial?: Provider; onSave: (data: FormState) => void; onCancel: () => void; saving: boolean;
}) {
  const [form, setForm] = useState<FormState>(initial ? {
    providerName: initial.providerName, label: initial.label, baseUrl: initial.baseUrl,
    defaultModel: initial.defaultModel, isActive: initial.isActive, notes: initial.notes, apiKey: "",
  } : EMPTY_FORM);
  const [showKey, setShowKey] = useState(false);

  const field = (label: string, key: keyof FormState, type = "text", placeholder = "") => (
    <div>
      <label className="block text-xs text-white/50 mb-1">{label}</label>
      {key === "notes" ? (
        <textarea
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 resize-none"
          rows={2} placeholder={placeholder}
          value={String(form[key])}
          onChange={(e) => setForm(f => ({ ...f, [key]: e.target.value }))}
        />
      ) : key === "apiKey" ? (
        <div className="relative">
          <input
            type={showKey ? "text" : "password"}
            className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 pr-9 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono"
            placeholder={initial ? "Leave blank to keep current key" : placeholder}
            value={String(form[key])}
            onChange={(e) => setForm(f => ({ ...f, [key]: e.target.value }))}
          />
          <button type="button" onClick={() => setShowKey(v => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/30 hover:text-white/60">
            {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      ) : (
        <input
          type={type} placeholder={placeholder}
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
          value={String(form[key])}
          onChange={(e) => setForm(f => ({ ...f, [key]: e.target.value }))}
        />
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {field("Provider Name", "providerName", "text", "openai")}
        {field("Label", "label", "text", "OpenAI")}
      </div>
      {field("Base URL", "baseUrl", "url", "https://api.openai.com/v1")}
      {field("Default Model", "defaultModel", "text", "gpt-4o-mini")}
      {field("API Key", "apiKey")}
      {field("Notes", "notes", "text", "Optional notes...")}
      <div className="flex items-center gap-2">
        <input type="checkbox" id="isActive" checked={form.isActive}
          onChange={(e) => setForm(f => ({ ...f, isActive: e.target.checked }))} className="accent-violet-500" />
        <label htmlFor="isActive" className="text-xs text-white/60">Active</label>
      </div>
      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving}
          className="border-white/20 text-white/70">Cancel</Button>
        <Button size="sm" onClick={() => onSave(form)} disabled={saving}>
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
          {initial ? "Save changes" : "Create"}
        </Button>
      </DialogFooter>
    </div>
  );
}

function RotateKeyDialog({ provider, onClose }: { provider: Provider; onClose: () => void }) {
  const [newKey, setNewKey] = useState("");
  const [saving, setSaving] = useState(false);
  const qc = useQueryClient();

  const handleRotate = async () => {
    if (!newKey.trim()) { toast.error("New API key is required"); return; }
    setSaving(true);
    try {
      await adminApi.providers.rotate(provider.id, newKey);
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      toast.success("API key rotated");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to rotate key");
    } finally { setSaving(false); }
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
        <DialogHeader>
          <DialogTitle className="text-white">Rotate API Key</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 mt-1">
          <p className="text-xs text-white/50">Enter the new API key for <strong>{provider.label}</strong>.</p>
          <input
            type="password"
            className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono"
            placeholder="sk-..."
            value={newKey}
            onChange={(e) => setNewKey(e.target.value)}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving}
            className="border-white/20 text-white/70">Cancel</Button>
          <Button size="sm" onClick={handleRotate} disabled={saving}>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
            Rotate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

interface ProvidersPageProps { me: AdminMe; initialEditing?: "new" | string; }

export default function ProvidersPage({ me: _me, initialEditing }: ProvidersPageProps) {
  const qc = useQueryClient();
  const [, setLocation] = useLocation();
  const { data: providers, isLoading } = useQuery({ queryKey: ["admin2", "providers"], queryFn: adminApi.providers.list });

  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Provider | null | "new">(null);
  const [deleting, setDeleting] = useState<Provider | null>(null);
  const [rotating, setRotating] = useState<Provider | null>(null);
  const [saving, setSaving] = useState(false);
  const [delPending, setDelPending] = useState(false);
  const [testing, setTesting] = useState<number | null>(null);
  const [testResults, setTestResults] = useState<Record<number, { ok: boolean; msg: string }>>({});
  const [toggling, setToggling] = useState<number | null>(null);

  useEffect(() => {
    if (!initialEditing || !providers) return;
    if (initialEditing === "new") { setEditing("new"); return; }
    const id = Number(initialEditing);
    const found = providers.find(p => p.id === id);
    if (found) setEditing(found);
  }, [initialEditing, providers]);

  const closeEditing = () => {
    setEditing(null);
    if (initialEditing) setLocation("/admin2/providers");
  };

  const filtered = useMemo(() => {
    if (!providers) return [];
    const q = search.toLowerCase();
    if (!q) return providers;
    return providers.filter(p => p.label.toLowerCase().includes(q) || p.providerName.toLowerCase().includes(q) || (p.defaultModel ?? "").toLowerCase().includes(q));
  }, [providers, search]);

  const paginated = useMemo(() => filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE), [filtered, page]);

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
      closeEditing();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to save");
    } finally { setSaving(false); }
  };

  const handleDelete = async () => {
    if (!deleting) return;
    setDelPending(true);
    try {
      await adminApi.providers.delete(deleting.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      toast.success("Provider deleted");
      setDeleting(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to delete");
    } finally { setDelPending(false); }
  };

  const handleTest = async (p: Provider) => {
    setTesting(p.id);
    try {
      const r = await adminApi.providers.test(p.id);
      setTestResults(prev => ({ ...prev, [p.id]: { ok: r.ok, msg: r.ok ? `HTTP ${r.status}` : (r.error ?? "Failed") } }));
    } catch (e) {
      setTestResults(prev => ({ ...prev, [p.id]: { ok: false, msg: e instanceof Error ? e.message : "Error" } }));
    } finally { setTesting(null); }
  };

  const handleToggle = async (p: Provider) => {
    setToggling(p.id);
    try {
      await adminApi.providers.toggle(p.id);
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      toast.success(p.isActive ? "Provider disabled" : "Provider enabled");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed");
    } finally { setToggling(null); }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto">
      <div className="flex items-center justify-between mb-5">
        <div>
          <h1 className="text-xl font-semibold text-white">AI Providers</h1>
          <p className="text-sm text-white/40 mt-0.5">{providers?.length ?? 0} configured</p>
        </div>
        <Button size="sm" onClick={() => setLocation("/admin2/providers/new")}>
          <Plus className="w-4 h-4 mr-1" />New Provider
        </Button>
      </div>

      {/* Search */}
      <div className="relative mb-4">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-white/25" />
        <input type="text" placeholder="Filter by name, provider type, or model…" value={search}
          onChange={(e) => { setSearch(e.target.value); setPage(1); }}
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg pl-8 pr-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50" />
      </div>

      <div className="rounded-xl overflow-hidden" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        {isLoading ? (
          <div className="p-4 space-y-3">{Array.from({ length: 3 }).map((_, i) => <Skeleton key={i} className="h-14 rounded-lg" />)}</div>
        ) : !filtered.length ? (
          <p className="text-center text-white/30 text-sm py-12">{search ? "No matches." : "No providers yet. Add one to get started."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-white/[0.06] text-[11px] uppercase tracking-wider text-white/30">
                  <th className="text-left px-4 py-3 font-medium">Name</th>
                  <th className="text-left px-4 py-3 font-medium">Base URL</th>
                  <th className="text-left px-4 py-3 font-medium">Model</th>
                  <th className="text-left px-4 py-3 font-medium">Key</th>
                  <th className="text-left px-4 py-3 font-medium">Status</th>
                  <th className="text-left px-4 py-3 font-medium">Updated</th>
                  <th className="text-right px-4 py-3 font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.04]">
                {paginated.map((p) => {
                  const testR = testResults[p.id];
                  return (
                    <tr key={p.id} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-3">
                        <div className="font-medium text-white/90">{p.label}</div>
                        <div className="text-[11px] text-white/35">{p.providerName}</div>
                      </td>
                      <td className="px-4 py-3 text-white/50 text-xs font-mono truncate max-w-[180px]">{p.baseUrl}</td>
                      <td className="px-4 py-3 text-white/60 text-xs">{p.defaultModel || "—"}</td>
                      <td className="px-4 py-3">
                        <MaskedKey value={p.apiKeyMasked} />
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge active={p.isActive} />
                        {testR && (
                          <div className={`mt-0.5 text-[10px] flex items-center gap-1 ${testR.ok ? "text-green-400" : "text-red-400"}`}>
                            {testR.ok ? <Check className="w-3 h-3" /> : <X className="w-3 h-3" />}
                            {testR.msg}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-white/30">
                        {new Date(p.updatedAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center justify-end gap-1">
                          <button onClick={() => handleTest(p)} disabled={testing === p.id}
                            title="Test connection"
                            className="p-1.5 rounded-lg text-white/40 hover:text-blue-400 hover:bg-blue-500/10 transition-colors disabled:opacity-40">
                            {testing === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <TestTube2 className="w-3.5 h-3.5" />}
                          </button>
                          <button onClick={() => handleToggle(p)} disabled={toggling === p.id}
                            title={p.isActive ? "Disable" : "Enable"}
                            className="p-1.5 rounded-lg text-white/40 hover:text-amber-400 hover:bg-amber-500/10 transition-colors disabled:opacity-40">
                            {toggling === p.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Power className="w-3.5 h-3.5" />}
                          </button>
                          <button onClick={() => setRotating(p)} title="Rotate key"
                            className="p-1.5 rounded-lg text-white/40 hover:text-violet-400 hover:bg-violet-500/10 transition-colors">
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => setLocation(`/admin2/providers/${p.id}`)} title="Edit"
                            className="p-1.5 rounded-lg text-white/40 hover:text-white hover:bg-white/[0.06] transition-colors">
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button onClick={() => setDeleting(p)} title="Delete"
                            className="p-1.5 rounded-lg text-white/40 hover:text-red-400 hover:bg-red-500/10 transition-colors">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pagination page={page} pageSize={PAGE_SIZE} total={filtered.length} onPage={setPage} />
      </div>

      {/* Create/Edit Dialog */}
      <Dialog open={!!editing} onOpenChange={(v) => { if (!v) closeEditing(); }}>
        <DialogContent className="max-w-lg bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
          <DialogHeader>
            <DialogTitle className="text-white">{editing === "new" ? "New Provider" : "Edit Provider"}</DialogTitle>
          </DialogHeader>
          {editing && (
            <ProviderForm
              initial={editing === "new" ? undefined : editing}
              onSave={handleSave}
              onCancel={closeEditing}
              saving={saving}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirm */}
      <ConfirmDialog
        open={!!deleting}
        title={`Delete "${deleting?.label}"?`}
        description="This will permanently remove the provider and its encrypted API key."
        confirmLabel="Delete"
        loading={delPending}
        onConfirm={handleDelete}
        onCancel={() => setDeleting(null)}
      />

      {/* Rotate Key Dialog */}
      {rotating && <RotateKeyDialog provider={rotating} onClose={() => setRotating(null)} />}
    </div>
  );
}
