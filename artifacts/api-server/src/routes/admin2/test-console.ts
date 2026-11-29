import { Router } from "express";
import { z } from "zod/v4";
import { eq } from "drizzle-orm";
import { db, aiProviders, chatbotsConfig } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { decryptKey } from "../../lib/crypto";
import { logAudit } from "../../lib/audit";
import { openAiBaseUrlCandidates } from "../../lib/provider-key";

const router = Router();

const TestSchema = z.object({
  providerId: z.number().int().optional(),
  chatbotId: z.number().int().optional(),
  prompt: z.string().min(1).max(8000),
}).refine((d) => d.providerId != null || d.chatbotId != null, {
  message: "Either providerId or chatbotId is required",
});

interface ChatCompletionResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
  error?: { message?: string };
}

function isChatCompletionResponse(v: unknown): v is ChatCompletionResponse {
  return typeof v === "object" && v !== null;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return "Request failed";
}

// POST /api/admin2/test-console
router.post("/", requireAdmin("editor"), async (req, res) => {
  const parsed = TestSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }

  const { providerId, chatbotId, prompt } = parsed.data;

  let provider: typeof aiProviders.$inferSelect | null = null;
  let model = "gpt-4o-mini";
  let systemPrompt: string | null = null;

  if (chatbotId != null) {
    const [chatbot] = await db.select().from(chatbotsConfig).where(eq(chatbotsConfig.id, chatbotId));
    if (!chatbot) { res.status(404).json({ error: "Chatbot not found" }); return; }
    model = chatbot.model || "gpt-4o-mini";
    systemPrompt = chatbot.systemPrompt || null;
    if (chatbot.providerId) {
      const [p] = await db.select().from(aiProviders).where(eq(aiProviders.id, chatbot.providerId));
      provider = p ?? null;
    }
  } else if (providerId != null) {
    const [p] = await db.select().from(aiProviders).where(eq(aiProviders.id, providerId));
    if (!p) { res.status(404).json({ error: "Provider not found" }); return; }
    provider = p;
    model = p.defaultModel || "gpt-4o-mini";
  }

  if (!provider) {
    res.status(400).json({ error: "No provider configured for this selection" });
    return;
  }

  let apiKey: string | null = null;
  if (provider.apiKeyEncrypted) {
    try {
      apiKey = decryptKey(provider.apiKeyEncrypted);
    } catch {
      res.status(500).json({ error: "Failed to decrypt provider API key" });
      return;
    }
  }

  const startMs = Date.now();
  try {
    const messages: Array<{ role: string; content: string }> = [];
    if (systemPrompt) messages.push({ role: "system", content: systemPrompt });
    messages.push({ role: "user", content: prompt });

    const endpoints = openAiBaseUrlCandidates(provider).map(
      (base) => `${base.replace(/\/$/, "")}/chat/completions`,
    );
    let response: Response | undefined;
    for (const endpoint of endpoints) {
      const attempt = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
        },
        body: JSON.stringify({ model, messages, max_tokens: 1024 }),
        signal: AbortSignal.timeout(30000),
      });
      // A gateway that serves the protocol under /v1 404s the bare path; only
      // the last candidate's answer is final.
      if (attempt.status === 404 && endpoint !== endpoints[endpoints.length - 1]) continue;
      response = attempt;
      break;
    }
    if (!response) throw new Error("No chat endpoint answered");

    const latencyMs = Date.now() - startMs;
    const raw: unknown = await response.json();
    const data: ChatCompletionResponse = isChatCompletionResponse(raw) ? raw : {};

    if (!response.ok) {
      await logAudit({
        adminUserId: req.adminUserId ?? null,
        action: "test_console",
        entityType: "provider",
        entityId: provider.id,
        metadata: { status: response.status, ok: false },
        req,
      });
      res.json({
        ok: false,
        latencyMs,
        error: data.error?.message ?? `HTTP ${response.status}`,
      });
      return;
    }

    const content: string = data.choices?.[0]?.message?.content ?? "";
    const tokens = {
      input: data.usage?.prompt_tokens ?? null,
      output: data.usage?.completion_tokens ?? null,
      total: data.usage?.total_tokens ?? null,
    };

    await logAudit({
      adminUserId: req.adminUserId ?? null,
      action: "test_console",
      entityType: "provider",
      entityId: provider.id,
      metadata: { latencyMs, tokens, ok: true },
      req,
    });

    res.json({ ok: true, response: content, latencyMs, tokens });
  } catch (err: unknown) {
    const latencyMs = Date.now() - startMs;
    const errMsg = errorMessage(err);
    await logAudit({
      adminUserId: req.adminUserId ?? null,
      action: "test_console",
      entityType: "provider",
      entityId: provider?.id ?? null,
      metadata: { ok: false, latencyMs, error: errMsg },
      req,
    });
    res.json({ ok: false, latencyMs, error: errMsg });
  }
});

export default router;
