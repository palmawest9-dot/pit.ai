/**
 * Which brand a model id belongs to, read off its own name.
 *
 * A provider key that goes through a gateway (xpiki and friends) answers one
 * combined catalogue: ask an Anthropic key for `/models` and GPT ids come back
 * with it. The ids themselves are what the key can route, so they are never
 * judged by whether the name looks like a model this build has heard of —
 * `claude-opus-5` or `gpt-6.1-terra` on a key's list is offered under the brand
 * its prefix names. The only id dropped from a brand row is one whose prefix
 * names a *different* brand (`gpt-*` on the Anthropic row).
 *
 * An id whose prefix names no brand is kept on the row that listed it: the key
 * answered with it, so it is not this module's place to hide it.
 */

export type BrandFamily = "anthropic" | "openai" | "google";

/** `openai/gpt-4o` and `gpt-4o` are the same model; `:free` is a routing suffix. */
export function bareModelId(id: string): string {
  let bare = id.trim().toLowerCase().replace(/:free$/i, "");
  if (bare.startsWith("models/")) bare = bare.slice("models/".length);
  if (bare.includes("/")) bare = bare.split("/").pop() ?? bare;
  return bare.replace(/\./g, "-");
}

/** The brand a model id names, by prefix. Null when the name names no brand. */
export function brandFamilyOf(id: string): BrandFamily | null {
  const bare = bareModelId(id);
  if (!bare) return null;
  if (bare.startsWith("claude")) return "anthropic";
  if (bare.startsWith("gpt-") || bare.startsWith("chatgpt-") || /^o\d+(-|$)/.test(bare)) {
    return "openai";
  }
  if (bare.startsWith("gemini")) return "google";
  return null;
}

/** Rows whose name is a brand keep only that brand's models. */
const ROW_FAMILY: Record<string, BrandFamily> = {
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
  gemini: "google",
};

export function rowFamily(providerName: string): BrandFamily | null {
  return ROW_FAMILY[providerName.trim().toLowerCase()] ?? null;
}

/**
 * True when `id` may sit on `providerName`'s row. Providers without a brand
 * (OpenRouter, any BYOK row) legitimately list anything, so they are never
 * filtered.
 */
export function isKnownModelForProvider(providerName: string, id: string): boolean {
  const family = rowFamily(providerName);
  if (!family) return true;
  const idFamily = brandFamilyOf(id);
  if (!idFamily) return true;
  return idFamily === family;
}

/** Dedupe, keep the provider's own models, keep the stored spelling of each id. */
export function filterModelsForProvider(providerName: string, models: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of models) {
    if (!isKnownModelForProvider(providerName, id)) continue;
    const key = bareModelId(id);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(id);
  }
  return out;
}
