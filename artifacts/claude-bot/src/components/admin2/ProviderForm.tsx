import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Eye, EyeOff } from "lucide-react";
import { adminApi, type Provider } from "@/lib/admin-api";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";

export type FormState = {
  providerName: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  isActive: boolean;
  notes: string;
  apiKey: string;
};

export const EMPTY_FORM: FormState = {
  providerName: "", label: "", baseUrl: "", defaultModel: "", isActive: true, notes: "", apiKey: "",
};

export function ProviderFormFields({ initial, onSave, onCancel, saving }: {
  initial?: Provider;
  onSave: (data: FormState) => void;
  onCancel: () => void;
  saving: boolean;
}) {
  const [form, setForm] = useState<FormState>(initial ? {
    providerName: initial.providerName,
    label:        initial.label,
    baseUrl:      initial.baseUrl,
    defaultModel: initial.defaultModel,
    isActive:     initial.isActive,
    notes:        initial.notes,
    apiKey:       "",
  } : EMPTY_FORM);
  const [showKey, setShowKey] = useState(false);

  const inp = (lbl: string, key: keyof FormState, placeholder = "", type = "text") => (
    <div>
      <label className="block text-xs text-white/50 mb-1">{lbl}</label>
      <input
        type={type}
        placeholder={placeholder}
        className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50"
        value={String(form[key])}
        onChange={e => setForm(f => ({ ...f, [key]: e.target.value }))}
      />
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3">
        {inp("Provider Name", "providerName", "openai")}
        {inp("Display Label", "label", "OpenAI")}
      </div>
      {inp("Base URL", "baseUrl", "https://api.openai.com/v1", "url")}
      {inp("Default Model", "defaultModel", "gpt-4o-mini")}

      <div>
        <label className="block text-xs text-white/50 mb-1">API Key</label>
        <div className="relative">
          <input
            type={showKey ? "text" : "password"}
            className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 pr-9 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono"
            placeholder={initial ? "Leave blank to keep current key" : "sk-..."}
            value={form.apiKey}
            onChange={e => setForm(f => ({ ...f, apiKey: e.target.value }))}
          />
          <button
            type="button"
            onClick={() => setShowKey(v => !v)}
            className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/30 hover:text-white/60"
          >
            {showKey ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      <div>
        <label className="block text-xs text-white/50 mb-1">Notes (optional)</label>
        <textarea
          rows={2}
          placeholder="Optional notes…"
          className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 resize-none"
          value={form.notes}
          onChange={e => setForm(f => ({ ...f, notes: e.target.value }))}
        />
      </div>

      <div className="flex items-center gap-2">
        <input
          type="checkbox"
          id="pfIsActive"
          checked={form.isActive}
          onChange={e => setForm(f => ({ ...f, isActive: e.target.checked }))}
          className="accent-violet-500"
        />
        <label htmlFor="pfIsActive" className="text-xs text-white/60">Active</label>
      </div>

      <DialogFooter>
        <Button variant="outline" size="sm" onClick={onCancel} disabled={saving} className="border-white/20 text-white/70">
          Cancel
        </Button>
        <Button size="sm" onClick={() => onSave(form)} disabled={saving}>
          {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
          {initial ? "Save changes" : "Create"}
        </Button>
      </DialogFooter>
    </div>
  );
}

export function RotateKeyDialog({ provider, onClose }: { provider: Provider; onClose: () => void }) {
  const [newKey, setNewKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [show, setShow] = useState(false);
  const qc = useQueryClient();

  const handleRotate = async () => {
    if (!newKey.trim()) { toast.error("New API key is required"); return; }
    setSaving(true);
    try {
      await adminApi.providers.rotate(provider.id, newKey);
      await qc.invalidateQueries({ queryKey: ["admin2", "providers"] });
      toast.success("API key updated");
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to rotate key");
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={v => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm bg-[hsl(240_15%_8%)] border-white/[0.12] text-white">
        <DialogHeader>
          <DialogTitle className="text-white">Change API Key — {provider.label}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 mt-1">
          <p className="text-xs text-white/50">Enter the new API key. The old key will be replaced immediately.</p>
          <div className="relative">
            <input
              type={show ? "text" : "password"}
              className="w-full bg-white/[0.04] border border-white/10 rounded-lg px-3 py-2 pr-9 text-sm text-white placeholder-white/20 focus:outline-none focus:border-violet-500/50 font-mono"
              placeholder="sk-..."
              value={newKey}
              onChange={e => setNewKey(e.target.value)}
            />
            <button
              type="button"
              onClick={() => setShow(v => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-white/30 hover:text-white/60"
            >
              {show ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose} disabled={saving} className="border-white/20 text-white/70">
            Cancel
          </Button>
          <Button size="sm" onClick={handleRotate} disabled={saving}>
            {saving && <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" />}
            Update Key
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
