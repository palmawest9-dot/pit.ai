import { useEffect, useMemo, useRef } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { adminApi, type KeyTier, type ProviderModelFeed } from "@/lib/admin-api";
import { useAuth } from "@/lib/auth-context";
import type { ModelOption } from "@/components/model-picker";

/**
 * The chat model rail = the seeded list in chat-area plus every model name the
 * deployment's saved provider keys actually unlock (auto-discovered from the
 * provider's own model list, on page load and on key save).
 */

const TAG_BY_PROVIDER: Record<string, string> = {
  anthropic: "Claude",
  openai: "GPT",
  google: "Gemini",
  gemini: "Gemini",
  openrouter: "Others",
};

/** Words with a fixed casing. Anything else is capitalised as a plain word. */
const BRAND_WORDS: Record<string, string> = {
  gpt: "GPT",
  oss: "OSS",
  claude: "Claude",
  opus: "Opus",
  sonnet: "Sonnet",
  haiku: "Haiku",
  gemini: "Gemini",
  flash: "Flash",
  pro: "Pro",
  llama: "Llama",
  deepseek: "DeepSeek",
  instruct: "Instruct",
  mini: "Mini",
  turbo: "Turbo",
  chat: "Chat",
  coder: "Coder",
  vision: "Vision",
  reasoning: "Reasoning",
  mistral: "Mistral",
  qwen: "Qwen",
  gemma: "Gemma",
  phi: "Phi",
  nova: "Nova",
  preview: "Preview",
  latest: "Latest",
};

/** Models whose tag is this one come from OpenRouter: free only when marked. */
const COMMUNITY_TAG = "Others";

/**
 * Card a provider row gets when it is not one of the known brands. It keeps its
 * own name instead of falling into "Others": only OpenRouter models carry the
 * free/paid split, so a BYOK row for any other service must never have its
 * models hidden by the free-only filter.
 */
export function tagForProvider(providerName: string): string {
  const tag = providerName
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
  return tag || COMMUNITY_TAG;
}

export type ModelCost = "free" | "paid" | "included";

/**
 * Cost status of one model — the single place that decides it.
 *
 * An OpenRouter model ending in `:free` is free; any other OpenRouter model needs
 * credits, so a free key gets an error on it. Models reached through the
 * Anthropic/OpenAI (xpiki) and Google keys work with the workspace key and are
 * never marked paid.
 */
export function modelCost(tag: string, id: string): ModelCost {
  if (tag !== COMMUNITY_TAG) return "included";
  return /:free$/i.test(id) ? "free" : "paid";
}

/** Free ids in a raw model list (the key cards hold ids before they are options). */
export function freeCount(ids: readonly string[]): number {
  return ids.filter((id) => /:free$/i.test(id)).length;
}

export function communityCounts(models: readonly ModelOption[]): { free: number; total: number } {
  const community = models.filter((m) => m.tag === COMMUNITY_TAG);
  return {
    free: community.filter((m) => modelCost(m.tag, m.id) === "free").length,
    total: community.length,
  };
}

/**
 * Identity of a model, independent of where it was listed: provider namespace and
 * the OpenRouter `:free` suffix are not part of it, and case does not matter.
 * `openai/gpt-4o` and `gpt-4o` are the same model, so they get one row.
 */
export function modelKey(id: string): string {
  const bare = id.replace(/:free$/i, "").trim();
  const last = bare.includes("/") ? bare.split("/").pop() ?? bare : bare;
  return last.toLowerCase();
}

function renderToken(token: string): string {
  const lower = token.toLowerCase();
  if (/^o\d+$/.test(lower)) return lower; // o1, o3, o4
  if (/^\d+(\.\d+)?o$/.test(lower)) return lower; // 4o
  if (/^\d+(\.\d+)?[bk]$/.test(lower)) return lower.toUpperCase(); // 8b, 70b, 1.5b
  if (BRAND_WORDS[lower]) return BRAND_WORDS[lower];
  if (/^\d/.test(token)) return token;
  return token.charAt(0).toUpperCase() + token.slice(1);
}

/**
 * Display name for a raw model id, e.g. `claude-opus-4-5` -> "Claude Opus 4.5",
 * `gpt-4o-mini` -> "GPT-4o Mini", `claude-3-5-sonnet-20241022` -> "Claude 3.5
 * Sonnet". The id itself is never rewritten — only the label.
 */
