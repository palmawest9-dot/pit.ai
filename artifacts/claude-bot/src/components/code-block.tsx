import { useCallback, useEffect, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

// ── Shiki syntax highlighting ────────────────────────────────────────────────
// Lazy-loaded singleton: the first <CodeBlock> with a supported language
// triggers a dynamic import of `shiki` and creates one shared highlighter for
// the whole page. Subsequent blocks reuse it. If the import or highlight call
// fails for any reason we silently fall back to plain text rendering.

const SHIKI_LANG_MAP: Record<string, string> = {
  js: "javascript",
  jsx: "javascript",
  javascript: "javascript",
  ts: "typescript",
  tsx: "typescript",
  typescript: "typescript",
  py: "python",
  python: "python",
  json: "json",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  sql: "sql",
};

type ShikiHighlighter = {
  codeToHtml: (code: string, opts: Record<string, unknown>) => string;
};

// Cache as `unknown` so we don't pull Shiki's generic Highlighter types into
// our public surface (and don't leak them into the main bundle). Cast at the
// call site to our minimal `ShikiHighlighter` shape — we only use codeToHtml.
let highlighterPromise: Promise<unknown> | null = null;

async function getHighlighter(): Promise<ShikiHighlighter> {
  if (!highlighterPromise) {
    highlighterPromise = (async () => {
      const shiki = await import("shiki");
      return shiki.createHighlighter({
        themes: ["github-dark"],
        langs: ["javascript", "typescript", "python", "json", "bash", "sql"],
      });
    })().catch((err) => {
      // Reset so a future block can retry; re-throw so the caller falls back.
      highlighterPromise = null;
      throw err;
    });
  }
  return (await highlighterPromise) as ShikiHighlighter;
}

export type CodeBlockProps = {
  code: string;
  language?: string;
  filename?: string;
  className?: string;
  maxHeight?: number | string;
  showLineNumbers?: boolean;
};

const PRETTY_LANGUAGE: Record<string, string> = {
  ts: "TypeScript",
  tsx: "TSX",
  js: "JavaScript",
  jsx: "JSX",
  py: "Python",
  python: "Python",
  json: "JSON",
  sh: "Shell",
  bash: "Bash",
  zsh: "Zsh",
  yml: "YAML",
  yaml: "YAML",
  sql: "SQL",
  md: "Markdown",
  txt: "Plaintext",
  plaintext: "Plaintext",
  html: "HTML",
  css: "CSS",
  go: "Go",
  rs: "Rust",
  java: "Java",
  kotlin: "Kotlin",
  swift: "Swift",
  ruby: "Ruby",
  php: "PHP",
};

function prettifyLanguage(lang?: string): string {
  if (!lang) return "Plaintext";
  const key = lang.trim().toLowerCase();
  return PRETTY_LANGUAGE[key] ?? lang;
}

/**
 * Copy text to the clipboard with a graceful fallback for non-secure
 * contexts (e.g. plain http) where `navigator.clipboard` is undefined.
 */
async function writeClipboard(text: string): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  // Legacy fallback: hidden textarea + execCommand("copy")
  const ta = document.createElement("textarea");
  ta.value = text;
  ta.setAttribute("readonly", "");
  ta.style.position = "fixed";
  ta.style.top = "-1000px";
  ta.style.opacity = "0";
  document.body.appendChild(ta);
  ta.select();
  try {
    const ok = document.execCommand("copy");
    if (!ok) throw new Error("execCommand copy failed");
  } finally {
    document.body.removeChild(ta);
  }
}

