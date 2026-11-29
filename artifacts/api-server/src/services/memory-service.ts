import { eq, sql } from "drizzle-orm";
import { db, userMemories, userStats } from "@workspace/db";
import { getBotMemoryEnabled } from "../lib/bot-settings";
import { completeWithProvider, resolveKeyedProviderForModel, findKeyedProvider, openAiClientFor } from "../lib/provider-key";
import { anthropic as anthropicIntegration } from "@workspace/integrations-anthropic-ai";
import { openai as openaiReplitClient } from "@workspace/integrations-openai-ai-server";
import { ai as geminiClient } from "@workspace/integrations-gemini-ai";
import OpenAI from "openai";
import type Anthropic from "@anthropic-ai/sdk";

const MEMORY_HEADER = "[What I know about you]";
const MEMORY_MAX_CHARS = 1500;

// Same routing tables used by the chat endpoints (kept in sync intentionally
// — see routes/anthropic/index.ts and telegram.ts).
const CLAUDE_MODELS = new Set(["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"]);
const OPENROUTER_FREE_MODELS = new Set(["openai/gpt-oss-120b:free", "minimax/minimax-m2.5:free"]);

type ExtractorProvider = "anthropic" | "openai" | "gemini" | "openrouter";

interface ExtractorChoice {
  provider: ExtractorProvider;
  model: string;
}

// Pick an extractor that lives in the same provider family as the model that
// produced the assistant reply. This avoids leaking the user's conversation
// snippet to a third provider (e.g. a Gemini chat shouldn't be summarised by
// Claude).
function pickExtractor(replyModel: string | null | undefined): ExtractorChoice {
  const model = (replyModel ?? "").trim();
  if (!model || CLAUDE_MODELS.has(model)) {
    return { provider: "anthropic", model: "claude-haiku-4-5" };
  }
  if (model.startsWith("google/")) {
    return { provider: "gemini", model: "gemini-2.5-flash" };
  }
  if (model.startsWith("openai/") && !OPENROUTER_FREE_MODELS.has(model)) {
    return { provider: "openai", model: "gpt-4o-mini" };
  }
  // Free OpenRouter models (and anything else): keep it on OpenRouter so the
  // snippet stays with the same upstream the chat already used. Re-use a free
  // tier model so background extraction stays cheap.
  return { provider: "openrouter", model: "openai/gpt-oss-120b:free" };
}

const EXTRACTOR_SYSTEM_PROMPT = `You are a memory extraction engine for Pit AI, a personal AI chatbot platform that runs on multiple models (Claude, GPT, Gemini, OpenRouter). Your job is to maintain a small, durable, category-tagged profile of the user — facts that will personalize future conversations no matter which model handles them.

EXTRACT ONLY into these categories (use the lowercase tag):
- name        — the user's name or what they want to be called
- language    — preferred response language (e.g. "Bangla", "English")
- location    — country / city / timezone if clearly stated
- goal        — what they're building or trying to achieve
- skill       — technical level or domain expertise (e.g. "intermediate full-stack dev")
- context     — job, team, current project or situation
- preference  — how they like replies (short, detailed, casual, formal, code-only)
- important   — any other critical personal context worth remembering long-term

CONFIDENCE GATE — only keep a fact if you are highly confident:
- ~0.9: the user clearly stated it ("I'm Rahim", "reply in Bangla", "I use React")
- ~0.7: strongly implied across the exchange
- < 0.7: SKIP — do not invent or guess.

STRICT IGNORE LIST (never extract from these):
- Greetings, thanks, goodbyes, apologies, small talk
- One-word replies, emoji-only messages
- Generic questions that reveal nothing about the user
- What the assistant just said or did
- Anything already in the EXISTING memory that hasn't actually changed

OUTPUT FORMAT — plain text only, no markdown, no preamble, no JSON:
- One fact per line, formatted as: "- <category>: <fact>"
- Merge new facts with existing ones. If a new fact contradicts an old one, replace.
- Hard caps: max 15 lines, max 800 characters total.
- If nothing in the existing memory needs to change, return the existing memory verbatim.
- If there is genuinely nothing worth remembering about this user, output exactly: (no memory)

GOOD EXAMPLE OUTPUT
- name: Rahim
- language: Bangla
- goal: building an AI chatbot platform on Replit
- skill: intermediate full-stack developer
- preference: short, code-first answers`;

// Lightweight client-side filter: skip extraction entirely for messages that
// the prompt would tell the model to ignore anyway. Saves an extractor call
// per "ok", "thanks", "👍" reply.
const SMALL_TALK_RE =
  /^(hi+|hey+|hello+|yo+|sup|thanks?|thx|ty|ok+|okay|cool|nice|great|good|bye+|cya|see ya|lol+|lmao+|haha+|hmm+|y(es|ep)|no+|nope|sure|alright|np|👍|🙏|❤️|🔥)[!.\s]*$/i;

