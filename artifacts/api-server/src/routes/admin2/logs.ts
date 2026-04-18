import { Router } from "express";
import { z } from "zod/v4";
import { and, desc, gte, lte, eq, SQL } from "drizzle-orm";
import { db, auditLogs, usageLogs } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";

const router = Router();

const PaginationSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

// GET /api/admin2/logs/audit
router.get("/audit", requireAdmin("viewer"), async (req, res) => {
  const pageResult = PaginationSchema.safeParse(req.query);
  if (!pageResult.success) { res.status(400).json({ error: "Invalid pagination" }); return; }
  const { page, pageSize } = pageResult.data;
  const offset = (page - 1) * pageSize;

  const conditions: SQL[] = [];
  if (typeof req.query.action === "string") {
    conditions.push(eq(auditLogs.action, req.query.action));
  }
  if (typeof req.query.entityType === "string") {
    conditions.push(eq(auditLogs.entityType, req.query.entityType));
  }
  if (typeof req.query.adminUserId === "string") {
    const uid = Number(req.query.adminUserId);
    if (Number.isFinite(uid)) conditions.push(eq(auditLogs.adminUserId, uid));
  }
  if (typeof req.query.from === "string") {
    const d = new Date(req.query.from);
    if (!isNaN(d.getTime())) conditions.push(gte(auditLogs.createdAt, d));
  }
  if (typeof req.query.to === "string") {
    const d = new Date(req.query.to);
    if (!isNaN(d.getTime())) conditions.push(lte(auditLogs.createdAt, d));
  }

  const rows = await db
    .select()
    .from(auditLogs)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(auditLogs.createdAt))
    .limit(pageSize)
    .offset(offset);

  res.json({ page, pageSize, data: rows });
});

// GET /api/admin2/logs/usage
router.get("/usage", requireAdmin("viewer"), async (req, res) => {
  const pageResult = PaginationSchema.safeParse(req.query);
  if (!pageResult.success) { res.status(400).json({ error: "Invalid pagination" }); return; }
  const { page, pageSize } = pageResult.data;
  const offset = (page - 1) * pageSize;

  const conditions: SQL[] = [];
  if (typeof req.query.status === "string") {
    conditions.push(eq(usageLogs.status, req.query.status));
  }
  if (req.query.chatbotId) {
    const cid = Number(req.query.chatbotId);
    if (Number.isFinite(cid)) conditions.push(eq(usageLogs.chatbotId, cid));
  }
  if (req.query.providerId) {
    const pid = Number(req.query.providerId);
    if (Number.isFinite(pid)) conditions.push(eq(usageLogs.providerId, pid));
  }
  if (typeof req.query.from === "string") {
    const d = new Date(req.query.from);
    if (!isNaN(d.getTime())) conditions.push(gte(usageLogs.createdAt, d));
  }
  if (typeof req.query.to === "string") {
    const d = new Date(req.query.to);
    if (!isNaN(d.getTime())) conditions.push(lte(usageLogs.createdAt, d));
  }

  const rows = await db
    .select()
    .from(usageLogs)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(usageLogs.createdAt))
    .limit(pageSize)
    .offset(offset);

  const mapped = rows.map(r => ({
    ...r,
    promptTokens:     r.inputTokens,
    completionTokens: r.outputTokens,
  }));

  res.json({ page, pageSize, data: mapped });
});

export default router;
