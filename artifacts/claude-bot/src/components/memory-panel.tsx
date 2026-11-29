import { useEffect, useRef, useState } from "react";
import { Brain, Loader2, X, Pencil } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { PromptCard } from "@/components/code-block";

const MAX_MEMORY = 1500;

type MemoryResponse = { memory: string; autoEnabled: boolean };
type Mode = "view" | "edit" | "confirmClear";

export function MemoryPanel({
  onClose,
  showClose = true,
}: {
  onClose: () => void;
  showClose?: boolean;
}) {
  const { toast } = useToast();
  const [draft, setDraft] = useState("");
  const [original, setOriginal] = useState("");
  const [autoEnabled, setAutoEnabled] = useState(true);
  const [autoSaving, setAutoSaving] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mode, setMode] = useState<Mode>("view");
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const res = await fetch("/api/memory", { credentials: "same-origin" });
        if (!res.ok) throw new Error("load failed");
        const data = (await res.json()) as MemoryResponse;
        if (!mounted) return;
        setDraft(data.memory ?? "");
        setOriginal(data.memory ?? "");
        setAutoEnabled(data.autoEnabled ?? true);
      } catch {
        /* ignore */
      } finally {
        if (mounted) setLoading(false);
      }
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const handleToggleAuto = async () => {
    const next = !autoEnabled;
    setAutoSaving(true);
    // Optimistic
    setAutoEnabled(next);
    try {
      const res = await fetch("/api/memory", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoEnabled: next }),
      });
      if (!res.ok) throw new Error("toggle failed");
      const data = (await res.json()) as MemoryResponse;
      setAutoEnabled(data.autoEnabled ?? next);
      toast({
        title: next ? "Auto-learn turned on" : "Auto-learn turned off",
        description: next
          ? "I'll quietly remember useful facts as we chat."
          : "I'll only remember what you write here manually.",
        duration: 3000,
      });
    } catch {
      // Roll back on failure
      setAutoEnabled(!next);
      toast({ title: "Failed to update setting", variant: "destructive", duration: 3000 });
    } finally {
      setAutoSaving(false);
    }
  };

  useEffect(() => {
    if (mode === "edit") {
      setTimeout(() => textareaRef.current?.focus(), 60);
    }
  }, [mode]);

  const isDirty = draft !== original;
  const hasMemory = original.trim().length > 0;

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/memory", {
        method: "PUT",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ memory: draft.slice(0, MAX_MEMORY) }),
      });
      if (!res.ok) throw new Error("save failed");
      const data = (await res.json()) as MemoryResponse;
      setDraft(data.memory ?? "");
      setOriginal(data.memory ?? "");
      setMode("view");
      toast({ title: "Memory saved", duration: 2500 });
    } catch {
      toast({ title: "Failed to save memory", variant: "destructive", duration: 3000 });
    } finally {
      setSaving(false);
    }
  };

  const handleClearConfirmed = async () => {
    setSaving(true);
    try {
      const res = await fetch("/api/memory", {
        method: "DELETE",
        credentials: "same-origin",
      });
      if (!res.ok) throw new Error("clear failed");
      setDraft("");
      setOriginal("");
      setMode("view");
      toast({ title: "Memory cleared", duration: 2500 });
    } catch {
      toast({ title: "Failed to clear memory", variant: "destructive", duration: 3000 });
    } finally {
      setSaving(false);
    }
  };

  const cancelEdit = () => {
    setDraft(original);
    setMode("view");
  };

  return (
    <div className="px-3 pb-3 flex flex-col gap-3 relative" data-testid="panel-memory">
      <div
        className="rounded-2xl p-3 flex flex-col gap-2 relative overflow-hidden"
        style={{
          background: "rgba(255,255,255,0.035)",
          border: "1px solid rgba(236,72,153,0.22)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          boxShadow:
            "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(236,72,153,0.14)",
        }}
      >
        <div
          aria-hidden
          className="pointer-events-none absolute -top-16 left-1/2 -translate-x-1/2 w-56 h-32 rounded-full"
          style={{
            background:
              "radial-gradient(50% 50% at 50% 50%, rgba(236,72,153,0.18), transparent 70%)",
            filter: "blur(20px)",
          }}
        />

        <div className="flex items-center justify-between relative">
          <p className="text-xs font-semibold text-[#d3d7dd] flex items-center gap-1.5">
            <Brain className="w-3.5 h-3.5 text-pink-300" /> Memory
          </p>
          {showClose && (
            <button
              onClick={onClose}
              className="p-1 rounded-lg text-white/30 hover:text-white/70 hover:bg-white/5 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <p className="text-[11px] text-white/45 leading-snug">
          Facts every model remembers about you across chats &amp; Telegram.
          {autoEnabled
            ? " I update this automatically as we talk."
            : " Auto-learn is off — I'll only remember what you set here."}
        </p>

        {/* Auto-learn toggle */}
        <div
          className="flex items-center justify-between gap-3 rounded-xl px-3 py-2 relative"
          style={{
            background: "rgba(255,255,255,0.04)",
            border: "1px solid rgba(255,255,255,0.08)",
            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
          }}
        >
          <div className="flex flex-col min-w-0">
            <p className="text-[11px] font-semibold text-[#d3d7dd]">Auto-learn</p>
            <p className="text-[10px] text-white/40 leading-snug">
              Let Pit AI quietly extract facts after each reply.
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={autoEnabled}
            disabled={autoSaving || loading}
            onClick={handleToggleAuto}
            data-testid="switch-memory-auto"
            className="relative shrink-0 w-9 h-5 rounded-full transition-colors duration-200 disabled:opacity-50"
            style={{
              background: autoEnabled
                ? "linear-gradient(135deg, #db2777, #ec4899)"
                : "rgba(255,255,255,0.12)",
              border: "1px solid rgba(255,255,255,0.10)",
              boxShadow: autoEnabled
                ? "inset 0 1px 0 rgba(255,255,255,0.18), 0 4px 12px rgba(219,39,119,0.28)"
                : "inset 0 1px 0 rgba(255,255,255,0.06)",
            }}
          >
            <span
              className="absolute top-[1px] w-[17px] h-[17px] rounded-full bg-white transition-transform duration-200"
              style={{
                transform: autoEnabled ? "translateX(19px)" : "translateX(1px)",
                boxShadow: "0 1px 3px rgba(0,0,0,0.35)",
              }}
            />
          </button>
        </div>

        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="w-4 h-4 animate-spin text-white/40" />
          </div>
        ) : mode === "view" ? (
          <>
            {hasMemory ? (
              // Read-only saved-memory preview with copy-to-clipboard.
              // Edit/Clear controls below remain the source of truth for mutating memory.
              <div data-testid="text-memory-view">
                <PromptCard
                  code={original}
                  title="Saved memory"
                  maxHeight={200}
                />
              </div>
            ) : (
              <div
                className="text-sm text-white/85 leading-relaxed whitespace-pre-wrap min-h-[140px]"
                style={{
                  background: "rgba(255,255,255,0.04)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  borderRadius: "12px",
                  padding: "10px 12px",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
                }}
                data-testid="text-memory-view"
              >
                <span className="text-white/35 italic">
                  (empty — I'll learn things about you as we chat)
                </span>
              </div>
            )}

            <div className="flex items-center gap-2">
              {hasMemory && (
                <button
                  onClick={() => setMode("confirmClear")}
                  className="text-xs text-white/35 hover:text-red-400 transition-colors px-1"
                  data-testid="button-memory-clear"
                >
                  Clear
                </button>
              )}
              <div className="flex-1" />
              <button
                onClick={() => setMode("edit")}
                data-testid="button-memory-edit"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-white transition-all hover:brightness-110 active:scale-[0.98] flex items-center gap-1.5"
                style={{
                  background: "linear-gradient(135deg, #db2777, #ec4899)",
                  border: "1px solid rgba(236,72,153,0.4)",
                  boxShadow:
                    "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(219,39,119,0.3)",
                }}
              >
                <Pencil className="w-3 h-3" /> Edit
              </button>
            </div>
          </>
        ) : mode === "confirmClear" ? (
          <>
            <p className="text-xs text-white/75 leading-relaxed py-2">
              Clear everything I know about you? This can't be undone.
            </p>
            <div className="flex items-center gap-2 justify-end">
              <button
                onClick={() => setMode("view")}
                disabled={saving}
                className="px-3 py-1.5 rounded-lg text-xs text-white/60 hover:text-white/85 transition-colors"
                style={{
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.08)",
                }}
                data-testid="button-memory-clear-cancel"
              >
                Cancel
              </button>
              <button
                onClick={handleClearConfirmed}
                disabled={saving}
                data-testid="button-memory-clear-confirm"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-white transition-all hover:brightness-110 disabled:opacity-50"
                style={{
                  background: "linear-gradient(135deg, #b91c1c, #ef4444)",
                  border: "1px solid rgba(239,68,68,0.4)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(185,28,28,0.3)",
                }}
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Clear memory"}
              </button>
            </div>
          </>
        ) : (
          <>
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value.slice(0, MAX_MEMORY))}
              placeholder="(empty — I'll learn things as we chat)"
              className="w-full bg-transparent text-sm text-white/85 placeholder-white/25 outline-none leading-relaxed resize-none min-h-[160px]"
              style={{
                background: "rgba(255,255,255,0.04)",
                border: "1px solid rgba(255,255,255,0.09)",
                borderRadius: "12px",
                padding: "10px 12px",
                boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
              }}
              onFocus={(e) => {
                e.currentTarget.style.borderColor = "rgba(236,72,153,0.45)";
                e.currentTarget.style.boxShadow =
                  "inset 0 1px 0 rgba(255,255,255,0.04), 0 0 0 3px rgba(236,72,153,0.12)";
              }}
              onBlur={(e) => {
                e.currentTarget.style.borderColor = "rgba(255,255,255,0.09)";
                e.currentTarget.style.boxShadow = "inset 0 1px 0 rgba(255,255,255,0.04)";
              }}
              data-testid="textarea-memory"
            />

            <p className="text-right text-[10px] text-white/25">
              {draft.length} / {MAX_MEMORY}
            </p>

            <div className="flex items-center gap-2 justify-end">
              <button
                onClick={cancelEdit}
                disabled={saving}
                className="px-3 py-1.5 rounded-lg text-xs text-white/55 hover:text-white/85 transition-colors"
                style={{
                  background: "rgba(255,255,255,0.05)",
                  border: "1px solid rgba(255,255,255,0.08)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
                }}
                data-testid="button-memory-edit-cancel"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving || !isDirty}
                data-testid="button-memory-save"
                className="px-3 py-1.5 rounded-lg text-xs font-medium text-white transition-all disabled:opacity-40 hover:brightness-110 active:scale-[0.98]"
                style={{
                  background: "linear-gradient(135deg, #db2777, #ec4899)",
                  border: "1px solid rgba(236,72,153,0.4)",
                  boxShadow:
                    "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(219,39,119,0.3)",
                }}
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : "Save"}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
