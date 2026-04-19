import { pgTable, serial, text, timestamp, integer, boolean } from "drizzle-orm/pg-core";
import { users } from "./users";

export const userMemories = pgTable("user_memories", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .unique()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  memory: text("memory").notNull().default(""),
  messageCount: integer("message_count").notNull().default(0),
  // When false, the background extractor never runs for this user. Manual
  // /memory set and the web Edit flow still work — only silent learning
  // is disabled. Defaults to true to preserve existing behaviour.
  autoEnabled: boolean("auto_enabled").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserMemory = typeof userMemories.$inferSelect;
