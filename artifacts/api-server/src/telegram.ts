import { Bot, InputFile, InlineKeyboard } from "grammy";
import OpenAI from "openai";
import type Anthropic from "@anthropic-ai/sdk";
import { anthropic as anthropicIntegration } from "@workspace/integrations-anthropic-ai";
import { openai as openaiReplitClient } from "@workspace/integrations-openai-ai-server";
import { ai as geminiClient } from "@workspace/integrations-gemini-ai";
import { eq, asc, and, gt } from "drizzle-orm";
import { db } from "@workspace/db";
import { conversations, messages, settings, telegramBindings, linkCodes, users, chatbotsConfig, DEFAULT_CHATBOT_SLUG } from "@workspace/db";
void users;
import { isAgentConnected } from "./agent-ws";
import {
  completeWithProvider,
  findKeyedProvider,
  openAiClientFor,
  resolveKeyedProviderForModel,
  wireModelId,
} from "./lib/provider-key";
import { initApprovalHandler } from "./agent-approval";
import { runOpenCodeLoop, stopRun, STOPPED_SENTINEL } from "./services/opencode-executor";
import {
  getMemory,
  setMemory,
  clearMemory,
  buildMemoryPrefix,
  fireAndForgetMemoryUpdate,
  getAutoMemoryEnabled,
  setAutoMemoryEnabled,
} from "./services/memory-service";
import { downloadTelegramFile, transcribeAudio, synthesizeSpeech } from "./services/voice-service";
import { sendEmail, accountApprovedEmail, accountRejectedEmail } from "./lib/email";

const CLAUDE_MODELS = new Set(["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"]);
const OPENROUTER_FREE_MODELS = new Set(["openai/gpt-oss-120b:free", "minimax/minimax-m2.5:free"]);
const TG_DEFAULT_MODEL = "claude-sonnet-4-6";
const MAX_TG_MSG = 4000;

// ── Available AI models (shown in /model menu) ─────────────────────────────
// `id` is what gets stored in conversations.model and routed by CLAUDE_MODELS.
// Two pages so the inline keyboard stays compact: "main" (Claude + GPT-4o)
// and "more" (free OpenRouter models).
// Badges mirror the web model picker (chat-area.tsx). Keep these in sync.
type ModelBadge = "best" | "default" | "free" | "new";
type ModelEntry = { id: string; label: string; badge?: ModelBadge };

const MAIN_MODELS: ModelEntry[] = [
  { id: "claude-sonnet-4-6", label: "🧠 Claude Sonnet 4.6", badge: "default" },
  { id: "claude-haiku-4-5",  label: "⚡ Claude Haiku 4.5" },
  { id: "claude-opus-4-6",   label: "🚀 Claude Opus 4.6",   badge: "best" },
  { id: "openai/gpt-4o",     label: "💎 GPT-4o",            badge: "best" },
];

const EXTRA_MODELS: ModelEntry[] = [
  { id: "openai/gpt-oss-120b:free",  label: "🧪 GPT-OSS 120B",   badge: "free" },
  { id: "google/gemini-2.5-flash",   label: "✨ Gemini 2.5 Flash", badge: "new" },
  { id: "minimax/minimax-m2.5:free", label: "💬 MiniMax M2.5",   badge: "free" },
];

function formatModelLabel(m: ModelEntry): string {
  return m.badge ? `${m.label} · ${m.badge}` : m.label;
}

const AVAILABLE_MODELS: ModelEntry[] = [...MAIN_MODELS, ...EXTRA_MODELS];

function buildModelKeyboard(page: "main" | "more", currentModelId: string): InlineKeyboard {
  const kb = new InlineKeyboard();
  const list = page === "main" ? MAIN_MODELS : EXTRA_MODELS;
  for (const m of list) {
    const marker = m.id === currentModelId ? "✓ " : "";
    kb.text(`${marker}${formatModelLabel(m)}`, `model:${m.id}`).row();
  }
  if (page === "main") {
    kb.text("➕ More models", "model_page:more");
  } else {
    kb.text("⬅️ Back", "model_page:main");
  }
  return kb;
}

function buildModelMessage(page: "main" | "more", currentModelId: string): string {
  const heading = page === "main"
    ? "🤖 <b>Choose an AI model</b>"
    : "🤖 <b>More models</b> (free, via OpenRouter)";
  return `${heading}\n\nCurrent: <code>${escapeHtml(currentModelId)}</code>`;
}

// ── Helpers ────────────────────────────────────────────────────────────────
function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// /stop and natural-language stop keywords. Matched case-insensitively against
// the full trimmed message — we don't want "stop the music" to abort a task.
const STOP_KEYWORDS_EN = new Set([
  "/stop", "stop", "thamo", "thamao", "bondho", "bondho koro", "bondhokoro",
]);
const STOP_KEYWORDS_BN = new Set(["থামো", "থামাও", "বন্ধ", "বন্ধ করো"]);
const BANGLA_RE = /[\u0980-\u09FF]/;

function isStopCommand(text: string): { stop: boolean; isBangla: boolean } {
  const t = text.trim().toLowerCase();
  if (STOP_KEYWORDS_EN.has(t)) return { stop: true, isBangla: false };
  if (STOP_KEYWORDS_BN.has(text.trim())) return { stop: true, isBangla: true };
  return { stop: false, isBangla: BANGLA_RE.test(text) };
}

async function handleStopIfRequested(
  text: string,
  chatId: string,
  reply: (msg: string) => Promise<unknown>
): Promise<boolean> {
  const { stop, isBangla } = isStopCommand(text);
  if (!stop) return false;
  const wasRunning = stopRun(chatId);
  if (wasRunning) {
    // Persist a marker in conversation history so a later "continue" sees
    // that the previous turn was halted by the user, not completed.
    try {
      const conv = await getOrCreateConversation(chatId);
      await db.insert(messages).values({
        conversationId: conv.id,
        role: "assistant",
        content: "[stopped by user]",
      });
    } catch (err) {
      console.error("[Telegram] Failed to persist stop marker:", err);
    }
    await reply(isBangla ? "কাজ বন্ধ করা হলো।" : "Task stopped.");
  } else {
    await reply(isBangla ? "চলমান কোনো কাজ নেই।" : "Nothing to stop.");
  }
  return true;
}

