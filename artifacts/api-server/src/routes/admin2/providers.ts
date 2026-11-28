import { Router } from "express";
import { z } from "zod/v4";
import { eq, asc } from "drizzle-orm";
import { db, aiProviders } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { logAudit } from "../../lib/audit";
import { encryptKey, decryptKey, maskKey } from "../../lib/crypto";
import { normalizeProviderBaseUrl } from "../../lib/provider-url";

const router = Router();

// Zod schemas
const CreateProviderSchema = z.object({
  providerName: z.string().min(1).max(64),
  label: z.string().min(1).max(128),
  baseUrl: z.string().url(),
  apiKey: z.string().min(1).optional(),
  defaultModel: z.string().max(128).default(""),
  models: z.array(z.string().max(128)).default([]),
  isActive: z.boolean().default(true),
  notes: z.string().max(2000).default(""),
});

const UpdateProviderSchema = CreateProviderSchema.partial();

function safeProvider(row: typeof aiProviders.$inferSelect, includeDecrypted = false) {
  const { apiKeyEncrypted, ...rest } = row;
  let maskedKey: string | null = null;
  if (apiKeyEncrypted) {
    try {
      const plain = decryptKey(apiKeyEncrypted);
      maskedKey = includeDecrypted ? plain : maskKey(plain);
    } catch {
      maskedKey = "****";
    }
  }
  return { ...rest, baseUrl: normalizeProviderBaseUrl(row.providerName, row.baseUrl), apiKeyMasked: maskedKey };
}

// GET /api/admin2/providers
router.get("/", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db.select().from(aiProviders).orderBy(asc(aiProviders.createdAt));
  res.json(rows.map((r) => safeProvider(r)));
});

// GET /api/admin2/providers/:id
router.get("/:id", requireAdmin("viewer"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select().from(aiProviders).where(eq(aiProviders.id, id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  res.json(safeProvider(row));
});

// POST /api/admin2/providers
router.post("/", requireAdmin("editor"), async (req, res) => {
  const parsed = CreateProviderSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const { apiKey, ...rest } = parsed.data;
  const apiKeyEncrypted = apiKey ? encryptKey(apiKey) : null;
  const [row] = await db
    .insert(aiProviders)
    .values({ ...rest, apiKeyEncrypted })
    .returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "create",
    entityType: "ai_provider",
    entityId: row.id,
    metadata: { providerName: row.providerName },
    req,
  });
  res.status(201).json(safeProvider(row));
});

// PATCH /api/admin2/providers/:id
router.patch("/:id", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const parsed = UpdateProviderSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: parsed.error.message }); return; }
  const { apiKey, ...rest } = parsed.data;
  const updates: Partial<typeof aiProviders.$inferInsert> = { ...rest, updatedAt: new Date() };
  if (apiKey !== undefined) {
    updates.apiKeyEncrypted = apiKey ? encryptKey(apiKey) : null;
  }
  const [row] = await db
    .update(aiProviders)
    .set(updates)
    .where(eq(aiProviders.id, id))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "update",
    entityType: "ai_provider",
    entityId: row.id,
    metadata: { fields: Object.keys(rest) },
    req,
  });
  res.json(safeProvider(row));
});

// DELETE /api/admin2/providers/:id
router.delete("/:id", requireAdmin("superadmin"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [deleted] = await db.delete(aiProviders).where(eq(aiProviders.id, id)).returning();
  if (!deleted) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "delete",
    entityType: "ai_provider",
    entityId: id,
    metadata: { providerName: deleted.providerName },
    req,
  });
  res.status(204).end();
});

// POST /api/admin2/providers/:id/test
//
// Probes `<baseUrl>/models` with the provider's own auth scheme, so the keyring
// can report how many models the key actually unlocks.
function providerHeaders(providerName: string, apiKey: string | null): Record<string, string> {
  if (!apiKey) return {};
  if (providerName === "anthropic") {
    return { "x-api-key": apiKey, "anthropic-version": "2023-06-01" };
  }
  return { Authorization: `Bearer ${apiKey}` };
}

export function extractModelIds(body: unknown): string[] {
  if (!body || typeof body !== "object") return [];
  const record = body as { data?: unknown; models?: unknown };
  const ids: string[] = [];
  const push = (raw: unknown) => {
    if (typeof raw !== "string" || raw.length === 0) return;
    const id = raw.replace(/^models\//, "");
    if (!ids.includes(id)) ids.push(id);
  };
  if (Array.isArray(record.data)) {
    for (const entry of record.data) {
      push((entry as { id?: unknown })?.id);
    }
  }
  if (Array.isArray(record.models)) {
    for (const entry of record.models) {
      const item = entry as { id?: unknown; name?: unknown };
      push(item?.id ?? item?.name);
    }
  }
  return ids.sort((a, b) => a.localeCompare(b));
}

router.post("/:id/test", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select().from(aiProviders).where(eq(aiProviders.id, id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  try {
    let apiKey: string | null = null;
    if (row.apiKeyEncrypted) {
      apiKey = decryptKey(row.apiKeyEncrypted);
    }
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    const testUrl = normalizeProviderBaseUrl(row.providerName, row.baseUrl).replace(/\/$/, "") + "/models";
    const response = await fetch(testUrl, {
      method: "GET",
      headers: providerHeaders(row.providerName, apiKey),
      signal: controller.signal,
    });
    clearTimeout(timeout);
    // Any HTTP response means the server is reachable — only network failures are "unreachable"
    const reachable = true;
    let models: string[] = [];
    if (response.ok) {
      try {
        models = extractModelIds(await response.json());
      } catch {
        models = [];
      }
    }
    await logAudit({
      adminUserId: req.adminUserId ?? null,
      action: "test_connection",
      entityType: "ai_provider",
      entityId: row.id,
      metadata: { status: response.status, ok: reachable, modelCount: models.length },
      req,
    });
    res.json({ ok: reachable, status: response.status, url: testUrl, models, modelCount: models.length });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : "Connection failed";
    await logAudit({
      adminUserId: req.adminUserId ?? null,
      action: "test_connection",
      entityType: "ai_provider",
      entityId: id,
      metadata: { ok: false, error: msg },
      req,
    });
    res.json({ ok: false, error: msg });
  }
});

// POST /api/admin2/providers/:id/rotate
const RotateKeySchema = z.object({ newApiKey: z.string().min(1) });
router.post("/:id/rotate", requireAdmin("superadmin"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const parsed = RotateKeySchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "newApiKey is required" }); return; }
  const [row] = await db
    .update(aiProviders)
    .set({ apiKeyEncrypted: encryptKey(parsed.data.newApiKey), updatedAt: new Date() })
    .where(eq(aiProviders.id, id))
    .returning();
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "rotate_key",
    entityType: "ai_provider",
    entityId: row.id,
    metadata: { providerName: row.providerName },
    req,
  });
  res.json({ ok: true, apiKeyMasked: maskKey(parsed.data.newApiKey) });
});

// POST /api/admin2/providers/:id/toggle
router.post("/:id/toggle", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [existing] = await db.select().from(aiProviders).where(eq(aiProviders.id, id));
  if (!existing) { res.status(404).json({ error: "Not found" }); return; }
  const [row] = await db
    .update(aiProviders)
    .set({ isActive: !existing.isActive, updatedAt: new Date() })
    .where(eq(aiProviders.id, id))
    .returning();
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: row.isActive ? "enable" : "disable",
    entityType: "ai_provider",
    entityId: row.id,
    metadata: { providerName: row.providerName },
    req,
  });
  res.json(safeProvider(row));
});

export default router;
