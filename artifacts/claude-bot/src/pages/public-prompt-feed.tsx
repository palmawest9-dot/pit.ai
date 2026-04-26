import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { Globe2, Loader2, Send, Sparkles } from "lucide-react";
import {
  fetchPublicPromptFeed,
  PROMPT_CATEGORIES,
  DEFAULT_CATEGORY,
  type PromptCategory,
  type PublicPrompt,
} from "@/lib/user-prompts";

/**
 * Public feed page at /prompts/public — anonymous browsable list of every
 * prompt whose owner has flipped the share toggle on /prompts.
 *
 * Click a card → navigate to its existing /prompts/:id/public detail page.
 * Click "Use this prompt" → drop the prompt body into the chat input via
 * the same `?prompt=…` URL-param contract used everywhere else (no
 * `recordPromptUsage` call — viewer is typically not the owner).
 *
 * Loading / empty / error / ready states are explicit. The whole page is
 * unauthenticated; nothing here knows or cares about `useAuth`.
 */

type State =
  | { kind: "loading" }
  | { kind: "ready"; prompts: PublicPrompt[] }
  | { kind: "error"; message: string };

export default function PublicPromptFeedPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [, setLocation] = useLocation();

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    (async () => {
      try {
        const prompts = await fetchPublicPromptFeed();
        if (cancelled) return;
        setState({ kind: "ready", prompts });
      } catch (err) {
        if (cancelled) return;
        setState({
          kind: "error",
          message:
            err instanceof Error
              ? err.message
              : "Couldn't load shared prompts right now.",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleUse = (prompt: PublicPrompt) => {
    setLocation(`/?prompt=${encodeURIComponent(prompt.content)}`);
  };

  return (
    <PageShell>
      <Link
        href="/"
        className="self-start text-xs text-white/35 hover:text-white/70 transition-colors"
      >
        ← Pit AI
      </Link>

      <header className="flex flex-col gap-2">
        <div className="flex items-center gap-2 text-sky-300/80">
          <Globe2 className="w-4 h-4" aria-hidden="true" />
          <span className="text-xs font-semibold uppercase tracking-wide">
            Public prompt feed
          </span>
        </div>
        <h1
          className="text-2xl sm:text-3xl font-bold text-white"
          data-testid="public-feed-title"
        >
          Shared prompts
        </h1>
        <p className="text-sm text-white/55 max-w-2xl leading-relaxed">
          Prompts that other Pit AI users have made public. Open one to read
          the full body, or drop it straight into the chat input.
        </p>
      </header>

      {state.kind === "loading" && (
        <div
          className="flex items-center gap-2 text-white/55 py-12 self-center"
          data-testid="public-feed-loading"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span className="text-sm">Loading shared prompts…</span>
        </div>
      )}

      {state.kind === "error" && (
        <p
          className="text-sm text-red-300/80 py-12 text-center"
          data-testid="public-feed-error"
        >
          {state.message}
        </p>
      )}

      {state.kind === "ready" && state.prompts.length === 0 && (
        <div
          className="flex flex-col items-center gap-3 py-16 text-center"
          data-testid="public-feed-empty"
        >
          <Sparkles className="w-8 h-8 text-white/30" aria-hidden="true" />
          <h2 className="text-lg font-semibold text-white">
            No public prompts yet
          </h2>
          <p className="max-w-md text-sm text-white/55">
            When someone shares one of their saved prompts, it'll show up
            here for everyone to use.
          </p>
        </div>
      )}

      {state.kind === "ready" && state.prompts.length > 0 && (
        <>
          <p className="text-xs text-white/40">
            {state.prompts.length}{" "}
            {state.prompts.length === 1 ? "prompt" : "prompts"} · newest
            first
          </p>
          <ul
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
            data-testid="public-feed-grid"
          >
            {state.prompts.map((p) => (
              <PublicPromptCard
                key={p.id}
                prompt={p}
                onUse={() => handleUse(p)}
              />
            ))}
          </ul>
        </>
      )}
    </PageShell>
  );
}

function PublicPromptCard({
  prompt,
  onUse,
}: {
  prompt: PublicPrompt;
  onUse: () => void;
}) {
  const style =
    CATEGORY_STYLES[prompt.category] ?? CATEGORY_STYLES[DEFAULT_CATEGORY];
  // The whole card is a relative container so the Use button can sit as a
  // SIBLING of the navigation link (HTML disallows nested <a>/<button>).
  return (
    <li
      className="relative flex flex-col rounded-xl border border-white/10 bg-white/[0.03] hover:bg-white/[0.05] transition-colors"
      data-testid={`public-feed-card-${prompt.id}`}
    >
      <Link
        href={`/prompts/${prompt.id}/public`}
        className="flex flex-col gap-2 p-4 pb-2 group"
      >
        <span
          className={`self-start inline-flex items-center text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-md ${style.fg}`}
          style={{
            background: style.bg,
            border: `1px solid ${style.border}`,
          }}
        >
          {categoryLabel(prompt.category)}
        </span>
        <h3 className="text-sm font-semibold text-white leading-snug group-hover:text-white/90">
          {prompt.title}
        </h3>
        {prompt.description && (
          <p className="text-xs text-white/55 leading-relaxed line-clamp-3">
            {prompt.description}
          </p>
        )}
      </Link>
      <div className="flex items-center justify-end gap-2 px-4 pb-3 pt-1">
        <button
          type="button"
          onClick={onUse}
          data-testid={`public-feed-use-${prompt.id}`}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-medium text-white/85 bg-white/[0.06] hover:bg-white/[0.1] border border-white/10 transition-colors"
        >
          <Send className="w-3 h-3" aria-hidden="true" />
          Use this prompt
        </button>
      </div>
    </li>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="min-h-dvh w-full"
      style={{ background: "hsl(240 15% 5%)" }}
      data-testid="page-public-prompt-feed"
    >
      <div className="mx-auto w-full max-w-6xl px-4 sm:px-6 py-6 sm:py-10 flex flex-col gap-6">
        {children}
      </div>
    </div>
  );
}

// Per-category badge palette. Mirrored from /prompts (pages/prompts.tsx) so
// shared and private libraries feel like the same product. Kept locally
// rather than imported to avoid pulling auth-aware code into this public
// page; if these palettes drift, dedupe into a shared module.
const CATEGORY_STYLES: Record<
  PromptCategory,
  { fg: string; bg: string; border: string }
> = {
  general: {
    fg: "text-slate-200",
    bg: "rgba(148,163,184,0.12)",
    border: "rgba(148,163,184,0.3)",
  },
  coding: {
    fg: "text-emerald-200",
    bg: "rgba(52,211,153,0.12)",
    border: "rgba(52,211,153,0.3)",
  },
  writing: {
    fg: "text-sky-200",
    bg: "rgba(56,189,248,0.12)",
    border: "rgba(56,189,248,0.3)",
  },
  marketing: {
    fg: "text-amber-200",
    bg: "rgba(251,191,36,0.12)",
    border: "rgba(251,191,36,0.3)",
  },
  research: {
    fg: "text-violet-200",
    bg: "rgba(167,139,250,0.12)",
    border: "rgba(167,139,250,0.3)",
  },
  analysis: {
    fg: "text-cyan-200",
    bg: "rgba(34,211,238,0.12)",
    border: "rgba(34,211,238,0.3)",
  },
};

function categoryLabel(id: PromptCategory): string {
  return PROMPT_CATEGORIES.find((c) => c.id === id)?.label ?? "General";
}
