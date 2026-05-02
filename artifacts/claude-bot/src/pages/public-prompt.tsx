import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "wouter";
import {
  ArrowBigUp,
  ArrowLeft,
  FileText,
  Loader2,
  Lock,
  Send,
} from "lucide-react";
import { PromptCard } from "@/components/code-block";
import {
  fetchPublicPrompt,
  setPromptVote,
  type PublicPrompt,
} from "@/lib/user-prompts";
import { useAuthModal } from "@/lib/auth-modal-context";

/**
 * Public, read-only view of a shared prompt at /prompts/:id/public.
 *
 * No authentication required. The server returns 404 for both private
 * prompts and non-existent ids, so we collapse them into a single
 * "not found" UI here. Owners viewing their own public link see exactly
 * the same thing as anonymous viewers — that's the point.
 *
 * Actions:
 * - Copy: handled by `PromptCard`'s built-in copy button.
 * - Use this prompt: hands the content off to the chat input via the same
 *   `?prompt=` URL-param mechanism the saved-prompts page uses.
 */
type State =
  | { kind: "loading" }
  | { kind: "ready"; prompt: PublicPrompt }
  | { kind: "missing" }
  | { kind: "error"; message: string };

export default function PublicPromptPage({ id }: { id: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [, setLocation] = useLocation();
  const { requireAuth } = useAuthModal();
  // In-flight guard for the upvote toggle: rapid double-clicks are dropped
  // so a slow click #1 response can't overwrite click #2's optimistic state.
  const voteInFlight = useRef(false);

  useEffect(() => {
    let cancelled = false;
    setState({ kind: "loading" });
    (async () => {
      try {
        const prompt = await fetchPublicPrompt(id);
        if (cancelled) return;
        setState(
          prompt ? { kind: "ready", prompt } : { kind: "missing" },
        );
      } catch (err) {
        if (cancelled) return;
        setState({
          kind: "error",
          message:
            err instanceof Error
              ? err.message
              : "Couldn't load this prompt right now.",
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id]);

  // Hand the prompt content off to the chat input via the existing
  // ?prompt=… URL-param contract. We do NOT call recordPromptUsage here
  // because the viewer typically isn't the owner — usage is tracked by
  // the owner's own "Send to Chat" clicks on /prompts.
  const handleUse = () => {
    if (state.kind !== "ready") return;
    setLocation(`/?prompt=${encodeURIComponent(state.prompt.content)}`);
  };

  const handleVote = () => {
    if (state.kind !== "ready") return;
    const prompt = state.prompt;
    requireAuth(
      () => {
        void runVoteToggle(prompt.id, !prompt.hasVoted);
      },
      { intro: "Sign in to upvote this prompt." },
    );
  };

  const runVoteToggle = async (promptId: string, next: boolean) => {
    if (voteInFlight.current) return;
    voteInFlight.current = true;
    let prevSnapshot:
      | { voteCount: number; hasVoted: boolean }
      | null = null;
    setState((s) => {
      if (s.kind !== "ready" || s.prompt.id !== promptId) return s;
      prevSnapshot = {
        voteCount: s.prompt.voteCount,
        hasVoted: s.prompt.hasVoted,
      };
      return {
        kind: "ready",
        prompt: {
          ...s.prompt,
          hasVoted: next,
          voteCount: Math.max(0, s.prompt.voteCount + (next ? 1 : -1)),
        },
      };
    });
    try {
      const result = await setPromptVote(promptId, next);
      if (result === null) {
        // Server says the prompt is gone or no longer public — collapse to
        // the same not-found state anonymous viewers see.
        setState({ kind: "missing" });
        return;
      }
      setState((s) =>
        s.kind === "ready" && s.prompt.id === promptId
          ? {
              kind: "ready",
              prompt: {
                ...s.prompt,
                voteCount: result.voteCount,
                hasVoted: result.hasVoted,
              },
            }
          : s,
      );
    } catch {
      if (prevSnapshot) {
        const snapshot: { voteCount: number; hasVoted: boolean } = prevSnapshot;
        setState((s) =>
          s.kind === "ready" && s.prompt.id === promptId
            ? {
                kind: "ready",
                prompt: { ...s.prompt, ...snapshot },
              }
            : s,
        );
      }
    } finally {
      voteInFlight.current = false;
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

      {state.kind === "loading" && (
        <div
          className="flex items-center gap-2 text-white/55 py-12 self-center"
          data-testid="public-prompt-loading"
        >
          <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
          <span className="text-sm">Loading prompt…</span>
        </div>
      )}

      {state.kind === "missing" && (
        <div
          className="flex flex-col items-center gap-3 py-16 text-center"
          data-testid="public-prompt-missing"
        >
          <Lock className="w-8 h-8 text-white/30" aria-hidden="true" />
          <h1 className="text-lg font-semibold text-white">
            This prompt isn't available
          </h1>
          <p className="max-w-md text-sm text-white/55">
            The link is invalid, or its owner has set the prompt back to
            private.
          </p>
          <Link
            href="/prompts/public"
            className="mt-2 inline-flex items-center gap-1.5 text-xs text-white/60 hover:text-white/85 transition-colors"
          >
            <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            Browse other shared prompts
          </Link>
        </div>
      )}

      {state.kind === "error" && (
        <p
          className="text-sm text-red-300/80 py-12 text-center"
          data-testid="public-prompt-error"
        >
          {state.message}
        </p>
      )}

      {state.kind === "ready" && (
        <>
          <header className="flex flex-col gap-2">
            <div className="flex items-center gap-2 text-pink-300/80">
              <FileText className="w-4 h-4" aria-hidden="true" />
              <span className="text-xs font-semibold uppercase tracking-wide">
                Shared prompt
              </span>
            </div>
            <h1
              className="text-2xl sm:text-3xl font-bold text-white"
              data-testid="public-prompt-title"
            >
              {state.prompt.title}
            </h1>
            {state.prompt.description && (
              <p className="text-sm text-white/55 max-w-2xl leading-relaxed">
                {state.prompt.description}
              </p>
            )}
          </header>

          <div className="flex items-center gap-3 flex-wrap">
            <button
              type="button"
              onClick={handleUse}
              data-testid="button-public-use"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-sm font-medium text-white transition-all hover:brightness-110 active:scale-[0.98]"
              style={{
                background: "linear-gradient(135deg, #db2777, #ec4899)",
                border: "1px solid rgba(236,72,153,0.4)",
                boxShadow:
                  "inset 0 1px 0 rgba(255,255,255,0.18), 0 6px 18px rgba(219,39,119,0.3)",
              }}
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              Use this prompt
            </button>
            <button
              type="button"
              onClick={handleVote}
              aria-pressed={state.prompt.hasVoted}
              aria-label={`Upvote — ${state.prompt.voteCount} ${state.prompt.voteCount === 1 ? "vote" : "votes"}`}
              data-testid="button-public-vote"
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-sm font-medium border transition-colors ${
                state.prompt.hasVoted
                  ? "text-amber-200 bg-amber-400/10 border-amber-300/30 hover:bg-amber-400/15"
                  : "text-white/80 bg-white/[0.05] border-white/10 hover:bg-white/[0.08] hover:text-white"
              }`}
            >
              <ArrowBigUp
                className={`w-4 h-4 ${state.prompt.hasVoted ? "fill-amber-300" : ""}`}
                aria-hidden="true"
              />
              <span data-testid="public-prompt-vote-count">
                {state.prompt.voteCount}
              </span>
            </button>
            <p className="text-[11px] text-white/40">
              We'll drop this prompt into the chat input — you can edit it
              before sending.
            </p>
          </div>

          <PromptCard
            code={state.prompt.content}
            title={state.prompt.title}
            maxHeight={520}
          />
        </>
      )}
    </PageShell>
  );
}

function PageShell({ children }: { children: React.ReactNode }) {
  return (
    <div
      className="min-h-dvh w-full"
      style={{ background: "hsl(240 15% 5%)" }}
      data-testid="page-public-prompt"
    >
      <div className="mx-auto w-full max-w-5xl px-4 sm:px-6 py-6 sm:py-10 flex flex-col gap-6">
        {children}
      </div>
    </div>
  );
}
