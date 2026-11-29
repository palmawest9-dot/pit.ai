import { Router, type IRouter } from "express";
import multer from "multer";
import { db } from "@workspace/db";
import { conversations, messages, settings, chatbotsConfig, aiProviders, usageLogs, DEFAULT_CHATBOT_SLUG, DEFAULT_MODEL } from "@workspace/db";
import OpenAI from "openai";
import Anthropic from "@anthropic-ai/sdk";
import { anthropic as anthropicClientFromPkg } from "@workspace/integrations-anthropic-ai";
import { openai as openaiReplitClientFromPkg } from "@workspace/integrations-openai-ai-server";
import { ai as geminiClientFromPkg } from "@workspace/integrations-gemini-ai";
import { decryptKey } from "../../lib/crypto.js";
import { normalizeProviderBaseUrl } from "../../lib/provider-url.js";
import {
  anthropicClientFor,
  findKeyedProvider,
  modelFamily,
  openAiClientFor,
  resolveKeyedProviderForModel,
  wireModelId,
  withOpenAiBaseUrl,
} from "../../lib/provider-key.js";
import { getMemory, buildMemoryPrefix, fireAndForgetMemoryUpdate } from "../../services/memory-service.js";
import { pickUsableModel } from "../../lib/model-availability.js";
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
import { eq, asc, and, count, desc, gte, lte, sql } from "drizzle-orm";

if (!process.env.OPENROUTER_API_KEY) {
  console.warn("[anthropic] OPENROUTER_API_KEY not set — OpenRouter falls back to the key saved on /keys.");
}

// Claude via Replit Anthropic integration (provisioned via setupReplitAIIntegrations)
const anthropicClient = anthropicClientFromPkg;

// GPT-4o via Replit OpenAI integration (provisioned via setupReplitAIIntegrations)
const openaiReplitClient = openaiReplitClientFromPkg;

// Gemini via Replit Gemini integration (provisioned via setupReplitAIIntegrations)
const geminiClient = geminiClientFromPkg;

const CLAUDE_MODELS = new Set(["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"]);
// Free models that stay on OpenRouter (must NOT go to Replit OpenAI)
const OPENROUTER_FREE_MODELS = new Set(["openai/gpt-oss-120b:free", "minimax/minimax-m2.5:free"]);
// Route all "openai/*" models to Replit OpenAI EXCEPT known free/OpenRouter models
const OPENAI_PREFIX = "openai/";
// Route all "google/*" models to Replit Gemini
const GEMINI_PREFIX = "google/";
// Per-model token ceilings used when chatbot config is absent.
// GPT-4o caps at 16384; Claude, Gemini, and OpenRouter models support 32768.
function getModelMaxTokens(model: string): number {
  if (model.startsWith("openai/") && !model.endsWith(":free")) return 16384;
  return 32768;
}

const IMAGE_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/gif", "image/webp"]);
const TEXT_EXTENSIONS = new Set([
  ".txt", ".md", ".csv", ".json", ".yaml", ".yml", ".xml",
  ".ts", ".tsx", ".js", ".jsx", ".py", ".rs", ".go", ".java",
  ".c", ".cpp", ".h", ".cs", ".php", ".rb", ".sh", ".sql",
]);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
});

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

  // Look up the active chatbot config to seed the conversation's model
  const [chatbot] = await db
    .select()
    .from(chatbotsConfig)
    .where(eq(chatbotsConfig.slug, DEFAULT_CHATBOT_SLUG));

  // A chat that opens on a model its key cannot route fails on the first
  // message, so open on a model this deployment can actually answer with.
  const initialModel = await pickUsableModel(
    chatbot?.isActive && chatbot.model ? chatbot.model : DEFAULT_MODEL
  );

  const [conversation] = await db
    .insert(conversations)
    .values({ title: body.title, userId, chatbotSlug: DEFAULT_CHATBOT_SLUG, model: initialModel })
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

// ── Helpers for file attachments ─────────────────────────────────────────────

function isImageMime(mime: string): boolean {
  return IMAGE_MIME_TYPES.has(mime.split(";")[0].trim().toLowerCase());
}

function isTextFile(filename: string): boolean {
  const ext = filename.slice(filename.lastIndexOf(".")).toLowerCase();
  return TEXT_EXTENSIONS.has(ext);
}