function buildHelpMessage(): string {
  return (
    `🤖 <b>Pit AI — Your Remote PC Assistant</b>\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `🇬🇧 <b>English</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `I can control your Windows PC directly from Telegram — open apps, click buttons, type text, run commands, and more.\n\n` +
    `<b>📋 Commands</b>\n` +
    `• /start  — Start the bot\n` +
    `• /help   — Show this help\n` +
    `• /model  — Switch AI model (Claude, GPT-4o)\n` +
    `• /status — Show PC Agent connection status\n` +
    `• /reset  — Clear conversation history\n\n` +
    `<b>💡 Examples</b>\n` +
    `• "Open Chrome and search for cats"\n` +
    `• "Play Cinnamon Girl on Spotify"\n` +
    `• "Type Hello World in Notepad"\n` +
    `• "Show me a screenshot"\n` +
    `• "Shutdown my PC in 5 minutes"\n\n` +
    `<b>🎙 Voice messages</b> are also supported — just speak your command.\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `🇧🇩 <b>বাংলা</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `আমি Telegram থেকে সরাসরি আপনার Windows PC কন্ট্রোল করতে পারি — অ্যাপ খোলা, বাটন ক্লিক, টাইপ করা, কমান্ড চালানো সব কিছু।\n\n` +
    `<b>📋 কমান্ড সমূহ</b>\n` +
    `• /start  — বট চালু করুন\n` +
    `• /help   — সাহায্য দেখুন\n` +
    `• /model  — AI মডেল পরিবর্তন করুন\n` +
    `• /status — PC কানেকশন স্ট্যাটাস দেখুন\n` +
    `• /reset  — কথোপকথন মুছে ফেলুন\n\n` +
    `<b>💡 উদাহরণ</b>\n` +
    `• "Chrome খোলো এবং বিড়ালের ছবি খুঁজে দাও"\n` +
    `• "Spotify-এ Cinnamon Girl চালাও"\n` +
    `• "Notepad-এ Hello World টাইপ করো"\n` +
    `• "স্ক্রিনশট দেখাও"\n\n` +
    `<b>🎙 ভয়েস মেসেজ</b> পাঠালেও কাজ করবে — শুধু কথা বলুন।\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n` +
    `⚠️ Make sure your PC Agent is running. Use /status to check.`
  );
}

function splitMessage(text: string): string[] {
  if (text.length <= MAX_TG_MSG) return [text];
  const chunks: string[] = [];
  let remaining = text;
  while (remaining.length > 0) {
    chunks.push(remaining.slice(0, MAX_TG_MSG));
    remaining = remaining.slice(MAX_TG_MSG);
  }
  return chunks;
}

async function getOrCreateSettings() {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  if (row) return row;
  const [created] = await db
    .insert(settings)
    .values({ id: 1, systemPrompt: "" })
    .returning();
  return created;
}

// Per-model token ceilings used as fallback when no chatbot config override exists.
function getModelMaxTokens(model: string): number {
  if (model.startsWith("openai/") && !model.endsWith(":free")) return 16384;
  return 32768;
}

async function getActiveChatbotMaxTokens(model: string): Promise<number> {
  const [chatbot] = await db
    .select({ maxTokens: chatbotsConfig.maxTokens })
    .from(chatbotsConfig)
    .where(eq(chatbotsConfig.slug, DEFAULT_CHATBOT_SLUG));
  const configured = chatbot?.maxTokens ?? getModelMaxTokens(model);
  // Never exceed what the selected model actually supports.
  return Math.min(configured, getModelMaxTokens(model));
}

// ── Memory edit state ──────────────────────────────────────────────────────
// When a user taps "Edit" on the /memory inline keyboard, we mark their chat
// as "awaiting memory edit" and the very next plain text message they send
// (that isn't a slash command) becomes the new memory content.
const awaitingMemoryEdit = new Map<string, number>();

function buildMemoryView(memory: string, autoEnabled: boolean): string {
  const statusLine = autoEnabled
    ? `🟢 <b>Auto-learn:</b> on — I'll quietly remember useful facts as we chat.`
    : `⚪ <b>Auto-learn:</b> off — I only remember what you set with <code>/memory set</code> or the Edit button.`;
  if (!memory.trim()) {
    return (
      `🧠 <b>Pit AI Memory</b>\n\n` +
      `<i>No memory stored yet.</i>\n\n` +
      `${statusLine}\n\n` +
      `Tap <b>Edit</b> below to set it manually.`
    );
  }
  return (
    `🧠 <b>Pit AI Memory</b>\n\n` +
    `<pre>${escapeHtml(memory)}</pre>\n\n` +
    `${statusLine}\n\n` +
    `Tap <b>Edit</b> to rewrite, <b>Clear</b> to forget everything, or toggle auto-learn below.`
  );
}

function buildMemoryKeyboard(autoEnabled: boolean): InlineKeyboard {
  return new InlineKeyboard()
    .text("✏️ Edit", "memory:edit")
    .text("🗑 Clear", "memory:clear")
    .row()
    .text(
      autoEnabled ? "🔕 Turn auto-learn off" : "🔔 Turn auto-learn on",
      autoEnabled ? "memory:auto_off" : "memory:auto_on",
    );
}

async function getBoundUserId(chatId: string): Promise<number | null> {
  // Only return a userId if the bound user exists AND is active.
  // Pending/rejected/deleted users must be treated as unlinked.
  const [row] = await db
    .select({ userId: users.id, status: users.status })
    .from(telegramBindings)
    .innerJoin(users, eq(users.id, telegramBindings.userId))
    .where(eq(telegramBindings.telegramChatId, chatId));
  if (!row || row.status !== "active") return null;
  return row.userId;
}

async function getOrCreateConversation(chatId: string) {
  const [existing] = await db
    .select()
    .from(conversations)
    .where(eq(conversations.telegramChatId, chatId));
  if (existing) return existing;

  const userId = await getBoundUserId(chatId);
  const [created] = await db
    .insert(conversations)
    .values({
      title: `Telegram ${chatId}`,
      model: TG_DEFAULT_MODEL,
      telegramChatId: chatId,
      userId: userId ?? null,
    })
    .returning();
  return created;
}

const PIT_AI_SITE_URL =
  process.env.PIT_AI_SITE_URL ||
  (process.env.REPLIT_DEV_DOMAIN ? `https://${process.env.REPLIT_DEV_DOMAIN}` : "https://pit-ai.replit.app");

const UNLINKED_HINT_EN =
  "🔒 Please link your Pit AI account first.\n\n" +
  `1. Open <a href="${PIT_AI_SITE_URL}">${PIT_AI_SITE_URL}</a> and sign in\n` +
  "2. Click \"Link Telegram\" — you'll get a 6-digit code\n" +
  "3. Send it here as: <code>/link 123456</code>";

async function consumeLinkCode(code: string): Promise<number | null> {
  const now = new Date();
  // Atomic single-statement claim: only one concurrent caller wins the row.
  const claimed = await db
    .update(linkCodes)
    .set({ used: true })
    .where(
      and(eq(linkCodes.code, code), eq(linkCodes.used, false), gt(linkCodes.expiresAt, now)),
    )
    .returning({ userId: linkCodes.userId });
  return claimed[0]?.userId ?? null;
}

