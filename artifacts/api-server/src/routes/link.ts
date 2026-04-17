import { Router, type IRouter } from "express";
import { eq, and } from "drizzle-orm";
import { db, linkCodes, telegramBindings } from "@workspace/db";
import { generateLinkCode } from "../lib/auth";
import { requireAuth } from "../middlewares/require-auth";

const router: IRouter = Router();
const LINK_CODE_TTL_MS = 10 * 60 * 1000;

// ── POST /api/link/generate (alias: POST /api/auth/link-code) ──────────────
const generateLinkCodeHandler = async (req: import("express").Request, res: import("express").Response) => {
  const userId = req.userId!;

  // If already linked, return that info instead.
  const [existing] = await db
    .select()
    .from(telegramBindings)
    .where(eq(telegramBindings.userId, userId));
  if (existing) {
    res.json({
      linked: true,
      telegramUsername: existing.telegramUsername,
      telegramChatId: existing.telegramChatId,
    });
    return;
  }

  // Issue a fresh 6-digit code (invalidates older unused codes).
  await db
    .delete(linkCodes)
    .where(and(eq(linkCodes.userId, userId), eq(linkCodes.used, false)));

  let code = generateLinkCode();
  // Avoid the (extremely rare) duplicate.
  for (let i = 0; i < 5; i++) {
    const [collision] = await db.select().from(linkCodes).where(eq(linkCodes.code, code));
    if (!collision) break;
    code = generateLinkCode();
  }

  const expiresAt = new Date(Date.now() + LINK_CODE_TTL_MS);
  await db.insert(linkCodes).values({ userId, code, expiresAt });

  res.json({ linked: false, code, expiresAt: expiresAt.toISOString() });
};
router.post("/link/generate", requireAuth, generateLinkCodeHandler);
router.post("/auth/link-code", requireAuth, generateLinkCodeHandler);

// ── GET /api/link/status ────────────────────────────────────────────────────
router.get("/link/status", requireAuth, async (req, res) => {
  const userId = req.userId!;
  const [binding] = await db
    .select()
    .from(telegramBindings)
    .where(eq(telegramBindings.userId, userId));
  if (binding) {
    res.json({
      linked: true,
      telegramUsername: binding.telegramUsername,
      telegramChatId: binding.telegramChatId,
      linkedAt: binding.linkedAt,
    });
    return;
  }
  res.json({ linked: false });
});

export default router;
