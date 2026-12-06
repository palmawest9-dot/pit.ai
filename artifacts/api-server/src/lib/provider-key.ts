import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { and, eq, isNotNull } from "drizzle-orm";
import { db, aiProviders } from "@workspace/db";
import { decryptKey } from "./crypto.js";
import { servingIndex } from "./model-availability.js";
import { normalizeProviderBaseUrl } from "./provider-url.js";

/**
 * Single source of truth for "which API key answers this request".
 *
 * Every chat path resolves its provider through this module, so the key the
 * owner saved on the /keys screen is the one that is actually used. The
 * process-level env keys stay only as a last resort for deployments whose
 * provider rows hold no key yet.
 */
export type KeyedProvider = typeof aiProviders.$inferSelect;
export type ProviderFamily = "anthropic" | "openai" | "gemini" | "openrouter";

const CLAUDE_MODEL_IDS = new Set(["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"]);

/** Provider family the chat layer routes a model id to. */
export function modelFamily(model: string): ProviderFamily {
  const id = model.trim();
  if (CLAUDE_MODEL_IDS.has(id) || id.startsWith("claude")) return "anthropic";
  if (id.startsWith("google/") || id.startsWith("gemini")) return "gemini";
  // ":free" ids are OpenRouter-only, even when they carry an openai/ namespace.
  if (id.endsWith(":free")) return "openrouter";
  if (id.startsWith("openai/") || /^(gpt-|o\d)/.test(id)) return "openai";
  return "openrouter";
}

/**
 * Identity of a model id, independent of the key that listed it: the provider
 * namespace and the OpenRouter `:free` suffix are not part of the model, and
 * case does not matter. `openai/gpt-4o`, `gpt-4o` and `gpt-4o:free` are one.
 */
export function modelKey(model: string): string {
  const bare = model.replace(/:free$/i, "").trim();
  const last = bare.includes("/") ? bare.split("/").pop() ?? bare : bare;
  return last.toLowerCase();
}

/** Anthropic's own API is the only supported protocol that is not OpenAI-compatible. */
export function speaksAnthropic(provider: KeyedProvider): boolean {
  return provider.providerName === "anthropic";
}