// ── Simple chat (GPT-4o via Replit OpenAI, Gemini via Replit Gemini, free models via OpenRouter) ──
async function simpleChat(
  convId: number,
  model: string,
  systemPrompt: string,
  maxTokens?: number,
  userMemory: string = "",
): Promise<string> {
  const resolvedMaxTokens = maxTokens ?? getModelMaxTokens(model);
  // Prepend per-user memory once so every downstream provider sees it.
  const memoryPrefix = buildMemoryPrefix(userMemory);
  if (memoryPrefix) {
    systemPrompt = systemPrompt ? memoryPrefix + systemPrompt : memoryPrefix.trim();
  }
  const allMessages = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, convId))
    .orderBy(asc(messages.createdAt));

  // ── A key saved on /keys answers its own models; env integrations are the fallback ──
  const keyedProvider = await resolveKeyedProviderForModel(model);
  if (keyedProvider) {
    return completeWithProvider(keyedProvider, {
      model,
      maxTokens: resolvedMaxTokens,
      systemPrompt,
      messages: allMessages.map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
    });
  }

  // ── Claude via Replit Anthropic integration ──
  if (CLAUDE_MODELS.has(model)) {
    const chatMessages = allMessages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));
    const stream = anthropicIntegration.messages.stream({
      model,
      max_tokens: resolvedMaxTokens,
      ...(systemPrompt ? { system: systemPrompt } : {}),
      messages: chatMessages,
    });
    const response = await stream.finalMessage();
    return response.content
      .filter((b) => b.type === "text")
      .map((b) => (b as Anthropic.TextBlock).text)
      .join("\n");
  }

  // ── Gemini via Replit Gemini integration ──
  if (model.startsWith("google/")) {
    const geminiModel = model.replace("google/", "");
    const geminiHistory = allMessages.slice(0, -1).map((m) => ({
      role: (m.role === "assistant" ? "model" : "user") as "user" | "model",
      parts: [{ text: m.content }],
    }));
    const lastMsg = allMessages[allMessages.length - 1];
    const geminiContents = [
      ...geminiHistory,
      { role: "user" as const, parts: [{ text: lastMsg?.content ?? "" }] },
    ];
    const result = await geminiClient.models.generateContent({
      model: geminiModel,
      contents: geminiContents,
      config: {
        maxOutputTokens: resolvedMaxTokens,
        ...(systemPrompt ? { systemInstruction: systemPrompt } : {}),
      },
    });
    return result.text ?? "";
  }

  // ── GPT-4o (and future non-free OpenAI models) via Replit OpenAI integration ──
  if (model.startsWith("openai/") && !OPENROUTER_FREE_MODELS.has(model)) {
    const openaiModel = model.replace("openai/", "");
    const chatMessages = allMessages.map((m) => ({
      role: m.role as "user" | "assistant",
      content: m.content,
    }));
    const openaiMessages = systemPrompt
      ? [{ role: "system" as const, content: systemPrompt }, ...chatMessages]
      : chatMessages;
    const response = await openaiReplitClient.chat.completions.create({
      model: openaiModel,
      max_completion_tokens: resolvedMaxTokens,
      messages: openaiMessages,
    });
    return response.choices[0]?.message?.content ?? "";
  }

  // ── Free models via OpenRouter (gpt-oss-120b:free, minimax:free) ──
  const openrouterEnvKey = process.env.OPENROUTER_API_KEY;
  if (!openrouterEnvKey) {
    throw new Error(`No key can serve "${model}" — add one on the keys screen.`);
  }
  const openrouter = new OpenAI({
    apiKey: openrouterEnvKey,
    baseURL: "https://openrouter.ai/api/v1",
  });
  const chatMessages = allMessages.map((m) => ({
    role: m.role as "user" | "assistant",
    content: m.content,
  }));
  const openRouterMessages = systemPrompt
    ? [{ role: "system" as const, content: systemPrompt }, ...chatMessages]
    : chatMessages;
  const response = await openrouter.chat.completions.create({
    model,
    max_tokens: resolvedMaxTokens,
    messages: openRouterMessages,
  });
  return response.choices[0]?.message?.content ?? "";
}

// ── Runtime status (exported for the bot dashboard) ────────────────────────
type BotRuntimeStatus = {
  running: boolean;
  username: string | null;
  mode: "long-poll" | "disabled";
  startedAt: string | null;
};
let botRuntimeStatus: BotRuntimeStatus = {
  running: false,
  username: null,
  mode: "disabled",
  startedAt: null,
};
export function getBotRuntimeStatus(): BotRuntimeStatus {
  return { ...botRuntimeStatus };
}

