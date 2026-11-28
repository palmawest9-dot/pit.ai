import React, { useMemo } from "react";
import { Check, KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Keyring Console model picker.
 *
 * A quiet operator control: model rows grouped behind the provider whose key
 * pays for them. Selection is a hairline rule and the signal accent, not a glow.
 */

export interface ModelOption {
  id: string;
  label: string;
  shortLabel: string;
  desc: string;
  tag: string;
  badge?: string;
}

const PROVIDER_META: Record<
  string,
  { name: string; key: string; glyph: string; order: number }
> = {
  Claude: { name: "Anthropic", key: "anthropic", glyph: "A", order: 0 },
  GPT: { name: "OpenAI", key: "openai", glyph: "O", order: 1 },
  Gemini: { name: "Google", key: "gemini", glyph: "G", order: 2 },
  Others: { name: "Community", key: "openrouter", glyph: "·", order: 3 },
};

function providerOf(tag: string) {  return (
    PROVIDER_META[tag] ?? {
      name: tag,
      key: tag.toLowerCase(),
      glyph: tag.slice(0, 1).toUpperCase(),
      order: 99,
    }
  );
}

export function providerLabel(tag: string) {
  return providerOf(tag).name;
}

export function ModelPicker({
  models,
  currentModelId,
  onSelect,
  onManageKeys,
}: {
  models: readonly ModelOption[];
  currentModelId: string;
  onSelect: (id: string) => void;
  onManageKeys?: () => void;
}) {
  const sections = useMemo(() => {
    const tags = Array.from(new Set(models.map((m) => m.tag))).sort(
      (a, b) => providerOf(a).order - providerOf(b).order
    );
    return tags.map((tag) => ({
      tag,
      provider: providerOf(tag),
      items: models.filter((m) => m.tag === tag),
    }));
  }, [models]);

  return (
    <div className="w-full overflow-hidden rounded-md border border-[var(--kg-line-strong)] bg-[var(--kg-surface)] shadow-[var(--kg-shadow-2)]">
      <div className="flex items-center justify-between border-b border-[var(--kg-line)] px-3 py-1.5">
        <span className="kg-eyebrow">Model rail</span>
        {onManageKeys && (
          <button
            type="button"
            onClick={onManageKeys}
            className="kg-link kg-focus kg-mono inline-flex min-h-[32px] items-center gap-1.5 rounded-sm px-1.5 text-[10px] uppercase tracking-[0.14em]"
          >
            <KeyRound className="h-3 w-3" aria-hidden />
            API keys
          </button>
        )}
      </div>

      <div className="max-h-[min(56vh,420px)] overflow-y-auto overscroll-contain max-md:max-h-none max-md:overflow-visible">
        {sections.map((section) => {
          const currentInSection = section.items.some(
            (m) => m.id === currentModelId
          );
          return (
            <section
              key={section.tag}
              className="border-b border-[var(--kg-line)] last:border-b-0"
            >
              <div className="sticky top-0 z-10 flex items-center gap-2 bg-[var(--kg-surface)] px-3 py-1.5 max-md:static max-md:bg-transparent">
                <span
                  className={cn(
                    "flex h-4 w-4 items-center justify-center rounded-[3px] border text-[9px] font-semibold",
                    currentInSection
                      ? "border-[var(--kg-accent-line)] text-[var(--kg-accent)]"
                      : "border-[var(--kg-line-strong)] text-[var(--kg-faint)]"
                  )}
                  aria-hidden
                >
                  {section.provider.glyph}
                </span>
                <span className="kg-mono text-[10px] uppercase tracking-[0.14em] text-[var(--kg-muted)]">
                  {section.provider.name}
                </span>
                <span className="kg-mono text-[10px] text-[var(--kg-faint)]">
                  {section.provider.key}
                </span>
                {currentInSection && (
                  <span className="kg-mono ml-auto inline-flex items-center gap-1 text-[9px] uppercase tracking-[0.14em] text-[var(--kg-accent)]">
                    <span className="kg-live h-1 w-1 rounded-full bg-[var(--kg-accent)]" />
                    active
                  </span>
                )}
              </div>

              <div role="listbox" aria-label={`${section.provider.name} models`}>
                {section.items.map((m) => {
                  const isActive = m.id === currentModelId;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      onClick={() => onSelect(m.id)}
                      className={cn(
                        "group relative flex min-h-[44px] w-full items-center gap-3 px-3 py-2 text-left transition-colors",
                        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--kg-accent-line)]",
                        isActive
                          ? "bg-[var(--kg-accent-soft)]"
                          : "hover:bg-[var(--kg-surface-2)]"
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          "absolute inset-y-0 left-0 w-px transition-colors",
                          isActive ? "bg-[var(--kg-accent)]" : "bg-transparent"
                        )}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span
                            className={cn(
                              "truncate text-[13px] leading-tight",
                              isActive
                                ? "font-medium text-[var(--kg-text)]"
                                : "text-[var(--kg-text)]"
                            )}
                          >
                            {m.label}
                          </span>
                          {m.badge && (
                            <span className="kg-mono shrink-0 rounded-[3px] border border-[var(--kg-line)] px-1 py-px text-[9px] uppercase tracking-[0.12em] text-[var(--kg-faint)]">
                              {m.badge}
                            </span>
                          )}
                        </span>
                        <span className="mt-0.5 block truncate text-[11px] text-[var(--kg-muted)]">
                          {m.desc}
                        </span>
                      </span>
                      <Check
                        className={cn(
                          "h-3.5 w-3.5 shrink-0",
                          isActive
                            ? "text-[var(--kg-accent)]"
                            : "text-transparent group-hover:text-[var(--kg-faint)]"
                        )}
                        aria-hidden
                      />
                    </button>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>

      <p className="border-t border-[var(--kg-line)] px-3 py-2 text-[10px] leading-relaxed text-[var(--kg-faint)]">
        Keys stay on your server. Pick a model — the rail above the transcript
        always names what is answering.
      </p>
    </div>
  );
}
