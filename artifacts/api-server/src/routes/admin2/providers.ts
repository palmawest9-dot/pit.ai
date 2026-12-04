import { Router } from "express";
import { z } from "zod/v4";
import { eq, asc } from "drizzle-orm";
import { db, aiProviders } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { logAudit } from "../../lib/audit";
import { encryptKey, decryptKey, maskKey } from "../../lib/crypto";
import { normalizeProviderBaseUrl } from "../../lib/provider-url";
import { filterModelsForProvider } from "../../lib/model-catalogue";
import { PROBE_SETTING_PREFIX, servedModelsForRow, storedProbes, unlistedModelsForRow } from "../../lib/model-availability";
import { setJsonSetting } from "../../lib/bot-settings";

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

// A PATCH may clear a stored key: `apiKey: null` (or an empty string) means
// "remove the key", which the handler writes as a null column. Create still
// needs a real value, so its schema keeps min(1).
const UpdateProviderSchema = CreateProviderSchema.partial().extend({
  apiKey: z.string().nullable().optional(),
});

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
  const probes = await storedProbes();
  res.json(
    await Promise.all(
      rows.map(async (r) => {
        const probe = probes.get(r.id) ?? null;
        // `models` is everything saved for this key; `servedModels` is what the
        // key lists right now. The card and the chat picker both read the
        // served list, so their counts cannot disagree.
        return {
          ...safeProvider(r),
          servedModels: servedModelsForRow(r, probe),
          unlistedModels: unlistedModelsForRow(r, probe),
          tier: await providerTier(r),
        };
      })
    )
  );
});

// GET /api/admin2/providers/models
//
// The model names this deployment currently offers, for the chat model picker.
// No key material or base URL leaves the server. Registered before "/:id" so
// Express does not read "models" as an id.
router.get("/models", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db.select().from(aiProviders).orderBy(asc(aiProviders.createdAt));
  const probes = await storedProbes();
  const feed = await Promise.all(
    rows
      // Only providers that actually hold a key contribute models. With no key a
      // provider shows just its seeded rows in the chat picker.
      .filter((r) => r.isActive && r.apiKeyEncrypted)
      .map(async (r) => {
        // Filtered on read as well as on write, so a row that was filled before
        // the catalogue filter existed stops offering other providers' models.
        // Only ids the key's own endpoint listed are offered: a saved model the
        // key no longer lists would fail at send time.
        const probe = probes.get(r.id) ?? null;
        const models = servedModelsForRow(r, probe);
        return {
          id: r.id,
          providerName: r.providerName,
          label: r.label,
          models,
          unlistedModels: unlistedModelsForRow(r, probe),
          defaultModel: models.includes(r.defaultModel) ? r.defaultModel : models[0] ?? "",
          tier: await providerTier(r),
          probe,
        };
      })
  );
  res.json(feed);
});

