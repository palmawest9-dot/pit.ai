import {
  pgTable,
  integer,
  timestamp,
  primaryKey,
  index,
} from "drizzle-orm/pg-core";
import { users } from "./users";
import { userPrompts } from "./user_prompts";

/**
 * Upvotes on public prompts. Each (user, prompt) pair can vote at most once;
 * the composite primary key both enforces that uniqueness and gives us a
 * clustered lookup for "did this user vote on this prompt?".
 *
 * Cascades:
 * - ON DELETE CASCADE on `user_id` — if a user is removed, their votes go
 *   with them so the user_prompts join doesn't end up with dangling rows.
 * - ON DELETE CASCADE on `prompt_id` — if a prompt is deleted, all its
 *   votes go with it.
 *
 * Privacy: the row carries `user_id` so a user can revoke their own vote,
 * but the API layer never exposes voter identity to other users — only
 * the aggregate count and the calling user's own `hasVoted` flag.
 *
 * The secondary index on `prompt_id` accelerates the COUNT(*) GROUP BY
 * `prompt_id` lookup that the public feed runs to render vote counts.
 */
export const promptVotes = pgTable(
  "prompt_votes",
  {
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    promptId: integer("prompt_id")
      .notNull()
      .references(() => userPrompts.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    pk: primaryKey({ columns: [t.userId, t.promptId] }),
    byPromptId: index("prompt_votes_prompt_id_idx").on(t.promptId),
  }),
);

export type PromptVoteRow = typeof promptVotes.$inferSelect;
export type InsertPromptVoteRow = typeof promptVotes.$inferInsert;