export function humanizeModelId(id: string): { label: string; free: boolean } {
  const free = /:free$/i.test(id);
  const withoutFree = id.replace(/:free$/i, "");
  const bare = withoutFree.includes("/")
    ? withoutFree.split("/").pop() ?? withoutFree
    : withoutFree;

  const parts: string[] = [];
  for (const raw of bare.split(/[-_\s]+/)) {
    if (!raw) continue;
    if (/^(19|20)\d{6}$/.test(raw)) continue; // release date suffix
    const prev = parts[parts.length - 1];
    if (
      prev &&
      /^\d+$/.test(prev) &&
      /^\d+$/.test(raw) &&
      prev.length <= 2 &&
      raw.length <= 2
    ) {
      parts[parts.length - 1] = `${prev}.${raw}`; // 4-5 -> 4.5, 3-5 -> 3.5
      continue;
    }
    parts.push(raw);
  }

  let label = "";
  let hyphenChain = false;
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const lower = part.toLowerCase();
    const prevLower = parts[i - 1]?.toLowerCase() ?? "";
    if (/^o\d+$/.test(lower)) hyphenChain = true;
    const glue =
      i === 0
        ? ""
        : hyphenChain || // o3-mini
          (prevLower === "gpt" && /^\d+(\.\d+)?o?$/.test(lower)) || // GPT-4, GPT-3.5, GPT-4o
          /^\d+(\.\d+)?o$/.test(lower) // …-4o
          ? "-"
          : " ";
    label += glue + (hyphenChain && i > 0 ? part.toLowerCase() : renderToken(part));
  }

  return { label: label || id, free };
}

export function mergeModels(
  base: readonly ModelOption[],
  providers: readonly ProviderModelFeed[]
): ModelOption[] {
  // One row per model *per provider*: the same id reached through two keys (a
  // free OpenRouter route and the provider's own key) must not collapse into
  // one row, or hiding the keyless family would take the keyed one with it.
  const seen = new Set(base.map((m) => `${m.tag}|${modelKey(m.id)}`));
  const out: ModelOption[] = [...base];
  for (const provider of providers) {
    const tag = TAG_BY_PROVIDER[provider.providerName.toLowerCase()] ?? tagForProvider(provider.providerName);
    for (const id of provider.models) {
      const key = modelKey(id);
      if (!key || seen.has(`${tag}|${key}`)) continue;
      seen.add(`${tag}|${key}`);
      const { label } = humanizeModelId(id);
      out.push({
        id,
        label,
        shortLabel: label.length > 22 ? `${label.slice(0, 21)}…` : label,
        desc: `From your ${provider.label} key`,
        tag,
        badge: "discovered",
      });
    }
  }
  // Badge precedence: free, then paid, then what the row already carried —
  // "discovered" for key models, the seed's own badge for the seeded rows.
  return out.map((m) => {
    const cost = modelCost(m.tag, m.id);
    return {
      ...m,
      cost,
      badge: cost === "free" ? "free" : cost === "paid" ? "paid" : m.badge,
    };
  });
}

/**
 * Once per page load, ask the server to re-list the models for every provider
 * that already holds a key, so a key saved before discovery existed (or one that
 * has since unlocked more models) is picked up without a manual Test click.
 * Best effort: a failure leaves the stored list untouched.
 */
let discoveryStarted = false;

export function useAutoDiscoverModels(): void {
  const { status } = useAuth();
  const queryClient = useQueryClient();
  const providers = useQuery({
    queryKey: ["admin2", "providers"],
    queryFn: () => adminApi.providers.list(),
    staleTime: 60_000,
    retry: false,
    enabled: status === "authenticated",
  });
  const runOnce = useRef(false);

  useEffect(() => {
    if (runOnce.current || discoveryStarted || !providers.isSuccess) return;
    runOnce.current = true;
    discoveryStarted = true;
    const targets = (providers.data ?? []).filter((p) => p.apiKeyMasked && p.isActive);
    if (targets.length === 0) return;
    void (async () => {
      let changed = false;
      for (const provider of targets) {
        try {
          const result = await adminApi.providers.discover(provider.id);
          if (result.added.length > 0) changed = true;
        } catch {
          // Keep the stored models; discovery never blocks the page.
        }
      }
      if (changed) {
        await queryClient.invalidateQueries({ queryKey: ["admin2", "providers"] });
      }
      await queryClient.invalidateQueries({ queryKey: ["admin2", "providers", "models"] });
    })();
  }, [providers.isSuccess, providers.data, queryClient]);
}

export function useOpenRouterKey(): { hasKey: boolean; tier: KeyTier } {
  const { status } = useAuth();
  const { data } = useQuery({
    queryKey: ["admin2", "providers", "models"],
    queryFn: () => adminApi.providers.models(),
    staleTime: 30_000,
    retry: false,
    enabled: status === "authenticated",
  });
  const entry = (data ?? []).find((p) => p.providerName.toLowerCase() === "openrouter");
  return { hasKey: Boolean(entry), tier: entry?.tier ?? "unknown" };
}

