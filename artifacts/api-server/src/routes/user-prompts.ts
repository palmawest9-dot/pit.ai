import { Router, type IRouter } from "express";
import { z } from "zod";
import { and, desc, eq, sql } from "drizzle-orm";
import {
  db,
  userPrompts,
  promptVotes,
  type UserPromptRow,
} from "@workspace/db";

const router: IRouter = Router();

// Keep this list in sync with `PROMPT_CATEGORIES` in
// artifacts/claude-bot/src/lib/user-prompts.ts. Storing categories as plain
// text in the DB lets us add new ones without a destructive migration; the
// allow-list lives at the API boundary instead.
const PROMPT_CATEGORY_IDS = [
  "general",
  "coding",
  "writing",
  "marketing",
  "research",
  "analysis",
] as const;

const CategoryEnum = z.enum(PROMPT_CATEGORY_IDS);

// Tight server-side limits — match the dialog's UX limits and prevent
// pathological payloads from filling up the row store.
const TITLE_MAX = 120;
const DESCRIPTION_MAX = 240;
const CONTENT_MAX = 8000;

const CreatePromptBody = z.object({
  title: z.string().trim().min(1).max(TITLE_MAX),
  description: z.string().trim().max(DESCRIPTION_MAX).default(""),
  // Preserve user whitespace in content (no trim) but enforce a hard ceiling.
  content: z.string().min(1).max(CONTENT_MAX),
  category: CategoryEnum.default("general"),
});

// All fields optional on PATCH; at least one must be present.
const UpdatePromptBody = z
  .object({
    title: z.string().trim().min(1).max(TITLE_MAX).optional(),
    description: z.string().trim().max(DESCRIPTION_MAX).optional(),
    content: z.string().min(1).max(CONTENT_MAX).optional(),
    category: CategoryEnum.optional(),
    isFavorite: z.boolean().optional(),
    isPublic: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, {
    message: "At least one field must be provided",
  });

const IdParam = z.object({
  id: z.coerce.number().int().positive(),
});

/**
 * Convert a DB row to the shape the client expects. Keep this small — the
 * client converts further (e.g. `id: String(row.id)`) at the boundary.
 */
function serialize(row: UserPromptRow) {
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    content: row.content,
    category: row.category,
    usageCount: row.usageCount,
    // Nullable: `null` means the prompt has never been used. Serialize as
    // ISO so the client can `Date.parse()` it back without timezone issues.
    lastUsedAt: row.lastUsedAt ? row.lastUsedAt.toISOString() : null,
    isFavorite: row.isFavorite,
    isPublic: row.isPublic,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

router.get("/prompts", async (req, res) => {
  const userId = req.userId!;
  const rows = await db
    .select()
    .from(userPrompts)
    .where(eq(userPrompts.userId, userId))
    .orderBy(desc(userPrompts.createdAt));
  res.json({ prompts: rows.map(serialize) });
});

router.post("/prompts", async (req, res) => {
  const userId = req.userId!;
  const parsed = CreatePromptBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid prompt payload" });
    return;
  }
  const [created] = await db
    .insert(userPrompts)
    .values({
      userId,
      title: parsed.data.title,
      description: parsed.data.description,
      content: parsed.data.content,
      category: parsed.data.category,
    })
    .returning();
  res.status(201).json({ prompt: serialize(created) });
});

router.patch("/prompts/:id", async (req, res) => {
  const userId = req.userId!;
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(400).json({ error: "Invalid prompt id" });
    return;
  }
  const parsedBody = UpdatePromptBody.safeParse(req.body);
  if (!parsedBody.success) {
    res.status(400).json({ error: "Invalid prompt patch payload" });
    return;
  }
  // Ownership is enforced inside the WHERE so a row owned by another user
  // is indistinguishable from a missing row — both return 404.
  const [updated] = await db
    .update(userPrompts)
    .set({
      ...parsedBody.data,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(userPrompts.id, parsedId.data.id),
        eq(userPrompts.userId, userId),
      ),
    )
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  res.json({ prompt: serialize(updated) });
});

/**
 * Record one usage of a saved prompt. Increment is atomic at the row level
 * (single UPDATE statement using `usage_count + 1`), so concurrent calls
 * from multiple tabs/devices won't lose increments. Ownership is enforced
 * inside the WHERE clause — a row owned by another user is indistinguishable
 * from a missing row (both → 404).
 *
 * The endpoint is intentionally idempotent in shape but NOT in semantics:
 * each POST counts as one use. Clients should call it once per "Send to
 * Chat" action and not retry on success.
 */
