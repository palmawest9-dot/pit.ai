import { Router, type IRouter, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { timingSafeEqual } from "node:crypto";
import { extractAndUpdateMemory, bumpUserStats } from "../services/memory-service";

const router: IRouter = Router();

const InjectBody = z.object({
  userId: z.number().int().positive(),
  userMessage: z.string().min(1).max(8000),
  aiReply: z.string().min(1).max(8000),
  modelUsed: z.string().min(1).max(200).optional(),
});

function constantTimeEqual(a: string, b: string): boolean {
  // timingSafeEqual requires equal-length buffers; bail before allocating
  // when lengths differ to avoid the throw, but still don't short-circuit
  // on per-character comparison.
  const aBuf = Buffer.from(a, "utf8");
  const bBuf = Buffer.from(b, "utf8");
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

function requireMemoryApiKey(req: Request, res: Response, next: NextFunction) {
  const expected = process.env.MEMORY_API_KEY;
  const provided = req.header("x-memory-key");
  // Single generic 401 for both "key not configured" and "key wrong/missing"
  // so we don't leak server-config state via response differentiation.
  if (!expected || !provided || !constantTimeEqual(provided, expected)) {
    res.status(401).json({ error: "Unauthorized" });
    return;
  }
  next();
}

/**
 * Public memory injection endpoint for external AI services.
 *
 * Unlike the session-protected /api/memory routes (which scope to req.userId
 * via the auth middleware), this endpoint takes a userId in the body and is
 * authenticated by a shared secret in the `x-memory-key` header.
 *
 * Use this when an external model (e.g. a standalone GPT-4 wrapper) wants to
 * contribute to a Pit AI user's memory without holding a web session.
 */
router.post("/memory/inject", requireMemoryApiKey, async (req, res) => {
  const parsed = InjectBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({
      error: "Invalid payload",
      details: parsed.error.flatten().fieldErrors,
    });
    return;
  }
  const { userId, userMessage, aiReply, modelUsed } = parsed.data;
  // Run synchronously here (not fire-and-forget) so the caller knows when
  // extraction has actually been attempted. Errors inside extractAndUpdateMemory
  // are already swallowed and logged, so this won't throw.
  await extractAndUpdateMemory(userId, userMessage, aiReply, modelUsed ?? null);
  // External-model interactions count too — bump message_count + last_seen so
  // the dashboard reflects activity from any AI surface, not just web/Telegram.
  await bumpUserStats(userId).catch((err) =>
    console.error("[memory] bumpUserStats failed (inject):", err),
  );
  res.json({ success: true });
});

export default router;
