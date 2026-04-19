import { pgTable, integer, timestamp } from "drizzle-orm/pg-core";
import { users } from "./users";

export const userStats = pgTable("user_stats", {
  userId: integer("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  messageCount: integer("message_count").notNull().default(0),
  lastSeen: timestamp("last_seen", { withTimezone: true }).defaultNow().notNull(),
});

export type UserStats = typeof userStats.$inferSelect;
