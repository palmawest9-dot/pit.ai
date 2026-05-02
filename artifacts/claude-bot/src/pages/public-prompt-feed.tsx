import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import { ArrowBigUp, Globe2, Loader2, Send, Sparkles } from "lucide-react";
import {
  fetchPublicPromptFeed,
  setPromptVote,
  PROMPT_CATEGORIES,
  PUBLIC_FEED_SORTS,
  DEFAULT_CATEGORY,
  type PromptCategory,
  type PublicFeedSort,
  type PublicPrompt,
} from "@/lib/user-prompts";
import { useAuthModal } from "@/lib/auth-modal-context";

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

// Visible labels for the sort dropdown. Order here drives the dropdown
// option order; `newest` stays first as the default landing experience.
const SORT_LABELS: Record<PublicFeedSort, string> = {
  newest: "Newest",
  votes: "Most upvoted",
  trending: "Trending",
};

export default function PublicPromptFeedPage() {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [sort, setSort] = useState<PublicFeedSort>("newest");
  const [, setLocation] = useLocation();
  const { requireAuth } = useAuthModal();
  // Per-prompt vote-toggle in-flight guard. Same shape as the favorite /
  // public locks in lib/user-prompts.ts: a rapid double-click on the SAME
  // upvote button is dropped (returns immediately) so click #1's late
  // server response can't overwrite the optimistic state from click #2.
  // Toggles on different cards never block each other.
  const voteInFlight = useRef<Set<string>>(new Set());

  // Refetch whenever the sort mode changes. The `cancelled` flag drops
  // late responses from a previous sort that would otherwise overwrite
  // the in-flight one (e.g. user clicks Newest → Votes → Trending fast).
  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    (async () => {
      try {
        const prompts = await fetchPublicPromptFeed(sort);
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
  }, [sort]);

  const handleUse = (prompt: PublicPrompt) => {
    setLocation(`/?prompt=${encodeURIComponent(prompt.content)}`);
  };

  // Toggle this user's upvote on a card. If they're not signed in, the
  // auth modal opens first and the action runs after a successful sign-in
  // (see AuthModalProvider's `requireAuth` contract).
  const handleVote = (prompt: PublicPrompt) => {
    requireAuth(
      () => {
        void runVoteToggle(prompt.id, !prompt.hasVoted);
      },
      { intro: "Sign in to upvote prompts you like." },
    );
  };

  const runVoteToggle = async (promptId: string, next: boolean) => {
    if (voteInFlight.current.has(promptId)) return;
    voteInFlight.current.add(promptId);
    // Optimistic flip in the page's local state. We snapshot the previous
    // {voteCount, hasVoted} for that one row so we can roll back on failure
    // without stomping over concurrent updates to other rows.
    let prevSnapshot:
      | { voteCount: number; hasVoted: boolean }
      | null = null;
    setState((s) => {
      if (s.kind !== "ready") return s;
      const next_prompts = s.prompts.map((p) => {
        if (p.id !== promptId) return p;
        prevSnapshot = { voteCount: p.voteCount, hasVoted: p.hasVoted };
        return {
          ...p,
          hasVoted: next,
          voteCount: Math.max(0, p.voteCount + (next ? 1 : -1)),
        };
      });
      return { kind: "ready", prompts: next_prompts };
    });
    try {
      const result = await setPromptVote(promptId, next);
      if (result === null) {
        // Server says the prompt is gone or no longer public — drop it.
        setState((s) =>
          s.kind === "ready"
            ? {
                kind: "ready",
                prompts: s.prompts.filter((p) => p.id !== promptId),
              }
            : s,
        );
        return;
      }
      // Replace optimistic guess with server truth (handles e.g. our +1
      // landing on a row that already had this user's vote — server says
      // count is unchanged).
      setState((s) =>
        s.kind === "ready"
          ? {
              kind: "ready",
              prompts: s.prompts.map((p) =>
                p.id === promptId
                  ? {
                      ...p,
                      voteCount: result.voteCount,
                      hasVoted: result.hasVoted,
                    }
                  : p,
              ),
            }
          : s,
      );
    } catch {
      // Roll back the optimistic flip on transport / 401 / other errors.
      // The error is intentionally swallowed UI-side: the rollback itself
      // is the user-visible signal that the action didn't take. (A toast
      // would be nicer but is out of scope for this task.)
      if (prevSnapshot) {
        const snapshot: { voteCount: number; hasVoted: boolean } = prevSnapshot;
        setState((s) =>
          s.kind === "ready"
            ? {
                kind: "ready",
                prompts: s.prompts.map((p) =>
                  p.id === promptId ? { ...p, ...snapshot } : p,
                ),
              }
            : s,
        );
      }
    } finally {
      voteInFlight.current.delete(promptId);
    }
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
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <p className="text-xs text-white/40">
              {state.prompts.length}{" "}
              {state.prompts.length === 1 ? "prompt" : "prompts"} ·{" "}
              {SORT_LABELS[sort].toLowerCase()}
            </p>
            <SortPicker value={sort} onChange={setSort} />
          </div>
          <ul
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3"
            data-testid="public-feed-grid"
          >
            {state.prompts.map((p) => (
              <PublicPromptCard
                key={p.id}
                prompt={p}
                onUse={() => handleUse(p)}
                onVote={() => handleVote(p)}
              />
            ))}
          </ul>
        </>
      )}
    </PageShell>
  );
}

