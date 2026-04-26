import { useEffect, useState } from "react";
import { Link, useLocation } from "wouter";
import { FileText, Send, ArrowLeft, Loader2, Lock } from "lucide-react";
import { PromptCard } from "@/components/code-block";
import {
  fetchPublicPrompt,
  type PublicPrompt,
} from "@/lib/user-prompts";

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
