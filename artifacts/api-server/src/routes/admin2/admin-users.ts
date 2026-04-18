import { Router } from "express";
import { z } from "zod/v4";
import { eq, and } from "drizzle-orm";
import { db, adminUsers, users } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { logAudit } from "../../lib/audit";
import type { AdminRole } from "../../types/admin";

const router = Router();

// GET /api/admin2/admin-users
router.get("/", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db
    .select({
      id: adminUsers.id,
      userId: adminUsers.userId,
      role: adminUsers.role,
      isActive: adminUsers.isActive,
      createdAt: adminUsers.createdAt,
      updatedAt: adminUsers.updatedAt,
      email: users.email,
      userStatus: users.status,
    })
    .from(adminUsers)
    .innerJoin(users, eq(users.id, adminUsers.userId));
  res.json(rows);
});

// POST /api/admin2/admin-users — grant admin access to an existing user
const AddAdminSchema = z.object({
  email: z.string().email(),
  role: z.enum(["superadmin", "editor", "viewer"]).default("viewer"),
});
router.post("/", requireAdmin("superadmin"), async (req, res) => {
  const parsed = AddAdminSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const [targetUser] = await db
    .select()
    .from(users)
    .where(and(eq(users.email, parsed.data.email.toLowerCase().trim()), eq(users.status, "active")));
  if (!targetUser) {
    res.status(404).json({ error: "No active user found with that email" });
    return;
  }
  const [existing] = await db.select().from(adminUsers).where(eq(adminUsers.userId, targetUser.id));
  if (existing) {
    res.status(409).json({ error: "User already has admin access" });
    return;
  }
  const [row] = await db
    .insert(adminUsers)
    .values({ userId: targetUser.id, role: parsed.data.role, isActive: true })
    .returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "grant_admin",
    entityType: "admin_user",
    entityId: row.id,
    metadata: { email: parsed.data.email, role: parsed.data.role },
    req,
  });
  res.status(201).json({ ...row, email: targetUser.email });
});

// PATCH /api/admin2/admin-users/:id
const UpdateAdminSchema = z.object({
  role: z.enum(["superadmin", "editor", "viewer"]).optional(),
  isActive: z.boolean().optional(),
});
router.patch("/:id", requireAdmin("superadmin"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const parsed = UpdateAdminSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  // Prevent removing own superadmin
  const [target] = await db.select().from(adminUsers).where(eq(adminUsers.id, id));
  if (!target) { res.status(404).json({ error: "Not found" }); return; }
  if (target.id === req.adminUserId && parsed.data.role && parsed.data.role !== "superadmin") {
    res.status(400).json({ error: "Cannot demote yourself" });
    return;
  }
  const updates: Partial<typeof adminUsers.$inferInsert> = { ...parsed.data as { role?: AdminRole; isActive?: boolean }, updatedAt: new Date() };
  const [row] = await db.update(adminUsers).set(updates).where(eq(adminUsers.id, id)).returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "update_admin",
    entityType: "admin_user",
    entityId: row.id,
    metadata: { fields: Object.keys(parsed.data) },
    req,
  });
  res.json(row);
});

// DELETE /api/admin2/admin-users/:id — revoke admin access
router.delete("/:id", requireAdmin("superadmin"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  if (id === req.adminUserId) {
    res.status(400).json({ error: "Cannot remove your own admin access" });
    return;
  }
  const [deleted] = await db.delete(adminUsers).where(eq(adminUsers.id, id)).returning();
  if (!deleted) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "revoke_admin",
    entityType: "admin_user",
    entityId: id,
    metadata: {},
    req,
  });
  res.status(204).end();
});

export default router;
