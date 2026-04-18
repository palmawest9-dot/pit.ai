import { useState, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Save, Trash2, Plus, Loader2, ChevronDown, ChevronRight } from "lucide-react";
import { adminApi, type AdminMe } from "@/lib/admin-api";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";

const GROUP_ORDER = ["global", "branding", "logging", "feature", "other"];
const GROUP_LABELS: Record<string, string> = {
  global: "Global Defaults",
  branding: "Branding",
  logging: "Logging",
  feature: "Feature Flags",
  other: "Other",
};

function groupKey(key: string): string {
  if (key.startsWith("branding.")) return "branding";
  if (key.startsWith("logging.") || key.startsWith("log.")) return "logging";
  if (key.startsWith("feature.") || key.startsWith("features.")) return "feature";
  if (key.startsWith("global.") || key.startsWith("default.")) return "global";
  return "other";
}

function SettingRow({ settingKey, value, onSave, onDelete }: {
  settingKey: string; value: unknown;
  onSave: (k: string, v: string) => Promise<void>;
  onDelete: (k: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState(typeof value === "string" ? value : JSON.stringify(value));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    setSaving(true);
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { parsed = text; }
    await onSave(settingKey, JSON.stringify(parsed));
    setSaving(false);
    setEditing(false);
  };

  return (
    <div className="flex items-start gap-3 py-3 px-4 border-b border-white/[0.04] last:border-0 group/row hover:bg-white/[0.015]">
      <div className="font-mono text-xs text-violet-300 pt-2 shrink-0 w-52 truncate" title={settingKey}>{settingKey}</div>
      <div className="flex-1 min-w-0">
        {editing ? (
          <input
            className="w-full bg-white/[0.04] border border-violet-500/30 rounded-lg px-3 py-1.5 text-sm text-white focus:outline-none font-mono"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") save(); if (e.key === "Escape") setEditing(false); }}
            autoFocus
          />
        ) : (
          <button onClick={() => setEditing(true)} className="text-sm text-white/60 font-mono truncate max-w-full text-left hover:text-white transition-colors">
            {typeof value === "string" ? value : JSON.stringify(value)}
          </button>
        )}
      </div>
      <div className="flex items-center gap-1 shrink-0 opacity-0 group-hover/row:opacity-100 transition-opacity">
        {editing ? (
          <>
            <button onClick={save} disabled={saving}
              className="p-1.5 rounded text-green-400 hover:bg-green-500/10 disabled:opacity-40">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            </button>
            <button onClick={() => setEditing(false)}
              className="p-1.5 rounded text-white/30 hover:text-white hover:bg-white/[0.05]">✕</button>
          </>
        ) : (
          <button onClick={() => setEditing(true)} className="p-1.5 rounded text-white/20 hover:text-white/60 hover:bg-white/[0.05]">
            <Save className="w-3 h-3" />
          </button>
        )}
        <button onClick={() => onDelete(settingKey)}
          className="p-1.5 rounded text-white/20 hover:text-red-400 hover:bg-red-500/10 transition-colors">
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

function SettingGroup({ label, entries, onSave, onDelete, defaultOpen = false }: {
  label: string; entries: [string, unknown][];
  onSave: (k: string, v: string) => Promise<void>;
  onDelete: (k: string) => void;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="rounded-xl overflow-hidden mb-3" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
      <button onClick={() => setOpen(v => !v)}
        className="w-full flex items-center justify-between px-4 py-3 border-b border-white/[0.06] hover:bg-white/[0.02] transition-colors text-left">
        <span className="text-sm font-medium text-white/70">{label}</span>
        <div className="flex items-center gap-2">
          <span className="text-[11px] text-white/30">{entries.length} setting{entries.length !== 1 ? "s" : ""}</span>
          {open ? <ChevronDown className="w-3.5 h-3.5 text-white/30" /> : <ChevronRight className="w-3.5 h-3.5 text-white/30" />}
        </div>
      </button>
      {open && (
        entries.length === 0 ? (
          <p className="text-center text-white/20 text-xs py-6">Empty group</p>
        ) : (
          entries.map(([k, v]) => (
            <SettingRow key={k} settingKey={k} value={v} onSave={onSave} onDelete={onDelete} />
          ))
        )
      )}
    </div>
  );
}

export default function SettingsPage({ me: _me }: { me: AdminMe }) {
  const qc = useQueryClient();
  const { data: settings, isLoading } = useQuery({ queryKey: ["admin2", "settings"], queryFn: adminApi.settings.list });

  const [deletingKey, setDeletingKey] = useState<string | null>(null);
  const [delPending, setDelPending] = useState(false);
  const [addKey, setAddKey] = useState("");
  const [addVal, setAddVal] = useState("");
  const [addSaving, setAddSaving] = useState(false);

  const grouped = useMemo(() => {
    if (!settings) return {} as Record<string, [string, unknown][]>;
    const groups: Record<string, [string, unknown][]> = {};
    for (const [k, v] of Object.entries(settings)) {
      const g = groupKey(k);
      if (!groups[g]) groups[g] = [];
      groups[g].push([k, v]);
    }
    return groups;
  }, [settings]);

  const handleSave = async (key: string, valueJson: string) => {
    let parsed: unknown;
    try { parsed = JSON.parse(valueJson); } catch { parsed = valueJson; }
    try {
      await adminApi.settings.set(key, parsed);
      await qc.invalidateQueries({ queryKey: ["admin2", "settings"] });
      toast.success(`Saved "${key}"`);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
  };

  const handleDelete = async () => {
    if (!deletingKey) return;
    setDelPending(true);
    try {
      await adminApi.settings.delete(deletingKey);
      await qc.invalidateQueries({ queryKey: ["admin2", "settings"] });
      toast.success(`Deleted "${deletingKey}"`);
      setDeletingKey(null);
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setDelPending(false); }
  };

  const handleAdd = async () => {
    if (!addKey.trim()) { toast.error("Key is required"); return; }
    setAddSaving(true);
    try {
      let parsed: unknown;
      try { parsed = JSON.parse(addVal); } catch { parsed = addVal; }
      await adminApi.settings.set(addKey.trim(), parsed);
      await qc.invalidateQueries({ queryKey: ["admin2", "settings"] });
      toast.success(`Added "${addKey}"`);
      setAddKey("");
      setAddVal("");
    } catch (e) { toast.error(e instanceof Error ? e.message : "Failed"); }
    finally { setAddSaving(false); }
  };

  const totalCount = settings ? Object.keys(settings).length : 0;

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-white">App Settings</h1>
        <p className="text-sm text-white/40 mt-0.5">{totalCount} setting{totalCount !== 1 ? "s" : ""} · click a value to edit</p>
      </div>

      {isLoading ? (
        <div className="space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-xl" />)}</div>
      ) : totalCount === 0 ? (
        <div className="rounded-xl p-8 text-center text-white/30 text-sm mb-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
          No settings yet.
        </div>
      ) : (
        GROUP_ORDER.filter(g => grouped[g]?.length).map((g) => (
          <SettingGroup key={g} label={GROUP_LABELS[g]} entries={grouped[g] ?? []} onSave={handleSave} onDelete={setDeletingKey} defaultOpen={g === "global" || g === "other"} />
        ))
      )}

      {/* Add new setting */}
      <div className="rounded-xl p-4 mt-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        <p className="text-xs font-medium text-white/50 mb-3 uppercase tracking-wider">Add Setting</p>
        <p className="text-[11px] text-white/30 mb-2">Use prefixes like <code className="text-violet-300/60">branding.</code>, <code className="text-violet-300/60">logging.</code>, <code className="text-violet-300/60">feature.</code> to auto-group.</p>
        <div className="flex gap-2">
          <input placeholder="key.name" value={addKey} onChange={(e) => setAddKey(e.target.value)}
            className="flex-1 bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono" />
          <input placeholder="value (JSON or string)" value={addVal} onChange={(e) => setAddVal(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleAdd(); }}
            className="flex-[2] bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono" />
          <Button size="sm" onClick={handleAdd} disabled={addSaving}>
            {addSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-4 h-4" />}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={!!deletingKey}
        title={`Delete "${deletingKey}"?`}
        description="This setting will be permanently removed."
        confirmLabel="Delete"
        loading={delPending}
        onConfirm={handleDelete}
        onCancel={() => setDeletingKey(null)}
      />
    </div>
  );
}
