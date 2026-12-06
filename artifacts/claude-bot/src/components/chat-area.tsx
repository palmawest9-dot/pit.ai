import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Send, Sparkles, Loader2, Menu, ChevronDown, Bot,
  Paperclip, TrendingUp, PenLine, GraduationCap, Code2, Coffee, Mic, Asterisk, Square, CircleStop,
  Copy, Check, ThumbsUp, ThumbsDown, RefreshCw, Bookmark, KeyRound, ArrowUp,
} from "lucide-react";
import { ModelPicker, providerLabel, type ModelOption } from "@/components/model-picker";
import {
  useAvailableModels,
  useHiddenModels,
  useProviderGaps,
  modelKey,
  modelFamily,
  humanizeModelId,
  lastUsedModel,
  rememberModel,
  type ModelFamily,
} from "@/lib/provider-models";

/** Picker section tag for a family, used when a model is shown outside the picker. */
const FAMILY_TAG: Record<ModelFamily, string> = {
  anthropic: "Claude",
  openai: "GPT",
  gemini: "Gemini",
  openrouter: "Others",
};
import { useLocation } from "wouter";
import {
  useGetAnthropicConversation,
  getGetAnthropicConversationQueryKey,
  useListAnthropicMessages,
  getListAnthropicMessagesQueryKey,
  useUpdateAnthropicConversation,
  useCreateAnthropicConversation,
  getListAnthropicConversationsQueryKey,
  type UpdateAnthropicConversationBodyModel,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { useChatStream } from "@/hooks/use-chat-stream";
import { CodeBlock } from "@/components/code-block";
import { SaveAsPromptDialog } from "@/components/save-as-prompt-dialog";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useIsMobile } from "@/hooks/use-mobile";
import { useAuthModal } from "@/lib/auth-modal-context";
import { useAuth } from "@/lib/auth-context";
import {
  AssistantRuntimeProvider,
  ComposerPrimitive,
  MessagePrimitive,
  ThreadPrimitive,
  useAui,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
  type ThreadMessageLike,
} from "@assistant-ui/react";
import { stashPendingAttachment, takePendingAttachment } from "@/lib/pending-attachment";

const MODELS = [
  {
    id: "claude-opus-4-6",
    label: "Claude Opus 4.6",
    shortLabel: "Opus 4.6",
    desc: "Most powerful, ambitious tasks",
    tag: "Claude",
    badge: "best",
  },
  {
    id: "claude-sonnet-4-6",
    label: "Claude Sonnet 4.6",
    shortLabel: "Sonnet 4.6",
    desc: "Smartest everyday model",
    tag: "Claude",
    badge: "default",
  },
  {
    id: "claude-haiku-4-5",
    label: "Claude Haiku 4.5",
    shortLabel: "Haiku 4.5",
    desc: "Fast & affordable Claude",
    tag: "Claude",
  },
  {
    id: "openai/gpt-4o",
    label: "GPT-4o",
    shortLabel: "GPT-4o",
    desc: "OpenAI's flagship multimodal model",
    tag: "GPT",
    badge: "best",
  },
  {
    id: "openai/gpt-oss-120b:free",
    label: "GPT-OSS 120B",
    shortLabel: "GPT-OSS",
    desc: "Open-weights GPT, free via OpenRouter",
    // Served by the OpenRouter key, not the OpenAI one: tagging it GPT both hid
    // it behind the keyless-OpenRouter filter and masked the OpenAI copy.
    tag: "Others",
    badge: "free",
  },
  {
    id: "google/gemini-2.5-flash",
    label: "Gemini 2.5 Flash",
    shortLabel: "Gemini 2.5",
    desc: "Google's fast multimodal model",
    tag: "Gemini",
    badge: "new",
  },
  {
    id: "minimax/minimax-m2.5:free",
    label: "MiniMax M2.5",
    shortLabel: "MiniMax",
    desc: "Fast & conversational",
    tag: "Others",
    badge: "free",
  },
] as const;

const SECTION_ORDER = ["Claude", "GPT", "Gemini", "Others"] as const;

const DEFAULT_MODEL = MODELS[1]; // Claude Sonnet 4.6 — best balance for PC tasks & coding

const CATEGORY_PILLS = [
  { label: "Strategize", icon: TrendingUp, prompt: "Help me create a strategy for " },
  { label: "Write", icon: PenLine, prompt: "Help me write " },
  { label: "Learn", icon: GraduationCap, prompt: "Explain to me how " },
  { label: "Code", icon: Code2, prompt: "Help me write code for " },
  { label: "Life stuff", icon: Coffee, prompt: "Give me advice on " },
] as const;

function getGreeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

type ContentPart =
  | { kind: "text"; raw: string }
  | { kind: "block"; lang: string; code: string };

