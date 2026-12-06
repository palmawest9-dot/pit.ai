import React, { useMemo, useRef, useState } from "react";
import { Check, KeyRound } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  communityCounts,
  modelCost,
  useOpenRouterKey,
  useProviderGaps,
  type ModelCost,
} from "@/lib/provider-models";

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
  cost?: ModelCost;
}

const PROVIDER_META: Record<
  string,
  { name: string; key: string; glyph: string; order: number }
> = {
  Claude: { name: "Anthropic", key: "anthropic", glyph: "A", order: 0 },
  GPT: { name: "OpenAI", key: "openai", glyph: "O", order: 1 },
  Gemini: { name: "Google", key: "gemini", glyph: "G", order: 2 },
  Others: { name: "OpenRouter", key: "openrouter", glyph: "·", order: 3 },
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
  hiddenModels,
  guestPreview = false,
}: {
  models: readonly ModelOption[];
  currentModelId: string;
  onSelect: (id: string) => void;
  onManageKeys?: () => void;
  /** Seeded models left out of the rail, with the reason to show. */
  hiddenModels?: readonly { id: string; reason: "no-key" | "not-listed"; provider?: string }[];
  /**
   * Signed out there is no key to consult — key metadata is per account and
   * server-only — so the rail shows the seeded catalogue unfiltered. It says
   * so, rather than passing that list off as the key's served models.
   */
  guestPreview?: boolean;
}) {
  const [freeOnly, setFreeOnly] = useState(true);
  const gaps = useProviderGaps();
  const notListed = (hiddenModels ?? []).filter((m) => m.reason === "not-listed");
  const { hasKey: hasOpenRouterKey, tier: openRouterTier } = useOpenRouterKey();
  // A free-tier key cannot run paid OpenRouter models, so they are not offered at
  // all; a paid key gets the toggle (it starts on the free view).
  const freeKey = openRouterTier === "free";
  const hidePaid = hasOpenRouterKey && (freeKey || freeOnly);
  const counts = useMemo(() => communityCounts(models), [models]);
  // Every configured provider stays one click away: the rail scrolls, and a
  // section below the fold used to look like the list had ended.
  const sectionRefs = useRef<Record<string, HTMLElement | null>>({});

  const sections = useMemo(() => {
    const tags = Array.from(new Set(models.map((m) => m.tag))).sort(
      (a, b) => providerOf(a).order - providerOf(b).order
    );
    return tags.map((tag) => {
      const all = models.filter((m) => m.tag === tag);
      const isCommunity = tag === "Others";
      const hidden = isCommunity && hidePaid;
      return {
        tag,
        provider: providerOf(tag),
        isCommunity,
        total: all.length,
        free: all.filter((m) => modelCost(m.tag, m.id) === "free").length,
        items: hidden ? all.filter((m) => modelCost(m.tag, m.id) === "free") : all,
      };
    });
  }, [models, hidePaid]);

  return (
    <div
      className="kg-glass max-h-[min(52vh,460px)] w-full overflow-y-auto overscroll-contain rounded-xl"
      data-testid="model-picker"
    >
      <div className="sticky top-0 z-20 flex items-center justify-between border-b border-[var(--kg-line)] bg-[var(--kg-surface)] px-3 py-1.5">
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

      {guestPreview && (
        <p
          data-testid="model-picker-guest-note"
          className="border-b border-[var(--kg-line)] bg-[var(--kg-surface-2)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--kg-muted)]"
        >
          Signed out: this is the seeded catalogue, not your key&rsquo;s served list. After
          you sign in, a model your key does not list is hidden here and the reason is named.
        </p>
      )}

      {models.length === 0 && (
        <div className="px-3 py-4" data-testid="model-picker-empty">
          <p className="text-[12px] leading-relaxed text-[var(--kg-muted)]">
            {gaps.length > 0
              ? "No model can answer yet — the key below cannot route any model."
              : "No model can answer yet: every provider needs a key."}
          </p>
          {onManageKeys && (
            <button
              type="button"
              onClick={onManageKeys}
              className="kg-btn kg-btn-primary kg-focus mt-2 min-h-[36px] px-3 text-[11px]"
            >
              Add a key
            </button>
          )}
        </div>
      )}

      {gaps.length > 0 && (
        <div data-testid="model-picker-gaps" className="border-b border-[var(--kg-line)]">
          {gaps.map((gap) => (
            <div key={gap.providerName} className="px-3 py-2.5">
              <p className="kg-mono text-[10px] uppercase tracking-[0.14em] text-[var(--kg-danger)]">
                {gap.label} — key cannot route any model
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-[var(--kg-muted)]">
                Its key answered with {gap.listed} id{gap.listed === 1 ? "" : "s"}, none of them a{" "}
                {gap.label} model
                {gap.ignored.length > 0 ? (
                  <>
                    {": "}
                    <span className="kg-mono text-[10.5px] text-[var(--kg-text)]">
                      {gap.ignored.slice(0, 4).join(", ")}
                      {gap.ignored.length > 4 ? ` +${gap.ignored.length - 4} more` : ""}
                    </span>
                  </>
                ) : null}
                .
              </p>
              {onManageKeys && (
                <button
                  type="button"
                  onClick={onManageKeys}
                  className="kg-link kg-focus kg-mono mt-1 inline-flex min-h-[28px] items-center text-[10px] uppercase tracking-[0.12em]"
                >
                  Fix the key or base URL
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {notListed.length > 0 && (
        <div data-testid="model-picker-not-listed" className="border-b border-[var(--kg-line)] px-3 py-2">
          <p className="text-[11px] leading-relaxed text-[var(--kg-muted)]">
            Hidden — the key does not list{" "}
            <span className="kg-mono text-[10.5px] text-[var(--kg-text)]">
              {notListed.map((m) => m.id).slice(0, 4).join(", ")}
              {notListed.length > 4 ? ` +${notListed.length - 4} more` : ""}
            </span>
            . Only the models a key lists can answer, so they stay out of the rail.
          </p>
        </div>
      )}

      {hasOpenRouterKey && !freeKey && (
        <button
          type="button"
          role="switch"
          aria-checked={freeOnly}
          onClick={() => setFreeOnly((value) => !value)}
          data-testid="toggle-free-only"
          className="kg-focus flex min-h-[38px] w-full items-center justify-between gap-3 border-b border-[var(--kg-line)] px-3 py-1 text-left"
        >
          <span
            className={cn(
              "kg-mono text-[10px] uppercase tracking-[0.14em]",
              freeOnly ? "text-[var(--kg-accent)]" : "text-[var(--kg-muted)]"
            )}
          >
            Free only
          </span>
          <span
            aria-hidden
            className={cn(
              "relative block h-[14px] w-[26px] shrink-0 rounded-full border transition-colors duration-150",
              freeOnly
                ? "border-[var(--kg-accent-line)] bg-[var(--kg-accent-soft)]"
                : "border-[var(--kg-line-strong)] bg-transparent"
            )}
          >
            <span
              className={cn(
                "absolute top-[1px] h-[10px] w-[10px] rounded-full transition-all duration-150",
                freeOnly ? "left-[13px] bg-[var(--kg-accent)]" : "left-[1px] bg-[var(--kg-faint)]"
              )}
            />
          </span>
        </button>
      )}

      {hasOpenRouterKey && freeKey && (
        <p
          data-testid="openrouter-free-tier-note"
          className="kg-mono border-b border-[var(--kg-line)] px-3 py-2 text-[10px] uppercase tracking-[0.14em] text-[var(--kg-accent)]"
        >
          Free key — free models only
        </p>
      )}

      {models.length > 0 && sections.length > 1 && (
        <div
          className="flex flex-wrap gap-1 border-b border-[var(--kg-line)] px-3 py-2"
          data-testid="model-picker-index"
          aria-label="Jump to a provider"
        >
          {sections.map((section) => (
            <button
              key={section.tag}
              type="button"
              onClick={() =>
                sectionRefs.current[section.tag]?.scrollIntoView({ block: "nearest", behavior: "smooth" })
              }
              className="kg-focus kg-mono inline-flex min-h-[28px] items-center gap-1.5 rounded-full border border-[var(--kg-line)] px-2 text-[10px] uppercase tracking-[0.1em] text-[var(--kg-muted)] transition-colors hover:border-[var(--kg-line-strong)] hover:text-[var(--kg-text)]"
            >
              {section.provider.name}
              <span className="text-[var(--kg-faint)]">{section.items.length}</span>
            </button>
          ))}
        </div>
      )}

      <div className="overflow-visible">
        {sections.map((section) => {
          const currentInSection = section.items.some(
            (m) => m.id === currentModelId
          );
          return (
            <section
              key={section.tag}
              ref={(el) => {
                sectionRefs.current[section.tag] = el;
              }}
              className="border-b border-[var(--kg-line)] last:border-b-0"
            >
              <div className="kg-glass-head sticky top-0 z-10 flex items-center gap-2 px-3 py-1.5 max-md:static max-md:bg-transparent max-md:backdrop-blur-none">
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
                {section.isCommunity ? (
                  <span
                    className="kg-mono text-[10px] text-[var(--kg-faint)]"
                    data-testid="openrouter-free-count"
                  >
                    {`${section.free} free of ${section.total}`}
                  </span>
                ) : (
                  <span className="kg-mono text-[10px] text-[var(--kg-faint)]">
                    {section.provider.key}
                  </span>
                )}
                {currentInSection && (
                  <span className="kg-mono ml-auto inline-flex items-center gap-1 text-[9px] uppercase tracking-[0.14em] text-[var(--kg-accent)]">
                    <span className="kg-live h-1 w-1 rounded-full bg-[var(--kg-accent)]" />
                    active
                  </span>
                )}
              </div>

              <div role="listbox" aria-label={`${section.provider.name} models`}>
                {section.isCommunity && hidePaid && section.items.length === 0 && (
                  <p
                    className="px-3 py-2 text-[11px] leading-relaxed text-[var(--kg-muted)]"
                    data-testid="openrouter-empty"
                  >
                    {freeKey
                      ? "This key lists no free models, and a free key cannot run the paid ones."
                      : "No free models on this key — turn Free only off to see the paid ones."}
                  </p>
                )}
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
                          : "hover:bg-[rgba(236,238,241,0.06)]"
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
                            <span
                              className={cn(
                                "kg-mono shrink-0 rounded-[3px] border px-1 py-px text-[9px] uppercase tracking-[0.12em]",
                                m.cost === "free"
                                  ? "border-[var(--kg-accent-line)] text-[var(--kg-accent)]"
                                  : m.cost === "paid"
                                    ? "border-[var(--kg-line-strong)] text-[var(--kg-warn)]"
                                    : "border-[var(--kg-line)] text-[var(--kg-faint)]"
                              )}
                            >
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

      <p
        data-testid="model-picker-footer"
        className="sticky bottom-0 z-10 border-t border-[var(--kg-line)] bg-[var(--kg-surface)] px-3 py-2 text-[10px] leading-relaxed text-[var(--kg-faint)]"
      >
        Keys stay on your server. Pick a model — the rail above the transcript
        always names what is answering.
      </p>
    </div>
  );
}
