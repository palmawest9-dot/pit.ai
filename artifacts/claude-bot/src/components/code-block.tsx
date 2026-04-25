import { useCallback, useState } from "react";
import { Check, Copy } from "lucide-react";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";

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
  const label = prettifyLanguage(language);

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
