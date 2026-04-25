import { useEffect, useState } from "react";
import { Bookmark } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { addUserPrompt } from "@/lib/user-prompts";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialContent: string;
  onSaved?: () => void;
};

const fieldStyle: React.CSSProperties = {
  background: "rgba(255,255,255,0.04)",
  border: "1px solid rgba(255,255,255,0.1)",
  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.04)",
};

export function SaveAsPromptDialog({
  open,
  onOpenChange,
  initialContent,
  onSaved,
}: Props) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState(initialContent);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Reset every time the dialog opens with a (potentially new) message.
  useEffect(() => {
    if (open) {
      setTitle("");
      setDescription("");
      setContent(initialContent);
      setError(null);
      setSaving(false);
    }
  }, [open, initialContent]);

  const titleTrimmed = title.trim();
  const contentTrimmed = content.trim();
  const canSave = titleTrimmed.length > 0 && contentTrimmed.length > 0 && !saving;

  const handleSave = () => {
    if (!canSave) return;
    setSaving(true);
    try {
      addUserPrompt({
        title: titleTrimmed,
        description: description.trim(),
        content, // preserve user's exact content (incl. trailing whitespace if intentional)
      });
      onSaved?.();
      onOpenChange(false);
    } catch {
      setSaving(false);
      setError(
        "Couldn't save — your browser storage may be full. Try removing old prompts.",
      );
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="text-white max-w-lg sm:max-w-xl"
        style={{
          background: "hsl(240 15% 7% / 0.98)",
          border: "1px solid rgba(255,255,255,0.08)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
        }}
        data-testid="dialog-save-as-prompt"
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Bookmark className="w-4 h-4 text-pink-400" aria-hidden="true" />
            Save as prompt
          </DialogTitle>
          <DialogDescription className="text-white/55 text-sm">
            Save this response to your prompt library so you can re-use it later.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-4 py-1">
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="save-prompt-title"
              className="text-[11px] font-semibold uppercase tracking-wide text-white/60"
            >
              Title
            </label>
            <input
              id="save-prompt-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              autoFocus
              placeholder="e.g. Senior code review"
              className="px-3 py-2 rounded-lg text-sm text-white placeholder-white/30 outline-none transition-colors focus:border-pink-400/50"
              style={fieldStyle}
              data-testid="input-prompt-title"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="save-prompt-description"
              className="text-[11px] font-semibold uppercase tracking-wide text-white/60"
            >
              Description{" "}
              <span className="text-white/35 normal-case font-normal">
                — optional
              </span>
            </label>
            <input
              id="save-prompt-description"
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What this prompt is for"
              className="px-3 py-2 rounded-lg text-sm text-white placeholder-white/30 outline-none transition-colors focus:border-pink-400/50"
              style={fieldStyle}
              data-testid="input-prompt-description"
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="save-prompt-content"
              className="text-[11px] font-semibold uppercase tracking-wide text-white/60"
            >
              Content
            </label>
            <textarea
              id="save-prompt-content"
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={8}
              className="px-3 py-2 rounded-lg text-sm text-white/90 placeholder-white/30 outline-none transition-colors focus:border-pink-400/50 font-mono leading-relaxed resize-y max-h-72"
              style={fieldStyle}
              data-testid="textarea-prompt-content"
            />
            <p className="text-[11px] text-white/35">
              Pre-filled from the message — edit freely before saving.
            </p>
          </div>

          {error && (
            <p
              className="text-xs text-red-300 px-3 py-2 rounded-lg"
              style={{
                background: "rgba(248,113,113,0.08)",
                border: "1px solid rgba(248,113,113,0.25)",
              }}
              role="alert"
            >
              {error}
            </p>
          )}
        </div>

        <DialogFooter className="gap-2 sm:gap-2">
          <button
            type="button"
            onClick={() => onOpenChange(false)}
            className="px-3.5 py-2 rounded-lg text-sm text-white/65 hover:text-white/90 hover:bg-white/[0.06] transition-colors"
            data-testid="button-cancel-save-prompt"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={!canSave}
            data-testid="button-confirm-save-prompt"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:brightness-100"
            style={{
              background: "linear-gradient(135deg, #db2777, #ec4899)",
              border: "1px solid rgba(236,72,153,0.4)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(219,39,119,0.3)",
            }}
          >
            <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
            Save to library
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
