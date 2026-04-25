import { Router, type IRouter } from "express";
import { z } from "zod/v4";
import { eq, isNotNull, sql } from "drizzle-orm";
import {
  db,
  messages,
  conversations,
  chatbotsConfig,
  aiProviders,
  DEFAULT_CHATBOT_SLUG,
} from "@workspace/db";
import { requireAdmin } from "../middlewares/require-admin";
import { getBotRuntimeStatus } from "../telegram";
import { getBotMemoryEnabled, setBotMemoryEnabled } from "../lib/bot-settings";

const router: IRouter = Router();

// Helpers ---------------------------------------------------------------------

async function getActiveChatbot() {
  const [row] = await db
    .select()
    .from(chatbotsConfig)
    .where(eq(chatbotsConfig.slug, DEFAULT_CHATBOT_SLUG));
  return row ?? null;
}

async function upsertActiveChatbot(patch: {
  model?: string;
  systemPrompt?: string;
}) {
  // Single atomic upsert to prevent race conditions on first-time creation.
  // chatbotsConfig.slug has a UNIQUE constraint (see schema).
  const setOnConflict: Record<string, unknown> = { updatedAt: new Date() };
  if (patch.model !== undefined) setOnConflict.model = patch.model;
  if (patch.systemPrompt !== undefined)
    setOnConflict.systemPrompt = patch.systemPrompt;

  const [row] = await db
    .insert(chatbotsConfig)
    .values({
      name: "Pit AI",
      slug: DEFAULT_CHATBOT_SLUG,
      model: patch.model ?? "claude-sonnet-4-6",
      systemPrompt: patch.systemPrompt ?? "",
    })
    .onConflictDoUpdate({
      target: chatbotsConfig.slug,
      set: setOnConflict,
    })
    .returning();
  return row;
}

async function getAvailableModels(): Promise<string[]> {
  const providers = await db
    .select({ models: aiProviders.models, defaultModel: aiProviders.defaultModel })
    .from(aiProviders)
    .where(eq(aiProviders.isActive, true));
  const set = new Set<string>();
  for (const p of providers) {
    if (Array.isArray(p.models)) {
      for (const m of p.models) if (m) set.add(m);
    }
    if (p.defaultModel) set.add(p.defaultModel);
  }
  return Array.from(set).sort();
}

// GET /api/bot/status ---------------------------------------------------------

router.get("/bot/status", requireAdmin("viewer"), async (_req, res) => {
  try {
    const runtime = getBotRuntimeStatus();
    const tokenConfigured = Boolean(process.env.TELEGRAM_BOT_TOKEN);

    const [counts] = await db
      .select({
        totalMessages: sql<number>`count(*)::int`,
        lastMessageAt: sql<string | null>`max(${messages.createdAt})::text`,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(isNotNull(conversations.telegramChatId));

    const [chatCount] = await db
      .select({
        totalChats: sql<number>`count(distinct ${conversations.telegramChatId})::int`,
      })
      .from(conversations)
      .where(isNotNull(conversations.telegramChatId));

    const chatbot = await getActiveChatbot();
    const memoryEnabled = await getBotMemoryEnabled();

    res.json({
      running: runtime.running,
      mode: runtime.mode,
      username: runtime.username,
      startedAt: runtime.startedAt,
      tokenConfigured,
      totalMessages: counts?.totalMessages ?? 0,
      totalChats: chatCount?.totalChats ?? 0,
      lastMessageAt: counts?.lastMessageAt ?? null,
      memoryEnabled,
      model: chatbot?.model ?? null,
      systemPromptLength: chatbot?.systemPrompt?.length ?? 0,
      chatbotConfigured: Boolean(chatbot),
    });
  } catch (err) {
    console.error("[GET /api/bot/status] error:", err);
    res.status(500).json({ error: "Failed to load bot status" });
  }
});

// GET /api/bot/config ---------------------------------------------------------

router.get("/bot/config", requireAdmin("viewer"), async (_req, res) => {
  try {
    const chatbot = await getActiveChatbot();
    const memoryEnabled = await getBotMemoryEnabled();
    const availableModels = await getAvailableModels();

    res.json({
      slug: DEFAULT_CHATBOT_SLUG,
      model: chatbot?.model ?? "",
      systemPrompt: chatbot?.systemPrompt ?? "",
      welcomeMessage: chatbot?.welcomeMessage ?? "",
      temperature: chatbot?.temperature ?? 0.7,
      maxTokens: chatbot?.maxTokens ?? 32768,
      memoryEnabled,
      availableModels,
      chatbotConfigured: Boolean(chatbot),
    });
  } catch (err) {
    console.error("[GET /api/bot/config] error:", err);
    res.status(500).json({ error: "Failed to load bot config" });
  }
});

// PATCH /api/bot/config -------------------------------------------------------

const PatchSchema = z
  .object({
    model: z.string().min(1).max(200).optional(),
    systemPrompt: z.string().max(50000).optional(),
    memoryEnabled: z.boolean().optional(),
  })
  .refine(
    (v) =>
      v.model !== undefined ||
      v.systemPrompt !== undefined ||
      v.memoryEnabled !== undefined,
    { message: "At least one field must be provided" },
  );

router.patch("/bot/config", requireAdmin("editor"), async (req, res) => {
  const parsed = PatchSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", details: parsed.error.issues });
    return;
  }

  try {
    const { memoryEnabled, ...chatbotPatch } = parsed.data;

    let chatbot = null;
    if (Object.keys(chatbotPatch).length > 0) {
      chatbot = await upsertActiveChatbot(chatbotPatch);
    } else {
      chatbot = await getActiveChatbot();
    }

    if (memoryEnabled !== undefined) {
      await setBotMemoryEnabled(memoryEnabled);
    }

    const finalMemory = await getBotMemoryEnabled();

    res.json({
      slug: DEFAULT_CHATBOT_SLUG,
      model: chatbot?.model ?? "",
      systemPrompt: chatbot?.systemPrompt ?? "",
      memoryEnabled: finalMemory,
    });
  } catch (err) {
    console.error("[PATCH /api/bot/config] error:", err);
    res.status(500).json({ error: "Failed to update bot config" });
  }
});

export default router;
