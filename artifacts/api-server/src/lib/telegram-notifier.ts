// Allows non-bot modules (HTTP routes) to send messages through the Telegram
// bot once it has been initialised. In dev (no bot running) calls become no-ops.

import type { Bot, InlineKeyboard } from "grammy";

let _bot: Bot | null = null;

export function setBot(bot: Bot | null): void {
  _bot = bot;
}

export function getBot(): Bot | null {
  return _bot;
}

export function isBotRunning(): boolean {
  return _bot !== null;
}

export async function notifyOwner(
  text: string,
  options?: { reply_markup?: InlineKeyboard; parse_mode?: "HTML" | "Markdown" },
): Promise<void> {
  const ownerChatId = process.env.OWNER_TELEGRAM_CHAT_ID || process.env.OWNER_CHAT_ID;
  if (!ownerChatId) {
    console.warn("[telegram-notifier] OWNER_TELEGRAM_CHAT_ID not set — skipping notify");
    return;
  }
  if (!_bot) {
    console.warn("[telegram-notifier] Bot not running (dev mode?) — skipping notify");
    return;
  }
  try {
    await _bot.api.sendMessage(ownerChatId, text, {
      parse_mode: options?.parse_mode ?? "HTML",
      ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
    });
  } catch (err) {
    console.error("[telegram-notifier] notifyOwner failed:", err);
  }
}
