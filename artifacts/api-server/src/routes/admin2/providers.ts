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

// GET /api/admin2/providers/models
//
// The model names this deployment currently offers, for the chat model picker.
// No key material or base URL leaves the server. Registered before "/:id" so
// Express does not read "models" as an id.
router.get("/models", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db.select().from(aiProviders).orderBy(asc(aiProviders.createdAt));
  res.json(
    rows
      .filter((r) => r.isActive && (r.models.length > 0 || r.apiKeyEncrypted))
      .map((r) => ({
        id: r.id,
        providerName: r.providerName,
        label: r.label,
        models: r.models,
        defaultModel: r.defaultModel,
      }))
  );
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

interface ModelProbe {
  reachable: boolean;
  status?: number;
  url: string;
  models: string[];
  error?: string;
}

async function probeProviderModels(row: typeof aiProviders.$inferSelect): Promise<ModelProbe> {
  const url = normalizeProviderBaseUrl(row.providerName, row.baseUrl).replace(/\/$/, "") + "/models";
  let apiKey: string | null = null;
  if (row.apiKeyEncrypted) {
    try {
      apiKey = decryptKey(row.apiKeyEncrypted);
    } catch {
      apiKey = null;
    }
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: providerHeaders(row.providerName, apiKey),
      signal: controller.signal,
    });
    // Any HTTP response means the server is reachable — only network failures are "unreachable"
    let models: string[] = [];
    if (response.ok) {
      try {
        models = extractModelIds(await response.json());
      } catch {
        models = [];
      }
    }
    return { reachable: true, status: response.status, url, models };
  } catch (err: unknown) {
    return {
      reachable: false,
      url,
      models: [],
      error: err instanceof Error ? err.message : "Connection failed",
    };
  } finally {
    clearTimeout(timeout);
  }
}

router.post("/:id/test", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select().from(aiProviders).where(eq(aiProviders.id, id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  const probe = await probeProviderModels(row);
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "test_connection",
    entityType: "ai_provider",
    entityId: row.id,
    metadata: probe.reachable
      ? { status: probe.status, ok: true, modelCount: probe.models.length }
      : { ok: false, error: probe.error },
    req,
  });
  if (!probe.reachable) {
    res.json({ ok: false, error: probe.error });
    return;
  }
  res.json({
    ok: true,
    status: probe.status,
    url: probe.url,
    models: probe.models,
    modelCount: probe.models.length,
  });
});

// POST /api/admin2/providers/:id/discover
//
// When a key is saved the client calls this straight away: it lists the models
// the key unlocks through the provider's `/models` endpoint and merges them into
// the stored list, so the chat model picker offers them without a manual test.
// A failure never touches the saved key or the existing model list.
router.post("/:id/discover", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select().from(aiProviders).where(eq(aiProviders.id, id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }

  const probe = await probeProviderModels(row);
  const found = probe.models;
  if (found.length === 0) {
    await logAudit({
      adminUserId: req.adminUserId ?? null,
      action: "discover_models",
      entityType: "ai_provider",
      entityId: row.id,
      metadata: probe.reachable
        ? { ok: false, status: probe.status, modelCount: 0, kept: row.models.length }
        : { ok: false, error: probe.error, kept: row.models.length },
      req,
    });
    res.json({
      ok: false,
      status: probe.status,
      error: probe.reachable
        ? `The provider answered HTTP ${probe.status ?? "?"} without a model list`
        : probe.error ?? "Provider unreachable",
      models: [],
      modelCount: 0,
      added: [],
      saved: row.models,
    });
    return;
  }

  const merged = [...row.models];
  const added: string[] = [];
  for (const model of found) {
    if (!merged.includes(model)) {
      merged.push(model);
      added.push(model);
    }
  }
  const defaultModel =
    row.defaultModel && merged.includes(row.defaultModel) ? row.defaultModel : merged[0];

  let saved = row.models;
  if (added.length > 0 || defaultModel !== row.defaultModel) {
    const [updated] = await db
      .update(aiProviders)
      .set({ models: merged, defaultModel, updatedAt: new Date() })
      .where(eq(aiProviders.id, id))
      .returning();
    saved = updated?.models ?? merged;
  }

  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "discover_models",
    entityType: "ai_provider",
    entityId: row.id,
    metadata: { ok: true, status: probe.status, modelCount: found.length, added: added.length },
    req,
  });
  res.json({
    ok: true,
    status: probe.status,
    models: found,
    modelCount: found.length,
    added,
    saved,
  });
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