// Lang tag whitelist: letters/digits/+-#_, max 20 chars. Reused for both
// closed and streaming-open blocks so behavior is identical.
const LANG_TAG = /^[A-Za-z0-9+#_-]{1,20}$/;

function parseFenceTail(after: string, trimTrailingNewline: boolean) {
  // `after` is everything that follows an opening ```. Split off the language
  // tag (first line) from the body. For streaming-open blocks the body may be
  // empty, partial, or contain no newline yet — all valid.
  const firstBreak = after.indexOf("\n");
  const rawLang = firstBreak > -1 ? after.slice(0, firstBreak) : after;
  const body = firstBreak > -1 ? after.slice(firstBreak + 1) : "";
  const code = trimTrailingNewline ? body.replace(/\n$/, "") : body;
  const lang = rawLang.trim().match(LANG_TAG)?.[0] ?? "";
  return { lang, code };
}

function parseMessageContent(content: string): ContentPart[] {
  // First pass: split on CLOSED fenced blocks (```...```). Closed blocks are
  // captured greedily-non-greedy from left to right, so any unclosed ```
  // can only survive inside a non-block segment (typically the last one
  // during streaming, but we handle it for any segment defensively).
  const segments = content.split(/(```[\s\S]*?```)/g);
  const out: ContentPart[] = [];
  for (const seg of segments) {
    if (seg.startsWith("```") && seg.endsWith("```") && seg.length >= 6) {
      // Closed block — strip surrounding fences, then parse lang/body and
      // drop the conventional trailing newline.
      const { lang, code } = parseFenceTail(seg.slice(3, -3), true);
      out.push({ kind: "block", lang, code });
    } else if (seg) {
      // Text segment. May contain an unclosed opening fence (the AI is still
      // streaming the block). If so, render the in-progress block as a
      // CodeBlock immediately so users see the language badge and chrome
      // from the moment the fence opens — body fills in as chunks arrive.
      const openIdx = seg.indexOf("```");
      if (openIdx === -1) {
        out.push({ kind: "text", raw: seg });
      } else {
        if (openIdx > 0) {
          out.push({ kind: "text", raw: seg.slice(0, openIdx) });
        }
        // Streaming-open block: do NOT trim trailing newline (next chunk
        // may extend the body and a stripped newline would re-appear).
        const { lang, code } = parseFenceTail(seg.slice(openIdx + 3), false);
        out.push({ kind: "block", lang, code });
      }
    }
  }
  return out;
}

function MessageContent({ content }: { content: string }) {
  // Memoize so the parser doesn't re-run on every parent re-render — only when
  // the message content itself changes (matters during long streaming responses).
  const parts = useMemo(() => parseMessageContent(content), [content]);
  return (
    <div className="text-sm leading-relaxed whitespace-pre-wrap break-words">
      {parts.map((part, i) =>
        part.kind === "block" ? (
          <CodeBlock
            key={i}
            language={part.lang || undefined}
            code={part.code}
            className="my-3"
          />
        ) : (
          <span key={i}>{part.raw}</span>
        ),
      )}
    </div>
  );
}

function MessageActionBar({
  content,
  messageId,
  onRegenerate,
  onSaveAsPrompt,
  disabled,
}: {
  content: string;
  messageId: number;
  onRegenerate?: () => void;
  onSaveAsPrompt?: (content: string) => void;
  disabled?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const [liked, setLiked] = useState<"like" | "dislike" | null>(null);

  const copy = () => {
    navigator.clipboard.writeText(content).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  };

  const btnBase =
    "flex items-center justify-center w-7 h-7 rounded-lg transition-all duration-150 active:scale-[0.92]";
  const btnIdle = "text-white/25 hover:text-white/70 hover:bg-white/[0.06]";
  const btnActive = "text-[var(--kg-accent)] bg-[var(--kg-accent-soft)]";

  return (
    <div
      className="flex items-center gap-0.5 mt-1.5 ml-0.5"
      data-testid={`action-bar-${messageId}`}
    >
      {/* Copy */}
      <button onClick={copy} title="Copy" className={`${btnBase} ${copied ? "text-emerald-400" : btnIdle}`}>
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      </button>

      {/* Like */}
      <button
        onClick={() => setLiked((v) => (v === "like" ? null : "like"))}
        title="Good response"
        className={`${btnBase} ${liked === "like" ? btnActive : btnIdle}`}
      >
        <ThumbsUp className="w-3.5 h-3.5" />
      </button>

      {/* Dislike */}
      <button
        onClick={() => setLiked((v) => (v === "dislike" ? null : "dislike"))}
        title="Bad response"
        className={`${btnBase} ${liked === "dislike" ? "text-red-400 bg-red-500/10" : btnIdle}`}
      >
        <ThumbsDown className="w-3.5 h-3.5" />
      </button>

      {/* Regenerate */}
      {onRegenerate && (
        <button
          onClick={onRegenerate}
          disabled={disabled}
          title="Regenerate response"
          className={`${btnBase} ${btnIdle} disabled:opacity-30 disabled:cursor-not-allowed`}
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Save as prompt */}
      {onSaveAsPrompt && (
        <button
          onClick={() => onSaveAsPrompt(content)}
          title="Save as prompt"
          className={`${btnBase} ${btnIdle}`}
          data-testid={`button-save-as-prompt-${messageId}`}
        >
          <Bookmark className="w-3.5 h-3.5" />
        </button>
      )}
    </div>
  );
}

// ── Glassmorphic Model Switcher ──────────────────────────────────────────────
// Premium frosted-glass segmented control with sliding pill + staggered card
// reveal. Replaces the previous flat-list ModelRows.

const SECTION_GLOW: Record<(typeof SECTION_ORDER)[number], string> = {
  Claude: "rgba(232, 133, 106, 0.55)",   // warm coral (Anthropic-ish)
  GPT:    "rgba(16, 185, 129, 0.55)",    // emerald (OpenAI-ish)
  Gemini: "rgba(96, 165, 250, 0.55)",    // sky blue (Google-ish)
  Others: "rgba(167, 139, 250, 0.55)",   // violet
};

type SectionTag = (typeof SECTION_ORDER)[number];

const SECTION_META: Record<SectionTag, {
  provider: string;
  tagline: string;
  gradient: string; // for the hero preview tile
  initial: string;  // single-letter glyph
}> = {
  Claude: {
    provider: "Anthropic",
    tagline: "Built for thoughtful, long-form work",
    gradient: "linear-gradient(135deg, #ff8b6b 0%, #ff5e3a 50%, #c2410c 100%)",
    initial: "A",
  },
  GPT: {
    provider: "OpenAI",
    tagline: "Versatile generalist models",
    gradient: "linear-gradient(135deg, #34d399 0%, #10b981 50%, #047857 100%)",
    initial: "O",
  },
  Gemini: {
    provider: "Google",
    tagline: "Fast, multimodal, deeply integrated",
    gradient: "linear-gradient(135deg, #93c5fd 0%, #3b82f6 50%, #1d4ed8 100%)",
    initial: "G",
  },
  Others: {
    provider: "Community",
    tagline: "Open & experimental models",
    gradient: "linear-gradient(135deg, #c4b5fd 0%, #8b5cf6 50%, #6d28d9 100%)",
    initial: "C",
  },
};

type ModelBadge = "best" | "default" | "free" | "new";

const BADGE_LABELS: Record<ModelBadge, string> = {
  best: "best",
  default: "default",
  free: "free",
  new: "new",
};

function getBadge(m: ModelOption | undefined): ModelBadge | undefined {
  const b = m && "badge" in m ? (m.badge as string) : undefined;
  return b && Object.prototype.hasOwnProperty.call(BADGE_LABELS, b)
    ? (b as ModelBadge)
    : undefined;
}

function ModelRows({
  models,
  currentModelId,
  onSelect,
  rowMinHeight: _rowMinHeight = 54,
}: {
  models: readonly ModelOption[];
  currentModelId: string;
  onSelect: (id: string) => void;
  rowMinHeight?: number;
}) {
  const sections = useMemo(
    () =>
      SECTION_ORDER.map((tag) => ({
        tag,
        items: models.filter((m) => m.tag === tag),
      })).filter((s) => s.items.length > 0),
    [models]
  );

  // Default to the section that contains the current model.
  const initialTag =
    sections.find((s) => s.items.some((m) => m.id === currentModelId))?.tag ??
    sections[0]?.tag ??
    "Claude";
  const [activeTag, setActiveTag] = useState<typeof SECTION_ORDER[number]>(
    initialTag as typeof SECTION_ORDER[number]
  );

  // Measure each segment button so the sliding pill snaps to its exact
  // position/width even as labels grow or shrink.
  const segRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const [pill, setPill] = useState<{ x: number; w: number } | null>(null);

  useLayoutEffect(() => {
    const el = segRefs.current[activeTag];
    if (!el) return;
    const parent = el.parentElement;
    if (!parent) return;
    const pRect = parent.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    setPill({ x: r.left - pRect.left, w: r.width });
  }, [activeTag, sections.length]);

  const activeSection = sections.find((s) => s.tag === activeTag) ?? sections[0];
  const activeTagKey = activeSection.tag as SectionTag;
  const accent = SECTION_GLOW[activeTagKey];
  const meta = SECTION_META[activeTagKey];
  const accentSolid = accent.replace("0.55", "1");

  // Hero pill: "Active" if currently-selected model lives in this section,
  // otherwise show that selected model's badge so the user always sees state
  // for the model they're actually using.
  const currentModel = models.find((m) => m.id === currentModelId);
  const currentInSection = activeSection.items.some((m) => m.id === currentModelId);
  const currentBadge = currentModel ? getBadge(currentModel) : undefined;
  const heroPillLabel = currentInSection
    ? "active"
    : currentBadge
    ? BADGE_LABELS[currentBadge]
    : "browse";

  return (
    <div className="px-3 py-3 select-none">
      {/* ── Hero card (provider showcase) ────────────────────────────────── */}
      <motion.div
        key={`hero-${activeTagKey}`}
        initial={{ opacity: 0, y: -6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, ease: "easeOut" }}
        className="relative mb-3 rounded-2xl overflow-hidden"
        style={{
          background: "rgba(255,255,255,0.04)",
          border: `1px solid ${accent.replace("0.55", "0.22")}`,
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          boxShadow: `inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px ${accent.replace("0.55", "0.18")}`,
        }}
      >
        <div className="flex items-center gap-3 px-3 py-2.5">
          {/* Gradient preview tile */}
          <div
            className="w-11 h-11 shrink-0 rounded-xl relative overflow-hidden"
            style={{
              background: meta.gradient,
              boxShadow: `0 6px 18px ${accent.replace("0.55", "0.45")}, inset 0 1px 0 rgba(255,255,255,0.25)`,
            }}
          >
            <span
              className="pointer-events-none absolute inset-0"
              style={{
                background:
                  "radial-gradient(80% 60% at 30% 20%, rgba(255,255,255,0.45), transparent 60%)",
              }}
            />
            <span className="absolute inset-0 flex items-center justify-center text-white font-bold text-base tracking-tight drop-shadow">
              {meta.initial}
            </span>
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-[13px] font-semibold text-white leading-tight">
              {meta.provider}
            </p>
            <p className="text-[10.5px] text-white/50 mt-0.5 truncate">
              {meta.tagline}
            </p>
          </div>
          <span
            className="shrink-0 inline-flex items-center gap-1 text-[9px] font-bold uppercase tracking-wider px-2 py-1 rounded-full"
            style={{
              background: accent.replace("0.55", "0.18"),
              color: accentSolid,
              border: `1px solid ${accent.replace("0.55", "0.4")}`,
            }}
          >
            {currentInSection && (
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ background: accentSolid, boxShadow: `0 0 8px ${accentSolid}` }}
              />
            )}
            {heroPillLabel}
          </span>
        </div>
      </motion.div>

      {/* ── Segmented switcher ────────────────────────────────────────────── */}
      <div
        className="relative flex items-center gap-1 p-1 rounded-full"
        style={{
          background: "rgba(255,255,255,0.04)",
          border: "1px solid rgba(255,255,255,0.08)",
          backdropFilter: "blur(24px)",
          WebkitBackdropFilter: "blur(24px)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05), 0 8px 24px rgba(0,0,0,0.35)",
        }}
      >
        {pill && (
          <motion.div
            className="absolute top-1 bottom-1 rounded-full"
            initial={false}
            animate={{ x: pill.x, width: pill.w }}
            transition={{ type: "spring", stiffness: 380, damping: 32 }}
            style={{
              background:
                "linear-gradient(135deg, rgba(255,255,255,0.14), rgba(255,255,255,0.04))",
              border: "1px solid rgba(255,255,255,0.18)",
              boxShadow: `0 0 0 1px rgba(255,255,255,0.04), 0 6px 20px ${accent}`,
            }}
          />
        )}
        {sections.map((s) => {
          const isActive = s.tag === activeTag;
          return (
            <button
              key={s.tag}
              ref={(el) => {
                segRefs.current[s.tag] = el;
              }}
              onClick={() => setActiveTag(s.tag as typeof SECTION_ORDER[number])}
              className={cn(
                "relative z-10 flex-1 px-3 py-1.5 rounded-full text-[11px] font-semibold uppercase tracking-wider transition-colors duration-200",
                isActive ? "text-white" : "text-white/45 hover:text-white/70"
              )}
            >
              {s.tag}
            </button>
          );
        })}
      </div>

      {/* ── Card stack ────────────────────────────────────────────────────── */}
      <div className="mt-3 flex flex-col gap-2 min-h-[160px]">
        <AnimatePresence mode="wait">
          <motion.div
            key={activeTag}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
            className="flex flex-col gap-2"
          >
            {activeSection.items.map((m, i) => {
              const isActive = m.id === currentModelId;
              const badge = getBadge(m);
              const badgeLabel = badge ? BADGE_LABELS[badge] : undefined;
              return (
                <motion.button
                  key={m.id}
                  type="button"
                  onClick={() => onSelect(m.id)}
                  initial={{ opacity: 0, y: 10, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  transition={{
                    delay: i * 0.1,
                    type: "spring",
                    stiffness: 380,
                    damping: 28,
                  }}
                  whileHover={{ scale: 1.05 }}
                  whileTap={{ scale: 0.98 }}
                  className="group relative w-full text-left px-3 py-2 rounded-xl overflow-hidden"
                  style={{
                    background: isActive
                      ? `linear-gradient(135deg, ${accent.replace("0.55", "0.14")}, rgba(255,255,255,0.03))`
                      : "rgba(255,255,255,0.025)",
                    border: `1px solid ${isActive ? accent.replace("0.55", "0.4") : "rgba(255,255,255,0.07)"}`,
                    boxShadow: isActive
                      ? `0 6px 22px ${accent.replace("0.55", "0.22")}, inset 0 1px 0 rgba(255,255,255,0.06)`
                      : "inset 0 1px 0 rgba(255,255,255,0.04)",
                  }}
                >
                  {/* Hover lighting */}
                  <span
                    className="pointer-events-none absolute inset-0 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity duration-200"
                    style={{ border: "1px solid rgba(255,255,255,0.22)" }}
                  />

                  <div className="relative flex items-center gap-2.5">
                    {/* Glyph or pulsing dot */}
                    <div className="w-6 h-6 shrink-0 flex items-center justify-center">
                      {isActive ? (
                        <span className="relative flex w-2 h-2">
                          <span
                            className="absolute inline-flex h-full w-full rounded-full opacity-75"
                            style={{
                              background: accentSolid,
                              animation: "ping 1.6s cubic-bezier(0,0,0.2,1) infinite",
                            }}
                          />
                          <span
                            className="relative inline-flex rounded-full h-2 w-2"
                            style={{
                              background: accentSolid,
                              boxShadow: `0 0 10px ${accentSolid}`,
                            }}
                          />
                        </span>
                      ) : (
                        <span
                          className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold text-white/70"
                          style={{
                            background: accent.replace("0.55", "0.12"),
                            border: `1px solid ${accent.replace("0.55", "0.22")}`,
                          }}
                        >
                          {meta.initial}
                        </span>
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <p
                        className="text-[13px] font-semibold leading-tight truncate"
                        style={{
                          color: isActive ? "#fff" : "rgba(255,255,255,0.85)",
                          letterSpacing: "-0.01em",
                        }}
                      >
                        {m.label}
                      </p>
                      <p className="text-[10.5px] text-white/40 mt-0.5 truncate">
                        {m.desc}
                      </p>
                    </div>

                    {badgeLabel && (
                      <span
                        className="shrink-0 text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-full"
                        style={{
                          background: accent.replace("0.55", "0.18"),
                          color: accentSolid,
                          border: `1px solid ${accent.replace("0.55", "0.35")}`,
                        }}
                      >
                        {badgeLabel}
                      </span>
                    )}
                  </div>
                </motion.button>
              );
            })}
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

// The assistant-ui composer owns the text; this button only decides whether the
// thread may accept it, and keeps attachment-only sends working.
function ComposerSendButton({
  hasAttachment,
  disabled,
  onAttachmentOnly,
}: {
  hasAttachment: boolean;
  disabled: boolean;
  onAttachmentOnly: () => void;
}) {
  const aui = useAui();
  const text = useAuiState((s) => s.composer.text ?? "");
  const canSend = !disabled && (text.trim().length > 0 || hasAttachment);

  return (
    <button
      type="button"
      onClick={() => {
        if (text.trim()) aui.composer.send();
        else onAttachmentOnly();
      }}
      disabled={!canSend}
      data-testid="button-send"
      aria-label="Send message"
      className={cn(
        "kg-focus flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition-[background,transform] duration-150 active:translate-y-px disabled:cursor-not-allowed",
        canSend
          ? "bg-[var(--kg-accent)] text-[var(--kg-accent-ink)] hover:bg-[var(--kg-accent-hover)]"
          : "border border-[var(--kg-line)] text-[var(--kg-faint)] opacity-50"
      )}
    >
      <ArrowUp className="h-[18px] w-[18px]" />
    </button>
  );
}

// ── Welcome screen ────────────────────────────────────────────────────────────

const GUEST_DRAFT_KEY = "pit_guest_draft";
const STREAMING_MESSAGE_ID = "pit-streaming";

function WelcomeScreen({
  onOpenSidebar,
  sidebarOpen = true,
}: {
  onOpenSidebar: () => void;
  sidebarOpen?: boolean;
}) {
  const { status } = useAuth();
  const { requireAuth } = useAuthModal();
  // Restore any draft the guest had typed before signing in.
  const [input, setInput] = useState(() => {
    try {
      const raw = sessionStorage.getItem(GUEST_DRAFT_KEY);
      if (!raw) return "";
      const { content } = JSON.parse(raw) as { content?: string };
      return content ?? "";
    } catch {
      return "";
    }
  });
  const [welcomeModel, setWelcomeModel] = useState<string>(() => {
    try {
      const raw = sessionStorage.getItem(GUEST_DRAFT_KEY);
      if (raw) {
        const { model } = JSON.parse(raw) as { model?: string };
        if (model && MODELS.some((m) => m.id === model)) return model;
      }
    } catch {
      /* ignore */
    }
    // A new chat starts on the model picked last, not back on the default.
    return lastUsedModel() ?? DEFAULT_MODEL.id;
  });
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  // The guest composer stays usable while signed out: attaching a file never
  // opens a modal, and a send only raises a dismissible inline sign-in prompt.
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [signInPrompt, setSignInPrompt] = useState<{ content: string; model: string } | null>(null);
  // Focusing or typing as a guest raises the same inline prompt, so the rule is
  // visible before a send is attempted. Dismissing it keeps it quiet until the
  // guest actually tries to send.
  const [guestHint, setGuestHint] = useState(false);
  const guestHintDismissed = useRef(false);
  // The paperclip opens the native picker, which is invisible to a page check,
  // so the click is also acknowledged on the page.
  const [attachNotice, setAttachNotice] = useState<string | null>(null);
  const attachNoticeTimer = useRef<number | null>(null);
  const availableModels = useAvailableModels(MODELS);
  const hiddenModels = useHiddenModels(MODELS);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const createConversation = useCreateAnthropicConversation();
  const isMobile = useIsMobile();

  const selectedModel =
    availableModels.find((m) => m.id === welcomeModel) ?? availableModels[0] ?? DEFAULT_MODEL;

  // The model picked last may no longer be offered (its key was removed, or the
  // key cannot route it). A new chat starts on the first model that can answer
  // instead of opening on "NO KEY".
  useEffect(() => {
    if (availableModels.length === 0) return;
    if (availableModels.some((m) => m.id === welcomeModel)) return;
    setWelcomeModel(availableModels[0].id);
  }, [availableModels, welcomeModel]);

  // Escape closes the rail at every width and returns focus to its trigger —
  // previously this only ran on mobile, so desktop had no keyboard dismissal.
  useEffect(() => {
    if (!modelMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      setModelMenuOpen(false);
      modelBtnRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [modelMenuOpen]);

  useEffect(() => {
    return () => {
      if (attachNoticeTimer.current) window.clearTimeout(attachNoticeTimer.current);
    };
  }, []);

  // Pre-fill the input from a `?prompt=…` query param (e.g. the
  // "Send to Chat" button in the prompt library). We read it once on
  // mount, strip it from the URL so refreshing won't re-fill, then
  // focus the textarea with the caret at the end so the user can edit
  // or just hit Enter. We never auto-send.
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const prompt = params.get("prompt");
      if (!prompt) return;
      setInput(prompt);
      // Strip just the `prompt` param so a refresh won't re-fill, while
      // leaving any other query params or hash intact (no accidental
      // clobbering if more params are added on `/` later).
      params.delete("prompt");
      const remaining = params.toString();
      const cleanUrl =
        window.location.pathname +
        (remaining ? `?${remaining}` : "") +
        window.location.hash;
      window.history.replaceState(null, "", cleanUrl);
      // Wait for the textarea to be mounted before we touch it.
      setTimeout(() => {
        const ta = textareaRef.current;
        if (!ta) return;
        ta.focus();
        ta.setSelectionRange(prompt.length, prompt.length);
        ta.style.height = "auto";
        ta.style.height = Math.min(ta.scrollHeight, 160) + "px";
      }, 0);
    } catch {
      /* ignore — graceful degradation if URL parsing fails */
    }
    // Run once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Outside-click to close desktop dropdown only (mobile uses Sheet)
  useEffect(() => {
    if (!modelMenuOpen || isMobile) return;
    const handler = (e: MouseEvent) => {
      if (
        !modelBtnRef.current?.contains(e.target as Node) &&
        !dropdownRef.current?.contains(e.target as Node)
      ) {
        setModelMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [modelMenuOpen, isMobile]);

  const raiseGuestHint = () => {
    if (status !== "authenticated" && !guestHintDismissed.current) setGuestHint(true);
  };

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    raiseGuestHint();
    const el = e.target;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  };

  const announceAttach = (message: string) => {
    setAttachNotice(message);
    if (attachNoticeTimer.current) window.clearTimeout(attachNoticeTimer.current);
    attachNoticeTimer.current = window.setTimeout(() => setAttachNotice(null), 6000);
  };

  const handleAttachClick = () => {
    announceAttach(
      status === "authenticated"
        ? "File picker opened — choose a file to attach it to this message."
        : "File picker opened — choose a file to attach it. Nothing is sent until you sign in."
    );
    raiseGuestHint();
    fileInputRef.current?.click();
  };

  const dismissGuestPrompt = () => {
    guestHintDismissed.current = true;
    setGuestHint(false);
    setSignInPrompt(null);
  };

  const clearAttachment = () => {
    setAttachedFile(null);
    setPreviewUrl(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    setAttachedFile(file);
    setPreviewUrl(file.type.startsWith("image/") ? URL.createObjectURL(file) : null);
    setSignInPrompt(null);
  };

  const sendNow = (content: string, model: string, file: File | null = null) => {
    rememberModel(model);
    stashPendingAttachment(file);
    createConversation.mutate(
      { data: { title: (content || file?.name || "New chat").slice(0, 60) } },
      {
        onSuccess: (conv) => {
          // Only clear the guest draft and write the pending handoff after
          // the conversation is confirmed — otherwise a failed create would
          // wipe the user's typed message.
          sessionStorage.removeItem(GUEST_DRAFT_KEY);
          sessionStorage.setItem(
            "pit_pending",
            JSON.stringify({ content, model, convId: conv.id, expiresAt: Date.now() + 30_000 })
          );
          queryClient.invalidateQueries({ queryKey: getListAnthropicConversationsQueryKey() });
          setLocation(`/c/${conv.id}`);
        },
      }
    );
  };

  const handleSend = () => {
    if ((!input.trim() && !attachedFile) || createConversation.isPending) return;
    const content = input.trim();
    // Send the model the composer is actually showing: the carried-over last
    // model may have been dropped when its key went away.
    const model = selectedModel.id;

    if (status !== "authenticated") {
      // Persist the draft so it's still here after the user signs in, and show
      // an inline prompt instead of taking over the screen with a modal.
      sessionStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify({ content, model }));
      setSignInPrompt({ content, model });
      return;
    }

    sendNow(content, model, attachedFile);
    clearAttachment();
  };

  const signInAndSend = () => {
    const draft = signInPrompt;
    if (!draft) return;
    setSignInPrompt(null);
    requireAuth(() => sendNow(draft.content, draft.model, attachedFile), {
      intro: "Sign in to send your first message",
    });
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handlePill = (prompt: string) => {
    setInput(prompt);
    textareaRef.current?.focus();
    if (textareaRef.current) {
      textareaRef.current.style.height = "auto";
      textareaRef.current.style.height =
        Math.min(textareaRef.current.scrollHeight, 160) + "px";
    }
  };

  return (
    <main className="kg relative flex min-h-dvh flex-1 flex-col overflow-hidden">
      <div className="kg-grid pointer-events-none absolute inset-0" aria-hidden />

      {/* Top rail: navigation left, keyring right — always one glance away. */}
      <header className="relative z-20 flex items-center justify-between px-3 py-3 sm:px-5">
        {!sidebarOpen && (
          <button
            onClick={onOpenSidebar}
            aria-label="Open sidebar"
            title="Open sidebar"
            data-testid="open-sidebar"
            className="kg-btn kg-btn-ghost kg-focus w-11 px-0"
          >
            <Menu className="h-4 w-4" />
          </button>
        )}
        <nav
          aria-label="Breadcrumb"
          className="kg-mono hidden items-center gap-2 text-[10px] uppercase tracking-[0.2em] text-[var(--kg-faint)] sm:flex"
        >
          <span className="text-[var(--kg-muted)]">pit</span>
          <span aria-hidden>/</span>
          <span>chat</span>
        </nav>
        <div className="flex items-center gap-1.5">
          {/* The sidebar is a drawer on a phone, so its sign-in link is not
              reachable there: give the guest one in the rail as well. */}
          {status === "unauthenticated" && (
            <button
              onClick={() => requireAuth(() => {})}
              data-testid="welcome-signin"
              aria-label="Sign in to save your chats"
              className="kg-btn kg-btn-ghost kg-focus"
            >
              Sign in
            </button>
          )}
          <button
            onClick={() => setLocation("/keys")}
            className="kg-btn kg-btn-ghost kg-focus"
          >
            <KeyRound className="h-3.5 w-3.5" aria-hidden />
            API keys
          </button>
        </div>
      </header>

      <div
        aria-hidden={modelMenuOpen && isMobile ? true : undefined}
        className={`relative z-10 mx-auto flex w-full min-h-0 max-w-[768px] flex-1 flex-col justify-center gap-6 overflow-y-auto px-4 pb-10 pt-6 sm:px-6 ${
          modelMenuOpen && isMobile ? "invisible" : ""
        }`}
      >
        {/* ── Greeting: one quiet line, centred like a new chat ── */}
        <div className="kg-enter mx-auto w-full max-w-[640px] text-center">
          <span
            className="kg-mono mb-4 inline-flex items-center gap-2 rounded-full border border-[var(--kg-line)] px-3 py-1 text-[10.5px] uppercase tracking-[0.16em] text-[var(--kg-muted)]"
          >
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--kg-accent)]" aria-hidden />
            Bring your own key
          </span>
          <h1 className="text-balance text-[clamp(1.75rem,4.4vw,2.4rem)] font-semibold leading-[1.12] tracking-[-0.028em] text-[var(--kg-text)]">
            Your key. Your models. One quiet chat.
          </h1>
          <p className="mx-auto mt-3 max-w-[46ch] text-[14px] leading-relaxed text-[var(--kg-muted)] sm:text-[15px]">
            Keys stay masked on your server and the switcher in the composer
            always shows what is answering — four providers, no metering surprises.
          </p>
        </div>

        {/* ── Composer ── */}
        <div className="relative w-full">
          {/* Desktop: the rail sits above the composer, width-locked so it never
              spans a wall of text. It caps its own height and scrolls inside,
              keeping its footer visible. Mobile uses the sheet below. */}
          {modelMenuOpen && !isMobile && (
            <div
              ref={dropdownRef}
              className="kg-enter relative z-50 mb-2 w-[min(420px,100%)]"
            >
              <ModelPicker
                models={availableModels}
                hiddenModels={hiddenModels}
                guestPreview={status !== "authenticated"}
                currentModelId={welcomeModel}
                onSelect={(id) => {
                  setWelcomeModel(id);
                  rememberModel(id);
                  setModelMenuOpen(false);
                }}
                onManageKeys={() => setLocation("/keys")}
              />
            </div>
          )}

          <div className="group/composer relative mx-auto w-full max-w-[720px]">
            <div className="overflow-hidden rounded-[26px] border border-[var(--kg-line-strong)] bg-[var(--kg-surface)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--kg-accent-line)] focus-within:shadow-[0_0_0_3px_var(--kg-accent-soft)]">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp,.pdf,.txt,.md,.csv,.json,.yaml,.yml,.xml,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.php,.rb,.sh,.sql"
                className="hidden"
                onChange={handleFileChange}
              />
              {attachedFile && (
                <div className="mx-4 mt-3 flex w-fit max-w-[240px] items-center gap-2 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line-strong)] bg-[var(--kg-surface-2)] px-2 py-1.5">
                  {previewUrl ? (
                    <img src={previewUrl} alt="" className="h-7 w-7 shrink-0 rounded object-cover" />
                  ) : (
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--kg-muted)]" aria-hidden />
                  )}
                  <span className="truncate text-[12px] text-[var(--kg-muted)]">{attachedFile.name}</span>
                  <button
                    type="button"
                    onClick={clearAttachment}
                    aria-label="Remove attachment"
                    className="ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded text-[var(--kg-faint)] transition-colors hover:text-[var(--kg-text)]"
                  >
                    ×
                  </button>
                </div>
              )}
              <textarea
                ref={textareaRef}
                value={input}
                onChange={handleInput}
                onFocus={raiseGuestHint}
                onKeyDown={handleKeyDown}
                placeholder="Ask anything. Your key, your model."
                rows={3}
                data-testid="welcome-input"
                aria-label="Message Pit"
                className="max-h-40 min-h-[60px] w-full resize-none bg-transparent px-4 pt-4 pb-1 text-[15px] leading-relaxed text-[var(--kg-text)] outline-none placeholder:text-[var(--kg-faint)]"
              />

              <div className="flex items-center justify-between gap-2 px-2.5 pb-2.5 pt-1">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={handleAttachClick}
                    aria-label="Attach a file"
                    title="Attach a file"
                    className="kg-focus flex h-10 w-10 items-center justify-center rounded-full text-[var(--kg-muted)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
                  >
                    <Paperclip className="h-[18px] w-[18px]" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  {/* Model rail: provider + model, one keystroke away. */}
                  <button
                    ref={modelBtnRef}
                    type="button"
                    onClick={() => setModelMenuOpen((v) => !v)}
                    aria-haspopup="listbox"
                    aria-expanded={modelMenuOpen}
                    aria-label={
                      availableModels.length === 0
                        ? "No key"
                        : `${providerLabel(selectedModel.tag).toUpperCase()} ${selectedModel.shortLabel}`
                    }
                    data-testid="button-model-picker"
                    className={cn(
                      "kg-focus flex min-h-[40px] items-center gap-2 rounded-full border px-3 transition-colors",
                      modelMenuOpen
                        ? "border-[var(--kg-accent-line)] bg-[var(--kg-accent-soft)]"
                        : "border-transparent bg-transparent hover:bg-[var(--kg-surface-2)]"
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 shrink-0 rounded-full",
                        availableModels.length === 0
                          ? "bg-[var(--kg-danger)]"
                          : "bg-[var(--kg-accent)]"
                      )}
                      aria-hidden
                    />
                    {availableModels.length === 0 ? (
                      <span
                        className="kg-mono hidden text-[10px] uppercase tracking-[0.12em] text-[var(--kg-danger)] sm:inline"
                        title="No API key is configured yet — add one on the Keys screen"
                      >
                        No key
                      </span>
                    ) : (
                      <span className="kg-mono hidden text-[10px] uppercase tracking-[0.12em] text-[var(--kg-faint)] sm:inline">
                        {providerLabel(selectedModel.tag)}
                      </span>
                    )}
                    <span className="text-[12.5px] font-medium text-[var(--kg-text)]">
                      {availableModels.length === 0 ? "Add a key" : selectedModel.shortLabel}
                    </span>
                    <ChevronDown
                      className={cn(
                        "h-3 w-3 text-[var(--kg-faint)] transition-transform duration-200",
                        modelMenuOpen && "rotate-180"
                      )}
                      aria-hidden
                    />
                  </button>

                  {input.trim() || attachedFile ? (
                    <button
                      onClick={handleSend}
                      disabled={createConversation.isPending}
                      data-testid="button-send"
                      aria-label="Send message"
                      className="kg-focus flex h-10 w-10 items-center justify-center rounded-full bg-[var(--kg-accent)] text-[var(--kg-accent-ink)] transition-[background,transform] duration-150 hover:bg-[var(--kg-accent-hover)] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      {createConversation.isPending ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <ArrowUp className="h-[18px] w-[18px]" />
                      )}
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-label="Voice input"
                      className="kg-focus flex h-10 w-10 items-center justify-center rounded-full text-[var(--kg-muted)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
                    >
                      <Mic className="h-[18px] w-[18px]" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Signed-out sends prompt in place, without a modal: the composer,
              the draft and any attached file all stay usable underneath. */}
          {(signInPrompt || guestHint) && status !== "authenticated" && (
            <div
              role="status"
              data-testid="inline-signin-prompt"
              className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line-strong)] bg-[var(--kg-surface)] px-3 py-2"
            >
              <span className="text-[12.5px] text-[var(--kg-muted)]">
                Sign in to send. Your draft and attachment are kept.
              </span>
              <button
                type="button"
                onClick={
                  signInPrompt
                    ? signInAndSend
                    : () => requireAuth(() => {}, { intro: "Sign in to send" })
                }
                className="kg-focus rounded-[var(--kg-radius-sm)] px-1 text-[12.5px] font-medium text-[var(--kg-accent)] underline-offset-4 hover:underline"
              >
                Sign in
              </button>
              <button
                type="button"
                onClick={dismissGuestPrompt}
                aria-label="Dismiss sign-in prompt"
                className="kg-focus ml-auto flex h-8 w-8 items-center justify-center rounded-[var(--kg-radius-sm)] text-[var(--kg-faint)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
              >
                ×
              </button>
            </div>
          )}

          {attachNotice && (
            <p
              role="status"
              data-testid="attach-notice"
              className="mt-2 text-[12px] leading-relaxed text-[var(--kg-muted)]"
            >
              {attachNotice}
            </p>
          )}
        </div>

        {/* ── Suggestions + keyring footer ── */}
        <div className="mx-auto w-full max-w-[720px] space-y-4">
          <div className="flex flex-wrap justify-center gap-2">
            {CATEGORY_PILLS.map(({ label, icon: Icon, prompt }) => (
              <button
                key={label}
                type="button"
                onClick={() => handlePill(prompt)}
                className="kg-focus flex min-h-[38px] items-center gap-2 rounded-full border border-[var(--kg-line)] bg-transparent px-3.5 text-[12.5px] text-[var(--kg-muted)] transition-colors duration-150 hover:border-[var(--kg-line-strong)] hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)] active:translate-y-px"
              >
                <Icon className="h-3.5 w-3.5 text-[var(--kg-faint)]" aria-hidden />
                {label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-[11px] text-[var(--kg-faint)]">
            <p className="kg-mono flex items-center gap-2 uppercase tracking-[0.14em]">
              <KeyRound className="h-3 w-3" aria-hidden />
              anthropic · openai · gemini
            </p>
            <span aria-hidden className="text-[var(--kg-line-strong)]">·</span>
            <button
              onClick={() => setLocation("/keys")}
              className="kg-link kg-focus kg-mono inline-flex min-h-[32px] items-center gap-1.5 rounded-sm uppercase tracking-[0.14em]"
            >
              Manage keys
              <span aria-hidden>→</span>
            </button>
            <span aria-hidden className="text-[var(--kg-line-strong)]">·</span>
            <span>Pit can make mistakes. Check important info.</span>
          </div>
        </div>
      </div>

      {/* Mobile: bottom sheet picker — a sibling of the content column, rendered
          in place (no portal) so it stays visible while the column behind it is
          hidden. */}
      {modelMenuOpen && isMobile && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Choose model"
        >
          <button
            type="button"
            aria-label="Close model picker"
            onClick={() => setModelMenuOpen(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          />
          <div
            className="kg-glass kg-enter relative w-full border-0"
            style={{
              borderTop: "1px solid var(--kg-line-strong)",
              borderRadius: "12px 12px 0 0",
              paddingBottom: "env(safe-area-inset-bottom, 16px)",
              boxShadow: "var(--kg-shadow-2)",
            }}
          >
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <p className="kg-eyebrow">Choose model</p>
              <span className="kg-mono text-[10px] text-[var(--kg-faint)]">
                {selectedModel.shortLabel}
              </span>
            </div>
            <div className="max-h-[52dvh] overflow-y-auto overscroll-contain px-3 pb-3">
              <ModelPicker
                models={availableModels}
                hiddenModels={hiddenModels}
                guestPreview={status !== "authenticated"}
                currentModelId={welcomeModel}
                onSelect={(id) => {
                  setWelcomeModel(id);
                  rememberModel(id);
                  setModelMenuOpen(false);
                }}
                onManageKeys={() => {
                  setModelMenuOpen(false);
                  setLocation("/keys");
                }}
              />
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

// ── Chat area ─────────────────────────────────────────────────────────────────

interface ChatAreaProps {
  conversationId: number | null;
  onOpenSidebar: () => void;
  /** Whether the sidebar is currently shown; drives the reopen control. */
  sidebarOpen?: boolean;
}

export function ChatArea({ conversationId, onOpenSidebar, sidebarOpen = true }: ChatAreaProps) {
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [titleOpen, setTitleOpen] = useState(true);
  const availableModels = useAvailableModels(MODELS);
  const hiddenModels = useHiddenModels(MODELS);
  const gaps = useProviderGaps();
  const [pendingModelId, setPendingModelId] = useState<string | null>(null);
  const [attachedFile, setAttachedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const dropdownPanelRef = useRef<HTMLDivElement>(null);
  const modelButtonRef = useRef<HTMLButtonElement>(null);
  const pendingSentRef = useRef<number | null>(null);
  const isNearBottomRef = useRef(true);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const isMobile = useIsMobile();
  const [, setLocation] = useLocation();

  const { status: authStatus } = useAuth();
  const isAuthed = authStatus === "authenticated";

  const { data: conversation, isLoading } = useGetAnthropicConversation(conversationId || 0, {
    query: {
      enabled: !!conversationId && isAuthed,
      queryKey: getGetAnthropicConversationQueryKey(conversationId || 0),
    },
  });

  const { data: messages } = useListAnthropicMessages(conversationId || 0, {
    query: {
      enabled: !!conversationId && isAuthed,
      queryKey: getListAnthropicMessagesQueryKey(conversationId || 0),
    },
  });

  const updateConversation = useUpdateAnthropicConversation();
  const { sendMessage, stopStreaming, isStreaming, streamedContent, streamingForConvId, streamError, clearStreamError } = useChatStream(conversationId);

  // Why the last send produced no reply. A failed send leaves the person's
  // message saved with nothing after it, so both cases show the same panel.
  const lastMessage = messages?.[messages?.length ? messages.length - 1 : 0];
  const orphanedUserMessage = !isStreaming && lastMessage?.role === "user";
  const retryLastMessage = () => {
    const content = lastMessage?.role === "user" ? lastMessage.content : "";
    if (!content) return;
    clearStreamError();
    void sendMessage(content);
  };
  const failureReason = streamError
    ? streamError
    : orphanedUserMessage
      ? "No reply was saved for that message. The model did not answer — retry, or check the key for this model on the Keys screen."
      : null;

  // Modal state for "Save as prompt" — one dialog instance shared by every
  // assistant message in this conversation. We stash the source content here
  // so the dialog can pre-fill its Content field.
  const [savePromptDialog, setSavePromptDialog] = useState<{
    open: boolean;
    content: string;
  }>({ open: false, content: "" });
  const handleSaveAsPrompt = useCallback((content: string) => {
    setSavePromptDialog({ open: true, content });
  }, []);

  // Auto-send pending message from welcome screen (keyed per conversation ID to allow repeat flows)
  useEffect(() => {
    if (!conversationId || pendingSentRef.current === conversationId) return;
    const raw = sessionStorage.getItem("pit_pending");
    if (!raw) return;
    try {
      const { content, model, convId, expiresAt } = JSON.parse(raw) as {
        content: string;
        model: string;
        convId: number;
        expiresAt?: number;
      };
      // Discard stale payloads (expired or wrong conversation)
      if (convId !== conversationId || (expiresAt && Date.now() > expiresAt)) {
        sessionStorage.removeItem("pit_pending");
        return;
      }
      sessionStorage.removeItem("pit_pending");
      pendingSentRef.current = conversationId;
      const queryKey = getGetAnthropicConversationQueryKey(conversationId);
      // Only switch the new conversation to the carried model when the picker
      // still offers it. Otherwise the server's own usable pick (set when the
      // conversation was created) stands, and the chat never opens on "NO KEY".
      if (!availableModels.some((m) => m.id === model)) {
        sendMessage(content);
        return;
      }
      updateConversation.mutate(
        { id: conversationId, data: { model: model as UpdateAnthropicConversationBodyModel } },
        {
          onSuccess: () => {
            queryClient.invalidateQueries({ queryKey });
            sendMessage(content);
          },
          onError: () => sendMessage(content),
        }
      );
    } catch {
      sessionStorage.removeItem("pit_pending");
    }
  }, [conversationId, availableModels, queryClient, sendMessage, updateConversation]);

  // Reset scroll tracking when conversation changes
  useEffect(() => {
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [conversationId]);

  // Smart auto-scroll — only fires when user is near the bottom
  useEffect(() => {
    if (!isNearBottomRef.current) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, streamedContent]);

  const handleScrollAreaScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distFromBottom < 80;
    isNearBottomRef.current = nearBottom;
    setShowJumpToLatest(!nearBottom);
  }, []);

  const jumpToLatest = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
    isNearBottomRef.current = true;
    setShowJumpToLatest(false);
  }, []);

  // Regenerate: resend the last user message
  const handleRegenerate = useCallback(() => {
    if (!messages || (isStreaming && streamingForConvId === conversationId)) return;
    const lastUser = [...messages].reverse().find((m) => m.role === "user");
    if (lastUser?.content) {
      // Scroll to bottom and kick off streaming
      isNearBottomRef.current = true;
      setShowJumpToLatest(false);
      sendMessage(lastUser.content, null);
    }
  }, [messages, isStreaming, sendMessage]);

  // Close desktop in-flow panel on outside click
  useEffect(() => {
    if (!modelMenuOpen || isMobile) return;
    const handleOutside = (e: MouseEvent) => {
      const inButton = modelButtonRef.current?.contains(e.target as Node);
      const inPanel = dropdownPanelRef.current?.contains(e.target as Node);
      if (!inButton && !inPanel) setModelMenuOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [modelMenuOpen, isMobile]);

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    setAttachedFile(file);
    if (file.type.startsWith("image/")) {
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
    } else {
      setPreviewUrl(null);
    }
    // Reset input so re-selecting same file triggers onChange
    e.target.value = "";
  };

  const clearAttachment = () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setAttachedFile(null);
    setPreviewUrl(null);
  };

  const applyDroppedFile = (file: File) => {
    setAttachedFile(file);
    if (file.type.startsWith("image/")) {
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
    } else {
      setPreviewUrl(null);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(false);
    const file = e.dataTransfer.files[0];
    if (file) applyDroppedFile(file);
  };

  const handleDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setIsDraggingOver(true);
  };

  const handleDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    // Only clear if we're leaving the drop zone entirely (not entering a child element)
    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
      setIsDraggingOver(false);
    }
  };

  const thisConvStreaming = isStreaming && streamingForConvId === conversationId;

  const handleModelChange = (model: string) => {
    if (!conversationId) return;
    setModelMenuOpen(false);
    setPendingModelId(model);
    rememberModel(model);

    const queryKey = getGetAnthropicConversationQueryKey(conversationId);
    const snapshot = queryClient.getQueryData(queryKey);
    queryClient.setQueryData(queryKey, (old: unknown) =>
      old && typeof old === "object" ? { ...(old as object), model } : old
    );

    updateConversation.mutate(
      { id: conversationId, data: { model: model as UpdateAnthropicConversationBodyModel } },
      {
        onSuccess: () => {
          setPendingModelId(null);
          queryClient.invalidateQueries({ queryKey });
        },
        onError: () => {
          queryClient.setQueryData(queryKey, snapshot);
          setPendingModelId(null);
          toast({ title: "Failed to update model", variant: "destructive", duration: 3000 });
        },
      }
    );
  };

  const requestedModelId = pendingModelId ?? conversation?.model ?? DEFAULT_MODEL.id;
  const chosenModel = availableModels.find(
    (m) => m.id === requestedModelId || modelKey(m.id) === modelKey(requestedModelId)
  );
  // A chat stays on the model it was started with even after that provider's key
  // is removed: the header shows it as unavailable instead of silently swapping.
  const currentModel: ModelOption = chosenModel ?? {
    id: requestedModelId,
    label: humanizeModelId(requestedModelId).label,
    shortLabel: humanizeModelId(requestedModelId).label,
    desc: "",
    tag: FAMILY_TAG[modelFamily(requestedModelId)],
  };
  const modelHasKey = Boolean(chosenModel);
  // "No key" and "a key that lists none of this brand's models" are different
  // problems: the second one has a key, and sending on it answers 400.
  const providerGap = gaps.find((g) => g.family === modelFamily(requestedModelId)) ?? null;
  const modelUnroutable = !chosenModel && Boolean(providerGap);
  const modelUnavailableReason = providerGap
    ? `${providerGap.label} holds a key, but that key lists ${providerGap.listed} model${providerGap.listed === 1 ? "" : "s"} and none of them is a ${currentModel.label} model. Fix the key or its base URL on the Keys screen.`
    : "No API key is configured for this provider — add one on the Keys screen";

  // One entry point for the assistant-ui composer: its runtime hands us the
  // text, and the guards that were on the old textarea stay here.
  const sendFromComposer = useCallback(
    (rawContent: string) => {
      const content = rawContent.trim();
      if ((!content && !attachedFile) || thisConvStreaming || !conversationId) return;
      if (modelUnroutable) return;
      const file = attachedFile;
      clearAttachment();
      sendMessage(content, file);
    },
    [attachedFile, thisConvStreaming, conversationId, modelUnroutable, sendMessage]
  );

  // A chat stored on a model its key cannot route would send into a 400 every
  // time. Move it to a model that can answer, and say so — once per chat.
  const gapSwitchedRef = useRef<number | null>(null);
  useEffect(() => {
    if (!conversationId || !modelUnroutable || availableModels.length === 0) return;
    if (gapSwitchedRef.current === conversationId) return;
    gapSwitchedRef.current = conversationId;
    const next = availableModels[0];
    const queryKey = getGetAnthropicConversationQueryKey(conversationId);
    updateConversation.mutate(
      { id: conversationId, data: { model: next.id as UpdateAnthropicConversationBodyModel } },
      {
        onSuccess: () => {
          rememberModel(next.id);
          queryClient.invalidateQueries({ queryKey });
          toast({
            title: `${currentModel.label} can't be routed by this key`,
            description: `This chat now uses ${next.shortLabel}.`,
            duration: 6000,
          });
        },
        onError: () => {
          gapSwitchedRef.current = null;
          toast({ title: "Could not switch to a working model", variant: "destructive", duration: 4000 });
        },
      }
    );
  }, [conversationId, modelUnroutable, availableModels, currentModel.label, updateConversation, queryClient]);

  // ── assistant-ui thread ──
  // The server remains the source of truth: its rows become assistant-ui
  // messages, and the live reply arrives as one synthetic running message.
  const threadMessages = useMemo<ThreadMessageLike[]>(() => {
    type Part = { type: "text"; text: string } | { type: "image"; image: string };
    const list: ThreadMessageLike[] = (messages ?? []).map((m) => {
      const content: Part[] = [];
      if (m.imageData) content.push({ type: "image", image: m.imageData });
      if (m.content) content.push({ type: "text", text: m.content });
      return {
        id: String(m.id),
        role: m.role === "user" ? "user" : "assistant",
        content,
        createdAt: new Date(m.createdAt),
      };
    });
    if (thisConvStreaming) {
      list.push({
        id: STREAMING_MESSAGE_ID,
        role: "assistant",
        content: streamedContent ? [{ type: "text", text: streamedContent }] : [],
        createdAt: new Date(),
      });
    }
    return list;
  }, [messages, thisConvStreaming, streamedContent]);

  const assistantRuntime = useExternalStoreRuntime<ThreadMessageLike>({
    messages: threadMessages,
    convertMessage: (message) => message,
    isRunning: thisConvStreaming,
    isSendDisabled: !conversationId || modelUnroutable,
    onNew: async (message: AppendMessage) => {
      const text = message.content
        .filter((part) => part.type === "text")
        .map((part) => (part.type === "text" ? part.text : ""))
        .join("");
      sendFromComposer(text);
    },
    onCancel: async () => {
      stopStreaming();
    },
  });

  // ── Welcome / no conversation ──
  if (!conversationId) {
    return <WelcomeScreen onOpenSidebar={onOpenSidebar} sidebarOpen={sidebarOpen} />;
  }

  // ── Loading ──
  if (isLoading) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-[var(--kg-accent)]/60" />
      </main>
    );
  }

  // ── Conversation view ──
  return (
    <main className="kg flex h-dvh min-w-0 flex-1 flex-col">
      {/* ── Header: title left, model rail right ── */}
      <header className="pt-safe flex shrink-0 items-center gap-2 border-b border-[var(--kg-line)] bg-[var(--kg-bg-raise)] px-2 py-2 sm:px-3">
        {/* The reopen control lives in the chat header at every width: closing the
            sidebar must never leave a chat without navigation. */}
        {!sidebarOpen && (
          <button
            onClick={onOpenSidebar}
            aria-label="Open sidebar"
            title="Open sidebar"
            data-testid="open-sidebar"
            className="kg-focus flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--kg-radius-sm)] text-[var(--kg-faint)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
          >
            <Menu className="h-4.5 w-4.5" />
          </button>
        )}

        <div className="min-w-0 flex-1 px-2">
          <button
            type="button"
            onClick={() => setTitleOpen((v) => !v)}
            title={conversation?.title || "Conversation"}
            aria-expanded={titleOpen}
            aria-label={`Chat title: ${conversation?.title || "Conversation"}. Click to show it in full.`}
            data-testid="chat-title"
            className={cn(
              "kg-focus block w-full rounded-[6px] px-1 py-1 text-left text-[14px] font-medium leading-snug text-[var(--kg-text)]",
              titleOpen ? "whitespace-normal break-words" : "truncate"
            )}
          >
            {conversation?.title || "Conversation"}
          </button>
        </div>

        <button
          onClick={() => setLocation("/keys")}
          aria-label="Manage API keys"
          className="kg-focus flex h-11 w-11 shrink-0 items-center justify-center rounded-[var(--kg-radius-sm)] text-[var(--kg-faint)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
        >
          <KeyRound className="h-4 w-4" />
        </button>
      </header>

      {/* ── Mobile bottom sheet model picker ── */}
      {modelMenuOpen && isMobile && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Switch model"
        >
          <button
            type="button"
            aria-label="Close model picker"
            onClick={() => setModelMenuOpen(false)}
            className="absolute inset-0 bg-black/70 backdrop-blur-sm"
          />
          <div
            className="kg-enter relative w-full"
            style={{
              background: "var(--kg-glass)",
              borderTop: "1px solid var(--kg-glass-line)",
              borderRadius: "12px 12px 0 0",
              boxShadow: "var(--kg-shadow-2)",
              paddingBottom: "env(safe-area-inset-bottom, 16px)",
              WebkitBackdropFilter: "blur(22px) saturate(150%)",
              backdropFilter: "blur(22px) saturate(150%)",
            }}
          >
            <div className="flex items-center justify-between px-4 pt-3 pb-2">
              <p className="kg-eyebrow">Switch model</p>
              <span className="kg-mono text-[10px] text-[var(--kg-faint)]">
                {currentModel.shortLabel}
              </span>
            </div>
            <div className="max-h-[52dvh] overflow-y-auto overscroll-contain px-3 pb-3">
              <ModelPicker
                models={availableModels}
                hiddenModels={hiddenModels}
                currentModelId={currentModel.id}
                onSelect={handleModelChange}
                onManageKeys={() => {
                  setModelMenuOpen(false);
                  setLocation("/keys");
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* ── Messages ── */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={handleScrollAreaScroll}
          className="h-full overflow-y-auto px-4 py-6 sm:px-6"
        >
          <div className="mx-auto max-w-[768px] space-y-5">
            {/* The transcript is an assistant-ui thread: the same server rows
                render as thread messages, and the live reply is one running
                message appended by the external-store runtime. */}
            <AssistantRuntimeProvider runtime={assistantRuntime}>
              {threadMessages.length === 0 ? (
                <div className="flex h-48 flex-col items-center justify-center gap-3 text-center">
                  <span className="kg-mono flex h-8 w-8 items-center justify-center rounded-[var(--kg-radius-sm)] border border-[var(--kg-line)] text-[11px] text-[var(--kg-faint)]">
                    P
                  </span>
                  <p className="text-[13px] text-[var(--kg-muted)]">
                    Send a message to start the transcript.
                  </p>
                </div>
              ) : (
                <ThreadPrimitive.Root className="contents">
                  <ThreadPrimitive.Messages>
                    {({ message }) => {
                      const streamingRow = message.id === STREAMING_MESSAGE_ID;
                      const original = messages?.find((m) => String(m.id) === message.id) ?? null;
                      const isUser = message.role === "user";
                      return (
                        <MessagePrimitive.Root
                          className={cn("msg-enter flex gap-3", isUser ? "justify-end" : "justify-start")}
                          data-testid={`thread-message-${message.id}`}
                        >
                          {!isUser && (
                            <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-[var(--kg-radius-sm)] border border-[var(--kg-accent-line)] bg-[var(--kg-accent-soft)]">
                              <span
                                className={cn(
                                  "kg-mono text-[10px] font-semibold text-[var(--kg-accent)]",
                                  streamingRow && "kg-live"
                                )}
                              >
                                P
                              </span>
                            </div>
                          )}
                          <div className={cn("flex max-w-[88%] min-w-0 flex-col", isUser && "items-end")}>
                            <div
                              className={cn(
                                "max-w-full px-4 py-3 text-[var(--kg-text)]",
                                isUser
                                  ? "rounded-[20px] rounded-br-[6px] border border-[var(--kg-line)] bg-[var(--kg-surface-2)]"
                                  : "rounded-none border-0 bg-transparent px-0 py-1"
                              )}
                            >
                              {streamingRow && message.content.length === 0 ? (
                                <div className="flex items-center gap-1.5 py-1">
                                  <div className="typing-dot" />
                                  <div className="typing-dot" />
                                  <div className="typing-dot" />
                                </div>
                              ) : (
                                <MessagePrimitive.Parts
                                  components={{
                                    Text: ({ text }) =>
                                      !isUser && text === "[photo]" ? null : <MessageContent content={text} />,
                                    Image: ({ image }) => (
                                      <img
                                        src={
                                          image.startsWith("blob:") || image.startsWith("data:")
                                            ? image
                                            : `data:${original?.imageMimeType ?? "image/png"};base64,${image}`
                                        }
                                        alt="Attached image"
                                        className="mb-2 max-w-full rounded-md"
                                        style={{ maxHeight: 260, objectFit: "contain" }}
                                      />
                                    ),
                                  }}
                                />
                              )}
                              {!isUser && original?.stopped && (
                                <div
                                  className="kg-mono mt-2 inline-flex items-center gap-1.5 text-[10px] uppercase tracking-[0.12em] text-[var(--kg-faint)]"
                                  data-testid={`stopped-indicator-${message.id}`}
                                  title="You stopped this reply before it finished"
                                >
                                  <CircleStop className="h-3 w-3" />
                                  <span>Stopped by you</span>
                                </div>
                              )}
                            </div>
                            {!isUser && original?.content && !thisConvStreaming && (
                              <MessageActionBar
                                content={original.content}
                                messageId={original.id}
                                onRegenerate={handleRegenerate}
                                onSaveAsPrompt={handleSaveAsPrompt}
                                disabled={thisConvStreaming}
                              />
                            )}
                          </div>
                          {isUser && <div className="w-7 shrink-0" />}
                        </MessagePrimitive.Root>
                      );
                    }}
                  </ThreadPrimitive.Messages>
                </ThreadPrimitive.Root>
              )}
            </AssistantRuntimeProvider>
            {/* The chat's model cannot be routed: say why in words a phone
                shows too, instead of only a header chip hidden below sm. */}
            {modelUnroutable && (
              <div
                role="status"
                data-testid="model-unroutable"
                className="rounded-[var(--kg-radius)] border border-[var(--kg-danger)] bg-[var(--kg-surface)] px-4 py-3"
              >
                <p className="text-[13px] leading-relaxed text-[var(--kg-text)]">
                  <span className="mr-1.5 font-semibold text-[var(--kg-danger)]">Cannot send.</span>
                  {modelUnavailableReason}
                </p>
              </div>
            )}
            {/* A failed send leaves a saved message with no reply: say why, keep
                it on screen, and offer a retry instead of a vanishing toast. */}
            {failureReason && (
              <div
                role="alert"
                data-testid="send-error"
                className="flex flex-col gap-2 rounded-[var(--kg-radius)] border border-[var(--kg-danger)] bg-[var(--kg-surface)] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <p className="text-[13px] leading-relaxed text-[var(--kg-text)]">
                  <span className="mr-1.5 font-semibold text-[var(--kg-danger)]">No reply.</span>
                  {failureReason}
                </p>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    onClick={retryLastMessage}
                    data-testid="retry-send"
                    className="kg-btn kg-btn-ghost kg-focus min-h-[36px]"
                  >
                    Retry
                  </button>
                  {streamError && (
                    <button
                      type="button"
                      onClick={clearStreamError}
                      aria-label="Dismiss this error"
                      className="kg-btn kg-btn-ghost kg-focus min-h-[36px]"
                    >
                      Dismiss
                    </button>
                  )}
                </div>
              </div>
            )}

          </div>
        </div>
        <AnimatePresence>
          {showJumpToLatest && (
            <motion.button
              initial={{ opacity: 0, y: 8, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.92 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              onClick={jumpToLatest}
              className="kg-mono absolute bottom-4 left-1/2 flex min-h-[40px] -translate-x-1/2 items-center gap-1.5 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line-strong)] bg-[var(--kg-surface-2)] px-3 text-[10px] uppercase tracking-[0.12em] text-[var(--kg-text)]"
            >
              <ChevronDown className="h-3.5 w-3.5 text-[var(--kg-accent)]" />
              Jump to latest
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* ── Input bar ── */}
      <div
        className="w-full shrink-0 bg-[var(--kg-bg)] pt-4"
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        style={{
          paddingBottom: "max(0.875rem, env(safe-area-inset-bottom))",
          paddingLeft: "max(0.75rem, env(safe-area-inset-left))",
          paddingRight: "max(0.75rem, env(safe-area-inset-right))",
          outline: isDraggingOver ? "2px dashed var(--kg-accent-line)" : "none",
          outlineOffset: "-4px",
        }}
      >
        <div className="relative mx-auto w-full max-w-[720px]">
          {/* Desktop picker opens upward, above the composer it belongs to. */}
          {modelMenuOpen && !isMobile && (
            <div
              ref={dropdownPanelRef}
              className="kg-enter absolute bottom-full left-0 right-0 z-50 mb-2 max-h-[min(60vh,calc(100dvh-220px))] overflow-y-auto rounded-[var(--kg-radius)] border border-[var(--kg-line-strong)] bg-[var(--kg-surface)] p-2 shadow-[var(--kg-shadow-2)]"
              style={{ boxShadow: "0 24px 60px rgba(0,0,0,0.55)" }}
            >
              <ModelPicker
                models={availableModels}
                hiddenModels={hiddenModels}
                currentModelId={currentModel.id}
                onSelect={handleModelChange}
                onManageKeys={() => setLocation("/keys")}
              />
            </div>
          )}
          <AssistantRuntimeProvider runtime={assistantRuntime}>
            <ComposerPrimitive.Root
              className={cn(
                "flex w-full flex-col overflow-hidden rounded-[26px] border bg-[var(--kg-surface)] transition-[border-color,box-shadow] duration-150",
                isDraggingOver
                  ? "border-[var(--kg-accent-line)]"
                  : "border-[var(--kg-line-strong)] focus-within:border-[var(--kg-accent-line)] focus-within:shadow-[0_0_0_3px_var(--kg-accent-soft)]"
              )}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept="image/jpeg,image/png,image/gif,image/webp,.pdf,.txt,.md,.csv,.json,.yaml,.yml,.xml,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.php,.rb,.sh,.sql"
                className="hidden"
                onChange={handleFileChange}
              />

              {attachedFile && (
                <div className="flex items-center px-3 pt-3">
                  <div className="flex max-w-full items-center gap-2 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line-strong)] bg-[var(--kg-surface-2)] px-2 py-1.5">
                    {previewUrl ? (
                      <img src={previewUrl} alt="" className="h-7 w-7 shrink-0 rounded object-cover" />
                    ) : (
                      <Paperclip className="h-3.5 w-3.5 shrink-0 text-[var(--kg-muted)]" aria-hidden />
                    )}
                    <span className="max-w-[220px] truncate text-[11.5px] text-[var(--kg-muted)]">{attachedFile.name}</span>
                    <button
                      type="button"
                      onClick={clearAttachment}
                      className="kg-focus ml-auto flex h-6 w-6 shrink-0 items-center justify-center rounded-[4px] text-[var(--kg-faint)] transition-colors hover:text-[var(--kg-text)]"
                      aria-label="Remove attachment"
                    >
                      ×
                    </button>
                  </div>
                </div>
              )}

              <ComposerPrimitive.Input
                placeholder="Message Pit…"
                minRows={2}
                maxRows={8}
                data-testid="input-message"
                aria-label="Message Pit"
                className="max-h-40 min-h-[56px] w-full resize-none bg-transparent px-4 pt-4 pb-1 text-[15px] leading-relaxed text-[var(--kg-text)] outline-none placeholder:text-[var(--kg-faint)]"
              />

              <div className="flex items-center gap-1.5 px-2 pb-2 pt-1">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Attach image or file"
                  aria-label="Attach image or file"
                  className="kg-focus flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[var(--kg-muted)] transition-colors hover:bg-[var(--kg-surface-2)] hover:text-[var(--kg-text)]"
                >
                  <Paperclip className="h-[18px] w-[18px]" aria-hidden />
                </button>

                <button
                  ref={modelButtonRef}
                  onClick={() => setModelMenuOpen((v) => !v)}
                  disabled={isStreaming}
                  data-testid="model-selector"
                  aria-haspopup="listbox"
                  aria-expanded={modelMenuOpen}
                  className={cn(
                    "kg-focus flex min-h-[40px] min-w-0 items-center gap-2 rounded-full border px-3 transition-colors disabled:opacity-40",
                    modelMenuOpen
                      ? "border-[var(--kg-accent-line)] bg-[var(--kg-accent-soft)]"
                      : "border-transparent hover:bg-[var(--kg-surface-2)]"
                  )}
                >
                  <span
                    className={cn(
                      "h-1.5 w-1.5 shrink-0 rounded-full",
                      modelHasKey ? "bg-[var(--kg-accent)]" : "bg-[var(--kg-danger)]",
                      isStreaming && "kg-live"
                    )}
                    aria-hidden
                  />
                  {modelHasKey ? (
                    <span className="kg-mono hidden text-[10px] uppercase tracking-[0.12em] text-[var(--kg-faint)] sm:inline">
                      {providerLabel(currentModel.tag)}
                    </span>
                  ) : (
                    <span
                      className="kg-mono hidden text-[10px] uppercase tracking-[0.12em] text-[var(--kg-danger)] sm:inline"
                      title={modelUnavailableReason}
                      data-testid="model-unavailable"
                    >
                      {providerGap ? "Unroutable" : "No key"}
                    </span>
                  )}
                  <span className="max-w-[130px] truncate text-[12.5px] font-medium text-[var(--kg-text)]">
                    {currentModel.label}
                  </span>
                  <ChevronDown
                    className={cn(
                      "h-3 w-3 shrink-0 text-[var(--kg-faint)] transition-transform duration-200",
                      modelMenuOpen && "rotate-180"
                    )}
                    aria-hidden
                  />
                </button>

                <div className="ml-auto flex shrink-0 items-center gap-1.5">
                  {isStreaming && streamingForConvId === conversationId ? (
                    <ComposerPrimitive.Cancel
                      data-testid="button-stop"
                      aria-label="Stop generating"
                      title="Stop generating"
                      className="kg-focus flex h-10 w-10 items-center justify-center rounded-full border border-[var(--kg-accent-line)] bg-[var(--kg-accent-soft)] transition-transform active:translate-y-px"
                    >
                      <Square className="h-3.5 w-3.5 fill-[var(--kg-accent)] text-[var(--kg-accent)]" aria-hidden />
                    </ComposerPrimitive.Cancel>
                  ) : (
                    <ComposerSendButton
                      hasAttachment={Boolean(attachedFile)}
                      disabled={!conversationId || modelUnroutable}
                      onAttachmentOnly={() => sendFromComposer("")}
                    />
                  )}
                </div>
              </div>
            </ComposerPrimitive.Root>
          </AssistantRuntimeProvider>
          <p className="kg-mono mt-2 text-center text-[9.5px] uppercase tracking-[0.14em] text-[var(--kg-faint)]">
            Pit can make mistakes · Keys stay on your server
          </p>
        </div>
      </div>

      <SaveAsPromptDialog
        open={savePromptDialog.open}
        onOpenChange={(open) =>
          setSavePromptDialog((s) => ({ ...s, open }))
        }
        initialContent={savePromptDialog.content}
      />
    </main>
  );
}
