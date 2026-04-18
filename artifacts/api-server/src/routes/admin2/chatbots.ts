import { Router } from "express";
import { z } from "zod/v4";
import { eq, asc } from "drizzle-orm";
import { db, chatbotsConfig } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { logAudit } from "../../lib/audit";

const router = Router();

const ChatbotSchema = z.object({
  name: z.string().min(1).max(128),
  slug: z.string().min(1).max(64).regex(/^[a-z0-9-]+$/, "Slug must be lowercase alphanumeric with hyphens"),
  providerId: z.number().int().nullable().optional(),
  fallbackProviderId: z.number().int().nullable().optional(),
  model: z.string().max(128).default(""),
  systemPrompt: z.string().max(8000).default(""),
  welcomeMessage: z.string().max(1000).default(""),
  temperature: z.number().min(0).max(2).default(0.7),
  topP: z.number().min(0).max(1).default(1.0),
  maxTokens: z.number().int().min(1).max(100000).default(2048),
  allowedDomainsJson: z.string().default("[]"),
  widgetThemeJson: z.string().default("{}"),
  webhookUrl: z.string().url().nullable().optional(),
  isActive: z.boolean().default(true),
});

const UpdateChatbotSchema = ChatbotSchema.partial();

// GET /api/admin2/chatbots
router.get("/", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db.select().from(chatbotsConfig).orderBy(asc(chatbotsConfig.createdAt));
  res.json(rows);
});

// GET /api/admin2/chatbots/:id
router.get("/:id", requireAdmin("viewer"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select().from(chatbotsConfig).where(eq(chatbotsConfig.id, id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(row);
});

// POST /api/admin2/chatbots
router.post("/", requireAdmin("editor"), async (req, res) => {
  const parsed = ChatbotSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const [row] = await db.insert(chatbotsConfig).values(parsed.data).returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "create",
    entityType: "chatbot",
    entityId: row.id,
    metadata: { name: row.name, slug: row.slug },
    req,
  });
  res.status(201).json(row);
});

// PATCH /api/admin2/chatbots/:id
router.patch("/:id", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const parsed = UpdateChatbotSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const [row] = await db
    .update(chatbotsConfig)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(eq(chatbotsConfig.id, id))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "update",
    entityType: "chatbot",
    entityId: row.id,
    metadata: { fields: Object.keys(parsed.data) },
    req,
  });
  res.json(row);
});

// DELETE /api/admin2/chatbots/:id
router.delete("/:id", requireAdmin("superadmin"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [deleted] = await db.delete(chatbotsConfig).where(eq(chatbotsConfig.id, id)).returning();
  if (!deleted) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "delete",
    entityType: "chatbot",
    entityId: id,
    metadata: { name: deleted.name },
    req,
  });
  res.status(204).end();
});

// POST /api/admin2/chatbots/:id/duplicate
router.post("/:id/duplicate", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [original] = await db.select().from(chatbotsConfig).where(eq(chatbotsConfig.id, id));
  if (!original) { res.status(404).json({ error: "Not found" }); return; }
  const { id: _id, createdAt: _c, updatedAt: _u, ...rest } = original;
  const newSlug = `${rest.slug}-copy-${Date.now().toString(36)}`;
  const [copy] = await db
    .insert(chatbotsConfig)
    .values({ ...rest, name: `${rest.name} (copy)`, slug: newSlug })
    .returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "duplicate",
    entityType: "chatbot",
    entityId: copy.id,
    metadata: { originalId: id, newSlug },
    req,
  });
  res.status(201).json(copy);
});

// POST /api/admin2/chatbots/:id/toggle
router.post("/:id/toggle", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [existing] = await db.select().from(chatbotsConfig).where(eq(chatbotsConfig.id, id));
  if (!existing) { res.status(404).json({ error: "Not found" }); return; }
  const [row] = await db
    .update(chatbotsConfig)
    .set({ isActive: !existing.isActive, updatedAt: new Date() })
    .where(eq(chatbotsConfig.id, id))
    .returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: row.isActive ? "enable" : "disable",
    entityType: "chatbot",
    entityId: row.id,
    metadata: { name: row.name },
    req,
  });
  res.json(row);
});

export default router;