/** Which provider family actually answers a model id (mirrors the server's routing). */
export type ModelFamily = "anthropic" | "openai" | "gemini" | "openrouter";

const LAST_MODEL_KEY = "pit:last-model";

/** The model the person picked last, so a new chat starts where the last one left off. */
export function lastUsedModel(): string | null {
  try {
    return localStorage.getItem(LAST_MODEL_KEY);
  } catch {
    return null;
  }
}

export function rememberModel(id: string): void {
  try {
    localStorage.setItem(LAST_MODEL_KEY, id);
  } catch {
    /* private mode: the picker just falls back to the default */
  }
}

export function modelFamily(id: string): ModelFamily {
  const lower = id.trim().toLowerCase();
  if (lower.endsWith(":free")) return "openrouter"; // free ids ride the OpenRouter key
  const bare = lower.includes("/") ? lower.split("/").pop() ?? lower : lower;
  if (bare.startsWith("claude")) return "anthropic";
  if (bare.startsWith("gpt-") || bare.startsWith("chatgpt-") || /^o\d/.test(bare)) return "openai";
  if (bare.startsWith("gemini")) return "gemini";
  return "openrouter";
}

export function useAvailableModels(base: readonly ModelOption[]): ModelOption[] {
  const { status } = useAuth();
  useAutoDiscoverModels();
  const { data } = useQuery({
    queryKey: ["admin2", "providers", "models"],
    queryFn: () => adminApi.providers.models(),
    staleTime: 30_000,
    retry: false,
    enabled: status === "authenticated",
  });
  // A seeded model is only offered while its family can answer: removing the
  // OpenAI key has to take GPT-4o out of the rail, not leave a dead option.
  const availability = useQuery({
    queryKey: ["admin2", "providers", "availability"],
    queryFn: () => adminApi.providers.availability(),
    staleTime: 30_000,
    retry: false,
    enabled: status === "authenticated",
  });
  return useMemo(() => {
    const merged = mergeModels(base, data ?? []);
    if (!availability.data) return merged; // no admin view: never hide the rail
    const configured = new Set(
      [...(availability.data.providers ?? []), ...(availability.data.env ?? [])].map((p) =>
        p.toLowerCase()
      )
    );
    // The key's own model list is authoritative for its family. A gateway key
    // can answer HTTP 200 and list nothing this provider ships (xpiki under an
    // OpenAI row); offering a model it did not list fails at send time with a
    // 400, so only what the key lists now is offered.
    const servedByTag = new Map<string, Set<string>>();
    for (const provider of data ?? []) {
      const probe = provider.probe;
      if (!probe || probe.listed === 0) continue;
      const tag =
        TAG_BY_PROVIDER[provider.providerName.trim().toLowerCase()] ??
        tagForProvider(provider.providerName);
      const served = servedByTag.get(tag) ?? new Set<string>();
      for (const id of provider.models) served.add(modelKey(id));
      servedByTag.set(tag, served);
    }
    return merged.filter((m) => {
      if (m.badge === "discovered") return true;
      if (!configured.has(modelFamily(m.id))) return false;
      const served = servedByTag.get(m.tag);
      return !served || served.has(modelKey(m.id));
    });
  }, [base, data, availability.data]);
}

/** The model family a provider row answers for. */
export function familyForProvider(providerName: string): ModelFamily {
  const tag =
    TAG_BY_PROVIDER[providerName.trim().toLowerCase()] ?? tagForProvider(providerName);
  if (tag === "Claude") return "anthropic";
  if (tag === "GPT") return "openai";
  if (tag === "Gemini") return "gemini";
  return "openrouter";
}

/** Why a provider that holds a key offers no model in the picker. */
export interface ProviderGap {
  label: string;
  providerName: string;
  family: ModelFamily;
  listed: number;
  ignored: string[];
}

/**
 * Keyed providers whose model endpoint answered with ids this provider does not
 * ship, all of them: the picker says so instead of silently dropping the family.
 */
export function useProviderGaps(): ProviderGap[] {
  const { status } = useAuth();
  const { data } = useQuery({
    queryKey: ["admin2", "providers", "models"],
    queryFn: () => adminApi.providers.models(),
    staleTime: 30_000,
    retry: false,
    enabled: status === "authenticated",
  });
  return useMemo(
    () =>
      (data ?? [])
        .filter((p) => p.probe && p.probe.listed > 0 && p.probe.usable === 0)
        .map((p) => ({
          label: p.label || p.providerName,
          providerName: p.providerName,
          family: familyForProvider(p.providerName),
          listed: p.probe?.listed ?? 0,
          ignored: p.probe?.ignored ?? [],
        })),
    [data]
  );
}