// GET /api/admin2/providers/availability
//
// Which provider families this deployment can answer at all: a row that holds a
// key, plus a family served by the server's own environment. The chat picker
// hides a seeded model whose family is not in this list, so removing the OpenAI
// key removes GPT-4o from the rail instead of leaving a dead option.
router.get("/availability", requireAdmin("viewer"), async (_req, res) => {
  const rows = await db.select().from(aiProviders).orderBy(asc(aiProviders.createdAt));
  const providers = rows
    .filter((r) => r.isActive && r.apiKeyEncrypted)
    .map((r) => r.providerName.trim().toLowerCase());
  const env: string[] = [];
  if (process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY) env.push("anthropic");
  if (process.env.AI_INTEGRATIONS_OPENAI_API_KEY) env.push("openai");
  if (process.env.AI_INTEGRATIONS_GEMINI_API_KEY) env.push("gemini");
  if (process.env.OPENROUTER_API_KEY) env.push("openrouter");
  res.json({ providers, env });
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
  // `.partial()` keeps the create defaults, so parsing a body that only carries
  // `baseUrl` still yields `models: []`. Writing that back erased every saved
  // model when someone edited a base URL. Copy only the fields actually sent.
  const sent = new Set(Object.keys((req.body ?? {}) as Record<string, unknown>));
  const updates: Partial<typeof aiProviders.$inferInsert> = { updatedAt: new Date() };
  if (sent.has("providerName")) updates.providerName = rest.providerName;
  if (sent.has("label")) updates.label = rest.label;
  if (sent.has("baseUrl")) updates.baseUrl = rest.baseUrl;
  if (sent.has("defaultModel")) updates.defaultModel = rest.defaultModel;
  if (sent.has("models")) updates.models = rest.models;
  if (sent.has("isActive")) updates.isActive = rest.isActive;
  if (sent.has("notes")) updates.notes = rest.notes;
  const keyCleared = apiKey !== undefined && !apiKey?.trim();
  if (apiKey !== undefined) {
    updates.apiKeyEncrypted = keyCleared ? null : encryptKey(apiKey!.trim());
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
    metadata: { fields: Object.keys(rest), ...(keyCleared ? { keyCleared: true } : {}) },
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
// Probes the provider's model-list endpoint so the keyring can report every
// model the key actually unlocks.
//
// A key can be pointed at the provider's own API or at an OpenAI-compatible
// proxy that serves its real catalogue on a different path and auth scheme than
// the provider native one (a proxy row stored as "anthropic" answering only 5
// models at `/models` while `/v1/models` with a bearer token lists the lot).
// So the probe tries each plausible URL with each auth scheme the family uses,
// follows pagination, and returns the union of every id it saw. It never invents
// ids: anything not returned by the provider is not listed.
function modelListUrls(providerName: string, baseUrl: string): string[] {
  const base = normalizeProviderBaseUrl(providerName, baseUrl).trim().replace(/\/+$/, "");
  const urls: string[] = [];
  const add = (url: string) => {
    if (url && !urls.includes(url)) urls.push(url);
  };
  add(`${base}/models`);
  if (!/\/v\d+(\.\d+)?$/.test(base)) add(`${base}/v1/models`);
  try {
    const { origin } = new URL(base);
    add(`${origin}/v1/models`);
    add(`${origin}/models`);
  } catch {
    // The stored URL is not absolute, so the direct candidates are all we have.
  }
  return urls;
}

function authHeaderVariants(
  providerName: string,
  apiKey: string | null
): Array<Record<string, string>> {
  if (!apiKey) return [{}];
  const bearer = { Authorization: `Bearer ${apiKey}` };
  if (providerName === "anthropic") {
    return [{ "x-api-key": apiKey, "anthropic-version": "2023-06-01" }, bearer];
  }
  return [bearer];
}

export function extractModelIds(body: unknown): string[] {
  const ids: string[] = [];
  const push = (raw: unknown) => {
    if (typeof raw !== "string" || raw.length === 0) return;
    const id = raw.trim().replace(/^models\//, "");
    if (id.length > 0 && !ids.includes(id)) ids.push(id);
  };
  const pushEntries = (entries: unknown[]) => {
    for (const entry of entries) {
      if (typeof entry === "string") {
        push(entry);
        continue;
      }
      if (!entry || typeof entry !== "object") continue;
      const item = entry as { id?: unknown; name?: unknown; model?: unknown };
      push(item.id ?? item.model ?? item.name);
    }
  };
  // Some proxies answer with a bare top-level array (spec §3c).
  if (Array.isArray(body)) {
    pushEntries(body);
    return ids.sort((a, b) => a.localeCompare(b));
  }
  if (!body || typeof body !== "object") return ids;
  const record = body as { data?: unknown; models?: unknown; result?: unknown };
  if (Array.isArray(record.data)) pushEntries(record.data);
  if (Array.isArray(record.models)) pushEntries(record.models);
  const result = record.result;
  if (result && typeof result === "object") {
    const nested = result as { data?: unknown; models?: unknown };
    if (Array.isArray(nested.data)) pushEntries(nested.data);
    if (Array.isArray(nested.models)) pushEntries(nested.models);
  }
  return ids.sort((a, b) => a.localeCompare(b));
}

/** Next page for the two pagination schemes the model endpoints use. */
function nextPageUrl(url: string, body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const record = body as { has_more?: unknown; last_id?: unknown; after?: unknown; links?: unknown };
  const links = record.links;
  if (links && typeof links === "object") {
    const next = (links as { next?: unknown }).next;
    if (typeof next === "string" && next.length > 0) return next;
  }
  if (record.has_more === true) {
    const cursor = typeof record.last_id === "string" ? record.last_id : record.after;
    if (typeof cursor === "string" && cursor.length > 0) {
      const next = new URL(url);
      next.searchParams.set("after_id", cursor);
      next.searchParams.set("limit", "1000");
      return next.toString();
    }
  }
  return null;
}

interface ModelProbe {
  reachable: boolean;
  status?: number;
  url: string;
  models: string[];
  /** How many ids the endpoint listed before filtering. */
  listed: number;
  /** Ids the endpoint listed that this provider does not ship (see model-catalogue). */
  ignored: string[];
  /** Which candidate URL answered with how many ids — shown by the Test panel. */
  sources: Array<{ url: string; count: number }>;
  error?: string;
}

/** Remember what a key's own endpoint listed, so every view agrees on it. */
export async function rememberProbe(rowId: number, probe: ModelProbe): Promise<void> {
  await setJsonSetting(`${PROBE_SETTING_PREFIX}${rowId}`, {
    at: new Date().toISOString(),
    listed: probe.listed,
    usable: probe.models.length,
    ignored: probe.ignored,
    ok: probe.reachable,
    status: probe.status,
    // The ids themselves: the card and the picker offer exactly this list.
    models: probe.models,
  });
}

const PROBE_BUDGET_MS = 15_000;
const PROBE_PAGE_LIMIT = 6;

async function fetchModelPage(url: string, headers: Record<string, string>) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(url, { method: "GET", headers, signal: controller.signal });
    const body = response.ok ? await response.json().catch(() => null) : null;
    return { status: response.status, ok: response.ok, body };
  } finally {
    clearTimeout(timeout);
  }
}

export interface ProbeTarget {
  providerName: string;
  baseUrl: string;
  apiKey: string | null;
}

export async function probeModelList(target: ProbeTarget): Promise<ModelProbe> {
  const urls = modelListUrls(target.providerName, target.baseUrl);
  const apiKey = target.apiKey;

  const models: string[] = [];
  const sources: Array<{ url: string; count: number }> = [];
  const deadline = Date.now() + PROBE_BUDGET_MS;
  let answered = false;
  let status: number | undefined;
  let error: string | undefined;
  let rejected: number | undefined;
  let lastFailure: number | undefined;

  outer: for (const url of urls) {
    for (const headers of authHeaderVariants(target.providerName, apiKey)) {
      if (Date.now() > deadline) break outer;
      let pageUrl: string | null = url;
      let count = 0;
      for (let page = 0; pageUrl && page < PROBE_PAGE_LIMIT; page += 1) {
        if (Date.now() > deadline) break;
        let result: Awaited<ReturnType<typeof fetchModelPage>>;
        try {
          result = await fetchModelPage(pageUrl, headers);
        } catch (err) {
          if (!answered) error = err instanceof Error ? err.message : "Connection failed";
          break;
        }
        // A 401/403 is the key being refused, not a reachable provider: it must
        // come back as a failure so the screen can show it in red.
        if (!result.ok) {
          lastFailure = result.status;
          if (!answered) {
            if (result.status === 401 || result.status === 403) {
              rejected = result.status;
              error = `HTTP ${result.status} — the provider rejected this key`;
            } else {
              error = `HTTP ${result.status} from ${pageUrl}`;
            }
          }
          break;
        }
        answered = true;
        // Only a page that answered describes the probe: a later 404 on another
        // spelling (the /models fallback) must not turn a 200 into "HTTP 404".
        status = result.status;
        const ids = extractModelIds(result.body);
        for (const id of ids) if (!models.includes(id)) models.push(id);
        count += ids.length;
        pageUrl = nextPageUrl(pageUrl, result.body);
      }
      if (count > 0) sources.push({ url, count });
    }
  }

  models.sort((a, b) => a.localeCompare(b));
  const kept = filterModelsForProvider(target.providerName, models);
  const keptLower = new Set(kept.map((m) => m.toLowerCase()));
  const ignored = models.filter((m) => !keptLower.has(m.toLowerCase()));
  const best = sources.reduce<{ url: string; count: number } | undefined>(
    (acc, source) => (!acc || source.count > acc.count ? source : acc),
    undefined
  );
  return {
    reachable: answered,
    status: answered ? status : (rejected ?? lastFailure),
    url: best?.url ?? urls[0] ?? "",
    models: kept,
    listed: models.length,
    ignored,
    sources,
    error: answered ? undefined : error ?? "Connection failed",
  };
}

async function probeProviderModels(row: typeof aiProviders.$inferSelect): Promise<ModelProbe> {
  let apiKey: string | null = null;
  if (row.apiKeyEncrypted) {
    try {
      apiKey = decryptKey(row.apiKeyEncrypted);
    } catch {
      // Probing without the key would test the anonymous `/models` answer and
      // report it as if this key worked. Chat cannot use an unreadable key
      // either, so the test says the same thing the send would.
      return {
        reachable: false,
        status: undefined,
        url: "",
        models: [],
        listed: 0,
        ignored: [],
        sources: [],
        error: "The stored key cannot be read — save it again on this card.",
      };
    }
  }
  return probeModelList({ providerName: row.providerName, baseUrl: row.baseUrl, apiKey });
}

/* ---------- OpenRouter key tier ---------- */

export type KeyTier = "free" | "paid" | "unknown";

/**
 * Whether an OpenRouter key is on the free tier, decided by probing the provider
 * with the key stored in the database row (the same key the model probe uses).
 *
 * The answer is held in a short-lived server cache keyed by row id + updatedAt
 * rather than a new column: the key's own `is_free_tier` is authoritative, the
 * call is cheap, and this deployment takes no schema change for it.
 */
const TIER_TTL_MS = 10 * 60_000;
const TIER_FAIL_TTL_MS = 60_000;
const tierCache = new Map<string, { tier: KeyTier; checkedAt: number }>();

export async function probeOpenRouterTier(baseUrl: string, apiKey: string): Promise<KeyTier> {
  const base = baseUrl.trim().replace(/\/+$/, "");
  const candidates = [`${base}/auth/key`];
  try {
    const { origin } = new URL(base);
    const canonical = `${origin}/api/v1/auth/key`;
    if (!candidates.includes(canonical)) candidates.push(canonical);
  } catch {
    // Not absolute: the stored base is the only candidate.
  }

  for (const url of candidates) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, {
        method: "GET",
        headers: { Authorization: `Bearer ${apiKey}` },
        signal: controller.signal,
      });
      if (!response.ok) continue;
      const body = (await response.json().catch(() => null)) as
        | { data?: { is_free_tier?: unknown } }
        | null;
      const flag = body?.data?.is_free_tier;
      if (flag === true) return "free";
      if (flag === false) return "paid";
    } catch {
      // Try the next candidate, then fall back to "unknown".
    } finally {
      clearTimeout(timeout);
    }
  }
  return "unknown";
}

