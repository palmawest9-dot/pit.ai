import { Router, type IRouter } from "express";
import { z } from "zod";
import { and, desc, eq, sql, type SQL } from "drizzle-orm";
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
 * Supported sort modes for the public feed:
 *
 * - `newest`   — `created_at DESC` (default; preserves the original feed
 *                contract so links shared before this change still land
 *                on the same ordering).
 * - `votes`    — `vote_count DESC`, tie-break `created_at DESC` so two
 *                prompts with the same tally show the fresher one first.
 * - `trending` — `vote_count + recent_usage_weight`, tie-break
 *                `created_at DESC`. The recency boost is intentionally
 *                tiny (capped at 5) so it nudges the order without
 *                drowning out actual upvotes — a brand-new prompt with
 *                no votes can't leapfrog one with multiple real upvotes.
 *
 * `recent_usage_weight = LEAST(usage_count, 5)` ONLY when the owner has
 * touched the prompt within the last 7 days (via POST /prompts/:id/use,
 * which fires on every "Send to Chat" click). Outside that window the
 * boost decays cleanly to 0, so cold prompts naturally fall down the
 * trending list without us having to age out old data on a schedule.
 */
const SORT_MODES = ["newest", "votes", "trending"] as const;
type SortMode = (typeof SORT_MODES)[number];

const FeedQuery = z.object({
  sort: z.enum(SORT_MODES).default("newest"),
});

// Inline trending score so the same expression can drive both the SELECT
// (so the client could read it later if we ever expose it) and the
// ORDER BY. Kept as a plain `sql` fragment rather than a column alias to
// avoid leaking the score into the public payload — readers don't need
// to know the formula, just the resulting order.
const trendingScoreSql = sql`
  COUNT(${promptVotes.userId})
  + CASE
      WHEN ${userPrompts.lastUsedAt} > NOW() - INTERVAL '7 days'
      THEN LEAST(${userPrompts.usageCount}, 5)
      ELSE 0
    END
`;

function orderByForSort(sort: SortMode): SQL[] {
  switch (sort) {
    case "votes":
      return [
        desc(sql`COUNT(${promptVotes.userId})`),
        desc(userPrompts.createdAt),
      ];
    case "trending":
      return [desc(trendingScoreSql), desc(userPrompts.createdAt)];
    case "newest":
    default:
      return [desc(userPrompts.createdAt)];
  }
}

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
  // Invalid / unknown sort values silently fall back to `newest` rather
  // than 400'ing — keeps shared/bookmarked links robust if we ever rename
  // a sort mode. Defaulting also covers the no-query-string case.
  const parsedQuery = FeedQuery.safeParse(req.query);
  const sort: SortMode = parsedQuery.success
    ? parsedQuery.data.sort
    : "newest";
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
    .orderBy(...orderByForSort(sort));
  res.json({ prompts: rows, sort });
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