// ── Bot startup ────────────────────────────────────────────────────────────
export function startTelegramBot() {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    console.log("[Telegram] TELEGRAM_BOT_TOKEN not set — bot disabled.");
    return;
  }

  const bot = new Bot(token);

  initApprovalHandler(bot);

  // Register the command list shown in Telegram's "/" menu
  bot.api
    .setMyCommands([
      { command: "start",  description: "Start the bot" },
      { command: "help",   description: "Show help (Bangla + English)" },
      { command: "model",  description: "Switch AI model" },
      { command: "status", description: "Show PC Agent status" },
      { command: "reset",  description: "Clear conversation history" },
      { command: "stop",   description: "Stop the current task" },
      { command: "link",   description: "Link this chat to a Pit AI account" },
      { command: "memory", description: "View / edit what I remember about you" },
    ])
    .catch((err) => console.error("[Telegram] setMyCommands failed:", err));

  // ── /model callback handler ─────────────────────────────────────────────
  // Inline keyboard buttons send `callback_data: "model:<id>"`.
  // initApprovalHandler ignores anything not prefixed approve:/deny: so this
  // does not collide with the approval system.
  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data ?? "";

    // ── User approval / rejection (owner-only) ──────────────────────────────
    if (data.startsWith("uapprove:") || data.startsWith("ureject:")) {
      await ctx.answerCallbackQuery().catch(() => {});
      const ownerChatId = process.env.OWNER_TELEGRAM_CHAT_ID || process.env.OWNER_CHAT_ID;
      const fromId = String(ctx.from?.id ?? "");
      if (!ownerChatId || fromId !== ownerChatId) {
        await ctx.reply("⛔ Only the owner can approve or reject signups.");
        return;
      }
      const isApprove = data.startsWith("uapprove:");
      const userId = Number(data.split(":")[1]);
      if (!Number.isFinite(userId)) return;

      const [target] = await db.select().from(users).where(eq(users.id, userId));
      if (!target) {
        await ctx.editMessageText("⚠️ User not found.").catch(() => {});
        return;
      }

      if (isApprove) {
        await db
          .update(users)
          .set({ status: "active", approvedAt: new Date(), rejectedAt: null })
          .where(eq(users.id, userId));
        await ctx
          .editMessageText(`✅ Approved <code>${escapeHtml(target.email)}</code> (user #${userId})`, {
            parse_mode: "HTML",
          })
          .catch(() => {});
        // Notify the user their account is now active. Fire-and-forget —
        // a transient email failure must not break the approval flow.
        void sendEmail({ to: target.email, ...accountApprovedEmail() });
      } else {
        // Capture the email before deletion so we can still notify them.
        const rejectedEmail = target.email;
        // Reject = delete the signup entirely (cascades to sessions,
        // link_codes, telegram_bindings, and nulls out conversations).
        await db.delete(users).where(eq(users.id, userId));
        await ctx
          .editMessageText(`❌ Rejected & deleted <code>${escapeHtml(rejectedEmail)}</code> (user #${userId})`, {
            parse_mode: "HTML",
          })
          .catch(() => {});
        void sendEmail({ to: rejectedEmail, ...accountRejectedEmail() });
      }
      return;
    }

    // ── Memory: Edit / Clear / auto-learn toggle inline buttons ────────────
    if (
      data === "memory:edit" ||
      data === "memory:clear" ||
      data === "memory:auto_on" ||
      data === "memory:auto_off"
    ) {
      await ctx.answerCallbackQuery().catch(() => {});
      const cbChatId = String(ctx.callbackQuery.message?.chat.id ?? ctx.chat?.id ?? "");
      if (!cbChatId) return;
      const cbUserId = await getBoundUserId(cbChatId);
      if (!cbUserId) {
        await ctx.reply(UNLINKED_HINT_EN, { parse_mode: "HTML" });
        return;
      }
      if (data === "memory:clear") {
        await clearMemory(cbUserId);
        awaitingMemoryEdit.delete(cbChatId);
        try {
          await ctx.editMessageText("🧠 <b>Memory cleared.</b>", { parse_mode: "HTML" });
        } catch {
          await ctx.reply("🧠 Memory cleared.");
        }
      } else if (data === "memory:auto_on" || data === "memory:auto_off") {
        const enabled = data === "memory:auto_on";
        await setAutoMemoryEnabled(cbUserId, enabled);
        const memory = await getMemory(cbUserId);
        try {
          await ctx.editMessageText(buildMemoryView(memory, enabled), {
            parse_mode: "HTML",
            reply_markup: buildMemoryKeyboard(enabled),
          });
        } catch {
          await ctx.reply(
            enabled
              ? "🔔 Auto-learn turned <b>on</b>."
              : "🔕 Auto-learn turned <b>off</b>. I won't silently learn from our chats anymore.",
            { parse_mode: "HTML" },
          );
        }
      } else {
        awaitingMemoryEdit.set(cbChatId, cbUserId);
        await ctx.reply(
          "✏️ Send your new memory as a single message. It replaces everything I currently know about you. Send any /command to cancel."
        );
      }
      return;
    }

    // ── Page switch (More models / Back) ────────────────────────────────────
    if (data.startsWith("model_page:")) {
      await ctx.answerCallbackQuery().catch(() => {});
      const page = data.slice("model_page:".length) === "more" ? "more" : "main";
      const chatId = String(ctx.callbackQuery.message?.chat.id ?? ctx.chat?.id ?? "");
      if (!chatId) return;
      const conv = await getOrCreateConversation(chatId);
      try {
        await ctx.editMessageText(buildModelMessage(page, conv.model), {
          parse_mode: "HTML",
          reply_markup: buildModelKeyboard(page, conv.model),
        });
      } catch {
        // ignore "message is not modified" and similar
      }
      return;
    }

    if (!data.startsWith("model:")) return;

    // Always answer the callback FIRST so the loading spinner clears
    // immediately, even if the DB write below is slow.
    await ctx.answerCallbackQuery().catch(() => {});

    const modelId = data.slice("model:".length);
    const model = AVAILABLE_MODELS.find((m) => m.id === modelId);
    if (!model) {
      await ctx.reply("⚠️ Unknown model.");
      return;
    }

    const chatId = String(ctx.callbackQuery.message?.chat.id ?? ctx.chat?.id ?? "");
    if (!chatId) return;

    const conv = await getOrCreateConversation(chatId);
    await db
      .update(conversations)
      .set({ model: model.id })
      .where(eq(conversations.id, conv.id));

    try {
      await ctx.editMessageText(
        `✅ Model switched to <b>${escapeHtml(formatModelLabel(model))}</b> successfully!`,
        { parse_mode: "HTML" }
      );
    } catch {
      await ctx.reply(`✅ Model switched to ${formatModelLabel(model)} successfully!`);
    }
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text.trim();
    const chatId = String(ctx.chat.id);

    // /stop (and Bangla equivalents) — must run BEFORE the AI loop so it can
    // abort an in-flight run instead of being queued behind it.
    if (await handleStopIfRequested(text, chatId, (msg) => ctx.reply(msg))) {
      return;
    }

    // Handle /help
    if (text === "/help" || text.startsWith("/help ") || text === "/start" || text.startsWith("/start ")) {
      await ctx.reply(buildHelpMessage(), { parse_mode: "HTML" });
      return;
    }

    // Handle /link <code>
    if (text === "/link" || text.startsWith("/link ") || text.startsWith("/link@")) {
      const parts = text.split(/\s+/);
      const code = (parts[1] ?? "").trim();
      if (!/^\d{6}$/.test(code)) {
        await ctx.reply(
          "Usage: <code>/link 123456</code>\n\nGet your 6-digit code from the Pit AI web app.",
          { parse_mode: "HTML" }
        );
        return;
      }

      // Already linked?
      const existingUserId = await getBoundUserId(chatId);
      if (existingUserId) {
        await ctx.reply("✅ This Telegram chat is already linked to a Pit AI account.");
        return;
      }

      const userId = await consumeLinkCode(code);
      if (!userId) {
        await ctx.reply("⚠️ Invalid or expired code. Generate a new one from the web app.");
        return;
      }

      // Bind it.
      try {
        await db.insert(telegramBindings).values({
          userId,
          telegramChatId: chatId,
          telegramUsername: ctx.from?.username ?? null,
        });
      } catch (err: any) {
        // Could fail if userId already bound to a different chat.
        await ctx.reply("⚠️ This account is already linked to a different Telegram chat.");
        return;
      }

      // Backfill any existing telegram-originated conversations for this chat.
      await db
        .update(conversations)
        .set({ userId })
        .where(eq(conversations.telegramChatId, chatId));

      await ctx.reply("🎉 Account linked! You can now chat with Pit AI here.");
      return;
    }

    // Gate: every other message requires an active binding.
    const boundUserId = await getBoundUserId(chatId);
    if (!boundUserId) {
      await ctx.reply(UNLINKED_HINT_EN, { parse_mode: "HTML" });
      return;
    }

    // ── Memory edit state: if the user just tapped "Edit" on /memory, the
    // next non-command text message becomes the new memory contents.
    if (awaitingMemoryEdit.has(chatId) && !text.startsWith("/")) {
      const editingUserId = awaitingMemoryEdit.get(chatId)!;
      awaitingMemoryEdit.delete(chatId);
      const saved = await setMemory(editingUserId, text);
      await ctx.reply(
        `✅ <b>Memory updated.</b>\n\n<pre>${escapeHtml(saved || "(empty)")}</pre>`,
        { parse_mode: "HTML" }
      );
      return;
    }
    // Cancel any pending edit if they sent a slash command instead.
    if (awaitingMemoryEdit.has(chatId) && text.startsWith("/")) {
      awaitingMemoryEdit.delete(chatId);
    }

    // Handle /memory — view, set, or clear what the bot remembers.
    //   /memory                    → show current memory + Edit/Clear buttons
    //   /memory set <text>         → replace memory inline
    //   /memory clear              → wipe memory
    //   /memory on  | /memory off  → toggle silent background learning
    if (text === "/memory" || text.startsWith("/memory ") || text.startsWith("/memory@")) {
      const afterCmd = text.replace(/^\/memory(@\S+)?\s*/i, "").trim();
      const lower = afterCmd.toLowerCase();

      if (lower === "clear") {
        await clearMemory(boundUserId);
        await ctx.reply("🧠 <b>Memory cleared.</b>", { parse_mode: "HTML" });
        return;
      }

      if (lower === "off" || lower === "on") {
        const enabled = lower === "on";
        await setAutoMemoryEnabled(boundUserId, enabled);
        await ctx.reply(
          enabled
            ? "🔔 Auto-learn turned <b>on</b>. I'll quietly remember useful facts as we chat."
            : "🔕 Auto-learn turned <b>off</b>. I won't silently learn from our chats anymore — use <code>/memory set</code> to add facts manually.",
          { parse_mode: "HTML" }
        );
        return;
      }

      if (/^set(\s|$)/i.test(afterCmd)) {
        const newMem = afterCmd.replace(/^set\s*/i, "").trim();
        if (!newMem) {
          await ctx.reply(
            "Usage: <code>/memory set &lt;what you want me to remember&gt;</code>",
            { parse_mode: "HTML" }
          );
          return;
        }
        const saved = await setMemory(boundUserId, newMem);
        await ctx.reply(
          `✅ <b>Memory updated.</b>\n\n<pre>${escapeHtml(saved)}</pre>`,
          { parse_mode: "HTML" }
        );
        return;
      }

      const [memory, autoEnabled] = await Promise.all([
        getMemory(boundUserId),
        getAutoMemoryEnabled(boundUserId),
      ]);
      await ctx.reply(buildMemoryView(memory, autoEnabled), {
        parse_mode: "HTML",
        reply_markup: buildMemoryKeyboard(autoEnabled),
      });
      return;
    }

    // Handle /model — show inline keyboard of available models
    if (text === "/model" || text.startsWith("/model ")) {
      const conv = await getOrCreateConversation(chatId);
      await ctx.reply(buildModelMessage("main", conv.model), {
        parse_mode: "HTML",
        reply_markup: buildModelKeyboard("main", conv.model),
      });
      return;
    }

    // Handle /status
    if (text === "/status" || text.startsWith("/status ")) {
      const conv = await getOrCreateConversation(chatId);
      const connected = isAgentConnected();
      await ctx.reply(
        `📊 <b>Pit Agent Status</b>\n\n` +
          `🤖 Model: <code>${conv.model}</code>\n` +
          `💻 PC Agent: ${connected ? "🟢 Connected" : "🔴 Not connected"}\n` +
          `🛠 Tools: ${connected ? "Available" : "Unavailable — start the PC Agent on your Windows PC"}`,
        { parse_mode: "HTML" }
      );
      return;
    }

    // Handle /reset
    if (text === "/reset" || text.startsWith("/reset ")) {
      const conv = await getOrCreateConversation(chatId);
      await db.delete(messages).where(eq(messages.conversationId, conv.id));
      await ctx.reply("✅ Conversation history cleared. Starting fresh!");
      return;
    }

    // Skip other slash commands
    if (text.startsWith("/")) return;

    // ── Regular message ────────────────────────────────────────────────────
    await ctx.replyWithChatAction("typing");

    try {
      const conv = await getOrCreateConversation(chatId);
      const [appSettings, chatbotMaxTokens] = await Promise.all([
        getOrCreateSettings(),
        getActiveChatbotMaxTokens(conv.model),
      ]);
      const systemPrompt = appSettings.systemPrompt.trim();
      const userMemory = await getMemory(boundUserId);

      // Save user message to DB
      await db.insert(messages).values({
        conversationId: conv.id,
        role: "user",
        content: text,
      });

      let reply: string;

      if (CLAUDE_MODELS.has(conv.model)) {
        // Re-send "typing" every 4 s so the indicator stays alive throughout
        // long multi-tool agent loops (Telegram drops it after ~5 s otherwise).
        const typingInterval = setInterval(() => {
          ctx.replyWithChatAction("typing").catch(() => {});
        }, 4000);
        try {
          reply = await runOpenCodeLoop({
            convId: conv.id,
            model: conv.model,
            systemPrompt,
            bot,
            chatId,
            userText: text,
            maxTokens: chatbotMaxTokens,
            userMemory,
          });
        } finally {
          clearInterval(typingInterval);
        }
      } else {
        reply = await simpleChat(conv.id, conv.model, systemPrompt, chatbotMaxTokens, userMemory);
      }

      // /stop already replied + persisted the stop marker — bail silently.
      if (reply === STOPPED_SENTINEL) return;

      if (!reply) {
        await ctx.reply("Sorry, I couldn't generate a response. Please try again.");
        return;
      }

      // Save assistant message to DB
      await db.insert(messages).values({
        conversationId: conv.id,
        role: "assistant",
        content: reply,
      });
      fireAndForgetMemoryUpdate(boundUserId, text, reply, conv.model);

      for (const chunk of splitMessage(reply)) {
        await ctx.reply(chunk);
      }
    } catch (err: any) {
      const conv = await getOrCreateConversation(chatId).catch(() => null);
      const modelTag = conv?.model ? ` (model: ${conv.model})` : "";
      const detail =
        err?.response?.data?.error?.message ||
        err?.error?.message ||
        err?.message ||
        String(err);
      console.error(`[Telegram] Error handling message${modelTag}:`, err);
      await ctx.reply(
        `⚠️ Error${modelTag}: ${detail}\n\nTip: switch model with /model or /reset to clear history.`
      );
    }
  });

  bot.on("message:voice", async (ctx) => {
    const chatId = String(ctx.chat.id);

    // Voice messages also require linking.
    const boundUserId = await getBoundUserId(chatId);
    if (!boundUserId) {
      await ctx.reply(UNLINKED_HINT_EN, { parse_mode: "HTML" });
      return;
    }

    try {
      await ctx.replyWithChatAction("record_voice");
    } catch (_) {}

    try {
      const fileInfo = await bot.api.getFile(ctx.message.voice.file_id);
      const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;

      const audioBuffer = await downloadTelegramFile(fileUrl);

      let transcription: string;
      try {
        transcription = await transcribeAudio(audioBuffer, async () => {
          await ctx.reply("🎙 Transcribing your voice message, please wait...");
        });
      } catch (err) {
        console.error("[Telegram] Transcription failed:", err);
        await ctx.reply("Sorry, I couldn't transcribe your voice message. Please try again.");
        return;
      }

      if (!transcription) {
        await ctx.reply("Sorry, I couldn't understand the audio. Please try again.");
        return;
      }

      await ctx.reply(`🎙 Heard: ${transcription}`);

      // Honour a spoken "stop" too.
      if (await handleStopIfRequested(transcription, chatId, (msg) => ctx.reply(msg))) {
        return;
      }

      const conv = await getOrCreateConversation(chatId);
      const [appSettings, chatbotMaxTokens] = await Promise.all([
        getOrCreateSettings(),
        getActiveChatbotMaxTokens(conv.model),
      ]);
      const systemPrompt = appSettings.systemPrompt.trim();
      const userMemory = await getMemory(boundUserId);

      await db.insert(messages).values({
        conversationId: conv.id,
        role: "user",
        content: transcription,
      });

      await ctx.replyWithChatAction("typing");

      let reply: string;
      if (CLAUDE_MODELS.has(conv.model)) {
        // Re-send "typing" every 4 s so the indicator stays alive throughout
        // long multi-tool agent loops (Telegram drops it after ~5 s otherwise).
        const typingInterval = setInterval(() => {
          ctx.replyWithChatAction("typing").catch(() => {});
        }, 4000);
        try {
          reply = await runOpenCodeLoop({
            convId: conv.id,
            model: conv.model,
            systemPrompt,
            bot,
            chatId,
            userText: transcription,
            maxTokens: chatbotMaxTokens,
            userMemory,
          });
        } finally {
          clearInterval(typingInterval);
        }
      } else {
        reply = await simpleChat(conv.id, conv.model, systemPrompt, chatbotMaxTokens, userMemory);
      }

      // /stop already replied + persisted the stop marker — bail silently.
      if (reply === STOPPED_SENTINEL) return;

      if (!reply) {
        await ctx.reply("Sorry, I couldn't generate a response. Please try again.");
        return;
      }

      await db.insert(messages).values({
        conversationId: conv.id,
        role: "assistant",
        content: reply,
      });
      fireAndForgetMemoryUpdate(boundUserId, transcription, reply, conv.model);

      for (const chunk of splitMessage(reply)) {
        await ctx.reply(chunk);
      }

      try {
        const mp3Buffer = await synthesizeSpeech(reply);
        if (mp3Buffer) {
          await bot.api.sendVoice(chatId, new InputFile(mp3Buffer, "reply.mp3"));
        }
      } catch (ttsErr) {
        console.error("[Telegram] TTS/sendVoice failed (non-fatal):", ttsErr);
      }
    } catch (err) {
      console.error("[Telegram] Error handling voice message:", err);
      await ctx.reply("An error occurred while processing your voice message. Please try again.");
    }
  });

  // ── Photo messages (vision) ─────────────────────────────────────────────
  bot.on("message:photo", async (ctx) => {
    const chatId = String(ctx.chat.id);

    const boundUserId = await getBoundUserId(chatId);
    if (!boundUserId) {
      await ctx.reply(UNLINKED_HINT_EN, { parse_mode: "HTML" });
      return;
    }

    try {
      await ctx.replyWithChatAction("typing");
    } catch (_) {}

    try {
      // Pick the highest-resolution photo variant
      const photos = ctx.message.photo;
      const photo = photos[photos.length - 1];
      const caption = ctx.message.caption?.trim() ?? "";

      const fileInfo = await bot.api.getFile(photo.file_id);
      const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;

      const photoBuffer = await downloadTelegramFile(fileUrl);
      const photoBase64 = photoBuffer.toString("base64");
      const imageMime = "image/jpeg"; // Telegram always sends JPEG

      const conv = await getOrCreateConversation(chatId);
      const [appSettings, chatbotMaxTokens] = await Promise.all([
        getOrCreateSettings(),
        getActiveChatbotMaxTokens(conv.model),
      ]);
      const systemPrompt = appSettings.systemPrompt.trim();
      const userMemory = await getMemory(boundUserId);
      const memorySystemPrompt = userMemory.trim()
        ? buildMemoryPrefix(userMemory) + systemPrompt
        : systemPrompt;

      // Load prior conversation history before inserting the new message
      const priorMessages = await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(asc(messages.createdAt));

      // Store user message with image data
      await db.insert(messages).values({
        conversationId: conv.id,
        role: "user",
        content: caption || "[photo]",
        imageData: photoBase64,
        imageMimeType: imageMime,
      });

      let reply: string;

      if (CLAUDE_MODELS.has(conv.model)) {
        // ── Claude: route through the agent loop so PC tools are available ──
        // The user message (with imageData) is already persisted above, so
        // runOpenCodeLoop will load it as part of the full conversation history.
        // Re-send "typing" every 4 s so the indicator stays alive throughout
        // long multi-tool agent loops (Telegram drops it after ~5 s otherwise).
        const typingInterval = setInterval(() => {
          ctx.replyWithChatAction("typing").catch(() => {});
        }, 4000);
        try {
          reply = await runOpenCodeLoop({
            convId: conv.id,
            model: conv.model,
            systemPrompt,
            bot,
            chatId,
            userText: caption || "What do you see? Take any relevant actions.",
            maxTokens: chatbotMaxTokens,
            userMemory,
          });
        } finally {
          clearInterval(typingInterval);
        }
      } else {
        // ── Non-Claude models: OpenRouter vision (data URI), preferring the /keys row ──
        const visionProvider = await resolveKeyedProviderForModel(conv.model);
        const visionEnvKey = process.env.OPENROUTER_API_KEY;
        if (!visionProvider && !visionEnvKey) {
          throw new Error("No OpenRouter key configured — add one on the keys screen.");
        }
        const openrouterClient = visionProvider
          ? openAiClientFor(visionProvider)
          : new OpenAI({ apiKey: visionEnvKey, baseURL: "https://openrouter.ai/api/v1" });
        const visionModel = visionProvider
          ? wireModelId(visionProvider.providerName, conv.model)
          : conv.model;
        const historyMessages = priorMessages.map((m) => ({
          role: m.role as "user" | "assistant",
          content: m.content,
        }));
        const imageContent: OpenAI.ChatCompletionContentPart[] = [
          {
            type: "image_url",
            image_url: { url: `data:image/jpeg;base64,${photoBase64}` },
          },
        ];
        imageContent.push({ type: "text", text: caption || "What do you see? Take any relevant actions." });

        const response = await openrouterClient.chat.completions.create({
          model: visionModel,
          max_tokens: chatbotMaxTokens,
          messages: [
            ...(memorySystemPrompt ? [{ role: "system" as const, content: memorySystemPrompt }] : []),
            ...historyMessages,
            { role: "user" as const, content: imageContent },
          ],
        });
        reply = response.choices[0]?.message?.content ?? "";
      }

      // /stop already replied + persisted the stop marker — bail silently.
      if (reply === STOPPED_SENTINEL) return;

      if (!reply) {
        await ctx.reply("Sorry, I couldn't analyze the photo. Please try again.");
        return;
      }

      await db.insert(messages).values({
        conversationId: conv.id,
        role: "assistant",
        content: reply,
      });
      fireAndForgetMemoryUpdate(boundUserId, caption || "[photo]", reply, conv.model);

      for (const chunk of splitMessage(reply)) {
        await ctx.reply(chunk);
      }
    } catch (err) {
      console.error("[Telegram] Error handling photo:", err);
      await ctx.reply("An error occurred while analyzing the photo. Please try again.");
    }
  });

  // ── Document / file messages ────────────────────────────────────────────
  bot.on("message:document", async (ctx) => {
    const chatId = String(ctx.chat.id);

    const boundUserId = await getBoundUserId(chatId);
    if (!boundUserId) {
      await ctx.reply(UNLINKED_HINT_EN, { parse_mode: "HTML" });
      return;
    }

    try {
      await ctx.replyWithChatAction("typing");
    } catch (_) {}

    try {
      const doc = ctx.message.document;
      const caption = ctx.message.caption?.trim() ?? "";
      const fileName = doc.file_name ?? "file";
      const mimeType = doc.mime_type ?? "application/octet-stream";

      const fileInfo = await bot.api.getFile(doc.file_id);
      const fileUrl = `https://api.telegram.org/file/bot${token}/${fileInfo.file_path}`;
      const fileBuffer = await downloadTelegramFile(fileUrl);

      const conv = await getOrCreateConversation(chatId);
      const [appSettings, chatbotMaxTokens] = await Promise.all([
        getOrCreateSettings(),
        getActiveChatbotMaxTokens(conv.model),
      ]);
      const systemPrompt = appSettings.systemPrompt.trim();
      const userMemory = await getMemory(boundUserId);
      const memorySystemPrompt = userMemory.trim()
        ? buildMemoryPrefix(userMemory) + systemPrompt
        : systemPrompt;

      // Determine if the file is human-readable text
      const isTextMime =
        mimeType.startsWith("text/") ||
        [
          "application/json",
          "application/xml",
          "application/javascript",
          "application/x-javascript",
          "application/typescript",
          "application/x-yaml",
          "application/yaml",
          "application/toml",
          "application/csv",
          "application/x-sh",
          "application/x-python",
        ].includes(mimeType);

      const isPdf = mimeType === "application/pdf";

      // Build a user-facing description for the DB / history
      const userMessageContent = caption || `Please analyse this file: ${fileName}`;

      // Load prior conversation history before inserting the new message
      const priorMessages = await db
        .select()
        .from(messages)
        .where(eq(messages.conversationId, conv.id))
        .orderBy(asc(messages.createdAt));

      const [insertedUserMsg] = await db.insert(messages).values({
        conversationId: conv.id,
        role: "user",
        content: userMessageContent,
      }).returning();

      let reply: string;

      if (CLAUDE_MODELS.has(conv.model)) {
        // ── Claude: route through the agent loop ──
        // For PDFs we pass base64 so Claude can read the full content.
        // For text files we embed the content as a code block in the prompt.
        // For other binaries we just forward the caption/fallback.
        let enhancedUserText = caption || `Please analyse this file: ${fileName}`;

        if (isPdf) {
          const pdfBase64 = fileBuffer.toString("base64");
          // Anthropic supports document blocks — build prompt with inline data.
          const priorChatMessages = priorMessages.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          }));
          const pdfStream = anthropicIntegration.messages.stream({
            model: conv.model,
            max_tokens: chatbotMaxTokens,
            ...(memorySystemPrompt ? { system: memorySystemPrompt } : {}),
            messages: [
              ...priorChatMessages,
              {
                role: "user" as const,
                content: [
                  {
                    type: "document" as const,
                    source: {
                      type: "base64" as const,
                      media_type: "application/pdf" as const,
                      data: pdfBase64,
                    },
                  },
                  {
                    type: "text" as const,
                    text: caption || "Please summarise and analyse this document.",
                  },
                ],
              },
            ],
          });
          const pdfResponse = await pdfStream.finalMessage();
          reply = pdfResponse.content
            .filter((b) => b.type === "text")
            .map((b) => (b as Anthropic.TextBlock).text)
            .join("\n");
        } else if (isTextMime) {
          const textContent = fileBuffer.toString("utf8");
          enhancedUserText =
            `${caption ? caption + "\n\n" : `Please analyse this file: ${fileName}\n\n`}` +
            `File: ${fileName}\n\`\`\`\n${textContent.slice(0, 30000)}\n\`\`\``;
          // Update the persisted user message with the full text content
          if (insertedUserMsg) {
            await db
              .update(messages)
              .set({ content: enhancedUserText })
              .where(eq(messages.id, insertedUserMsg.id));
          }
          const typingInterval = setInterval(() => {
            ctx.replyWithChatAction("typing").catch(() => {});
          }, 4000);
          try {
            reply = await runOpenCodeLoop({
              convId: conv.id,
              model: conv.model,
              systemPrompt,
              bot,
              chatId,
              userText: enhancedUserText,
              maxTokens: chatbotMaxTokens,
              userMemory,
            });
          } finally {
            clearInterval(typingInterval);
          }
        } else {
          const typingInterval = setInterval(() => {
            ctx.replyWithChatAction("typing").catch(() => {});
          }, 4000);
          try {
            reply = await runOpenCodeLoop({
              convId: conv.id,
              model: conv.model,
              systemPrompt,
              bot,
              chatId,
              userText: enhancedUserText,
              maxTokens: chatbotMaxTokens,
              userMemory,
            });
          } finally {
            clearInterval(typingInterval);
          }
        }
      } else {
        // ── Non-Claude models ──
        // Embed text content directly in the prompt so the model can read it.
        // For PDFs and other binaries we acknowledge the file with the caption.
        let promptText: string;

        if (isTextMime) {
          const textContent = fileBuffer.toString("utf8");
          promptText =
            `${caption ? caption + "\n\n" : `Please analyse this file: ${fileName}\n\n`}` +
            `File: ${fileName}\n\`\`\`\n${textContent.slice(0, 30000)}\n\`\`\``;
        } else if (isPdf) {
          try {
            const { default: pdfParse } = await import("pdf-parse");
            const pdfData = await pdfParse(fileBuffer);
            const extractedText = pdfData.text.trim();
            if (extractedText.length > 0) {
              promptText =
                `${caption ? caption + "\n\n" : `Please analyse this document: ${fileName}\n\n`}` +
                `Document: ${fileName}\n\`\`\`\n${extractedText.slice(0, 30000)}\n\`\`\``;
            } else {
              console.warn(`[Telegram] PDF "${fileName}" yielded no extractable text (likely scanned/image-only)`);
              const noTextNote = `A PDF document named "${fileName}" was shared, but it appears to contain no extractable text (it may be a scanned image). Please describe what you'd like to do with it.`;
              promptText = caption ? `${caption}\n\n[Note: ${noTextNote}]` : noTextNote;
            }
          } catch (pdfErr) {
            console.warn(`[Telegram] PDF text extraction failed for "${fileName}":`, pdfErr);
            const failNote = `A PDF document named "${fileName}" was shared, but text extraction failed. Please paste the relevant content as a message if you need analysis.`;
            promptText = caption ? `${caption}\n\n[Note: ${failNote}]` : failNote;
          }
        } else {
          promptText =
            caption ||
            `A file named "${fileName}" (${mimeType}) was shared. Please describe what you'd like to do with it.`;
        }

        // Update persisted content so history reflects what was actually sent
        if (insertedUserMsg) {
          await db
            .update(messages)
            .set({ content: promptText })
            .where(eq(messages.id, insertedUserMsg.id));
        }

        // Build message list using prior history + new enriched prompt
        const allForModel = [
          ...priorMessages.map((m) => ({
            role: m.role as "user" | "assistant",
            content: m.content,
          })),
          { role: "user" as const, content: promptText },
        ];

        const fileKeyedProvider = await resolveKeyedProviderForModel(conv.model);

        // Route to the appropriate non-Claude provider
        if (fileKeyedProvider) {
          reply = await completeWithProvider(fileKeyedProvider, {
            model: conv.model,
            maxTokens: chatbotMaxTokens,
            systemPrompt: memorySystemPrompt,
            messages: allForModel,
          });
        } else if (conv.model.startsWith("google/")) {
          const geminiModel = conv.model.replace("google/", "");
          const geminiHistory = allForModel.slice(0, -1).map((m) => ({
            role: (m.role === "assistant" ? "model" : "user") as "user" | "model",
            parts: [{ text: m.content }],
          }));
          const lastMsg = allForModel[allForModel.length - 1];
          const result = await geminiClient.models.generateContent({
            model: geminiModel,
            contents: [
              ...geminiHistory,
              { role: "user" as const, parts: [{ text: lastMsg?.content ?? "" }] },
            ],
            config: {
              maxOutputTokens: chatbotMaxTokens,
              ...(memorySystemPrompt ? { systemInstruction: memorySystemPrompt } : {}),
            },
          });
          reply = result.text ?? "";
        } else if (conv.model.startsWith("openai/") && !OPENROUTER_FREE_MODELS.has(conv.model)) {
          const openaiModel = conv.model.replace("openai/", "");
          const openaiMessages = memorySystemPrompt
            ? [{ role: "system" as const, content: memorySystemPrompt }, ...allForModel]
            : allForModel;
          const response = await openaiReplitClient.chat.completions.create({
            model: openaiModel,
            max_completion_tokens: chatbotMaxTokens,
            messages: openaiMessages,
          });
          reply = response.choices[0]?.message?.content ?? "";
        } else {
          const openRouterMessages = memorySystemPrompt
            ? [{ role: "system" as const, content: memorySystemPrompt }, ...allForModel]
            : allForModel;
          const openrouterRow = await findKeyedProvider("openrouter");
          const openrouterEnvKey = process.env.OPENROUTER_API_KEY;
          if (!openrouterRow && !openrouterEnvKey) {
            throw new Error(`No key can serve "${conv.model}" — add one on the keys screen.`);
          }
          const openrouterClient = openrouterRow
            ? openAiClientFor(openrouterRow)
            : new OpenAI({ apiKey: openrouterEnvKey, baseURL: "https://openrouter.ai/api/v1" });
          const response = await openrouterClient.chat.completions.create({
            model: openrouterRow ? wireModelId("openrouter", conv.model) : conv.model,
            max_tokens: chatbotMaxTokens,
            messages: openRouterMessages,
          });
          reply = response.choices[0]?.message?.content ?? "";
        }
      }

      if (reply === STOPPED_SENTINEL) return;

      if (!reply) {
        await ctx.reply("Sorry, I couldn't process the file. Please try again.");
        return;
      }

      await db.insert(messages).values({
        conversationId: conv.id,
        role: "assistant",
        content: reply,
      });
      fireAndForgetMemoryUpdate(boundUserId, userMessageContent, reply, conv.model);

      for (const chunk of splitMessage(reply)) {
        await ctx.reply(chunk);
      }
    } catch (err) {
      console.error("[Telegram] Error handling document:", err);
      await ctx.reply("An error occurred while processing the file. Please try again.");
    }
  });

  bot.catch((err) => {
    console.error("[Telegram] Bot error:", err);
  });

  async function startWithRetry(delayMs = 5000) {
    try {
      await bot.start({
        onStart: (info) => {
          console.log(`[Telegram] Bot @${info.username} is running (long polling)`);
          botRuntimeStatus = {
            running: true,
            username: info.username ?? null,
            mode: "long-poll",
            startedAt: new Date().toISOString(),
          };
        },
        drop_pending_updates: true,
      });
    } catch (err: any) {
      // Bot is no longer polling — clear runtime status so the dashboard
      // reflects reality instead of a stale "running" flag.
      botRuntimeStatus = {
        running: false,
        username: botRuntimeStatus.username,
        mode: "disabled",
        startedAt: null,
      };
      if (err?.error_code === 409) {
        console.warn(`[Telegram] 409 Conflict — another instance is running. Retrying in ${delayMs / 1000}s...`);
        setTimeout(() => startWithRetry(Math.min(delayMs * 2, 60000)), delayMs);
      } else {
        console.error("[Telegram] Bot failed to start:", err);
      }
    }
  }

  startWithRetry();

  return bot;
}