async function providerTier(row: typeof aiProviders.$inferSelect): Promise<KeyTier | undefined> {
  if (row.providerName.toLowerCase() !== "openrouter" || !row.apiKeyEncrypted) return undefined;
  const cacheKey = `${row.id}:${row.updatedAt.toISOString()}`;
  const cached = tierCache.get(cacheKey);
  const ttl = cached?.tier === "unknown" ? TIER_FAIL_TTL_MS : TIER_TTL_MS;
  if (cached && Date.now() - cached.checkedAt < ttl) return cached.tier;

  let apiKey: string | null = null;
  try {
    apiKey = decryptKey(row.apiKeyEncrypted);
  } catch {
    apiKey = null;
  }
  if (!apiKey) return "unknown";
  const tier = await probeOpenRouterTier(row.baseUrl, apiKey);
  tierCache.set(cacheKey, { tier, checkedAt: Date.now() });
  return tier;
}

router.post("/:id/test", requireAdmin("editor"), async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isFinite(id)) { res.status(400).json({ error: "Invalid id" }); return; }
  const [row] = await db.select().from(aiProviders).where(eq(aiProviders.id, id));
  if (!row) { res.status(404).json({ error: "Not found" }); return; }
  // Nothing to test without a key: never probe with an empty one and report the
  // provider's 401 as if the connection had worked.
  if (!row.apiKeyEncrypted) {
    res.json({ ok: false, noKey: true, error: "No key stored for this provider — save one first." });
    return;
  }
  const probe = await probeProviderModels(row);
  await rememberProbe(row.id, probe);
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
    res.json({ ok: false, status: probe.status, error: probe.error });
    return;
  }
  res.json({
    ok: true,
    status: probe.status,
    url: probe.url,
    models: probe.models,
    listed: probe.listed,
    ignored: probe.ignored,
    dropped: probe.ignored.length,
    sources: probe.sources,
    modelCount: probe.models.length,
    tier: await providerTier(row),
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
  await rememberProbe(row.id, probe);
  const found = probe.models;
  // A gateway key answers one combined list. Keep only what this provider really
  // ships. Nothing saved is deleted: a key that stops listing a model (or a key
  // that is replaced) must not silently lose models the user added, and the
  // probe decides what is *offered* while the row keeps what is *saved*.
  if (found.length === 0) {
    await logAudit({
      adminUserId: req.adminUserId ?? null,
      action: "discover_models",
      entityType: "ai_provider",
      entityId: row.id,
      metadata: probe.reachable
        ? { ok: false, status: probe.status, modelCount: 0, listed: probe.listed, kept: row.models.length }
        : { ok: false, error: probe.error, kept: row.models.length },
      req,
    });
    res.json({
      ok: false,
      status: probe.status,
      error: probe.reachable
        ? `The provider answered HTTP ${probe.status ?? "?"} with ${probe.listed} model id${probe.listed === 1 ? "" : "s"}, none of which this provider ships`
        : probe.error ?? "Provider unreachable",
      models: [],
      modelCount: 0,
      listed: probe.listed,
      ignored: probe.ignored,
      added: [],
      saved: row.models,
      unlisted: filterModelsForProvider(row.providerName, row.models),
    });
    return;
  }

  // The key's own list decides what is offered; the row keeps the union so a
  // later key that lists the model again brings it back without re-adding it.
  const foundLower = new Set(found.map((m) => m.toLowerCase()));
  const added = found.filter((m) => !row.models.some((s) => s.toLowerCase() === m.toLowerCase()));
  const merged = [
    ...row.models,
    ...found.filter((m) => !row.models.some((s) => s.toLowerCase() === m.toLowerCase())),
  ];
  const dropped = row.models.filter((m) => !foundLower.has(m.toLowerCase())).length;
  const servedNow = merged.filter((m) => foundLower.has(m.toLowerCase()));
  const defaultModel =
    row.defaultModel && servedNow.some((m) => m.toLowerCase() === row.defaultModel.toLowerCase())
      ? servedNow.find((m) => m.toLowerCase() === row.defaultModel.toLowerCase()) ?? servedNow[0]
      : servedNow[0] ?? row.defaultModel;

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
    metadata: {
      ok: true,
      status: probe.status,
      modelCount: found.length,
      added: added.length,
      dropped,
    },
    req,
  });
  res.json({
    ok: true,
    status: probe.status,
    // `models` is what the key lists and therefore what the picker offers;
    // `saved` keeps the union so an unlisted model is named, not lost.
    models: servedNow,
    modelCount: servedNow.length,
    listed: probe.listed,
    ignored: probe.ignored,
    dropped,
    added,
    saved,
    unlisted: saved.filter((m) => !servedNow.some((s) => s.toLowerCase() === m.toLowerCase())),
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