/**
 * Build Anthropic content blocks for a user message that may include an image.
 * Returns a simple string when there's no image (for non-Claude model paths).
 */
function buildAnthropicContent(
  text: string,
  imageBuffer: Buffer | null,
  imageMime: string | null,
): Anthropic.MessageParam["content"] {
  if (!imageBuffer || !imageMime) return text;
  const blocks: Anthropic.MessageParam["content"] = [
    {
      type: "image",
      source: {
        type: "base64",
        media_type: imageMime as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
        data: imageBuffer.toString("base64"),
      },
    },
  ];
  if (text) blocks.push({ type: "text", text });
  return blocks;
}

/**
 * Build OpenAI-format content blocks for vision models via OpenRouter.
 */
function buildOpenRouterContent(
  text: string,
  imageBuffer: Buffer | null,
  imageMime: string | null,
): OpenAI.ChatCompletionContentPart[] | string {
  if (!imageBuffer || !imageMime) return text;
  const parts: OpenAI.ChatCompletionContentPart[] = [
    {
      type: "image_url",
      image_url: { url: `data:${imageMime};base64,${imageBuffer.toString("base64")}` },
    },
  ];
  if (text) parts.push({ type: "text", text });
  return parts;
}

/**
 * Build historical chat messages for Claude, including past image attachments
 * as vision content blocks so Claude has full context.
 */
function buildClaudeHistory(allMessages: { role: string; content: string; imageData: string | null; imageMimeType: string | null }[]): Anthropic.MessageParam[] {
  return allMessages.map((m) => {
    if (m.role === "user" && m.imageData && m.imageMimeType && IMAGE_MIME_TYPES.has(m.imageMimeType)) {
      const blocks: Anthropic.MessageParam["content"] = [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: m.imageMimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
            data: m.imageData,
          },
        },
      ];
      if (m.content) blocks.push({ type: "text", text: m.content });
      return { role: "user" as const, content: blocks };
    }
    return { role: m.role as "user" | "assistant", content: m.content };
  });
}

