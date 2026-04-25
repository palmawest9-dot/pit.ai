import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Send, Sparkles, Loader2, Menu, ChevronDown, Bot,
  Paperclip, TrendingUp, PenLine, GraduationCap, Code2, Coffee, Mic, Asterisk, Square, CircleStop,
  Copy, Check, ThumbsUp, ThumbsDown, RefreshCw, Bookmark,
} from "lucide-react";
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
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";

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
    tag: "GPT",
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
  const btnActive = "text-violet-400 bg-violet-500/10";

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

function getBadge(m: (typeof MODELS)[number] | undefined): ModelBadge | undefined {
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
  models: typeof MODELS;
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

// ── Welcome screen ────────────────────────────────────────────────────────────

const GUEST_DRAFT_KEY = "pit_guest_draft";

function WelcomeScreen({ onOpenSidebar }: { onOpenSidebar: () => void }) {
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
    return DEFAULT_MODEL.id;
  });
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const modelBtnRef = useRef<HTMLButtonElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const queryClient = useQueryClient();
  const [, setLocation] = useLocation();
  const createConversation = useCreateAnthropicConversation();
  const isMobile = useIsMobile();

  const selectedModel = MODELS.find((m) => m.id === welcomeModel) ?? DEFAULT_MODEL;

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

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const el = e.target;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  };

  const sendNow = (content: string, model: string) => {
    createConversation.mutate(
      { data: { title: content.slice(0, 60) } },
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
    if (!input.trim() || createConversation.isPending) return;
    const content = input.trim();
    const model = welcomeModel;

    if (status !== "authenticated") {
      // Persist the draft so it's still here after the user signs in.
      sessionStorage.setItem(GUEST_DRAFT_KEY, JSON.stringify({ content, model }));
      requireAuth(() => sendNow(content, model), {
        intro: "Sign in to send your first message",
      });
      return;
    }

    sendNow(content, model);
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
    <main className="flex-1 flex flex-col items-center justify-center min-h-dvh px-4 relative overflow-hidden">
      {/* Hamburger — top-left */}
      <button
        onClick={onOpenSidebar}
        className="absolute top-4 left-4 p-2.5 rounded-xl text-white/50 hover:text-white/90 transition-colors"
        style={{
          background: "rgba(255,255,255,0.04)",
          border: "1px solid rgba(255,255,255,0.08)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
        }}
      >
        <Menu className="w-5 h-5" />
      </button>

      {/* Ambient glow */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            "radial-gradient(ellipse 70% 50% at 50% 35%, rgba(124,58,237,0.07) 0%, transparent 70%)",
        }}
      />

      <div className="w-full max-w-2xl relative z-10 flex flex-col items-center gap-6">
        {/* ── Greeting ── */}
        <div className="flex items-center gap-3">
          <Asterisk
            className="w-8 h-8 shrink-0"
            style={{ color: "#e8856a", strokeWidth: 2.5 }}
          />
          <h1 className="text-3xl font-semibold tracking-tight text-white">
            {getGreeting()}, Pit
          </h1>
        </div>

        {/* ── Input card ── */}
        <div className="w-full relative">
          {/* Desktop: model dropdown floats above the card. Mobile uses a Sheet (below). */}
          {modelMenuOpen && !isMobile && (
            <div
              ref={dropdownRef}
              className="absolute bottom-full mb-3 right-0 w-72 z-50"
            >
              {/* Purple radial halo behind the panel */}
              <div
                aria-hidden
                className="pointer-events-none absolute -inset-10 -z-10"
                style={{
                  background:
                    "radial-gradient(60% 50% at 50% 50%, rgba(168,85,247,0.45), rgba(124,58,237,0.18) 45%, transparent 75%)",
                  filter: "blur(20px)",
                }}
              />
              <div
                className="relative rounded-2xl overflow-hidden max-h-[70vh] overflow-y-auto"
                style={{
                  background: "rgba(20,16,34,0.78)",
                  border: "1px solid rgba(255,255,255,0.1)",
                  backdropFilter: "blur(28px) saturate(140%)",
                  WebkitBackdropFilter: "blur(28px) saturate(140%)",
                  boxShadow:
                    "0 24px 60px rgba(0,0,0,0.55), 0 0 0 1px rgba(255,255,255,0.04) inset, 0 1px 0 rgba(255,255,255,0.08) inset",
                }}
              >
                <ModelRows
                  models={MODELS}
                  currentModelId={welcomeModel}
                  onSelect={(id) => {
                    setWelcomeModel(id);
                    setModelMenuOpen(false);
                  }}
                  rowMinHeight={52}
                />
              </div>
            </div>
          )}

          {/* Mobile: bottom sheet picker */}
          <Sheet open={modelMenuOpen && isMobile} onOpenChange={(open) => !open && setModelMenuOpen(false)}>
            <SheetContent
              side="bottom"
              className="p-0 border-0 focus:outline-none max-h-[85vh] overflow-y-auto"
              style={{
                background: "rgba(12,10,22,0.92)",
                borderTop: "1px solid rgba(168,85,247,0.28)",
                borderRadius: "20px 20px 0 0",
                backdropFilter: "blur(28px)",
                WebkitBackdropFilter: "blur(28px)",
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.06), 0 -20px 60px rgba(124,58,237,0.18)",
                paddingBottom: "env(safe-area-inset-bottom, 24px)",
              }}
            >
              <div className="flex justify-center pt-3 pb-1">
                <div
                  className="rounded-full"
                  style={{ width: 36, height: 4, background: "rgba(255,255,255,0.15)" }}
                />
              </div>
              <SheetHeader className="px-5 pt-3 pb-3" style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
                <SheetTitle className="text-sm font-semibold text-white/80 text-left">
                  Choose model
                </SheetTitle>
                <p className="text-[11px] text-white/30 text-left">
                  Current: {selectedModel.label}
                </p>
              </SheetHeader>
              <div className="py-2">
                <ModelRows
                  models={MODELS}
                  currentModelId={welcomeModel}
                  onSelect={(id) => {
                    setWelcomeModel(id);
                    setModelMenuOpen(false);
                  }}
                  rowMinHeight={60}
                />
              </div>
            </SheetContent>
          </Sheet>

          <div
            className="group/composer relative w-full transition-all duration-200"
            style={{
              borderRadius: "28px",
              background:
                "linear-gradient(135deg, rgba(255,255,255,0.045), rgba(255,255,255,0.02))",
              border: "1px solid rgba(255,255,255,0.09)",
              backdropFilter: "blur(28px)",
              WebkitBackdropFilter: "blur(28px)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.06), 0 18px 50px rgba(124,58,237,0.18), 0 6px 18px rgba(0,0,0,0.18)",
            }}
          >
            {/* Hover/focus violet accent ring — mirrors the pills' treatment */}
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0 opacity-0 group-hover/composer:opacity-100 group-focus-within/composer:opacity-100 transition-opacity duration-200"
              style={{
                borderRadius: "28px",
                border: "1px solid rgba(168,85,247,0.35)",
                boxShadow: "0 8px 28px rgba(124,58,237,0.22)",
              }}
            />
            {/* Textarea */}
            <textarea
              ref={textareaRef}
              value={input}
              onChange={handleInput}
              onKeyDown={handleKeyDown}
              placeholder="How can I help you today?"
              rows={3}
              data-testid="welcome-input"
              className="w-full bg-transparent px-5 pt-5 pb-2 text-base text-white/85 placeholder-white/25 outline-none leading-relaxed resize-none min-h-[80px] max-h-40"
            />

            {/* Bottom row */}
            <div className="flex items-center justify-between px-4 pb-4 pt-1">
              {/* Attach */}
              <button
                type="button"
                className="p-2 rounded-xl text-white/30 hover:text-white/60 hover:bg-white/5 transition-colors"
              >
                <Paperclip className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-2">
                {/* Model pill */}
                <button
                  ref={modelBtnRef}
                  onClick={() => setModelMenuOpen((v) => !v)}
                  className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium transition-all duration-150 hover:brightness-110"
                  style={{
                    background: modelMenuOpen
                      ? "rgba(124,58,237,0.28)"
                      : "rgba(255,255,255,0.05)",
                    border: `1px solid ${modelMenuOpen ? "rgba(168,85,247,0.45)" : "rgba(255,255,255,0.1)"}`,
                    color: modelMenuOpen ? "rgba(255,255,255,0.95)" : "rgba(255,255,255,0.7)",
                    boxShadow: modelMenuOpen
                      ? "inset 0 1px 0 rgba(255,255,255,0.08), 0 4px 14px rgba(124,58,237,0.25)"
                      : "inset 0 1px 0 rgba(255,255,255,0.05)",
                  }}
                >
                  <span>{selectedModel.shortLabel}</span>
                  <ChevronDown
                    className={cn(
                      "w-3 h-3 transition-transform duration-200",
                      modelMenuOpen && "rotate-180"
                    )}
                  />
                </button>

                {/* Mic (empty) → Send (has text) */}
                {input.trim() ? (
                  <button
                    onClick={handleSend}
                    disabled={createConversation.isPending}
                    data-testid="button-send"
                    className="w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-150 disabled:opacity-30 hover:brightness-110 active:scale-[0.96]"
                    style={{
                      background: "linear-gradient(135deg, #7c3aed, #a855f7)",
                      border: "1px solid rgba(168,85,247,0.45)",
                      boxShadow:
                        "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(124,58,237,0.35)",
                    }}
                  >
                    {createConversation.isPending ? (
                      <Loader2 className="w-4 h-4 animate-spin text-white/80" />
                    ) : (
                      <Send className="w-4 h-4 text-white" />
                    )}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="w-9 h-9 rounded-xl flex items-center justify-center text-white/35 hover:text-white/70 transition-colors"
                    style={{
                      background: "rgba(255,255,255,0.05)",
                      border: "1px solid rgba(255,255,255,0.08)",
                      boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05)",
                    }}
                  >
                    <Mic className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* ── Category pills (glass treatment matches model picker) ── */}
        <div className="flex flex-wrap justify-center gap-2">
          {CATEGORY_PILLS.map(({ label, icon: Icon, prompt }) => (
            <motion.button
              key={label}
              type="button"
              onClick={() => handlePill(prompt)}
              whileHover={{ y: -1, scale: 1.03 }}
              whileTap={{ scale: 0.97 }}
              transition={{ type: "spring", stiffness: 380, damping: 24 }}
              className="group relative flex items-center gap-2 pl-2 pr-4 py-1.5 rounded-full text-sm text-white/75 hover:text-white transition-colors duration-150 overflow-hidden"
              style={{
                background:
                  "linear-gradient(135deg, rgba(255,255,255,0.045), rgba(255,255,255,0.02))",
                border: "1px solid rgba(255,255,255,0.09)",
                backdropFilter: "blur(20px)",
                WebkitBackdropFilter: "blur(20px)",
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.06), 0 6px 18px rgba(0,0,0,0.18)",
              }}
            >
              {/* Hover accent ring */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 rounded-full opacity-0 group-hover:opacity-100 transition-opacity duration-200"
                style={{
                  border: "1px solid rgba(168,85,247,0.35)",
                  boxShadow: "0 8px 24px rgba(124,58,237,0.22)",
                }}
              />
              {/* Icon chip */}
              <span
                className="w-6 h-6 shrink-0 rounded-full flex items-center justify-center"
                style={{
                  background:
                    "linear-gradient(135deg, rgba(168,85,247,0.20), rgba(124,58,237,0.10))",
                  border: "1px solid rgba(168,85,247,0.28)",
                  boxShadow: "inset 0 1px 0 rgba(255,255,255,0.08)",
                }}
              >
                <Icon className="w-3.5 h-3.5 text-violet-200" />
              </span>
              <span className="relative font-medium tracking-tight">{label}</span>
            </motion.button>
          ))}
        </div>
      </div>
    </main>
  );
}