/** The model id the provider's own API expects (strip our routing prefixes). */
export function wireModelId(providerName: string, model: string): string {
  const id = model.trim();
  if (providerName === "gemini") return id.replace(/^google\//, "").replace(/^models\//, "");
  if (providerName === "openai") return id.replace(/^openai\//, "");
  if (providerName === "openrouter") return id.replace(/^openrouter\//, "");
  return id;
}

/**
 * Every base URL worth trying for an OpenAI-compatible provider, best first.
 *
 * A BYOK row can hold a gateway origin that serves the OpenAI protocol one level
 * down (`https://api.xpiki.com` -> `/v1/chat/completions`). Discovery already
 * tries both spellings, so chat must too: otherwise a key that lists its models
 * fine answers every message with "404 page not found".
 */
export function openAiBaseUrlCandidates(provider: KeyedProvider): string[] {
  const first = openAiCompatibleBaseUrl(provider).replace(/\/+$/, "");
  const out = [first];
  const versioned = /\/v\d+[a-z0-9]*$/i.test(first);
  if (!versioned) out.push(`${first}/v1`);
  try {
    const origin = new URL(first).origin;
    if (!versioned) out.push(`${origin}/v1`);
  } catch {
    /* not an absolute URL: the caller surfaces the provider's own error */
  }
  return Array.from(new Set(out.filter(Boolean)));
}

/** A gateway that does not serve a path answers 404 — the only retryable miss. */
function isPathNotFound(error: unknown): boolean {
  const status = (error as { status?: number } | null)?.status;
  if (status === 404) return true;
  const message = error instanceof Error ? error.message : String(error ?? "");
  return /\b404\b/.test(message) && /not found/i.test(message);
}

/** Run one OpenAI-compatible call against each candidate base until one answers. */
export async function withOpenAiBaseUrl<T>(
  provider: KeyedProvider,
  call: (client: OpenAI) => Promise<T>
): Promise<T> {
  let lastError: unknown;
  for (const baseURL of openAiBaseUrlCandidates(provider)) {
    try {
      return await call(new OpenAI({ apiKey: keyOf(provider), baseURL }));
    } catch (error) {
      lastError = error;
      if (!isPathNotFound(error)) throw error;
    }
  }
  throw lastError;
}

/** OpenRouter and Gemini rows are both spoken to over the OpenAI protocol. */
function openAiCompatibleBaseUrl(provider: KeyedProvider): string {
  const baseUrl = normalizeProviderBaseUrl(provider.providerName, provider.baseUrl).trim();
  if (provider.providerName !== "gemini" || baseUrl.includes("/openai")) return baseUrl;
  try {
    return `${new URL(baseUrl).origin}/v1beta/openai`;
  } catch {
    return baseUrl;
  }
}

/** The Anthropic SDK appends /v1/messages, so a stored ".../v1" base must be trimmed. */
function anthropicBaseUrl(provider: KeyedProvider): string {
  return provider.baseUrl.trim().replace(/\/v1\/?$/, "");
}

export async function listKeyedProviders(): Promise<KeyedProvider[]> {
  return db
    .select()
    .from(aiProviders)
    .where(and(eq(aiProviders.isActive, true), isNotNull(aiProviders.apiKeyEncrypted)));
}

export async function findKeyedProvider(providerName: ProviderFamily): Promise<KeyedProvider | null> {
  const [row] = await db
    .select()
    .from(aiProviders)
    .where(
      and(
        eq(aiProviders.providerName, providerName),
        eq(aiProviders.isActive, true),
        isNotNull(aiProviders.apiKeyEncrypted),
      ),
    )
    .limit(1);
  return row ?? null;
}

/**
 * Provider that must answer `model`. BYOK: the models a key discovered are the
 * source of truth, so a key that listed this model is chosen first, whatever
 * its provider name. The model's family is only a fallback for ids that no
 * stored model list has caught up with yet. There is no provider allow-list:
 * any active row holding a key can serve any model it discovered.
 *
 * The listing the key's own endpoint returned is checked before the saved
 * `models` column: the chat picker offers exactly that list, so a model the
 * owner picked must route to the key that listed it even when they have not
 * pressed "Add" yet. Without this, such an id fell through to the family
 * fallback and could land on a different key — or on none, while the picker
 * was still offering it.
 */
export async function resolveKeyedProviderForModel(model: string): Promise<KeyedProvider | null> {
  const wanted = model.trim();
  const key = modelKey(wanted);

  const listed = await servingIndex();
  const servedExact = listed.find((entry) => entry.served.some((m) => m.trim() === wanted));
  if (servedExact) return servedExact.row;
  const servedKey = listed.find((entry) => entry.served.some((m) => modelKey(m) === key));
  if (servedKey) return servedKey.row;

  const rows = listed.map((entry) => entry.row);

  const exact = rows.find((row) => row.models.some((m) => m.trim() === wanted));
  if (exact) return exact;

  const discovered = rows.find((row) => row.models.some((m) => modelKey(m) === key));
  if (discovered) return discovered;

  return findKeyedProvider(modelFamily(wanted));
}

const KEY_NAME: Record<string, string> = {
  anthropic: "Anthropic API key",
  openai: "OpenAI API key",
  gemini: "Google AI key",
};

function keyOf(provider: KeyedProvider): string {
  if (!provider.apiKeyEncrypted) {
    throw new Error(`Provider "${provider.label}" has no stored key — add one on the keys screen.`);
  }
  try {
    return decryptKey(provider.apiKeyEncrypted);
  } catch {
    // A key stored under another APP_ENCRYPTION_KEY (restored database,
    // rotated secret) is not a working key. Naming the key the owner must
    // re-save beats leaking "Unsupported state or unable to authenticate
    // data" into the chat.
    const keyName = KEY_NAME[provider.providerName] ?? `${provider.label} API key`;
    throw new Error(
      `The ${keyName} stored here can't be read with this server's encryption key — re-save it on /keys, then retry.`,
    );
  }
}

export function openAiClientFor(provider: KeyedProvider): OpenAI {
  return new OpenAI({ apiKey: keyOf(provider), baseURL: openAiCompatibleBaseUrl(provider) });
}

export function anthropicClientFor(provider: KeyedProvider): Anthropic {
  return new Anthropic({ apiKey: keyOf(provider), baseURL: anthropicBaseUrl(provider) });
}

export interface CompletionRequest {
  model: string;
  maxTokens: number;
  systemPrompt?: string;
  messages: { role: "user" | "assistant"; content: string }[];
}

/** Non-streaming completion against a DB-keyed provider. */
export async function completeWithProvider(
  provider: KeyedProvider,
  req: CompletionRequest,
): Promise<string> {
  const messages = req.messages.filter((m) => m.content.trim().length > 0);
  if (!messages.length) return "";

  if (provider.providerName === "anthropic") {
    const response = await anthropicClientFor(provider).messages.create({
      model: wireModelId("anthropic", req.model),
      max_tokens: req.maxTokens,
      ...(req.systemPrompt ? { system: req.systemPrompt } : {}),
      messages: toAlternating(messages),
    });
    return response.content
      .filter((block) => block.type === "text")
      .map((block) => (block as Anthropic.TextBlock).text)
      .join("\n");
  }

  const response = await withOpenAiBaseUrl(provider, (client) =>
    client.chat.completions.create({
      model: wireModelId(provider.providerName, req.model),
      max_tokens: req.maxTokens,
      messages: [
        ...(req.systemPrompt ? [{ role: "system" as const, content: req.systemPrompt }] : []),
        ...messages,
      ],
    })
  );
  return response.choices[0]?.message?.content ?? "";
}

/**
 * Anthropic requires the history to start with a user turn and to alternate;
 * a truncated stored transcript can start with an assistant turn.
 */
function toAlternating(
  messages: { role: "user" | "assistant"; content: string }[],
): { role: "user" | "assistant"; content: string }[] {
  const out: { role: "user" | "assistant"; content: string }[] = [];
  for (const message of messages) {
    const previous = out[out.length - 1];
    if (!previous) {
      if (message.role === "assistant") continue;
      out.push({ ...message });
      continue;
    }
    if (previous.role === message.role) {
      previous.content = `${previous.content}\n\n${message.content}`;
      continue;
    }
    out.push({ ...message });
  }
  return out;
}

/** True when a provider row is active and holds a key, i.e. can serve requests. */
export function providerHasKey(
  provider: KeyedProvider | null | undefined,
): provider is KeyedProvider {
  return Boolean(provider?.isActive && provider.apiKeyEncrypted);
}
