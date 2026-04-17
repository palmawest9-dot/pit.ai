import { Router, type IRouter, type Request } from "express";
import { and, eq, gte, lt, sql } from "drizzle-orm";
import { z } from "zod/v4";
import { InlineKeyboard } from "grammy";
import { authAttempts, db, users } from "@workspace/db";
import {
  hashPassword,
  verifyPassword,
  createSession,
  deleteSession,
  getSessionByToken,
  sessionCookieOptions,
  SESSION_COOKIE,
} from "../lib/auth";
import { notifyOwner } from "../lib/telegram-notifier";
import { sendEmail, signupReceivedEmail } from "../lib/email";
import { isOwnerEmail } from "../middlewares/require-auth";

const router: IRouter = Router();

// ── DB-backed rate limits ───────────────────────────────────────────────────
// Signup: 3 per IP per hour. Login: 10 failed per IP per 15min + 5 failed per
// account per 15min. Counters live in `auth_attempts` so they survive restarts
// and are shared across server instances.
const SIGNUP_LIMIT = 3;
const SIGNUP_WINDOW_MS = 60 * 60 * 1000;
const LOGIN_IP_LIMIT = 10;
const LOGIN_EMAIL_LIMIT = 5;
const LOGIN_WINDOW_MS = 15 * 60 * 1000;

// Rows older than this are useless to any limiter and safe to prune.
const ATTEMPT_RETENTION_MS = Math.max(SIGNUP_WINDOW_MS, LOGIN_WINDOW_MS);
// Best-effort cleanup cadence — at most once per minute per process.
const CLEANUP_INTERVAL_MS = 60 * 1000;
let lastCleanupAt = 0;

type AttemptKind = "signup_ip" | "login_ip" | "login_email";

function getClientIp(req: Request): string {
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string") return fwd.split(",")[0].trim();
  if (Array.isArray(fwd)) return fwd[0];
  return req.ip ?? req.socket.remoteAddress ?? "unknown";
}

async function pruneOldAttempts(): Promise<void> {
  const now = Date.now();
  if (now - lastCleanupAt < CLEANUP_INTERVAL_MS) return;
  lastCleanupAt = now;
  try {
    await db
      .delete(authAttempts)
      .where(lt(authAttempts.createdAt, new Date(now - ATTEMPT_RETENTION_MS)));
  } catch {
    // Cleanup is best-effort; never block an auth request on it.
  }
}

// Acquire a Postgres advisory lock scoped to the current transaction. Lock id
// is a stable hash of `kind:key` so concurrent counts/inserts for the same
// limiter key are serialized across all server instances. Other keys remain
// fully concurrent.
type Querier = Pick<typeof db, "execute" | "select" | "insert">;

async function lockKey(tx: Querier, kind: AttemptKind, key: string): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${kind}:${key}`}, 0))`);
}

async function countWithin(
  tx: Querier,
  kind: AttemptKind,
  key: string,
  windowMs: number,
): Promise<number> {
  const since = new Date(Date.now() - windowMs);
  const [row] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(authAttempts)
    .where(
      and(
        eq(authAttempts.kind, kind),
        eq(authAttempts.key, key),
        gte(authAttempts.createdAt, since),
      ),
    );
  return row?.count ?? 0;
}

async function clearAttempts(kind: AttemptKind, key: string): Promise<void> {
  await db.delete(authAttempts).where(and(eq(authAttempts.kind, kind), eq(authAttempts.key, key)));
}

// Atomically: lock the (kind,key) limiter, count attempts in window, and
// insert one row only if still under `limit`. Returns true when the caller
// is allowed to proceed (insert succeeded), false when the limit was already
// reached. Holding pg_advisory_xact_lock over count+insert closes the
// classic check-then-act race window across processes.
async function tryRecordIfUnder(
  kind: AttemptKind,
  key: string,
  limit: number,
  windowMs: number,
): Promise<boolean> {
  return await db.transaction(async (tx) => {
    await lockKey(tx, kind, key);
    const count = await countWithin(tx, kind, key, windowMs);
    if (count >= limit) return false;
    await tx.insert(authAttempts).values({ kind, key });
    return true;
  });
}

async function checkSignupRateLimit(ip: string): Promise<boolean> {
  void pruneOldAttempts();
  return await tryRecordIfUnder("signup_ip", ip, SIGNUP_LIMIT, SIGNUP_WINDOW_MS);
}

// Read-only "is currently blocked?" check used to short-circuit before
// password verification. Authoritative enforcement happens inside
// `recordLoginFailure`'s locked transaction below, so this read can safely
// race — the worst case is one extra password verification, never an extra
// recorded failure beyond the configured limit.
async function isLoginBlocked(ip: string, email: string): Promise<boolean> {
  void pruneOldAttempts();
  const ipFails = await countWithin(db, "login_ip", ip, LOGIN_WINDOW_MS);
  if (ipFails >= LOGIN_IP_LIMIT) return true;
  const emailFails = await countWithin(db, "login_email", email, LOGIN_WINDOW_MS);
  return emailFails >= LOGIN_EMAIL_LIMIT;
}

// Atomically record a failed login against both the IP and the email
// counters. Each counter is independently capped at its limit even under
// heavy concurrent traffic from the same IP/email.
async function recordLoginFailure(ip: string, email: string): Promise<void> {
  await Promise.all([
    tryRecordIfUnder("login_ip", ip, LOGIN_IP_LIMIT, LOGIN_WINDOW_MS),
    tryRecordIfUnder("login_email", email, LOGIN_EMAIL_LIMIT, LOGIN_WINDOW_MS),
  ]);
}

async function clearLoginFailures(ip: string, email: string): Promise<void> {
  await Promise.all([clearAttempts("login_ip", ip), clearAttempts("login_email", email)]);
}