export function CodeBlock({
  code,
  language,
  filename,
  className,
  maxHeight = 480,
  showLineNumbers = false,
}: CodeBlockProps) {
  const { toast } = useToast();
  const [copied, setCopied] = useState(false);
  const [highlightedHtml, setHighlightedHtml] = useState<string | null>(null);
  const label = prettifyLanguage(language);

  // Lazy-highlight the code with Shiki when (a) the language is in the
  // supported set and (b) line numbers are off (line numbers use a custom
  // grid layout that Shiki can't preserve). Re-runs on every code/language
  // change — important for streaming, where chunks extend `code` and we want
  // tokens to keep up. Failures fall back to plain text rendering.
  useEffect(() => {
    const langKey = (language ?? "").trim().toLowerCase();
    const shikiLang = SHIKI_LANG_MAP[langKey];
    if (!shikiLang || !code || showLineNumbers) {
      setHighlightedHtml(null);
      return;
    }
    let cancelled = false;
    getHighlighter()
      .then((h) => {
        if (cancelled) return;
        const html = h.codeToHtml(code, {
          lang: shikiLang,
          theme: "github-dark",
          transformers: [
            {
              // Strip Shiki's inline background/color so the existing card
              // chrome (bg-card / text colors) shows through unchanged.
              // Re-apply Tailwind classes that exactly mirror the plain-text
              // <pre> below so layout & spacing stay byte-identical.
              pre(node: { properties: Record<string, unknown> }) {
                node.properties.style = "";
                node.properties.class =
                  "m-0 px-3 py-3 text-[13px] leading-relaxed sm:px-4 sm:text-sm font-mono whitespace-pre";
              },
              code(node: { properties: Record<string, unknown> }) {
                node.properties.class = "block";
              },
            },
          ],
        });
        if (!cancelled) setHighlightedHtml(html);
      })
      .catch(() => {
        if (!cancelled) setHighlightedHtml(null);
      });
    return () => {
      cancelled = true;
    };
  }, [code, language, showLineNumbers]);

  const onCopy = useCallback(async () => {
    try {
      await writeClipboard(code);
      setCopied(true);
      toast({ title: "Copied", description: "Copied to clipboard." });
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      toast({
        title: "Copy failed",
        description: "Your browser blocked clipboard access.",
        variant: "destructive",
      });
    }
  }, [code, toast]);

  const heightStyle =
    typeof maxHeight === "number" ? `${maxHeight}px` : maxHeight;

  const lines = showLineNumbers ? code.split("\n") : null;

  return (
    <div
      className={cn(
        "group relative w-full overflow-hidden rounded-xl border border-border bg-card text-card-foreground shadow-lg",
        className,
      )}
      data-testid="code-block"
    >
      {/* Header bar */}
      <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 sm:px-4">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="rounded-md bg-muted px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground"
            aria-label={`Language: ${label}`}
            data-testid="code-block-language"
          >
            {label}
          </span>
          {filename ? (
            <span
              className="truncate text-xs text-muted-foreground"
              title={filename}
              data-testid="code-block-filename"
            >
              {filename}
            </span>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onCopy}
          className={cn(
            "inline-flex h-7 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium transition-colors",
            "text-muted-foreground hover:bg-muted hover:text-foreground",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card",
            copied && "text-emerald-400 hover:text-emerald-300",
          )}
          aria-label={copied ? "Copied" : "Copy to clipboard"}
          data-testid="code-block-copy"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          <span className="hidden sm:inline">{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>

      {/* Scrollable content (focusable so keyboard users can scroll long blocks) */}
      <div
        className="overflow-auto focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        style={{ maxHeight: heightStyle }}
        tabIndex={0}
        role="region"
        aria-label={filename ? `${label} code: ${filename}` : `${label} code snippet`}
        data-testid="code-block-scroll"
      >
        {highlightedHtml && !showLineNumbers ? (
          // Shiki output: a self-contained <pre><code>…</code></pre> with
          // inline token colors. Our transformer above re-applies the same
          // Tailwind classes the plain branch uses, so the chrome is identical.
          <div
            data-testid="code-block-shiki"
            dangerouslySetInnerHTML={{ __html: highlightedHtml }}
          />
        ) : (
          <pre className="m-0 px-3 py-3 text-[13px] leading-relaxed sm:px-4 sm:text-sm">
            {lines ? (
              <code className="block font-mono">
                {lines.map((line, i) => (
                  <span key={i} className="grid grid-cols-[2.25rem_1fr] gap-2">
                    <span
                      aria-hidden="true"
                      className="select-none text-right text-muted-foreground/60"
                    >
                      {i + 1}
                    </span>
                    <span className="whitespace-pre-wrap break-words">
                      {line || "\u00A0"}
                    </span>
                  </span>
                ))}
              </code>
            ) : (
              <code className="block whitespace-pre font-mono">{code}</code>
            )}
          </pre>
        )}
      </div>
    </div>
  );
}

export type PromptCardProps = Omit<
  CodeBlockProps,
  "language" | "showLineNumbers" | "filename"
> & {
  title?: string;
};

/**
 * PromptCard — opinionated wrapper around CodeBlock for plain-text prompts.
 * Forces the "Plaintext" badge, hides line numbers, and surfaces a `title`
 * prop instead of `filename` to better describe its intent.
 */
export function PromptCard({ title, ...rest }: PromptCardProps) {
  return (
    <CodeBlock
      {...rest}
      language="Plaintext"
      filename={title}
      showLineNumbers={false}
    />
  );
}

export default CodeBlock;
