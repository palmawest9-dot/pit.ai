import { Router, type IRouter } from "express";
import { db } from "@workspace/db";
import { conversations, messages, settings } from "@workspace/db";
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import {
  CreateAnthropicConversationBody,
  GetAnthropicConversationParams,
  DeleteAnthropicConversationParams,
  ListAnthropicMessagesParams,
  SendAnthropicMessageParams,
  SendAnthropicMessageBody,
  UpdateAnthropicConversationBody,
  UpdateAnthropicConversationParams,
  UpdateAnthropicSettingsBody,
} from "@workspace/api-zod";
import { eq, asc, and } from "drizzle-orm";

if (!process.env.OPENROUTER_API_KEY) {
  console.warn("[anthropic] OPENROUTER_API_KEY not set — OpenRouter models will be unavailable.");
}
if (!process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL || !process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY) {
  console.warn("[anthropic] AI_INTEGRATIONS_ANTHROPIC_BASE_URL / AI_INTEGRATIONS_ANTHROPIC_API_KEY not set — Claude models will be unavailable.");
}

const openrouter = new OpenAI({
  apiKey: process.env.OPENROUTER_API_KEY ?? "not-set",
  baseURL: "https://openrouter.ai/api/v1",
});

const anthropicClient = new Anthropic({
  apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY ?? "not-set",
  baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL ?? "https://api.anthropic.com",
});

const CLAUDE_MODELS = new Set(["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"]);

const router: IRouter = Router();

// ── Settings (per-user) ──────────────────────────────────────────────────────

async function getOrCreateUserSettings(userId: number) {
  const [row] = await db.select().from(settings).where(eq(settings.userId, userId));
  if (row) return row;
  const [created] = await db
    .insert(settings)
    .values({ userId, systemPrompt: "" })
    .returning();
  return created;
}

router.get("/anthropic/settings", async (req, res) => {
  const userId = req.userId!;
  const row = await getOrCreateUserSettings(userId);
  res.json({ systemPrompt: row.systemPrompt, updatedAt: row.updatedAt });
});

router.patch("/anthropic/settings", async (req, res) => {
  const userId = req.userId!;
  const body = UpdateAnthropicSettingsBody.parse(req.body);
  await getOrCreateUserSettings(userId);
  const [updated] = await db
    .update(settings)
    .set({ systemPrompt: body.systemPrompt, updatedAt: new Date() })
    .where(eq(settings.userId, userId))
    .returning();
  res.json({ systemPrompt: updated.systemPrompt, updatedAt: updated.updatedAt });
});

// ── Conversations (scoped by req.userId from requireAuth) ────────────────────

router.get("/anthropic/conversations", async (req, res) => {
  const userId = req.userId!;
  const result = await db
    .select()
    .from(conversations)
    .where(eq(conversations.userId, userId))
    .orderBy(asc(conversations.createdAt));
  res.json(result);
});

router.post("/anthropic/conversations", async (req, res) => {
  const userId = req.userId!;
  const body = CreateAnthropicConversationBody.parse(req.body);
  const [conversation] = await db
    .insert(conversations)
    .values({ title: body.title, userId })
    .returning();
  res.status(201).json(conversation);
});

router.get("/anthropic/conversations/:id", async (req, res) => {
  const userId = req.userId!;
  const { id } = GetAnthropicConversationParams.parse({ id: Number(req.params.id) });
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }
  const msgs = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt));
  res.json({ ...conversation, messages: msgs });
});

router.patch("/anthropic/conversations/:id", async (req, res) => {
  const userId = req.userId!;
  const { id } = UpdateAnthropicConversationParams.parse({ id: Number(req.params.id) });

  const bodyResult = UpdateAnthropicConversationBody.safeParse(req.body);
  if (!bodyResult.success) {
    res.status(400).json({ error: "Invalid model. Must be one of the allowed models." });
    return;
  }

  const [updated] = await db
    .update(conversations)
    .set({ model: bodyResult.data.model })
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)))
    .returning();

  if (!updated) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  res.json(updated);
});