router.post("/prompts/:id/use", async (req, res) => {
  const userId = req.userId!;
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(400).json({ error: "Invalid prompt id" });
    return;
  }
  const [updated] = await db
    .update(userPrompts)
    .set({
      usageCount: sql`${userPrompts.usageCount} + 1`,
      // Use server NOW() so we don't depend on Node's clock or worry about
      // skew between the API host and the DB host.
      lastUsedAt: sql`NOW()`,
    })
    .where(
      and(
        eq(userPrompts.id, parsedId.data.id),
        eq(userPrompts.userId, userId),
      ),
    )
    .returning();
  if (!updated) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  res.json({ prompt: serialize(updated) });
});

/**
 * Toggle this user's upvote on a public prompt.
 *
 * Both POST (vote) and DELETE (unvote) are intentionally idempotent in the
 * shape of their state change: POST uses `ON CONFLICT DO NOTHING` so a
 * double-click can't error out, and DELETE returning zero rows is treated
 * as success. Both return the current `voteCount` and `hasVoted=true|false`
 * so the client can replace its optimistic state with server truth in one
 * round-trip.
 *
 * Privacy: the response never names other voters; only the aggregate count
 * + the calling user's own membership is exposed.
 *
 * Visibility: voting is only allowed on prompts whose owner has flipped
 * `is_public = true`. We collapse "missing", "private", and "owner-only"
 * into a single 404 — anonymous (and signed-in non-owner) callers should
 * not be able to probe for the existence of private prompts. Owners can
 * vote on their own public prompts; that's harmless and keeps the rule
 * simple ("if you can read it via /prompts/public, you can upvote it").
 *
 * The unvote path enforces the same `is_public` gate so a prompt that's
 * been retracted to private doesn't become a write target. Existing votes
 * persist in the table; if the owner re-publishes, the count rebounds.
 */
async function loadPublicPromptOr404(
  res: import("express").Response,
  promptId: number,
): Promise<true | false> {
  const [row] = await db
    .select({ id: userPrompts.id })
    .from(userPrompts)
    .where(
      and(eq(userPrompts.id, promptId), eq(userPrompts.isPublic, true)),
    );
  if (!row) {
    res.status(404).json({ error: "Prompt not found" });
    return false;
  }
  return true;
}

async function readVoteState(
  promptId: number,
  userId: number,
): Promise<{ voteCount: number; hasVoted: boolean }> {
  // Two cheap point lookups, not a join — keeps each handler's intent
  // obvious and dodges the GROUP BY churn we'd otherwise need just to
  // produce two scalars.
  const [{ count }] = await db
    .select({ count: sql<number>`COUNT(*)::int` })
    .from(promptVotes)
    .where(eq(promptVotes.promptId, promptId));
  const [mine] = await db
    .select({ userId: promptVotes.userId })
    .from(promptVotes)
    .where(
      and(
        eq(promptVotes.promptId, promptId),
        eq(promptVotes.userId, userId),
      ),
    );
  return { voteCount: count ?? 0, hasVoted: !!mine };
}

router.post("/prompts/:id/vote", async (req, res) => {
  const userId = req.userId!;
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  if (!(await loadPublicPromptOr404(res, parsedId.data.id))) return;
  // ON CONFLICT DO NOTHING makes the POST idempotent: a rapid double-click
  // (or retry after network jitter) doesn't 409 the user, it just confirms
  // the existing vote.
  await db
    .insert(promptVotes)
    .values({ userId, promptId: parsedId.data.id })
    .onConflictDoNothing();
  const state = await readVoteState(parsedId.data.id, userId);
  res.json(state);
});

router.delete("/prompts/:id/vote", async (req, res) => {
  const userId = req.userId!;
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  if (!(await loadPublicPromptOr404(res, parsedId.data.id))) return;
  await db
    .delete(promptVotes)
    .where(
      and(
        eq(promptVotes.promptId, parsedId.data.id),
        eq(promptVotes.userId, userId),
      ),
    );
  const state = await readVoteState(parsedId.data.id, userId);
  res.json(state);
});

router.delete("/prompts/:id", async (req, res) => {
  const userId = req.userId!;
  const parsedId = IdParam.safeParse(req.params);
  if (!parsedId.success) {
    res.status(400).json({ error: "Invalid prompt id" });
    return;
  }
  const [deleted] = await db
    .delete(userPrompts)
    .where(
      and(
        eq(userPrompts.id, parsedId.data.id),
        eq(userPrompts.userId, userId),
      ),
    )
    .returning({ id: userPrompts.id });
  if (!deleted) {
    res.status(404).json({ error: "Prompt not found" });
    return;
  }
  res.status(204).end();
});

export default router;
