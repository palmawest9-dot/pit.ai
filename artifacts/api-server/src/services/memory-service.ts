import { eq, sql } from "drizzle-orm";
import { db, userMemories } from "@workspace/db";
import { anthropic as anthropicIntegration } from "@workspace/integrations-anthropic-ai";
import type Anthropic from "@anthropic-ai/sdk";

const MEMORY_HEADER = "[What I know about you]";
const MEMORY_MAX_CHARS = 1500;
const EXTRACTOR_MODEL = "claude-haiku-4-5";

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

/**
 * Asynchronously extract new facts from the latest exchange and update
 * the user's memory. Designed to be fire-and-forget — never blocks the
 * user-facing reply. Errors are logged but never thrown.
 */
export async function extractAndUpdateMemory(
  userId: number,
  userMessage: string,
  assistantReply: string,
): Promise<void> {
  // Skip extremely short exchanges — usually nothing to learn from.
  if (userMessage.trim().length < 4 || assistantReply.trim().length < 4) return;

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

    const stream = anthropicIntegration.messages.stream({
      model: EXTRACTOR_MODEL,
      max_tokens: 1024,
      system: EXTRACTOR_SYSTEM_PROMPT,
      messages: [{ role: "user", content: prompt }],
    });
    const response = await stream.finalMessage();
    const updated = response.content
      .filter((b): b is Anthropic.TextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();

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
    console.error("[memory] extraction failed:", err);
  }
}

/**
 * Wrapper that fires extraction in the background without awaiting it.
 * Use this from request handlers so the user-facing response is never
 * delayed by the extractor.
 */
export function fireAndForgetMemoryUpdate(
  userId: number,
  userMessage: string,
  assistantReply: string,
): void {
  void extractAndUpdateMemory(userId, userMessage, assistantReply).catch((err) =>
    console.error("[memory] background update failed:", err),
  );
  void incrementMessageCount(userId).catch(() => {});
}
