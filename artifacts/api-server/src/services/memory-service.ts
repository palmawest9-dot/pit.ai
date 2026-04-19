import { eq, sql } from "drizzle-orm";
import { db, userMemories } from "@workspace/db";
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

const EXTRACTOR_SYSTEM_PROMPT = `You are a memory extraction assistant for Pit AI, a personal AI chatbot.

Your job: given the EXISTING memory about the user and the LATEST exchange between user and assistant, output an UPDATED memory containing only USEFUL, ENDURING facts about the user that will help future conversations.

INCLUDE:
- Name, preferred language, timezone, location
- Profession, skills, technical stack, tools they use
- Ongoing projects or recurring tasks
- Personal preferences (communication style, response length, tone)
- Important relationships, devices they own, services they use
- Goals, interests, areas of expertise

DO NOT INCLUDE:
- One-off questions or chitchat
- What the assistant just did or said
- Information that is already in the existing memory and unchanged
- Speculation or guesses — only facts the user clearly stated or strongly implied

RULES:
- Output ONLY the updated memory as plain text bullet points starting with "- ".
- Max 20 bullets, max ~800 characters total.
- Merge new facts with existing ones. Remove facts that have been contradicted.
- If nothing new is worth remembering, return the existing memory unchanged.
- No preamble, no explanation, no markdown headers — just the bullets.
- If there is no memory worth keeping, output exactly: (no memory)`;

export async function getMemory(userId: number): Promise<string> {
  const [row] = await db
    .select()
    .from(userMemories)
    .where(eq(userMemories.userId, userId));
  return row?.memory ?? "";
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
  if (!process.env.OPENROUTER_API_KEY) {
    throw new Error("OPENROUTER_API_KEY not set — cannot run OpenRouter extractor");
  }
  const openrouter = new OpenAI({
    apiKey: process.env.OPENROUTER_API_KEY,
    baseURL: "https://openrouter.ai/api/v1",
  });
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
  if (userMessage.trim().length < 4 || assistantReply.trim().length < 4) return;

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
  void extractAndUpdateMemory(userId, userMessage, assistantReply, replyModel).catch((err) =>
    console.error("[memory] background update failed:", err),
  );
  void incrementMessageCount(userId).catch(() => {});
}