router.post(
  "/anthropic/conversations/:id/messages",
  upload.single("file"),
  async (req, res) => {
    const userId = req.userId!;
    const { id } = SendAnthropicMessageParams.parse({ id: Number(req.params.id) });

    // Support both JSON body and multipart form-data
    const rawContent = (req.body?.content as string | undefined) ?? "";
    const file = req.file;

    // Parse attached file
    let imageBuffer: Buffer | null = null;
    let imageMime: string | null = null;
    let imageBase64: string | null = null;
    let userContent = rawContent.trim();

    if (file) {
      const mime = file.mimetype || "application/octet-stream";
      if (isImageMime(mime)) {
        imageBuffer = file.buffer;
        imageMime = mime;
        imageBase64 = file.buffer.toString("base64");
      } else if (mime === "application/pdf" || file.originalname.toLowerCase().endsWith(".pdf")) {
        // Extract text from PDF
        try {
          const { default: pdfParse } = await import("pdf-parse");
          const parsed = await pdfParse(file.buffer);
          const pdfText = parsed.text.trim();
          if (pdfText) {
            const header = `\n\n---\nFile: ${file.originalname} (PDF)\n---\n`;
            userContent = userContent + header + pdfText;
          }
        } catch (pdfErr) {
          console.warn("[upload] PDF parse failed:", pdfErr);
          // Fall through — send without extracted content
        }
      } else if (isTextFile(file.originalname)) {
        // Append file content to user message text
        const fileText = file.buffer.toString("utf8");
        const header = `\n\n---\nFile: ${file.originalname}\n---\n`;
        userContent = userContent + header + fileText;
      }
    }

    if (!userContent && !imageBuffer) {
      res.status(400).json({ error: "Message content or file attachment is required." });
      return;
    }

    const [conversation] = await db
      .select()
      .from(conversations)
      .where(and(eq(conversations.id, id), eq(conversations.userId, userId)));
    if (!conversation) {
      res.status(404).json({ error: "Conversation not found" });
      return;
    }

    // Persist user message (store image data if present)
    await db.insert(messages).values({
      conversationId: id,
      role: "user",
      content: userContent,
      imageData: imageBase64,
      imageMimeType: imageMime,
    });

    const allMessages = await db
      .select()
      .from(messages)
      .where(eq(messages.conversationId, id))
      .orderBy(asc(messages.createdAt));

    // Resolve system prompt, active model, and provider from chatbot config (if linked)
    let systemPrompt = "";
    // The model chosen in the chat header is saved on the conversation and wins:
    // the chatbot's model is only the default a new conversation starts from.
    const chatModel = conversation.model?.trim() ?? "";
    let activeModel = chatModel;
    let activeMaxTokens: number | null = null; // null = use model-native default
    let activeProvider: typeof aiProviders.$inferSelect | null = null;
    let fallbackProvider: typeof aiProviders.$inferSelect | null = null;
    let chatbotModel = "";
    // For the usage log: which chatbot and which model actually answered.
    let usageChatbotId: number | null = null;

    if (conversation.chatbotSlug) {
      const [chatbot] = await db
        .select()
        .from(chatbotsConfig)
        .where(eq(chatbotsConfig.slug, conversation.chatbotSlug));
      if (chatbot?.isActive) {
        usageChatbotId = chatbot.id;
        systemPrompt = chatbot.systemPrompt.trim();
        chatbotModel = chatbot.model?.trim() ?? "";
        if (!activeModel) activeModel = chatbotModel;
        activeMaxTokens = chatbot.maxTokens;

        // Fetch primary provider for universal adapter
        if (chatbot.providerId) {
          const [prov] = await db.select().from(aiProviders).where(eq(aiProviders.id, chatbot.providerId));
          if (prov?.isActive && prov.apiKeyEncrypted) activeProvider = prov;
        }
        // Fetch fallback provider
        if (chatbot.fallbackProviderId) {
          const [prov] = await db.select().from(aiProviders).where(eq(aiProviders.id, chatbot.fallbackProviderId));
          if (prov?.isActive && prov.apiKeyEncrypted) fallbackProvider = prov;
        }
      }
    }

    // A key the owner saved on /keys answers its own models even when no chatbot
    // links that provider. This is what makes a UI-added key work end to end.
    // When the chat picked a different model than the chatbot's, the pinned
    // provider must not capture the request: route it to whoever serves that model.
    if (chatModel && chatModel !== chatbotModel) {
      activeProvider = await resolveKeyedProviderForModel(activeModel);
    } else if (!activeProvider) {
      activeProvider = await resolveKeyedProviderForModel(activeModel);
    }

    // Fall back to per-model native maximum when no chatbot config override is set
    const resolvedMaxTokens = activeMaxTokens ?? getModelMaxTokens(activeModel);

    if (!systemPrompt) {
      const appSettings = await getOrCreateUserSettings(userId);
      systemPrompt = appSettings.systemPrompt.trim();
    }

    // ── Memory injection: prepend per-user memory to the system prompt so ──
    // every provider (Claude, GPT-4o, Gemini, OpenRouter) gets the same
    // background context about the user. Empty memory yields no prefix.
    const userMemory = await getMemory(userId);
    const memoryPrefix = buildMemoryPrefix(userMemory);
    if (memoryPrefix) {
      systemPrompt = systemPrompt ? memoryPrefix + systemPrompt : memoryPrefix.trim();
    }

    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    let fullResponse = "";
    // Which stored key actually answered — written to the usage log below.
    let usedProviderId: number | null = activeProvider?.id ?? null;
    let usedProviderName: string | null = activeProvider?.providerName ?? null;
    // From here to the last chunk is the latency /admin2 shows.
    const requestStartedAt = Date.now();

    /** Rough token count (≈4 characters per token) for providers that report none. */
    const estimateTokens = (text: string) => (text ? Math.ceil(text.length / 4) : 0);
    // /admin2 reads this table; a chat request that never lands there leaves the
    // dashboard claiming zero traffic while people are talking to the bot.
    const logUsage = async (status: "success" | "error", errorMessage?: string) => {
      try {
        const inputText =
          systemPrompt + allMessages.map((m) => m.content).join("\n") + userContent;
        await db.insert(usageLogs).values({
          providerId: usedProviderId,
          chatbotId: usageChatbotId,
          requestCount: 1,
          inputTokens: estimateTokens(inputText),
          outputTokens: estimateTokens(fullResponse),
          // The model that answered, not just the account it was billed to.
          model: usedProviderName ? wireModelId(usedProviderName, activeModel) : activeModel || null,
          latencyMs: Date.now() - requestStartedAt,
          status,
          errorMessage: errorMessage ?? null,
        });
      } catch (logErr) {
        console.warn(
          "[usage] could not record this request:",
          logErr instanceof Error ? logErr.message : logErr
        );
      }
    };
    const clientClosed = new AbortController();
    const onClientClose = () => clientClosed.abort();
    req.on("close", onClientClose);

    // Build OpenAI-compatible message array (used by universal adapter and OpenRouter fallback)
    const buildOaiMessages = () => {
      const historyMessages = allMessages.slice(0, -1).map((m) => ({
        role: m.role as "user" | "assistant",
        content: m.content,
      }));
      const currentContent = buildOpenRouterContent(userContent, imageBuffer, imageMime);
      return [
        ...(systemPrompt ? [{ role: "system" as const, content: systemPrompt }] : []),
        ...historyMessages,
        { role: "user" as const, content: currentContent as OpenAI.ChatCompletionContentPart[] | string },
      ];
    };

    // Stream from any OpenAI-compatible provider using its stored base URL and decrypted key
    const streamFromProvider = async (provider: typeof aiProviders.$inferSelect) => {
      const oaiMessages = buildOaiMessages();
      // A gateway origin that serves the protocol under /v1 answers the first
      // spelling with 404; walk the same candidates discovery uses.
      const stream = await withOpenAiBaseUrl(provider, (client) =>
        client.chat.completions.create(
          { model: wireModelId(provider.providerName, activeModel), max_tokens: resolvedMaxTokens, messages: oaiMessages, stream: true },
          { signal: clientClosed.signal },
        ),
      );
      for await (const chunk of stream) {
        const content = chunk.choices[0]?.delta?.content;
        if (content) {
          fullResponse += content;
          res.write(`data: ${JSON.stringify({ content })}\n\n`);
        }
      }
    };

    // Helper: is this provider native Anthropic format (not OAI-compatible)?
    const isAnthropicNative = (p: typeof aiProviders.$inferSelect | null) =>
      p?.providerName === "anthropic";

    // Find OAI-compatible provider/fallback (excludes native Anthropic)
    const oaiProvider  = activeProvider  && !isAnthropicNative(activeProvider)  ? activeProvider  : null;
    const oaiFallback  = fallbackProvider && !isAnthropicNative(fallbackProvider) ? fallbackProvider : null;

    // A model no stored key can serve is a setup problem, not an outage. Say
    // which key to add instead of calling a provider that answers 401 (or hangs)
    // and leaving the message with no reply and no explanation.
    const missingKeyError = (family: "anthropic" | "openai" | "gemini") =>
      new Error(
        family === "anthropic"
          ? `Claude needs an Anthropic API key — save one on /keys. No Anthropic key is configured, so "${activeModel}" cannot answer.`
          : family === "openai"
            ? `GPT models need an OpenAI API key — save one on /keys. No OpenAI key is configured, so "${activeModel}" cannot answer.`
            : `Gemini needs a Google AI key — save one on /keys. No Gemini key is configured, so "${activeModel}" cannot answer.`
      );

    try {
      if (oaiProvider) {
        // ── Universal OpenAI-compatible adapter (non-Anthropic providers) ──
        try {
          await streamFromProvider(oaiProvider);
        } catch (primaryErr) {
          if (oaiFallback && !clientClosed.signal.aborted) {
            console.warn(`[chat] Primary provider "${oaiProvider.label}" failed, retrying with fallback "${oaiFallback.label}"...`);
            fullResponse = "";
            await streamFromProvider(oaiFallback);
            usedProviderId = oaiFallback.id;
            usedProviderName = oaiFallback.providerName;
          } else {
            throw primaryErr;
          }
        }
      } else if (modelFamily(activeModel) === "anthropic" || isAnthropicNative(activeProvider)) {
        // ── Claude via Anthropic SDK — supports both legacy (no provider) and DB-configured Anthropic providers ──
        if (!activeProvider?.apiKeyEncrypted && !process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY) {
          throw missingKeyError("anthropic");
        }
        const claudeClient = activeProvider?.apiKeyEncrypted
          ? anthropicClientFor(activeProvider)
          : anthropicClient;
        const history = buildClaudeHistory(allMessages.slice(0, -1));
        const currentContent = buildAnthropicContent(userContent, imageBuffer, imageMime);
        const claudeMessages: Anthropic.MessageParam[] = [
          ...history,
          { role: "user", content: currentContent },
        ];
        const stream = claudeClient.messages.stream(
          {
            model: activeModel,
            max_tokens: resolvedMaxTokens,
            ...(systemPrompt ? { system: systemPrompt } : {}),
            messages: claudeMessages,
          },
          { signal: clientClosed.signal },
        );
        for await (const event of stream) {
          if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
            fullResponse += event.delta.text;
            res.write(`data: ${JSON.stringify({ content: event.delta.text })}\n\n`);
          }
        }
      } else if (modelFamily(activeModel) === "openai" && !OPENROUTER_FREE_MODELS.has(activeModel)) {
        // ── Legacy: GPT-4o via Replit OpenAI integration ──
        if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) throw missingKeyError("openai");
        const oaiMessages = buildOaiMessages();
        // `gpt-4o` and `openai/gpt-4o` are the same model on the wire.
        const openaiModel = activeModel.includes("/") ? activeModel.split("/").pop()! : activeModel;
        const stream = await openaiReplitClient.chat.completions.create(
          { model: openaiModel, max_completion_tokens: resolvedMaxTokens, messages: oaiMessages, stream: true },
          { signal: clientClosed.signal },
        );
        for await (const chunk of stream) {
          const content = chunk.choices[0]?.delta?.content;
          if (content) {
            fullResponse += content;
            res.write(`data: ${JSON.stringify({ content })}\n\n`);
          }
        }
      } else if (modelFamily(activeModel) === "gemini") {
        // ── Legacy: Gemini via Replit Gemini integration ──
        if (!process.env.AI_INTEGRATIONS_GEMINI_API_KEY) throw missingKeyError("gemini");
        const geminiModel = activeModel.includes("/") ? activeModel.split("/").pop()! : activeModel;
        const geminiHistory = allMessages.slice(0, -1).map((m) => ({
          role: (m.role === "assistant" ? "model" : "user") as "user" | "model",
          parts: [{ text: m.content }],
        }));
        const currentParts: Array<{ text?: string; inlineData?: { mimeType: string; data: string } }> = [];
        if (imageBuffer && imageMime) {
          currentParts.push({ inlineData: { mimeType: imageMime, data: imageBuffer.toString("base64") } });
        }
        if (userContent) currentParts.push({ text: userContent });
        const geminiContents = [...geminiHistory, { role: "user" as const, parts: currentParts }];
        const geminiStream = await geminiClient.models.generateContentStream({
          model: geminiModel,
          contents: geminiContents,
          config: { maxOutputTokens: resolvedMaxTokens, ...(systemPrompt ? { systemInstruction: systemPrompt } : {}) },
        });
        for await (const chunk of geminiStream) {
          const text = chunk.text;
          if (text) {
            fullResponse += text;
            res.write(`data: ${JSON.stringify({ content: text })}\n\n`);
          }
        }
      } else {
        // ── Free/other models via OpenRouter: the /keys row first, env only as a last resort ──
        const openrouterProvider = await findKeyedProvider("openrouter");
        const openrouterKey = openrouterProvider
          ? decryptKey(openrouterProvider.apiKeyEncrypted!)
          : process.env.OPENROUTER_API_KEY;
        if (!openrouterKey) {
          throw new Error("No OpenRouter key configured — add one on the keys screen.");
        }
        const openrouterClient = openrouterProvider
          ? openAiClientFor(openrouterProvider)
          : new OpenAI({ apiKey: openrouterKey, baseURL: "https://openrouter.ai/api/v1" });
        usedProviderId = openrouterProvider?.id ?? null;
        usedProviderName = openrouterProvider?.providerName ?? "openrouter";
        const oaiMessages = buildOaiMessages();
        const stream = await openrouterClient.chat.completions.create(
          { model: activeModel, max_tokens: resolvedMaxTokens, messages: oaiMessages, stream: true },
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
        // Fire-and-forget background memory extraction so the user-facing
        // stream completes immediately. Errors are logged inside the service.
        fireAndForgetMemoryUpdate(userId, userContent, fullResponse, activeModel);
      }

      await logUsage(fullResponse ? "success" : "error", fullResponse ? undefined : "The model returned no text.");

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    } catch (err) {
      if (clientClosed.signal.aborted) {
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
        await logUsage("error", errorMessage);
        res.write(`data: ${JSON.stringify({ error: errorMessage })}\n\n`);
      }
    } finally {
      req.off("close", onClientClose);
      if (!res.writableEnded) res.end();
    }
  },
);

