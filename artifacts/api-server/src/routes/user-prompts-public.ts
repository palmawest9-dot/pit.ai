import { Router, type IRouter } from "express";
import { z } from "zod";
import { and, desc, eq } from "drizzle-orm";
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

/**
 * Public feed: every prompt whose owner has flipped `is_public = true`,
 * newest first. Anonymous — no auth required, no owner info exposed.
 *
 * Payload mirrors the single-prompt endpoint's trim policy: only
 * `{id, title, description, content, category}`. Content is included
 * because the feed UI offers a one-click "Use this prompt" action that
 * hands the body off to the chat input — making viewers wait for a second
 * round-trip per card would be silly when the owner has already opted in
 * to publishing the body. Owner id, timestamps, usage counts, and the
 * `isFavorite` / `isPublic` flags themselves stay on the server.
 *
 * No pagination yet — the feed is small (a handful of public prompts in
 * practice). If it grows past a few hundred rows, layer in
 * `?limit=&cursor=` here without changing the response shape.
 */
router.get("/prompts/public", async (_req, res) => {
  const rows = await db
    .select({
      id: userPrompts.id,
      title: userPrompts.title,
      description: userPrompts.description,
      content: userPrompts.content,
      category: userPrompts.category,
    })
    .from(userPrompts)
    .where(eq(userPrompts.isPublic, true))
    .orderBy(desc(userPrompts.createdAt));
  res.json({ prompts: rows });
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
