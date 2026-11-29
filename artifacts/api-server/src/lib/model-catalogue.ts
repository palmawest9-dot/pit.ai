/**
 * The models each native brand actually ships.
 *
 * A provider key that goes through a gateway (xpiki and friends) answers one
 * combined catalogue: ask an Anthropic key for `/models` and GPT ids come back
 * with it. Discovery must never copy those onto the brand's row, because the
 * picker would then offer a model that key can never serve — and a name nobody
 * ships ("claude-fable-5") is not a model at all.
 *
 * Ids are matched by name, not guessed: an entry matches itself, or itself plus a
 * release-date/latest/preview suffix (`claude-sonnet-4-5-20250929`). Anything
 * else is dropped. When a new model really ships, add its id here — that one
 * line is the whole change.
 */
const ANTHROPIC = [
  "claude-opus-4-6",
  "claude-opus-4-5",
  "claude-opus-4-1",
  "claude-opus-4-0",
  "claude-opus-4",
  "claude-sonnet-4-6",
  "claude-sonnet-4-5",
  "claude-sonnet-4-0",
  "claude-sonnet-4",
  "claude-haiku-4-5",
  "claude-haiku-4",
  "claude-3-7-sonnet",
  "claude-3-5-sonnet",
  "claude-3-5-haiku",
  "claude-3-5",
  "claude-3-opus",
  "claude-3-sonnet",
  "claude-3-haiku",
  "claude-3",
  "claude-2-1",
  "claude-2-0",
  "claude-2",
  "claude-instant-1-2",
  "claude-instant",
] as const;

const OPENAI = [
  "gpt-4o",
  "gpt-4o-mini",
  "gpt-4o-audio-preview",
  "gpt-4o-realtime-preview",
  "gpt-4o-transcribe",
  "gpt-4.1",
  "gpt-4.1-mini",
  "gpt-4.1-nano",
  "gpt-4-turbo",
  "gpt-4",
  "gpt-3.5-turbo",
  "gpt-oss-120b",
  "gpt-oss-20b",
  "chatgpt-4o-latest",
  "o1",
  "o1-mini",
  "o1-preview",
  "o1-pro",
  "o3",
  "o3-mini",
  "o3-pro",
  "o4-mini",
] as const;

const GEMINI = [
  "gemini-2-5-pro",
  "gemini-2-5-flash",
  "gemini-2-5-flash-lite",
  "gemini-2-0-flash",
  "gemini-2-0-flash-lite",
  "gemini-1-5-pro",
  "gemini-1-5-flash",
  "gemini-1-5-flash-8b",
  "gemini-pro",
  "gemini-pro-vision",
] as const;

/** Rows whose name is one of these keep only that brand's own models. */
const CATALOGUE: Record<string, readonly string[]> = {
  anthropic: ANTHROPIC,
  openai: OPENAI,
  google: GEMINI,
  gemini: GEMINI,
};

/** `openai/gpt-4o` and `gpt-4o` are the same model; `:free` is a routing suffix. */
export function bareModelId(id: string): string {
  let bare = id.trim().toLowerCase().replace(/:free$/i, "");
  if (bare.startsWith("models/")) bare = bare.slice("models/".length);
  if (bare.includes("/")) bare = bare.split("/").pop() ?? bare;
  return bare.replace(/\./g, "-");
}

const SUFFIX = /^(?:\d{8}|\d{4}-\d{2}-\d{2}|latest|exp|preview)(?:[-.\w]*)$/;

function matchesEntry(bare: string, entry: string): boolean {
  if (bare === entry) return true;
  if (!bare.startsWith(`${entry}-`)) return false;
  return SUFFIX.test(bare.slice(entry.length + 1));
}

/**
 * True when `id` is a model that `providerName` really serves. Providers without
 * a brand catalogue (OpenRouter, any BYOK row) legitimately list anything, so
 * they are never filtered.
 */
export function isKnownModelForProvider(providerName: string, id: string): boolean {
  const catalogue = CATALOGUE[providerName.trim().toLowerCase()];
  if (!catalogue) return true;
  const bare = bareModelId(id);
  if (!bare) return false;
  return catalogue.some((entry) => matchesEntry(bare, entry));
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
