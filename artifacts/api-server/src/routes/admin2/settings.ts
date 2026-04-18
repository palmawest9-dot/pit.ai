import { Router } from "express";
import { z } from "zod/v4";
import { eq } from "drizzle-orm";
import { db, appSettings } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { logAudit } from "../../lib/audit";

const router = Router();

// GET /api/admin2/settings — returns all settings as { key: value } map
router.get("/", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db.select().from(appSettings);
  const result: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      result[row.settingKey] = JSON.parse(row.settingValueJson);
    } catch {
      result[row.settingKey] = row.settingValueJson;
    }
  }
  res.json(result);
});

// PUT /api/admin2/settings/:key — upsert a single setting
const UpsertSettingSchema = z.object({
  value: z.unknown(),
});
router.put("/:key", requireAdmin("editor"), async (req, res) => {
  const key = String(req.params.key ?? "");
  if (!key || !/^[a-zA-Z0-9._-]+$/.test(key)) {
    res.status(400).json({ error: "Invalid setting key" });
    return;
  }
  const parsed = UpsertSettingSchema.safeParse(req.body);
  if (!parsed.success) { res.status(400).json({ error: "Body must contain { value }." }); return; }
  const valueJson = JSON.stringify(parsed.data.value);
  const existing = await db.select().from(appSettings).where(eq(appSettings.settingKey, key));
  if (existing.length > 0) {
    await db
      .update(appSettings)
      .set({ settingValueJson: valueJson, updatedAt: new Date() })
      .where(eq(appSettings.settingKey, key));
  } else {
    await db.insert(appSettings).values({ settingKey: key, settingValueJson: valueJson });
  }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "update_setting",
    entityType: "app_setting",
    entityId: key,
    metadata: {},
    req,
  });
  res.json({ key, value: parsed.data.value });
});

// DELETE /api/admin2/settings/:key
router.delete("/:key", requireAdmin("superadmin"), async (req, res) => {
  const key = String(req.params.key ?? "");
  const [deleted] = await db
    .delete(appSettings)
    .where(eq(appSettings.settingKey, key))
    .returning();
  if (!deleted) { res.status(404).json({ error: "Not found" }); return; }
  await logAudit({
    adminUserId: req.adminUserId ?? null,
    action: "delete_setting",
    entityType: "app_setting",
    entityId: key,
    metadata: {},
    req,
  });
  res.status(204).end();
});

export default router;
