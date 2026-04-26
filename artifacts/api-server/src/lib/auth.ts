import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { eq, and, gt, or } from "drizzle-orm";
import { db, users, sessions, type User, type Session } from "@workspace/db";

const BCRYPT_ROUNDS = 12;
const SESSION_DAYS = 30;
export const SESSION_COOKIE = "pit_session";

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, BCRYPT_ROUNDS);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export function generateToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString("base64url");
}

export function generateLinkCode(): string {
  // 6-digit numeric code, zero-padded.
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
}

/**
 * Hash a session cookie value for DB storage / lookup. SHA-256 is the
 * right primitive here (NOT bcrypt) because session tokens are 32 bytes
 * of cryptographic randomness — pre-image resistance is what matters,
 * and the brute-force/rainbow-table threat that bcrypt defends against
 * is irrelevant for high-entropy inputs. Same approach used by GitHub
 * personal access tokens and Stripe API keys.
 */
export function hashToken(plain: string): string {
  return crypto.createHash("sha256").update(plain).digest("base64url");
}

export async function createSession(userId: number): Promise<Session> {
  const token = generateToken(32);
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  // New sessions are hash-only — the plaintext column stays NULL so a DB
  // leak can't be replayed as a valid cookie. The plaintext value is
  // returned to the caller (and ONLY the caller) so it can be set as the
  // cookie. After this function returns, the plaintext only exists on
  // the user's machine.
  const [row] = await db
    .insert(sessions)
    .values({ userId, tokenHash, expiresAt })
    .returning();
  // Return the plaintext token to the caller via the in-memory `token`
  // field — callers (auth routes) immediately put it on the cookie and
  // discard it. The DB row itself has token=null.
  return { ...row, token };
}

export async function getSessionByToken(
  token: string,
): Promise<{ session: Session; user: User } | null> {
  const now = new Date();
  const tokenHash = hashToken(token);
  // Match by hash first (current scheme); fall back to plaintext column
  // for sessions issued before the hashing migration. The OR is safe
  // even with `tokenHash` indexed/unique — Postgres will pick the
  // selective branch via the unique index.
  const rows = await db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        or(eq(sessions.tokenHash, tokenHash), eq(sessions.token, token)),
        gt(sessions.expiresAt, now),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

export async function deleteSession(token: string): Promise<void> {
  const tokenHash = hashToken(token);
  // Match either column so we can revoke both new (hashed) and legacy
  // (plaintext) sessions in the same call.
  await db
    .delete(sessions)
    .where(or(eq(sessions.tokenHash, tokenHash), eq(sessions.token, token)));
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: SESSION_DAYS * 24 * 60 * 60 * 1000,
  };
}
