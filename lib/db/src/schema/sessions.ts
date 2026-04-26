import { pgTable, serial, text, timestamp, integer } from "drizzle-orm/pg-core";
import { users } from "./users";

/**
 * Session storage.
 *
 * `tokenHash` is the SHA-256 (base64url) hash of the cookie value. New
 * sessions store ONLY the hash — never the plaintext token — so a DB
 * read leak (backup theft, SQL injection) cannot be used to forge
 * sessions. Tokens are 32 bytes of cryptographic randomness, so plain
 * SHA-256 (no salt) is sufficient: pre-image resistance protects them
 * even though the input has no per-row diversity beyond entropy.
 *
 * `token` (legacy plaintext) is kept nullable for backward compatibility
 * during the rollout window. Sessions created BEFORE the hashing migration
 * still resolve via the plaintext column; once they all expire (≤ 30 days
 * from migration), the column can be dropped in a follow-up. New rows
 * always have `token = NULL` and `tokenHash != NULL`.
 */
export const sessions = pgTable("sessions", {
  id: serial("id").primaryKey(),
  userId: integer("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  // Legacy plaintext token. Nullable + retained for backward compat with
  // sessions issued before the hashing migration. Drop after the longest
  // session lifetime (SESSION_DAYS in lib/auth.ts) has elapsed since the
  // migration.
  token: text("token").unique(),
  // SHA-256 (base64url) of the cookie value. Required for all new sessions.
  tokenHash: text("token_hash").unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type Session = typeof sessions.$inferSelect;
