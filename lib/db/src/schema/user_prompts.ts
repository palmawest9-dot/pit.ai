import {
  pgTable,
  serial,
  integer,
  text,
  timestamp,
  boolean,
  index,
} from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Per-user saved prompt library. Each row belongs to exactly one user; the
 * cascade on delete keeps the table clean if a user is removed.
 *
 * `category` is stored as plain text rather than a pg enum so that adding a
 * new category in the app does not require a destructive migration. The API
 * layer validates incoming values against an allow-list before write.
 */
export const userPrompts = pgTable(
  "user_prompts",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    content: text("content").notNull(),
    category: text("category").notNull().default("general"),
    // Usage tracking — incremented atomically by POST /api/prompts/:id/use
    // when the user clicks "Send to Chat" on a saved prompt. `lastUsedAt`
    // is nullable so "never used" is distinguishable from "used long ago".
    usageCount: integer("usage_count").notNull().default(0),
    lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
    // User-pinned prompts. Toggled via PATCH /api/prompts/:id with { isFavorite }.
    // Existing rows backfill to false via the column default.
    isFavorite: boolean("is_favorite").notNull().default(false),
    // Public sharing flag. When true, the prompt is readable (read-only) by
    // anyone via GET /api/prompts/public/:id — no auth required. Toggled via
    // PATCH /api/prompts/:id with { isPublic } by the owner. Existing rows
    // backfill to false via the column default, so nothing becomes public
    // accidentally on rollout.
    isPublic: boolean("is_public").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (t) => ({
    // Primary access pattern is "all of a user's prompts, newest first".
    byUserCreatedAt: index("user_prompts_user_id_created_at_idx").on(
      t.userId,
      t.createdAt,
    ),
  }),
);

export type UserPromptRow = typeof userPrompts.$inferSelect;
export type InsertUserPromptRow = typeof userPrompts.$inferInsert;
