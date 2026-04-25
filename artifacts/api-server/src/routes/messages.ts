import { Router, type IRouter } from "express";
import { desc, eq, isNotNull, sql } from "drizzle-orm";
import { db, messages, conversations, telegramBindings } from "@workspace/db";
import { requireAdmin } from "../middlewares/require-admin";

const router: IRouter = Router();

// Defense-in-depth: protect every route in this file, not just GET /messages.
// Any future endpoint added here inherits admin-only access automatically.
router.use(requireAdmin());

router.get("/messages", async (req, res) => {
  const rawLimit = Number(req.query.limit);
  const rawOffset = Number(req.query.offset);
  const limit = Math.min(
    Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 100,
    500,
  );
  const offset = Math.max(
    Number.isFinite(rawOffset) && rawOffset > 0 ? rawOffset : 0,
    0,
  );

  try {
    const rows = await db
      .select({
        id: messages.id,
        role: messages.role,
        text: messages.content,
        createdAt: messages.createdAt,
        conversationId: conversations.id,
        conversationTitle: conversations.title,
        telegramChatId: conversations.telegramChatId,
        userId: telegramBindings.userId,
        telegramUsername: telegramBindings.telegramUsername,
      })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .leftJoin(
        telegramBindings,
        eq(telegramBindings.telegramChatId, conversations.telegramChatId),
      )
      .where(isNotNull(conversations.telegramChatId))
      .orderBy(desc(messages.createdAt))
      .limit(limit)
      .offset(offset);

    const totalResult = await db
      .select({ total: sql<number>`count(*)::int` })
      .from(messages)
      .innerJoin(conversations, eq(messages.conversationId, conversations.id))
      .where(isNotNull(conversations.telegramChatId));

    const total = totalResult[0]?.total ?? 0;

    res.json({ messages: rows, total, limit, offset });
  } catch (err) {
    console.error("[GET /api/messages] error:", err);
    res.status(500).json({ error: "Failed to load messages" });
  }
});

export default router;
