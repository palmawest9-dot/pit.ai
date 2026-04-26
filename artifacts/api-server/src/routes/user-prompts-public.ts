import { Router, type IRouter } from "express";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db, userPrompts } from "@workspace/db";

/**
 * Public, unauthenticated read endpoint for shared prompts.
 *
 * A prompt is only visible here if its owner has flipped `is_public = true`
 * via PATCH /api/prompts/:id (which IS auth-gated). Private prompts and
 * non-existent ids both return 404 — never 401, never 403 — so we don't leak
 * the existence of private rows to anonymous callers.
 *
 * Mounted in `routes/index.ts` BEFORE the `requireAuth` middleware that
 * gates the rest of the user-prompts router. Keeping it in a separate file
 * makes that boundary explicit; do not move these routes back into
 * `user-prompts.ts` or they'll start requiring auth.
 *
 * Response shape is intentionally trimmed: only the fields a public reader
 * needs to display + copy + reuse the prompt. No owner id, no usage stats,
 * no favorite flag, no timestamps. Less information = less surface area
 * for accidental leaks.
 */
const router: IRouter = Router();

const IdParam = z.object({
  id: z.coerce.number().int().positive(),
});

router.get("/prompts/public/:id", async (req, res) => {
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  const [row] = await db
    .select({
      id: userPrompts.id,
      title: userPrompts.title,
      description: userPrompts.description,
      content: userPrompts.content,
      category: userPrompts.category,
    })
    .from(userPrompts)
    .where(
      and(
        eq(userPrompts.id, parsedId.data.id),
        eq(userPrompts.isPublic, true),
      ),
    );
  if (!row) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  res.json({ prompt: row });
});

export default router;