/**
 * Sort dropdown for the public feed. Plain `<select>` is intentional —
 * native styling matches the system font picker, the page is short
 * enough that a fancy custom popover would be overkill, and screen
 * readers / keyboard users get the right behavior for free.
 */
function SortPicker({
  value,
  onChange,
}: {
  value: PublicFeedSort;
  onChange: (next: PublicFeedSort) => void;
}) {
  return (
    <label className="inline-flex items-center gap-1.5 text-[11px] text-white/55">
      <span>Sort</span>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value as PublicFeedSort)}
        data-testid="public-feed-sort"
        className="bg-white/[0.06] border border-white/10 rounded-md px-2 py-1 text-xs text-white/85 hover:bg-white/[0.08] focus:outline-none focus:ring-1 focus:ring-white/20"
      >
        {PUBLIC_FEED_SORTS.map((mode) => (
          <option key={mode} value={mode} className="bg-black">
            {SORT_LABELS[mode]}
          </option>
        ))}
      </select>
    </label>
  );
}

function PublicPromptCard({
  prompt,
  onUse,
  onVote,
}: {
  prompt: PublicPrompt;
  onUse: () => void;
  onVote: () => void;
}) {
  const style =
    CATEGORY_STYLES[prompt.category] ?? CATEGORY_STYLES[DEFAULT_CATEGORY];
  // The whole card is a relative container so the action buttons can sit
  // as SIBLINGS of the navigation link (HTML disallows nested <a>/<button>).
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
      <div className="flex items-center justify-between gap-2 px-4 pb-3 pt-1">
        <UpvoteButton
          promptId={prompt.id}
          voteCount={prompt.voteCount}
          hasVoted={prompt.hasVoted}
          onClick={onVote}
        />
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

/**
 * Reusable upvote control: arrow icon + numeric count, color shifts
 * between neutral (not voted) and amber (voted). The button always shows
 * the count even when nobody has voted yet (renders as `0`) — keeps card
 * widths stable across the grid and lets users see at a glance how many
 * prompts have any traction.
 *
 * `aria-pressed` toggles for screen readers; the visible label includes
 * the current count for the same reason.
 */
function UpvoteButton({
  promptId,
  voteCount,
  hasVoted,
  onClick,
  size = "sm",
}: {
  promptId: string;
  voteCount: number;
  hasVoted: boolean;
  onClick: () => void;
  size?: "sm" | "md";
}) {
  const sizing =
    size === "md"
      ? "px-3 py-1.5 text-xs gap-1.5"
      : "px-2 py-1 text-[11px] gap-1";
  const iconSize = size === "md" ? "w-4 h-4" : "w-3.5 h-3.5";
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={hasVoted}
      aria-label={`Upvote — ${voteCount} ${voteCount === 1 ? "vote" : "votes"}`}
      data-testid={`public-feed-vote-${promptId}`}
      className={`inline-flex items-center rounded-md font-medium border transition-colors ${sizing} ${
        hasVoted
          ? "text-amber-200 bg-amber-400/10 border-amber-300/30 hover:bg-amber-400/15"
          : "text-white/70 bg-white/[0.04] border-white/10 hover:bg-white/[0.08] hover:text-white/90"
      }`}
    >
      <ArrowBigUp
        className={`${iconSize} ${hasVoted ? "fill-amber-300" : ""}`}
        aria-hidden="true"
      />
      <span data-testid={`public-feed-vote-count-${promptId}`}>
        {voteCount}
      </span>
    </button>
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