router.delete("/anthropic/conversations/:id", async (req, res) => {
  const userId = req.userId!;
  const { id } = DeleteAnthropicConversationParams.parse({ id: Number(req.params.id) });
  const [deleted] = await db
    .delete(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)))
    .returning();
  if (!deleted) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }
  res.status(204).end();
});

router.get("/anthropic/conversations/:id/messages", async (req, res) => {
  const userId = req.userId!;
  const { id } = ListAnthropicMessagesParams.parse({ id: Number(req.params.id) });
  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }
  const msgs = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt));
  res.json(msgs);
});

router.post("/anthropic/conversations/:id/messages", async (req, res) => {
  const userId = req.userId!;
  const { id } = SendAnthropicMessageParams.parse({ id: Number(req.params.id) });
  const body = SendAnthropicMessageBody.parse(req.body);

  const [conversation] = await db
    .select()
    .from(conversations)
    .where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
  if (!conversation) {
    res.status(404).json({ error: "Conversation not found" });
    return;
  }

  await db.insert(messages).values({
    conversationId: id,
    role: "user",
    content: body.content,
  });

  const allMessages = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, id))
    .orderBy(asc(messages.createdAt));

  const chatMessages = allMessages.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));

  // Load system prompt (empty string = no system prompt)
  const appSettings = await getOrCreateUserSettings(userId);
  const systemPrompt = appSettings.systemPrompt.trim();

  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");

  let fullResponse = "";

  // Abort the upstream model request when the client disconnects (e.g. user
  // clicks Stop, which closes the fetch). We use this same signal to decide
  // whether to flag the saved partial reply as "stopped by user".
  const clientClosed = new AbortController();
  const onClientClose = () => clientClosed.abort();
  req.on("close", onClientClose);

  try {
    if (CLAUDE_MODELS.has(conversation.model)) {
      // ── Claude via Replit Anthropic integration ──
      const stream = anthropicClient.messages.stream(
        {
          model: conversation.model,
          max_tokens: 8192,
          ...(systemPrompt ? { system: systemPrompt } : {}),
          messages: chatMessages,
        },
        { signal: clientClosed.signal },
      );

      for await (const event of stream) {
        if (
          event.type === "content_block_delta" &&
          event.delta.type === "text_delta"
        ) {
          fullResponse += event.delta.text;
          res.write(`data: ${JSON.stringify({ content: event.delta.text })}\n\n`);
        }
      }
    } else {
      // ── Free models via OpenRouter ──
      const openRouterMessages = systemPrompt
        ? [{ role: "system" as const, content: systemPrompt }, ...chatMessages]
        : chatMessages;
      const stream = await openrouter.chat.completions.create(
        {
          model: conversation.model,
          max_tokens: 8192,
          messages: openRouterMessages,
          stream: true,
        },
        { signal: clientClosed.signal },
      );

      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content;
        if (content) {
          fullResponse += content;
          res.write(`data: ${JSON.stringify({ content })}\n\n`);
        }
      }
    }

    if (fullResponse) {
      await db.insert(messages).values({
        conversationId: id,
        role: "assistant",
        content: fullResponse,
      });
    }

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
  } catch (err) {
    if (clientClosed.signal.aborted) {
      // User clicked Stop mid-stream — persist whatever we managed to
      // generate, flagged so the UI can render a "Stopped" indicator.
      if (fullResponse) {
        await db.insert(messages).values({
          conversationId: id,
          role: "assistant",
          content: fullResponse,
          stopped: true,
        });
      }
    } else {
      const errorMessage =
        err instanceof Error ? err.message : "An error occurred while generating a response.";
      res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
    }
  } finally {
    req.off("close", onClientClose);
    if (!res.writableEnded) res.end();
  }
});

export default router;