// ── Chat area ─────────────────────────────────────────────────────────────────

interface ChatAreaProps {
  conversationId: number | null;
  onOpenSidebar: () => void;
}

export function ChatArea({ conversationId, onOpenSidebar }: ChatAreaProps) {
  const [input, setInput] = useState("");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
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
  const { sendMessage, stopStreaming, isStreaming, streamedContent, streamingForConvId } = useChatStream(conversationId);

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
  }, [conversationId]);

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

  const handleSend = () => {
    const hasContent = input.trim() || attachedFile;
    const thisConvStreaming = isStreaming && streamingForConvId === conversationId;
    if (!hasContent || thisConvStreaming || !conversationId) return;
    const content = input;
    const file = attachedFile;
    setInput("");
    if (textareaRef.current) textareaRef.current.style.height = "auto";
    clearAttachment();
    sendMessage(content, file);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleInput = (e: React.ChangeEvent<HTMLTextAreaElement>) => {
    setInput(e.target.value);
    const el = e.target;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 160) + "px";
  };

  const handleModelChange = (model: string) => {
    if (!conversationId) return;
    setModelMenuOpen(false);
    setPendingModelId(model);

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

  const currentModel =
    MODELS.find(
      (m) => m.id === (pendingModelId ?? conversation?.model ?? "claude-sonnet-4-6")
    ) ?? DEFAULT_MODEL;

  // ── Welcome / no conversation ──
  if (!conversationId) {
    return <WelcomeScreen onOpenSidebar={onOpenSidebar} />;
  }

  // ── Loading ──
  if (isLoading) {
    return (
      <main className="flex-1 flex items-center justify-center">
        <Loader2 className="w-7 h-7 animate-spin text-violet-400/60" />
      </main>
    );
  }

  // ── Conversation view ──
  return (
    <main className="flex-1 flex flex-col h-dvh min-w-0">
      {/* ── Header ── */}
      <header
        className="shrink-0 flex items-center gap-2 px-3 py-2.5 pt-safe"
        style={{
          background: "rgba(12,12,20,0.88)",
          backdropFilter: "blur(20px)",
          WebkitBackdropFilter: "blur(20px)",
          borderBottom: "1px solid rgba(255,255,255,0.05)",
        }}
      >
        <button
          onClick={onOpenSidebar}
          className="shrink-0 p-2 rounded-lg text-white/40 hover:text-white/80 hover:bg-white/5 transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>

        <p className="flex-1 min-w-0 text-sm font-medium text-white/75 truncate px-1">
          {conversation?.title || "Conversation"}
        </p>

        <button
          ref={modelButtonRef}
          onClick={() => setModelMenuOpen((v) => !v)}
          disabled={isStreaming}
          data-testid="model-selector"
          className="shrink-0 flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium transition-all duration-150 disabled:opacity-40 whitespace-nowrap"
          style={{
            background: modelMenuOpen ? "rgba(124,58,237,0.3)" : "rgba(124,58,237,0.2)",
            border: "1px solid rgba(168,85,247,0.3)",
            color: "rgba(196,167,255,0.95)",
          }}
        >
          <span>{currentModel.label}</span>
          <ChevronDown
            className={cn(
              "w-3 h-3 transition-transform duration-200",
              modelMenuOpen && "rotate-180"
            )}
          />
        </button>
      </header>

      {/* ── Desktop in-flow model picker ── */}
      {modelMenuOpen && !isMobile && (
        <div
          ref={dropdownPanelRef}
          className="relative shrink-0 w-full overflow-y-auto"
          style={{
            background: "rgba(12,10,22,0.92)",
            borderBottom: "1px solid rgba(168,85,247,0.18)",
            backdropFilter: "blur(28px) saturate(140%)",
            WebkitBackdropFilter: "blur(28px) saturate(140%)",
            maxHeight: "min(70vh, calc(100dvh - 120px))",
            paddingTop: "env(safe-area-inset-top, 0px)",
          }}
        >
          {/* Purple radial halo */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 overflow-hidden"
          >
            <div
              className="absolute left-1/2 top-0 -translate-x-1/2 w-[420px] h-[260px] rounded-full"
              style={{
                background:
                  "radial-gradient(50% 50% at 50% 50%, rgba(168,85,247,0.35), rgba(124,58,237,0.12) 50%, transparent 75%)",
                filter: "blur(28px)",
              }}
            />
          </div>
          <div className="relative max-w-md mx-auto">
            <ModelRows
              models={MODELS}
              currentModelId={currentModel.id}
              onSelect={handleModelChange}
            />
          </div>
        </div>
      )}

      {/* ── Mobile bottom sheet model picker ── */}
      <Sheet open={modelMenuOpen && isMobile} onOpenChange={(open) => !open && setModelMenuOpen(false)}>
        <SheetContent
          side="bottom"
          className="p-0 border-0 focus:outline-none"
          style={{
            background: "rgba(12,10,22,0.92)",
            borderTop: "1px solid rgba(168,85,247,0.28)",
            borderRadius: "20px 20px 0 0",
            backdropFilter: "blur(28px)",
            WebkitBackdropFilter: "blur(28px)",
            boxShadow:
              "inset 0 1px 0 rgba(255,255,255,0.06), 0 -20px 60px rgba(124,58,237,0.18)",
            paddingBottom: "env(safe-area-inset-bottom, 24px)",
          }}
        >
          <div className="flex justify-center pt-3 pb-1">
            <div
              className="rounded-full"
              style={{ width: 36, height: 4, background: "rgba(255,255,255,0.15)" }}
            />
          </div>
          <SheetHeader className="px-5 pt-3 pb-3" style={{ borderBottom: "1px solid rgba(255,255,255,0.05)" }}>
            <SheetTitle className="text-sm font-semibold text-white/80 text-left">
              Switch model
            </SheetTitle>
            <p className="text-[11px] text-white/30 text-left">
              Current: {currentModel.label}
            </p>
          </SheetHeader>
          <div className="py-2">
            <ModelRows
              models={MODELS}
              currentModelId={currentModel.id}
              onSelect={handleModelChange}
              rowMinHeight={60}
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* ── Messages ── */}
      <div className="relative flex-1 min-h-0">
        <div
          ref={scrollRef}
          onScroll={handleScrollAreaScroll}
          className="h-full overflow-y-auto px-4 py-6"
        >
          <div className="max-w-2xl mx-auto space-y-3">
            {messages?.length === 0 && !isStreaming ? (
              <div className="flex flex-col items-center justify-center h-48 text-white/25 gap-2">
                <Bot className="w-8 h-8" />
                <p className="text-sm">Send a message to start the conversation</p>
              </div>
            ) : (
              messages?.map((msg, idx) => (
                <div
                  key={msg.id}
                  className={cn(
                    "flex gap-3 msg-enter",
                    msg.role === "user" ? "justify-end" : "justify-start"
                  )}
                  style={{ animationDelay: `${Math.min(idx * 0.02, 0.15)}s` }}
                >
                  {msg.role === "assistant" && (
                    <div
                      className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center mt-0.5"
                      style={{ background: "linear-gradient(135deg, #7c3aed, #a855f7)" }}
                    >
                      <Sparkles className="w-3.5 h-3.5 text-white" />
                    </div>
                  )}
                  <div className={cn("flex flex-col max-w-[85%]", msg.role === "user" && "items-end")}>
                    <div
                      className={cn(
                        "px-4 py-3",
                        msg.role === "user" ? "text-white" : "text-white/85"
                      )}
                      style={
                        msg.role === "user"
                          ? {
                              background: "linear-gradient(135deg, #7c3aed, #6d28d9)",
                              border: "1px solid rgba(168,85,247,0.4)",
                              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.18), 0 8px 24px rgba(109,40,217,0.32)",
                              borderRadius: "20px",
                            }
                          : {
                              background: "rgba(255,255,255,0.04)",
                              border: "1px solid rgba(255,255,255,0.08)",
                              backdropFilter: "blur(18px)",
                              WebkitBackdropFilter: "blur(18px)",
                              boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05), 0 4px 14px rgba(0,0,0,0.18)",
                              borderRadius: "4px 20px 20px 20px",
                            }
                      }
                    >
                      {msg.imageData && msg.imageMimeType?.startsWith("image/") && (
                        <img
                          src={
                            msg.imageData.startsWith("blob:") || msg.imageData.startsWith("data:")
                              ? msg.imageData
                              : `data:${msg.imageMimeType};base64,${msg.imageData}`
                          }
                          alt="Attached image"
                          className="mb-2 max-w-full rounded-xl"
                          style={{ maxHeight: 260, objectFit: "contain" }}
                        />
                      )}
                      {(msg.content && msg.content !== "[photo]") && (
                        <MessageContent content={msg.content} />
                      )}
                      {msg.role === "assistant" && msg.stopped && (
                        <div
                          className="mt-2 inline-flex items-center gap-1.5 text-[11px] italic text-white/40"
                          data-testid={`stopped-indicator-${msg.id}`}
                          title="You stopped this reply before it finished"
                        >
                          <CircleStop className="w-3 h-3" />
                          <span>Stopped by you</span>
                        </div>
                      )}
                    </div>
                    {/* Action bar for completed assistant messages */}
                    {msg.role === "assistant" && msg.content && !isStreaming && (
                      <MessageActionBar
                        content={msg.content}
                        messageId={msg.id}
                        onRegenerate={handleRegenerate}
                        onSaveAsPrompt={handleSaveAsPrompt}
                        disabled={isStreaming}
                      />
                    )}
                  </div>
                  {msg.role === "user" && <div className="w-7 shrink-0" />}
                </div>
              ))
            )}

            {/* Streaming bubble — only shown for the conversation that owns the active stream */}
            {isStreaming && streamingForConvId === conversationId && (
              <div className="flex gap-3 justify-start msg-enter">
                <div
                  className="shrink-0 w-7 h-7 rounded-lg flex items-center justify-center mt-0.5"
                  style={{ background: "linear-gradient(135deg, #7c3aed, #a855f7)" }}
                >
                  <Sparkles className="w-3.5 h-3.5 text-white" />
                </div>
                <div
                  className="px-4 py-3 max-w-[85%] text-white/85"
                  style={{
                    background: "rgba(255,255,255,0.04)",
                    border: "1px solid rgba(255,255,255,0.08)",
                    backdropFilter: "blur(18px)",
                    WebkitBackdropFilter: "blur(18px)",
                    boxShadow: "inset 0 1px 0 rgba(255,255,255,0.05), 0 4px 14px rgba(0,0,0,0.18)",
                    borderRadius: "4px 20px 20px 20px",
                  }}
                >
                  {streamedContent ? (
                    <MessageContent content={streamedContent} />
                  ) : (
                    <div className="flex items-center gap-1.5 py-1">
                      <div className="typing-dot" />
                      <div className="typing-dot" />
                      <div className="typing-dot" />
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Jump to latest floating button */}
        <AnimatePresence>
          {showJumpToLatest && (
            <motion.button
              initial={{ opacity: 0, y: 8, scale: 0.92 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 8, scale: 0.92 }}
              transition={{ duration: 0.18, ease: "easeOut" }}
              onClick={jumpToLatest}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium text-white/85 shadow-lg"
              style={{
                background: "rgba(20,16,34,0.90)",
                border: "1px solid rgba(168,85,247,0.35)",
                backdropFilter: "blur(16px)",
                WebkitBackdropFilter: "blur(16px)",
                boxShadow: "0 8px 24px rgba(0,0,0,0.45), 0 0 0 1px rgba(168,85,247,0.15)",
              }}
            >
              <ChevronDown className="w-3.5 h-3.5 text-violet-400" />
              Jump to latest
            </motion.button>
          )}
        </AnimatePresence>
      </div>

      {/* ── Input bar ── */}
      <div
        className="shrink-0 w-full pt-2"
        onDrop={handleDrop}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        style={{
          background: isDraggingOver
            ? "linear-gradient(to top, rgba(124,58,237,0.18) 80%, transparent)"
            : "linear-gradient(to top, rgba(12,12,20,1) 80%, transparent)",
          paddingBottom: "max(0.875rem, env(safe-area-inset-bottom))",
          paddingLeft: "max(0.75rem, env(safe-area-inset-left))",
          paddingRight: "max(0.75rem, env(safe-area-inset-right))",
          transition: "background 0.15s",
          outline: isDraggingOver ? "2px dashed rgba(168,85,247,0.6)" : "none",
          outlineOffset: "-4px",
          borderRadius: "0 0 12px 12px",
        }}
      >
        <div className="max-w-2xl mx-auto w-full">
          <div
            className="flex items-end gap-2 rounded-2xl px-3 py-2.5 w-full transition-all duration-200"
            style={{
              background: "rgba(255,255,255,0.04)",
              border: "1px solid rgba(255,255,255,0.09)",
              backdropFilter: "blur(24px)",
              WebkitBackdropFilter: "blur(24px)",
              boxShadow:
                "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(0,0,0,0.4)",
            }}
            onFocus={(e) => {
              (e.currentTarget as HTMLElement).style.borderColor = "rgba(168,85,247,0.4)";
              (e.currentTarget as HTMLElement).style.boxShadow =
                "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(0,0,0,0.4), 0 0 0 3px rgba(124,58,237,0.18)";
            }}
            onBlur={(e) => {
              (e.currentTarget as HTMLElement).style.borderColor = "rgba(255,255,255,0.09)";
              (e.currentTarget as HTMLElement).style.boxShadow =
                "inset 0 1px 0 rgba(255,255,255,0.06), 0 10px 30px rgba(0,0,0,0.4)";
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp,.pdf,.txt,.md,.csv,.json,.yaml,.yml,.xml,.ts,.tsx,.js,.jsx,.py,.rs,.go,.java,.c,.cpp,.h,.cs,.php,.rb,.sh,.sql"
              className="hidden"
              onChange={handleFileChange}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              title="Attach image or file"
              className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center text-white/30 hover:text-white/60 transition-colors"
            >
              <Paperclip className="w-4 h-4" />
            </button>

            {attachedFile && (
              <div className="shrink-0 flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white/10 border border-white/10 max-w-[140px]">
                {previewUrl ? (
                  <img src={previewUrl} alt="" className="w-7 h-7 rounded object-cover shrink-0" />
                ) : (
                  <Paperclip className="w-3.5 h-3.5 text-white/50 shrink-0" />
                )}
                <span className="text-[11px] text-white/60 truncate">{attachedFile.name}</span>
                <button
                  type="button"
                  onClick={clearAttachment}
                  className="ml-auto shrink-0 text-white/30 hover:text-white/70 transition-colors"
                  aria-label="Remove attachment"
                >
                  ×
                </button>
              </div>
            )}

            <textarea
              ref={textareaRef}
              value={input}
              onChange={handleInput}
              onKeyDown={handleKeyDown}
              placeholder="Message Pit…"
              rows={1}
              data-testid="input-message"
              className="flex-1 min-w-0 bg-transparent text-sm text-white/85 placeholder-white/25 outline-none leading-relaxed min-h-[24px] max-h-40"
              style={{
                resize: "none",
                fieldSizing: "content" as React.CSSProperties["fieldSizing"],
              }}
            />

            {isStreaming && streamingForConvId === conversationId ? (
              <button
                type="button"
                onClick={stopStreaming}
                data-testid="button-stop"
                aria-label="Stop generating"
                title="Stop generating"
                className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-150 hover:brightness-110 active:scale-[0.96]"
                style={{
                  background: "linear-gradient(135deg, #7c3aed, #a855f7)",
                  border: "1px solid rgba(168,85,247,0.45)",
                  boxShadow:
                    "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(124,58,237,0.35)",
                }}
              >
                <Square className="w-3.5 h-3.5 text-white fill-white" />
              </button>
            ) : (
              <button
                onClick={handleSend}
                disabled={!input.trim() && !attachedFile}
                data-testid="button-send"
                className="shrink-0 w-9 h-9 rounded-xl flex items-center justify-center transition-all duration-150 disabled:opacity-30 disabled:cursor-not-allowed"
                style={{
                  background: (input.trim() || attachedFile)
                    ? "linear-gradient(135deg, #7c3aed, #a855f7)"
                    : "rgba(255,255,255,0.07)",
                }}
              >
                <Send className="w-4 h-4 text-white" />
              </button>
            )}
          </div>
          <p className="text-center text-[10px] text-white/20 mt-1.5">
            Pit can make mistakes · Powered by OpenRouter & Anthropic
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
