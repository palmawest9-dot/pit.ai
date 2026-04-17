import { pgTable, serial, text, timestamp, integer, boolean } from "drizzle-orm/pg-core";
import { users } from "./users";

export const linkCodes = pgTable("link_codes", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  code: text("code").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  used: boolean("used").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type LinkCode = typeof linkCodes.$inferSelect;
