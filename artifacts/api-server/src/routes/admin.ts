import { Router, type IRouter } from "express";
import { eq, max } from "drizzle-orm";
import { db, users, sessions } from "@workspace/db";
import { requireOwner, isOwnerEmail } from "../middlewares/require-auth";
import { logger } from "../lib/logger";

const router: IRouter = Router();

router.use("/admin", requireOwner);

// ── GET /api/admin/users ────────────────────────────────────────────────────
// Lists every user with their status, signup date, approval/rejection dates,
// and last-login (max sessions.createdAt).
router.get("/admin/users", async (_req, res) => {
  const allUsers = await db
    .select({
      id: users.id,
      email: users.email,
      status: users.status,
      createdAt: users.createdAt,
      approvedAt: users.approvedAt,
      rejectedAt: users.rejectedAt,
    })
    .from(users)
    .orderBy(users.createdAt);

  const lastLoginRows = await db
    .select({ userId: sessions.userId, lastLoginAt: max(sessions.createdAt) })
    .from(sessions)
    .groupBy(sessions.userId);

  const lastLoginByUser = new Map<number, Date | null>();
  for (const row of lastLoginRows) {
    lastLoginByUser.set(row.userId, row.lastLoginAt as Date | null);
  }

  res.json(
    allUsers.map((u) => ({
      ...u,
      lastLoginAt: lastLoginByUser.get(u.id) ?? null,
      isOwner: isOwnerEmail(u.email),
    })),
  );
});

// ── POST /api/admin/users/:id/approve ───────────────────────────────────────
// Move a user to `active`. Works from `pending` or `rejected` (re-approval).
router.post("/admin/users/:id/approve", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [target] = await db.select().from(users).where(eq(users.id, id));
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }

  const [updated] = await db
    .update(users)
    .set({ status: "active", approvedAt: new Date(), rejectedAt: null })
    .where(eq(users.id, id))
    .returning();

  logger.info(
    { adminId: req.userId, adminEmail: req.userEmail, targetId: id, targetEmail: target.email, action: "approve" },
    "[admin] user approved",
  );

  res.json({ id: updated.id, email: updated.email, status: updated.status });
});

// ── POST /api/admin/users/:id/reject ────────────────────────────────────────
// Move a user to `rejected` (kept around so they can be re-approved later).
// Also clears sessions so an active user gets logged out.
router.post("/admin/users/:id/reject", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [target] = await db.select().from(users).where(eq(users.id, id));
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (isOwnerEmail(target.email)) {
    res.status(400).json({ error: "Cannot reject the owner account" });
    return;
  }

  await db.delete(sessions).where(eq(sessions.userId, id));
  const [updated] = await db
    .update(users)
    .set({ status: "rejected", rejectedAt: new Date() })
    .where(eq(users.id, id))
    .returning();

  logger.info(
    { adminId: req.userId, adminEmail: req.userEmail, targetId: id, targetEmail: target.email, action: "reject" },
    "[admin] user rejected",
  );

  res.json({ id: updated.id, email: updated.email, status: updated.status });
});

// ── POST /api/admin/users/:id/revoke ────────────────────────────────────────
// Same effect as reject (active → rejected + sessions cleared) but exposed as
// a separate verb so the UI / audit log is explicit about revoking access from
// an already-active user.
router.post("/admin/users/:id/revoke", async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) {
    res.status(400).json({ error: "Invalid user id" });
    return;
  }

  const [target] = await db.select().from(users).where(eq(users.id, id));
  if (!target) {
    res.status(404).json({ error: "User not found" });
    return;
  }
  if (isOwnerEmail(target.email)) {
    res.status(400).json({ error: "Cannot revoke the owner account" });
    return;
  }
  if (target.status !== "active") {
    res.status(400).json({ error: "User is not active" });
    return;
  }

  await db.delete(sessions).where(eq(sessions.userId, id));
  const [updated] = await db
    .update(users)
    .set({ status: "rejected", rejectedAt: new Date() })
    .where(eq(users.id, id))
    .returning();

  logger.info(
    { adminId: req.userId, adminEmail: req.userEmail, targetId: id, targetEmail: target.email, action: "revoke" },
    "[admin] user revoked",
  );

  res.json({ id: updated.id, email: updated.email, status: updated.status });
});

export default router;