/**
 * Read the user's stored memory directly, bypassing the global
 * `bot.memory_enabled` toggle. Use this for user-facing surfaces
 * (e.g. `GET /api/memory`, dashboard, Telegram `/memory` view) —
 * users should always see what's saved on their own row even if an
 * admin has temporarily disabled prompt injection globally.
 */
export async function getStoredMemory(userId: number): Promise<string> {
  const [row] = await db
    .select({ memory: userMemories.memory })
    .from(userMemories)
    .where(eq(userMemories.userId, userId));
  return row?.memory ?? "";
}

/**
 * Read the user's memory for prompt injection, gated by the global
 * `bot.memory_enabled` admin toggle. When the toggle is off this
 * returns an empty string so no provider sees memory in its prompt;
 * the underlying row is left untouched.
 */
export async function getMemory(userId: number): Promise<string> {
  if (!(await getBotMemoryEnabled())) return "";
  return getStoredMemory(userId);
}

/**
 * Whether silent background extraction is enabled for this user.
 * New users default to `true` (no row yet → opt-in by default).
 */
export async function getAutoMemoryEnabled(userId: number): Promise<boolean> {
  const [row] = await db
    .select({ autoEnabled: userMemories.autoEnabled })
    .from(userMemories)
    .where(eq(userMemories.userId, userId));
  return row?.autoEnabled ?? true;
}

export async function setAutoMemoryEnabled(
  userId: number,
  enabled: boolean,
): Promise<boolean> {
  const [row] = await db
    .insert(userMemories)
    .values({ userId, autoEnabled: enabled, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: userMemories.userId,
      set: { autoEnabled: enabled, updatedAt: new Date() },
    })
    .returning({ autoEnabled: userMemories.autoEnabled });
  return row?.autoEnabled ?? enabled;
}

export async function setMemory(userId: number, memory: string): Promise<string> {
  const trimmed = memory.trim().slice(0, MEMORY_MAX_CHARS);
  // Upsert: insert if absent, update if present.
  const [row] = await db
    .insert(userMemories)
    .values({ userId, memory: trimmed, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: userMemories.userId,
      set: { memory: trimmed, updatedAt: new Date() },
    })
    .returning();
  return row?.memory ?? "";
}

export async function clearMemory(userId: number): Promise<void> {
  await db
    .update(userMemories)
    .set({ memory: "", updatedAt: new Date() })
    .where(eq(userMemories.userId, userId));
}

/**
 * New user_stats table — separate from user_memories so message activity can
 * be tracked independently from memory content. Returns sensible defaults if
 * the row doesn't exist yet.
 */
export async function getUserStats(
  userId: number,
): Promise<{ messageCount: number; lastSeen: Date | null }> {
  const [row] = await db
    .select()
    .from(userStats)
    .where(eq(userStats.userId, userId));
  return {
    messageCount: row?.messageCount ?? 0,
    lastSeen: row?.lastSeen ?? null,
  };
}

/**
 * Upsert: bumps message_count by 1 and refreshes last_seen to now().
 * Called from fireAndForgetMemoryUpdate after every assistant reply.
 */
export async function bumpUserStats(userId: number): Promise<void> {
  await db
    .insert(userStats)
    .values({ userId, messageCount: 1, lastSeen: new Date() })
    .onConflictDoUpdate({
      target: userStats.userId,
      set: {
        messageCount: sql`${userStats.messageCount} + 1`,
        lastSeen: new Date(),
      },
    });
}

export async function incrementMessageCount(userId: number): Promise<void> {
  // Best-effort; if the row doesn't exist yet, create it with count=1.
  await db
    .insert(userMemories)
    .values({ userId, memory: "", messageCount: 1 })
    .onConflictDoUpdate({
      target: userMemories.userId,
      set: { messageCount: sql`${userMemories.messageCount} + 1` },
    });
}

/**
 * Build the memory prefix to prepend to the system prompt. Returns empty
 * string when there is no memory so we don't pollute the prompt.
 */
export function buildMemoryPrefix(memory: string | null | undefined): string {
  const trimmed = (memory ?? "").trim();
  if (!trimmed) return "";
  return `${MEMORY_HEADER}\n${trimmed}\n\nUse this background to personalize your replies. Don't repeat it back at the user.\n\n`;
}

