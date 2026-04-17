import type { Bot } from "grammy";

const APPROVAL_TIMEOUT_MS = 2 * 60 * 1000; // 2 minutes

interface PendingApproval {
  requesterChatId: string;
  resolve: (allowed: boolean) => void;
  timer: ReturnType<typeof setTimeout>;
}

const pendingApprovals = new Map<string, PendingApproval>();

export function initApprovalHandler(bot: Bot): void {
  bot.on("callback_query:data", async (ctx, next) => {
    const data = ctx.callbackQuery.data ?? "";

    // Not an approval callback — pass to the next handler (e.g. /model switcher)
    if (!data.startsWith("approve:") && !data.startsWith("deny:")) {
      await next();
      return;
    }

    const colonIdx = data.indexOf(":");
    const action = data.slice(0, colonIdx);
    const id = data.slice(colonIdx + 1);

    const pending = pendingApprovals.get(id);
    if (!pending) {
      await ctx.answerCallbackQuery("This approval request has already expired.");
      return;
    }

    // Verify the button was pressed from the same chat that made the request
    const presserChatId = String(ctx.callbackQuery.message?.chat.id ?? ctx.chat?.id ?? "");
    if (presserChatId !== pending.requesterChatId) {
      await ctx.answerCallbackQuery("❌ You are not authorized to approve this action.");
      return;
    }

    const allowed = action === "approve";
    pendingApprovals.delete(id);
    clearTimeout(pending.timer);
    pending.resolve(allowed);

    await ctx.answerCallbackQuery(allowed ? "✅ Approved" : "❌ Denied");

    try {
      await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
    } catch {
      // message may have been deleted
    }
  });
}

export async function requestApproval(
  bot: Bot,
  chatId: string,
  toolName: string,
  args: Record<string, unknown>
): Promise<boolean> {
  const id = crypto.randomUUID();

  const argLines = Object.entries(args)
    .map(([k, v]) => {
      const str = typeof v === "string" ? v : JSON.stringify(v);
      const truncated = str.length > 200 ? str.slice(0, 200) + "…" : str;
      return `  <code>${k}</code>: <code>${escapeHtml(truncated)}</code>`;
    })
    .join("\n");

  const text =
    `⚠️ <b>Approval Required</b>\n\n` +
    `Tool: <code>${toolName}</code>\n` +
    (argLines ? `\nArguments:\n${argLines}\n` : "") +
    `\nAllow Claude to proceed?`;

  let messageId: number;

  try {
    const msg = await bot.api.sendMessage(chatId, text, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [
          [
            { text: "✅ Allow", callback_data: `approve:${id}` },
            { text: "❌ Deny", callback_data: `deny:${id}` },
          ],
        ],
      },
    });
    messageId = msg.message_id;
  } catch (err) {
    console.error("[Approval] Failed to send approval request:", err);
    return false;
  }

  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(async () => {
      pendingApprovals.delete(id);
      resolve(false);
      try {
        await bot.api.editMessageText(
          chatId,
          messageId,
          text + "\n\n⏰ <i>Auto-denied (2 minute timeout)</i>",
          { parse_mode: "HTML" }
        );
      } catch {
        // ignore
      }
    }, APPROVAL_TIMEOUT_MS);

    pendingApprovals.set(id, {
      requesterChatId: chatId,
      resolve: (allowed) => {
        clearTimeout(timer);
        resolve(allowed);
      },
      timer,
    });
  });
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
