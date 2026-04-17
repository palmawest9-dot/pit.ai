import { pgTable, serial, text, timestamp, index } from "drizzle-orm/pg-core";

export const authAttempts = pgTable(
  "auth_attempts",
  {
    id: serial("id").primaryKey(),
    kind: text("kind").notNull(),
    key: text("key").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (t) => [
    index("auth_attempts_kind_key_created_idx").on(t.kind, t.key, t.createdAt),
    index("auth_attempts_created_idx").on(t.createdAt),
  ],
);

export type AuthAttempt = typeof authAttempts.$inferSelect;