async function runExtractor(
  choice: ExtractorChoice,
  prompt: string,
): Promise<string> {
  // BYOK: any key whose discovery lists this model answers, whatever its
  // provider name is; the model's family only decides the fallback.
  const keyedProvider = await resolveKeyedProviderForModel(choice.model);
  if (keyedProvider) {
    return completeWithProvider(keyedProvider, {
      model: choice.model,
      maxTokens: 1024,
      systemPrompt: EXTRACTOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
    });
  }

  if (choice.provider === "anthropic") {
    const stream = anthropicIntegration.messages.stream({
      model: choice.model,
      max_tokens: 1024,
      system: EXTRACTOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
    });
    const response = await stream.finalMessage();
    return response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n");
  }

  if (choice.provider === "openai") {
    const response = await openaiReplitClient.chat.completions.create({
      model: choice.model,
      max_completion_tokens: 1024,
      messages: [
        { role: "system", content: EXTRACTOR_SYSTEM_PROMPT },
        { role: "user", content: prompt },
      ],
    });
    return response.choices[0]?.message?.content ?? "";
  }

  if (choice.provider === "gemini") {
    const result = await geminiClient.models.generateContent({
      model: choice.model,
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      config: {
        maxOutputTokens: 1024,
        systemInstruction: EXTRACTOR_SYSTEM_PROMPT,
      },
    });
    return result.text ?? "";
  }

  // openrouter
  const openrouterRow = await findKeyedProvider("openrouter");
  const openrouterKey = openrouterRow
    ? undefined
    : process.env.OPENROUTER_API_KEY;
  if (!openrouterRow && !openrouterKey) {
    throw new Error("No OpenRouter key configured — add one on the keys screen");
  }
  const openrouter = openrouterRow
    ? openAiClientFor(openrouterRow)
    : new OpenAI({ apiKey: openrouterKey, baseURL: "https://openrouter.ai/api/v1" });
  const response = await openrouter.chat.completions.create({
    model: choice.model,
    max_tokens: 1024,
    messages: [
      { role: "system", content: EXTRACTOR_SYSTEM_PROMPT },
      { role: "user", content: prompt },
    ],
  });
  return response.choices[0]?.message?.content ?? "";
}

/**
 * Asynchronously extract new facts from the latest exchange and update
 * the user's memory. Designed to be fire-and-forget — never blocks the
 * user-facing reply. Errors are logged but never thrown.
 *
 * `replyModel` is the id of the model that produced `assistantReply`. It is
 * used to route extraction through the same provider family so the user's
 * snippet is never sent to a different vendor than the one they chose.
 */
export async function extractAndUpdateMemory(
  userId: number,
  userMessage: string,
  assistantReply: string,
  replyModel?: string | null,
): Promise<void> {
  // Skip extremely short exchanges — usually nothing to learn from.
  const trimmedUser = userMessage.trim();
  if (trimmedUser.length < 4 || assistantReply.trim().length < 4) return;
  // Skip pure small-talk / acknowledgements before spending an extractor call.
  if (SMALL_TALK_RE.test(trimmedUser)) return;

  const choice = pickExtractor(replyModel);

  try {
    const existing = await getMemory(userId);
    const prompt = `Existing memory:
<existing>
${existing || "(none)"}
</existing>

Latest exchange:
<user>${userMessage.slice(0, 4000)}</user>
<assistant>${assistantReply.slice(0, 4000)}</assistant>

Output the updated memory now.`;

    const raw = await runExtractor(choice, prompt);
    const updated = raw.trim();

    if (!updated) return;

    // Special sentinel meaning "wipe the memory entirely."
    const normalized = updated.toLowerCase().replace(/[^a-z]/g, "");
    if (normalized === "nomemory") {
      await clearMemory(userId);
      return;
    }

    // Only persist if it changed materially.
    if (updated !== existing.trim()) {
      await setMemory(userId, updated);
    }
  } catch (err) {
    console.error(
      `[memory] extraction failed (provider=${choice.provider}, model=${choice.model}):`,
      err,
    );
  }
}

/**
 * Wrapper that fires extraction in the background without awaiting it.
 * Use this from request handlers so the user-facing response is never
 * delayed by the extractor.
 *
 * Pass `replyModel` so the extractor uses the same provider family that
 * produced the reply.
 */
export function fireAndForgetMemoryUpdate(
  userId: number,
  userMessage: string,
  assistantReply: string,
  replyModel?: string | null,
): void {
  // Always count the message — that stat is independent of the privacy
  // toggle and powers the memory dashboard.
  void incrementMessageCount(userId).catch(() => {});
  // New user_stats table: bumps message_count + refreshes last_seen.
  void bumpUserStats(userId).catch((err) =>
    console.error("[memory] bumpUserStats failed:", err),
  );
  void (async () => {
    try {
      const enabled = await getAutoMemoryEnabled(userId);
      if (!enabled) return; // user opted out of silent learning
      await extractAndUpdateMemory(userId, userMessage, assistantReply, replyModel);
    } catch (err) {
      console.error("[memory] background update failed:", err);
    }
  })();
}
