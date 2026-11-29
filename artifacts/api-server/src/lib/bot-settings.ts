import { eq } from "drizzle-orm";
import { db, appSettings } from "@workspace/db";

const BOT_MEMORY_KEY = "bot.memory_enabled";

export async function getJsonSetting(key: string): Promise<unknown> {
  const [row] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.settingKey, key));
  if (!row) return null;
  try {
    return JSON.parse(row.settingValueJson);
  } catch {
    return null;
  }
}

export async function setJsonSetting(key: string, value: unknown): Promise<void> {
  const json = JSON.stringify(value);
  const [existing] = await db
    .select()
    .from(appSettings)
    .where(eq(appSettings.settingKey, key));
  if (existing) {
    await db
      .update(appSettings)
      .set({ settingValueJson: json, updatedAt: new Date() })
      .where(eq(appSettings.settingKey, key));
  } else {
    await db
      .insert(appSettings)
      .values({ settingKey: key, settingValueJson: json });
  }
}

/**
 * Global toggle for bot per-user memory injection.
 * Defaults to TRUE (memory enabled) when no setting row exists.
 */
export async function getBotMemoryEnabled(): Promise<boolean> {
  const v = await getJsonSetting(BOT_MEMORY_KEY);
  return v !== false;
}

export async function setBotMemoryEnabled(enabled: boolean): Promise<void> {
  await setJsonSetting(BOT_MEMORY_KEY, enabled);
}
