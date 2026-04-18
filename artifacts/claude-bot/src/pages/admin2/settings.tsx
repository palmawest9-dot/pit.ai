import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Save, Trash2, Plus, Loader2 } from "lucide-react";
import { adminApi, type AdminMe } from "@/lib/admin-api";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/admin2/ConfirmDialog";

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
    <div className="flex items-start gap-3 py-3 px-4 border-b border-white/[0.04] last:border-0">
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
      <div className="flex items-center gap-1 shrink-0">
        {editing ? (
          <>
            <button onClick={save} disabled={saving}
              className="p-1.5 rounded text-green-400 hover:bg-green-500/10 disabled:opacity-40">
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
            </button>
            <button onClick={() => setEditing(false)}
              className="p-1.5 rounded text-white/30 hover:text-white hover:bg-white/[0.05]">
              ✕
            </button>
          </>
        ) : null}
        <button onClick={() => onDelete(settingKey)}
          className="p-1.5 rounded text-white/20 hover:text-red-400 hover:bg-red-500/10 transition-colors">
          <Trash2 className="w-3.5 h-3.5" />
        </button>
      </div>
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

  const entries = Object.entries(settings ?? {});

  return (
    <div className="p-6 max-w-3xl mx-auto">
      <div className="mb-5">
        <h1 className="text-xl font-semibold text-white">App Settings</h1>
        <p className="text-sm text-white/40 mt-0.5">Global key-value configuration. Click a value to edit.</p>
      </div>

      <div className="rounded-xl overflow-hidden mb-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
          <span className="text-sm font-medium text-white/60">{entries.length} settings</span>
        </div>

        {isLoading ? (
          <div className="p-4 space-y-2">{Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-9 rounded-lg" />)}</div>
        ) : entries.length === 0 ? (
          <p className="text-center text-white/30 text-sm py-10">No settings yet.</p>
        ) : (
          entries.map(([k, v]) => (
            <SettingRow key={k} settingKey={k} value={v} onSave={handleSave} onDelete={setDeletingKey} />
          ))
        )}
      </div>

      {/* Add new setting */}
      <div className="rounded-xl p-4" style={{ background: "rgba(255,255,255,0.03)", border: "1px solid rgba(255,255,255,0.07)" }}>
        <p className="text-xs font-medium text-white/50 mb-3 uppercase tracking-wider">Add Setting</p>
        <div className="flex gap-2">
          <input placeholder="key.name" value={addKey} onChange={(e) => setAddKey(e.target.value)}
            className="flex-1 bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono" />
          <input placeholder="value (JSON or string)" value={addVal} onChange={(e) => setAddVal(e.target.value)}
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
