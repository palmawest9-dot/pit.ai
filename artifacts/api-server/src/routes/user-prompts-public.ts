import { Router, type IRouter } from "express";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import { db, userPrompts, promptVotes } from "@workspace/db";
import { getOptionalUserId } from "../lib/optional-auth";

/**
 * Public, unauthenticated read endpoints for shared prompts.
 *
 * A prompt is only visible here if its owner has flipped `is_public = true`
 * via PATCH /api/prompts/:id (which IS auth-gated). Private prompts and
 * non-existent ids both return 404 — never 401, never 403 — so we don't leak
 * the existence of private rows to anonymous callers.
 *
 * Mounted in `routes/index.ts` BEFORE the `requireAuth` middleware that
 * gates the rest of the user-prompts router. Keeping these routes in a
 * separate file makes that boundary explicit; do not move them back into
 * `user-prompts.ts` or they'll start requiring auth.
 *
 * Response shape is intentionally trimmed: only the fields a public reader
 * needs to display + copy + reuse the prompt. No owner id, no usage stats,
 * no favorite/public flags themselves, no timestamps. Less information =
 * less surface area for accidental leaks.
 *
 * For signed-in callers we additionally enrich each row with `hasVoted`
 * (their own upvote state) — never anyone else's. The session is read
 * opportunistically via `getOptionalUserId`; missing/expired/inactive
 * sessions just fall through to `hasVoted=false`.
 */
const router: IRouter = Router();

const IdParam = z.object({
  id: z.coerce.number().int().positive(),
});

/**
 * Build the SELECT projection used by both the feed and the single-prompt
 * endpoint. The `hasVoted` aggregate is keyed on `userIdForCheck`: pass the
 * caller's real user id when authenticated, or any value that can never
 * appear in `prompt_votes.user_id` (we use `0` since `users.id` is `serial`
 * and starts at 1) when anonymous. The `BOOL_OR(... = sentinel)` then
 * collapses to false for anon, and `COALESCE` covers the no-rows case.
 *
 * `voteCount` uses `COUNT(prompt_votes.user_id)` rather than `COUNT(*)`
 * because a LEFT JOIN injects a NULL row when a prompt has no votes;
 * counting the joined column ignores those NULLs and yields 0, not 1.
 */
function publicSelection(userIdForCheck: number) {
  return {
    id: userPrompts.id,
    title: userPrompts.title,
    description: userPrompts.description,
    content: userPrompts.content,
    category: userPrompts.category,
    voteCount: sql<number>`COUNT(${promptVotes.userId})::int`.as(
      "vote_count",
    ),
    hasVoted: sql<boolean>`COALESCE(BOOL_OR(${promptVotes.userId} = ${userIdForCheck}), false)`.as(
      "has_voted",
    ),
  };
}

/**
 * Public feed: every prompt whose owner has flipped `is_public = true`,
 * newest first. Anonymous — no auth required, no owner info exposed.
 *
 * Payload mirrors the single-prompt endpoint's trim policy plus
 * `voteCount` + `hasVoted`. Content is included because the feed UI offers
 * a one-click "Use this prompt" action that hands the body off to the chat
 * input — making viewers wait for a second round-trip per card would be
 * silly when the owner has already opted in to publishing the body.
 *
 * No pagination yet — the feed is small (a handful of public prompts in
 * practice). If it grows past a few hundred rows, layer in
 * `?limit=&cursor=` here without changing the response shape.
 */
router.get("/prompts/public", async (req, res) => {
  const callerId = await getOptionalUserId(req);
  // 0 is a safe sentinel: `users.id` is a `serial`, so it never collides
  // with a real user id, and the `userId = 0` comparison just yields false.
  const userIdForCheck = callerId ?? 0;
  const rows = await db
    .select(publicSelection(userIdForCheck))
    .from(userPrompts)
    .leftJoin(promptVotes, eq(promptVotes.promptId, userPrompts.id))
    .where(eq(userPrompts.isPublic, true))
    .groupBy(userPrompts.id)
    .orderBy(desc(userPrompts.createdAt));
  res.json({ prompts: rows });
});

router.get("/prompts/public/:id", async (req, res) => {
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  const callerId = await getOptionalUserId(req);
  const userIdForCheck = callerId ?? 0;
  const [row] = await db
    .select(publicSelection(userIdForCheck))
    .from(userPrompts)
    .leftJoin(promptVotes, eq(promptVotes.promptId, userPrompts.id))
    .where(
      and(
        eq(userPrompts.id, parsedId.data.id),
        eq(userPrompts.isPublic, true),
      ),
    )
    .groupBy(userPrompts.id);
  if (!row) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  res.json({ prompt: row });
});

export default router;