// ── GET /anthropic/stats ─────────────────────────────────────────────────────

router.get("/anthropic/stats", async (req, res) => {
  const userId = req.userId!;

  // Parse optional from/to query params (YYYY-MM-DD).  Default: last 30 days.
  const parseDate = (s: unknown): Date | null => {
    if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    const d = new Date(`${s}T00:00:00.000Z`);
    return isNaN(d.getTime()) ? null : d;
  };

  const now = new Date();
  const defaultFrom = new Date(now);
  defaultFrom.setUTCDate(defaultFrom.getUTCDate() - 29);
  defaultFrom.setUTCHours(0, 0, 0, 0);

  const defaultTo = new Date(now);
  defaultTo.setUTCHours(23, 59, 59, 999);

  let fromDate = parseDate(req.query.from) ?? defaultFrom;
  const toDateRaw = parseDate(req.query.to);
  let toDate = toDateRaw
    ? new Date(toDateRaw.getTime() + 86399999) // end of that day
    : defaultTo;

  // Normalize inverted ranges instead of returning empty data
  if (fromDate > toDate) {
    [fromDate, toDate] = [toDate, fromDate];
  }

  // Total conversations for this user in range
  const [convRow] = await db
    .select({ total: count() })
    .from(conversations)
    .where(
      and(
        eq(conversations.userId, userId),
        gte(conversations.createdAt, fromDate),
        lte(conversations.createdAt, toDate),
      ),
    );

  // Messages per model (user messages only) in range
  const modelRows = await db
    .select({ model: conversations.model, total: count() })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(conversations.userId, userId),
        eq(messages.role, "user"),
        gte(messages.createdAt, fromDate),
        lte(messages.createdAt, toDate),
      ),
    )
    .groupBy(conversations.model)
    .orderBy(desc(count()));

  const totalMessages = modelRows.reduce((sum, r) => sum + Number(r.total), 0);
  const favoriteModel = modelRows[0]?.model ?? "none";

  // Daily user-message counts within the date range
  const dailyRows = await db
    .select({
      date: sql<string>`to_char(${messages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`.as("date"),
      total: count(),
    })
    .from(messages)
    .innerJoin(conversations, eq(messages.conversationId, conversations.id))
    .where(
      and(
        eq(conversations.userId, userId),
        eq(messages.role, "user"),
        gte(messages.createdAt, fromDate),
        lte(messages.createdAt, toDate),
      ),
    )
    .groupBy(sql`to_char(${messages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`)
    .orderBy(sql`to_char(${messages.createdAt} AT TIME ZONE 'UTC', 'YYYY-MM-DD')`);

  const dateMap = new Map(dailyRows.map((r) => [r.date, Number(r.total)]));
  const dailyMessages: Array<{ date: string; count: number }> = [];

  // Fill every day from fromDate to toDate
  const cursor = new Date(fromDate);
  cursor.setUTCHours(0, 0, 0, 0);
  const endDay = new Date(toDate);
  endDay.setUTCHours(0, 0, 0, 0);

  while (cursor <= endDay) {
    const dateStr = cursor.toISOString().split("T")[0];
    dailyMessages.push({ date: dateStr, count: dateMap.get(dateStr) ?? 0 });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  res.json({
    totalConversations: Number(convRow?.total ?? 0),
    totalMessages,
    favoriteModel,
    messagesByModel: modelRows.map((r) => ({ model: r.model, count: Number(r.total) })),
    dailyMessages,
  });
});

export default router;