const CredentialsSchema = z.object({
  email: z.string().email().max(254),
  password: z.string().min(8).max(128),
});

const APPROVAL_REQUIRED = process.env.APPROVAL_REQUIRED !== "false";

// ── POST /api/auth/signup ───────────────────────────────────────────────────
router.post("/auth/signup", async (req, res) => {
  const ip = getClientIp(req);
  if (!(await checkSignupRateLimit(ip))) {
    res.status(429).json({ error: "Too many signup attempts. Try again later." });
    return;
  }

  const parsed = CredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid email or password (min 8 chars)" });
    return;
  }
  const { email, password } = parsed.data;
  const normalizedEmail = email.toLowerCase().trim();

  const [existing] = await db.select().from(users).where(eq(users.email, normalizedEmail));
  if (existing) {
    // Special case: owner can re-signup to reset their password and reactivate.
    if (isOwnerEmail(normalizedEmail)) {
      const newHash = await hashPassword(password);
      const [updated] = await db
        .update(users)
        .set({ passwordHash: newHash, status: "active", approvedAt: new Date(), rejectedAt: null })
        .where(eq(users.id, existing.id))
        .returning();
      const session = await createSession(updated.id);
      res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions());
      res.status(200).json({ id: updated.id, email: updated.email, status: updated.status });
      return;
    }
    // Block re-signup of rejected users for 24h.
    if (existing.status === "rejected" && existing.rejectedAt) {
      const blockUntil = existing.rejectedAt.getTime() + 24 * 60 * 60 * 1000;
      if (Date.now() < blockUntil) {
        res.status(403).json({ error: "This email was rejected. Please try again later." });
        return;
      }
    }
    res.status(409).json({ error: "Email already registered" });
    return;
  }

  const passwordHash = await hashPassword(password);
  // Owner account is always auto-approved — no manual review needed.
  const ownerSignup = isOwnerEmail(normalizedEmail);
  const initialStatus = (APPROVAL_REQUIRED && !ownerSignup) ? "pending" : "active";
  const [user] = await db
    .insert(users)
    .values({
      email: normalizedEmail,
      passwordHash,
      status: initialStatus,
      ...(ownerSignup ? { approvedAt: new Date() } : {}),
    })
    .returning();

  if (APPROVAL_REQUIRED && !ownerSignup) {
    // Notify owner via Telegram with inline approve/reject buttons.
    const kb = new InlineKeyboard()
      .text("✅ Approve", `uapprove:${user.id}`)
      .text("❌ Reject", `ureject:${user.id}`);
    await notifyOwner(
      `🔐 <b>New signup awaiting approval</b>\n\n` +
        `📧 <code>${user.email}</code>\n` +
        `🆔 user #${user.id}\n` +
        `🌐 IP: <code>${ip}</code>`,
      { reply_markup: kb, parse_mode: "HTML" },
    );
    // Confirmation email to the user — fire-and-forget so signup latency
    // isn't dominated by SMTP. sendEmail logs and swallows its own errors.
    void sendEmail({ to: user.email, ...signupReceivedEmail() });
    res.status(202).json({ status: "pending_approval", email: user.email });
    return;
  }

  // No approval required — log them in.
  const session = await createSession(user.id);
  res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions());
  res.status(201).json({ id: user.id, email: user.email, status: user.status });
});

// ── POST /api/auth/login ────────────────────────────────────────────────────
router.post("/auth/login", async (req, res) => {
  const ip = getClientIp(req);
  const parsed = CredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid email or password" });
    return;
  }
  const normalizedEmail = parsed.data.email.toLowerCase().trim();

  if (await isLoginBlocked(ip, normalizedEmail)) {
    res.status(429).json({ error: "Too many login attempts. Try again later." });
    return;
  }

  const [user] = await db.select().from(users).where(eq(users.email, normalizedEmail));
  if (!user || !(await verifyPassword(parsed.data.password, user.passwordHash))) {
    await recordLoginFailure(ip, normalizedEmail);
    res.status(401).json({ error: "Invalid email or password" });
    return;
  }
  // Owner account is always allowed in — auto-activate if somehow pending/rejected.
  if ((user.status === "pending" || user.status === "rejected") && isOwnerEmail(user.email)) {
    const [activated] = await db
      .update(users)
      .set({ status: "active", approvedAt: new Date(), rejectedAt: null })
      .where(eq(users.id, user.id))
      .returning();
    await clearLoginFailures(ip, normalizedEmail);
    const session = await createSession(activated.id);
    res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions());
    res.json({ id: activated.id, email: activated.email, status: activated.status });
    return;
  }
  if (user.status === "pending") {
    res.status(403).json({ error: "Your account is awaiting approval", code: "pending_approval" });
    return;
  }
  if (user.status === "rejected") {
    res.status(403).json({ error: "Your account was rejected", code: "rejected" });
    return;
  }

  await clearLoginFailures(ip, normalizedEmail);
  const session = await createSession(user.id);
  res.cookie(SESSION_COOKIE, session.token, sessionCookieOptions());
  res.json({ id: user.id, email: user.email, status: user.status });
});

// ── POST /api/auth/logout ───────────────────────────────────────────────────
router.post("/auth/logout", async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (typeof token === "string") await deleteSession(token);
  res.clearCookie(SESSION_COOKIE, { path: "/" });
  res.status(204).end();
});

// ── GET /api/auth/me ────────────────────────────────────────────────────────
router.get("/auth/me", async (req, res) => {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== "string") {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const result = await getSessionByToken(token);
  if (!result) {
    res.status(401).json({ error: "Session expired" });
    return;
  }
  res.json({
    id: result.user.id,
    email: result.user.email,
    status: result.user.status,
    isOwner: isOwnerEmail(result.user.email),
  });
});

export default router;
