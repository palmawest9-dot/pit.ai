/**
 * One answer to "which models can this deployment answer with right now".
 *
 * The keyring card, the chat picker and the chat route all read from here, so a
 * model count can never disagree with the list beside it. A provider row keeps
 * every model ever saved for it, and every one of those is offered while the key
 * lists at least one model of that brand. A gateway's `/models` list is often
 * partial (it answered 2 of 6 Claude ids and still routed Opus), so a partial
 * list only adds a "not listed now" note — it never silently drops models the
 * person had. Only a key that lists ids and ships *none* of this brand is
 * treated as unable to route that brand at all. Nothing is deleted, so
 * restoring a key restores the models with it.
 */
import { like, and, eq } from "drizzle-orm";
import { db, appSettings, aiProviders } from "@workspace/db";
import { filterModelsForProvider } from "./model-catalogue.js";

export const PROBE_SETTING_PREFIX = "provider-probe:";

/** What the last discovery/test saw on a key's own model endpoint. */
export interface StoredProbe {
  at?: string;
  /** Ids the endpoint listed before the brand catalogue was applied. */
  listed?: number;
  /** How many of those this provider really ships. */
  usable?: number;
  /** Ids the endpoint listed that this provider does not ship. */
  ignored?: string[];
  ok?: boolean;
  status?: number;
  /** The ids this provider's key listed, in the endpoint's order. */
  models?: string[];
}

/** The ids the key listed, or null when there is no usable probe record. */
export function probedModelIds(probe: StoredProbe | null | undefined): string[] | null {
  if (!probe || probe.ok !== true) return null;
  if (!Array.isArray(probe.models)) return null;
  if (typeof probe.listed !== "number" || probe.listed <= 0) return null;
  return probe.models;
}

type ProviderRow = typeof aiProviders.$inferSelect;

/** The stored models this provider can serve now, in the row's own order. */
export function servedModelsForRow(
  row: Pick<ProviderRow, "providerName" | "models">,
  probe: StoredProbe | null | undefined
): string[] {
  const saved = filterModelsForProvider(row.providerName, row.models);
  const listed = probedModelIds(probe);
  // No usable probe: offer what was saved. A partial list still routes models
  // it did not mention, so it must not remove any. An empty list from a key that
  // did answer means the key ships nothing of this brand — offer nothing.
  if (!listed) return saved;
  return listed.length === 0 ? [] : saved;
}

/**
 * Saved models the key does not list right now. They are still offered — a
 * gateway's list is partial — and the key card names them so the gap is visible.
 */
export function unlistedModelsForRow(
  row: Pick<ProviderRow, "providerName" | "models">,
  probe: StoredProbe | null | undefined
): string[] {
  const listed = probedModelIds(probe);
  if (!listed) return [];
  const byKey = new Set(listed.map((id) => id.trim().toLowerCase()));
  return filterModelsForProvider(row.providerName, row.models).filter(
    (id) => !byKey.has(id.trim().toLowerCase())
  );
}

export async function storedProbes(): Promise<Map<number, StoredProbe>> {
  const rows = await db
    .select()
    .from(appSettings)
    .where(like(appSettings.settingKey, `${PROBE_SETTING_PREFIX}%`));
  const map = new Map<number, StoredProbe>();
  for (const row of rows) {
    const id = Number(row.settingKey.slice(PROBE_SETTING_PREFIX.length));
    if (!Number.isFinite(id)) continue;
    try {
      map.set(id, JSON.parse(row.settingValueJson) as StoredProbe);
    } catch {
      // A corrupt probe record just means no note on the card.
    }
  }
  return map;
}

/** Keyed, active provider rows with the last probe beside each one. */
export async function servingIndex(): Promise<
  Array<{ row: ProviderRow; probe: StoredProbe | null; served: string[]; unlisted: string[] }>
> {
  const [rows, probes] = await Promise.all([
    db
      .select()
      .from(aiProviders)
      .where(and(eq(aiProviders.isActive, true)))
      .orderBy(aiProviders.id),
    storedProbes(),
  ]);
  return rows
    .filter((row) => row.apiKeyEncrypted)
    .map((row) => {
      const probe = probes.get(row.id) ?? null;
      return {
        row,
        probe,
        served: servedModelsForRow(row, probe),
        unlisted: unlistedModelsForRow(row, probe),
      };
    });
}

/**
 * The model a chat should open on. A chat that opens on a model its key cannot
 * route shows an error on the first message, so fall back to the preferred
 * default (or the first model any key serves) instead.
 */
export async function pickUsableModel(wanted?: string | null): Promise<string> {
  const index = await servingIndex();
  const served = new Set<string>();
  for (const entry of index) for (const id of entry.served) served.add(id.trim().toLowerCase());
  const trimmed = (wanted ?? "").trim();
  if (trimmed && served.has(trimmed.toLowerCase())) return trimmed;
  const preferred = process.env.DEFAULT_CHAT_MODEL?.trim() || "claude-sonnet-4-6";
  if (served.has(preferred.toLowerCase())) {
    // Keep the provider's own spelling of the id.
    for (const entry of index) {
      const match = entry.served.find((id) => id.trim().toLowerCase() === preferred.toLowerCase());
      if (match) return match;
    }
    return preferred;
  }
  for (const entry of index) if (entry.served.length > 0) return entry.served[0];
  return trimmed || preferred;
}
