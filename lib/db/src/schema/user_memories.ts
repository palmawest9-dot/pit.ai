import { pgTable, serial, text, timestamp, integer } from "drizzle-orm/pg-core";
import { users } from "./users";

export const userMemories = pgTable("user_memories", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .unique()
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  memory: text("memory").notNull().default(""),
  messageCount: integer("message_count").notNull().default(0),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UserMemory = typeof userMemories.$inferSelect;
