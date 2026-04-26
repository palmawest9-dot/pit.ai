import { useEffect, useMemo, useState } from "react";
import { Bookmark, Pencil, AlertTriangle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  addUserPrompt,
  updateUserPrompt,
  useUserPrompts,
  PROMPT_CATEGORIES,
  DEFAULT_CATEGORY,
  type PromptCategory,
  type UserPrompt,
} from "@/lib/user-prompts";

type Props = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Pre-fill the content textarea (create mode). Ignored when editingPrompt is set. */
  initialContent?: string;
  /** When provided, the dialog enters edit mode and updates this prompt instead of adding a new one. */
  editingPrompt?: UserPrompt | null;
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
  initialContent = "",
  editingPrompt = null,
  onSaved,
}: Props) {
  const isEdit = editingPrompt !== null;
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [content, setContent] = useState(initialContent);
  const [category, setCategory] = useState<PromptCategory>(DEFAULT_CATEGORY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Live snapshot of user prompts so duplicate detection updates if another
  // tab adds/removes a prompt while this dialog is open.
  const allUserPrompts = useUserPrompts();

  // Reset every time the dialog opens. In edit mode we pre-fill from the
  // prompt being edited; in create mode we pre-fill content from the source
  // message and leave title/description blank.
  useEffect(() => {
    if (!open) return;
    if (editingPrompt) {
      setTitle(editingPrompt.title);
      setDescription(editingPrompt.description);
      setContent(editingPrompt.content);
      setCategory(editingPrompt.category);
    } else {
      setTitle("");
      setDescription("");
      setContent(initialContent);
      setCategory(DEFAULT_CATEGORY);
    }
    setError(null);
    setSaving(false);
  }, [open, initialContent, editingPrompt]);

  const titleTrimmed = title.trim();
  const contentTrimmed = content.trim();

  // Block save if another saved prompt has byte-identical (trimmed) content.
  // In edit mode we exclude the prompt being edited so re-saving without
  // changing the content is allowed.
  const duplicate = useMemo<UserPrompt | null>(() => {
    if (!contentTrimmed) return null;
    return (
      allUserPrompts.find(
        (p) =>
          p.id !== editingPrompt?.id && p.content.trim() === contentTrimmed,
      ) ?? null
    );
  }, [allUserPrompts, contentTrimmed, editingPrompt?.id]);

  const canSave =
    titleTrimmed.length > 0 &&
    contentTrimmed.length > 0 &&
    !saving &&
    !duplicate;

  const handleSave = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      if (isEdit && editingPrompt) {
        const updated = await updateUserPrompt(editingPrompt.id, {
          title: titleTrimmed,
          description: description.trim(),
          content, // preserve user's exact whitespace
          category,
        });
        if (!updated) {
          setSaving(false);
          setError(
            "This prompt no longer exists on the server. Close this dialog and save it as a new one instead.",
          );
          return;
        }
      } else {
        await addUserPrompt({
          title: titleTrimmed,
          description: description.trim(),
          content,
          category,
        });
      }
      onSaved?.();
      onOpenChange(false);
    } catch (e) {
      setSaving(false);
      setError(
        e instanceof Error
          ? e.message
          : "Couldn't save the prompt. Please try again.",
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
        data-testid={isEdit ? "dialog-edit-prompt" : "dialog-save-as-prompt"}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            {isEdit ? (
              <Pencil className="w-4 h-4 text-pink-400" aria-hidden="true" />
            ) : (
              <Bookmark className="w-4 h-4 text-pink-400" aria-hidden="true" />
            )}
            {isEdit ? "Edit prompt" : "Save as prompt"}
          </DialogTitle>
          <DialogDescription className="text-white/55 text-sm">
            {isEdit
              ? "Rename your prompt or update its description and content."
              : "Save this response to your prompt library so you can re-use it later."}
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

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-3">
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

            <div className="flex flex-col gap-1.5 sm:min-w-[10rem]">
              <label
                htmlFor="save-prompt-category"
                className="text-[11px] font-semibold uppercase tracking-wide text-white/60"
              >
                Category
              </label>
              <select
                id="save-prompt-category"
                value={category}
                onChange={(e) => setCategory(e.target.value as PromptCategory)}
                className="px-3 py-2 rounded-lg text-sm text-white outline-none transition-colors focus:border-pink-400/50 cursor-pointer"
                style={fieldStyle}
                data-testid="select-prompt-category"
              >
                {PROMPT_CATEGORIES.map((c) => (
                  <option
                    key={c.id}
                    value={c.id}
                    className="bg-[hsl(240_15%_10%)] text-white"
                  >
                    {c.label}
                  </option>
                ))}
              </select>
            </div>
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
              {isEdit
                ? "Edit the prompt content directly."
                : "Pre-filled from the message — edit freely before saving."}
            </p>
          </div>

          {duplicate && (
            <p
              className="flex items-start gap-2 text-xs text-amber-200/95 px-3 py-2 rounded-lg"
              style={{
                background: "rgba(251,191,36,0.08)",
                border: "1px solid rgba(251,191,36,0.3)",
              }}
              role="alert"
              data-testid="warning-duplicate-prompt"
            >
              <AlertTriangle
                className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-300"
                aria-hidden="true"
              />
              <span>
                Identical content is already saved as{" "}
                <strong className="font-semibold text-amber-100">
                  “{duplicate.title}”
                </strong>
                . Edit that prompt instead, or change the content here to save
                a new one.
              </span>
            </p>
          )}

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
            data-testid={
              isEdit
                ? "button-confirm-edit-prompt"
                : "button-confirm-save-prompt"
            }
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-all hover:brightness-110 active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:brightness-100"
            style={{
              background: "linear-gradient(135deg, #db2777, #ec4899)",
              border: "1px solid rgba(236,72,153,0.4)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(219,39,119,0.3)",
            }}
          >
            {isEdit ? (
              <>
                <Pencil className="w-3.5 h-3.5" aria-hidden="true" />
                Save changes
              </>
            ) : (
              <>
                <Bookmark className="w-3.5 h-3.5" aria-hidden="true" />
                Save to library
              </>
            )}
          </button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
