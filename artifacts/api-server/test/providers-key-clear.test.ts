import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import http from "node:http";
import { spawn, type ChildProcess } from "node:child_process";
import { eq } from "drizzle-orm";
import {
  db,
  pool,
  users,
  sessions,
  aiProviders,
  adminUsers,
  appSettings,
  chatbotsConfig,
  conversations,
  messages,
} from "@workspace/db";
import { decryptKey, encryptKey } from "../src/lib/crypto.js";
import { filterModelsForProvider } from "../src/lib/model-catalogue.js";
import { servedModelsForRow } from "../src/lib/model-availability.js";
import {
  modelFamily,
  resolveKeyedProviderForModel,
  wireModelId,
} from "../src/lib/provider-key.js";

// Real database, real HTTP: the API is started from src/index.ts against
// DATABASE_URL, an owner session is minted, and the key-clearing contract is
// exercised the way the /keys screen calls it.

process.env.DATABASE_URL ??= "postgresql://ubuntu:ubuntu@localhost:5432/pit_ui";
// Throwaway key for this test process only, generated here and nowhere stored.
process.env.APP_ENCRYPTION_KEY ??= crypto.randomBytes(32).toString("hex");

// A port nothing else can be holding: a leftover server from an earlier run
// would answer /api/healthz and silently receive our requests instead of the
// server started here (with this run's encryption key).
async function freePort(): Promise<number> {
  if (process.env.TEST_PORT) return Number(process.env.TEST_PORT);
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

let PORT = 0;
let BASE = "";
const TOKEN = crypto.randomBytes(32).toString("base64url");
const TOKEN_HASH = crypto.createHash("sha256").update(TOKEN).digest("base64url");
const COOKIE = `pit_session=${TOKEN}`;

let server: ChildProcess;
let providerId: number;
let previousAdmin: { role: "superadmin" | "editor" | "viewer"; isActive: boolean } | undefined;
let ownerUserId: number;
let routerRowId: number | null = null;
let routerPrev: { apiKeyEncrypted: string | null; models: string[]; isActive: boolean } | null = null;
const byokRowIds: number[] = [];
const pollutedIds: number[] = [];
let openrouterKeyPrev: { id: number; apiKeyEncrypted: string | null; isActive: boolean } | null = null;
let openrouterModelsPrev: { id: number; models: string[] } | null = null;

async function patch(id: number, body: unknown, cookie: string | null = COOKIE) {
  const res = await fetch(`${BASE}/api/admin2/providers/${id}`, {
    method: "PATCH",
    headers: cookie
      ? { "content-type": "application/json", cookie }
      : { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

before(async () => {
  PORT = await freePort();
  BASE = `http://127.0.0.1:${PORT}`;
  const owner = await db
    .select({ id: users.id, email: users.email })
    .from(users)
    .where(eq(users.status, "active"))
    .limit(1);
  ownerUserId = owner[0].id;
  [previousAdmin] = await db
    .select({ role: adminUsers.role, isActive: adminUsers.isActive })
    .from(adminUsers)
    .where(eq(adminUsers.userId, owner[0].id));
  await db
    .insert(adminUsers)
    .values({ userId: owner[0].id, role: "superadmin", isActive: true })
    .onConflictDoUpdate({
      target: adminUsers.userId,
      set: { role: "superadmin", isActive: true },
    });
  await db.insert(sessions).values({
    userId: owner[0].id,
    tokenHash: TOKEN_HASH,
    expiresAt: new Date(Date.now() + 60 * 60 * 1000),
  });

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PORT: String(PORT),
    NODE_ENV: "development",
    // The route grants key management to the owner account only.
    OWNER_EMAIL: owner[0].email,
  };
  // A throwaway key per run, generated here and nowhere stored.
  env["APP_ENCRYPTION_KEY"] ??= crypto.randomBytes(32).toString("hex");

  server = spawn("npx", ["tsx", "src/index.ts"], {
    cwd: new URL("..", import.meta.url).pathname,
    env,
    stdio: "ignore",
    // Own process group: npx forks tsx, and killing only npx leaves the server
    // holding the port after the run.
    detached: true,
  });

  for (let i = 0; i < 60; i++) {
    if (server.exitCode !== null) {
      throw new Error(`api-server exited (code ${server.exitCode}) before listening on port ${PORT}`);
    }
    try {
      const res = await fetch(`${BASE}/api/healthz`);
      if (res.ok) break;
    } catch {
      // still booting
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  const health = await fetch(`${BASE}/api/healthz`).catch(() => null);
  assert.equal(health?.ok, true, `api-server did not answer /api/healthz on port ${PORT}`);

  const created = await db
    .insert(aiProviders)
    .values({
      providerName: `gemini-test-${crypto.randomBytes(4).toString("hex")}`,
      label: "Test Gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      defaultModel: "",
      models: [],
      isActive: true,
    })
    .returning({ id: aiProviders.id });
  providerId = created[0].id;
});

after(async () => {
  if (providerId) await db.delete(aiProviders).where(eq(aiProviders.id, providerId));
  for (const id of byokRowIds) {
    await db.delete(appSettings).where(eq(appSettings.settingKey, `provider-probe:${id}`));
    await db.delete(aiProviders).where(eq(aiProviders.id, id));
  }
  for (const id of pollutedIds) await db.delete(aiProviders).where(eq(aiProviders.id, id));
  // Undo the BYOK tests' edits first; the router restore below then puts the
  // row back exactly as it was before this run.
  if (openrouterKeyPrev) {
    await db
      .update(aiProviders)
      .set({ apiKeyEncrypted: openrouterKeyPrev.apiKeyEncrypted, isActive: openrouterKeyPrev.isActive })
      .where(eq(aiProviders.id, openrouterKeyPrev.id));
  }
  if (openrouterModelsPrev) {
    await db
      .update(aiProviders)
      .set({ models: openrouterModelsPrev.models })
      .where(eq(aiProviders.id, openrouterModelsPrev.id));
  }
  if (routerRowId) {
    if (routerPrev) {
      await db.update(aiProviders).set(routerPrev).where(eq(aiProviders.id, routerRowId));
    } else {
      await db.delete(aiProviders).where(eq(aiProviders.id, routerRowId));
    }
  }
  await db.delete(sessions).where(eq(sessions.tokenHash, TOKEN_HASH));
  if (ownerUserId) {
    if (previousAdmin) {
      await db.update(adminUsers).set(previousAdmin).where(eq(adminUsers.userId, ownerUserId));
    } else {
      await db.delete(adminUsers).where(eq(adminUsers.userId, ownerUserId));
    }
  }
  await pool.end();
  if (server?.pid) {
    try {
      process.kill(-server.pid, "SIGKILL");
    } catch {
      server.kill("SIGTERM");
    }
  }
});

test("a real key still saves and is masked", async () => {
  const res = await patch(providerId, { apiKey: "gem-test-key-abcdef123456", models: ["gemini-2.5-pro"] });
  assert.equal(res.status, 200);
  assert.match(String(res.body.apiKeyMasked), /3456$/);
  assert.deepEqual(res.body.models, ["gemini-2.5-pro"]);
});

test("apiKey null with models [] clears the stored key", async () => {
  const res = await patch(providerId, { apiKey: null, models: [] });
  assert.equal(res.status, 200);
  assert.equal(res.body.apiKeyMasked, null);
  assert.deepEqual(res.body.models, []);
  const row = await db
    .select({ key: aiProviders.apiKeyEncrypted })
    .from(aiProviders)
    .where(eq(aiProviders.id, providerId));
  assert.equal(row[0].key, null);
});

test("an empty string clears the stored key too", async () => {
  await patch(providerId, { apiKey: "gem-test-key-abcdef123456", models: [] });
  const res = await patch(providerId, { apiKey: "", models: [] });
  assert.equal(res.status, 200);
  assert.equal(res.body.apiKeyMasked, null);
});

test("a PATCH without apiKey keeps the stored key", async () => {
  await patch(providerId, { apiKey: "gem-test-key-abcdef123456", models: [] });
  const res = await patch(providerId, { isActive: true });
  assert.equal(res.status, 200);
  assert.match(String(res.body.apiKeyMasked), /3456$/);
});

// Editing only the base URL used to wipe the row: `.partial()` kept the create
// defaults, so an absent `models` still parsed as [] and was written back.
test("a PATCH that only changes baseUrl keeps the saved models", async () => {
  const models = ["claude-sonnet-4-6", "claude-haiku-4-5"];
  await db.update(aiProviders).set({ models }).where(eq(aiProviders.id, providerId));

  const res = await patch(providerId, { baseUrl: "https://example.test/v1" });
  assert.equal(res.status, 200);

  const [row] = await db
    .select({ models: aiProviders.models, baseUrl: aiProviders.baseUrl })
    .from(aiProviders)
    .where(eq(aiProviders.id, providerId));
  assert.deepEqual(row.models, models);
  assert.equal(row.baseUrl, "https://example.test/v1");
});

test("clearing needs an admin session", async () => {
  const res = await patch(providerId, { apiKey: null, models: [] }, null);
  assert.equal(res.status, 401);
});

// ── New-key rule: the key saved on /keys is the key a request uses ──

test("every model id routes to the provider family that owns it", () => {
  const cases: [string, string][] = [
    ["claude-sonnet-4-6", "anthropic"],
    ["claude-opus-4-5", "anthropic"],
    ["gpt-4o", "openai"],
    ["openai/gpt-4o", "openai"],
    ["o3-mini", "openai"],
    ["gemini-2.5-pro", "gemini"],
    ["google/gemini-2.5-pro", "gemini"],
    ["meta-llama/llama-3.3-70b-instruct:free", "openrouter"],
    ["deepseek-chat", "openrouter"],
    ["openai/gpt-oss-120b:free", "openrouter"],
  ];
  for (const [model, family] of cases) assert.equal(modelFamily(model), family, model);
});

test("model ids are rewritten to the provider's own wire id", () => {
  assert.equal(wireModelId("gemini", "google/gemini-2.5-flash"), "gemini-2.5-flash");
  assert.equal(wireModelId("gemini", "gemini-2.5-flash"), "gemini-2.5-flash");
  assert.equal(wireModelId("openai", "openai/gpt-4o"), "gpt-4o");
  assert.equal(wireModelId("anthropic", "claude-sonnet-4-6"), "claude-sonnet-4-6");
  assert.equal(
    wireModelId("openrouter", "meta-llama/llama-3.3-70b-instruct:free"),
    "meta-llama/llama-3.3-70b-instruct:free",
  );
});

test("a key saved on /keys is the row the request resolves, not the env key", async () => {
  const savedKey = `or-test-key-${crypto.randomBytes(6).toString("hex")}`;
  const [existing] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.providerName, "openrouter"));

  if (existing) {
    routerPrev = {
      apiKeyEncrypted: existing.apiKeyEncrypted,
      models: existing.models,
      isActive: existing.isActive,
    };
    routerRowId = existing.id;
    await db
      .update(aiProviders)
      .set({ apiKeyEncrypted: encryptKey(savedKey), models: ["acme/foo:free"], isActive: true })
      .where(eq(aiProviders.id, existing.id));
  } else {
    const [row] = await db
      .insert(aiProviders)
      .values({
        providerName: "openrouter",
        label: "Test Router",
        baseUrl: "https://openrouter.ai/api/v1",
        defaultModel: "",
        models: ["acme/foo:free"],
        isActive: true,
        apiKeyEncrypted: encryptKey(savedKey),
      })
      .returning({ id: aiProviders.id });
    routerRowId = row.id;
  }

  // The env fallback is set to a different value: the DB row must still win.
  const previousEnvKey = process.env.OPENROUTER_API_KEY;
  process.env.OPENROUTER_API_KEY = "env-key-that-must-not-be-used";
  try {
    const resolved = await resolveKeyedProviderForModel("acme/foo:free");
    assert.ok(resolved, "no provider resolved for a model added with a key");
    assert.equal(resolved.id, routerRowId);
    assert.equal(resolved.providerName, "openrouter");
    assert.equal(decryptKey(resolved.apiKeyEncrypted!), savedKey);
    assert.notEqual(decryptKey(resolved.apiKeyEncrypted!), process.env.OPENROUTER_API_KEY);
  } finally {
    if (previousEnvKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = previousEnvKey;
  }
});

// ── BYOK: the models a key discovered are the only routing rule ──

test("a model discovered by one key is served by that key, not by another key of its family", async () => {
  // An OpenRouter key that does not list this model must not answer for it:
  // discovery, not the provider name, decides who serves a model.
  const [router] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.providerName, "openrouter"));
  assert.ok(router, "the openrouter row was not available for this test");
  openrouterKeyPrev = {
    id: router.id,
    apiKeyEncrypted: router.apiKeyEncrypted,
    isActive: router.isActive,
  };
  await db
    .update(aiProviders)
    .set({
      apiKeyEncrypted: router.apiKeyEncrypted ?? encryptKey("router-key-that-lists-other-models"),
      isActive: true,
    })
    .where(eq(aiProviders.id, router.id));

  const [groq] = await db
    .insert(aiProviders)
    .values({
      providerName: "groq",
      label: "Test Groq",
      baseUrl: "https://api.groq.com/openai/v1",
      defaultModel: "",
      models: ["llama-3.3-70b-versatile"],
      isActive: true,
      apiKeyEncrypted: encryptKey(`groq-test-key-${crypto.randomBytes(6).toString("hex")}`),
    })
    .returning({ id: aiProviders.id });
  byokRowIds.push(groq.id);

  // The family heuristic files this under OpenRouter, which is exactly the
  // hardcoded restriction that used to hijack the request.
  assert.equal(modelFamily("llama-3.3-70b-versatile"), "openrouter");
  const resolved = await resolveKeyedProviderForModel("llama-3.3-70b-versatile");
  assert.ok(resolved, "no provider resolved a model its own key discovered");
  assert.equal(resolved.id, groq.id);
  assert.equal(resolved.providerName, "groq");
});

test("an OpenRouter key serves a model it discovered under a namespace, whatever the id's family", async () => {
  // `claude-byok-probe-9` is in no catalogue: only the key that listed it can
  // serve it, and that key lists it as anthropic/claude-byok-probe-9.
  const [router] = await db
    .select()
    .from(aiProviders)
    .where(eq(aiProviders.providerName, "openrouter"));
  assert.ok(router, "the openrouter row was not available for this test");
  assert.ok(router.apiKeyEncrypted, "the openrouter row has no key to resolve with");
  openrouterModelsPrev ??= { id: router.id, models: router.models };
  await db
    .update(aiProviders)
    .set({ models: [...router.models, "anthropic/claude-byok-probe-9"] })
    .where(eq(aiProviders.id, router.id));

  // The id reads as a Claude model, so the family heuristic points at Anthropic.
  assert.equal(modelFamily("claude-byok-probe-9"), "anthropic");
  const resolved = await resolveKeyedProviderForModel("claude-byok-probe-9");
  assert.ok(resolved, "a bare id was not matched to the namespaced model its key discovered");
  assert.equal(resolved.id, router.id);
  assert.equal(resolved.providerName, "openrouter");
});

test("the picker feed carries every keyed provider, including ones outside the known brands", async () => {
  const res = await fetch(`${BASE}/api/admin2/providers/models`, { headers: { cookie: COOKIE } });
  assert.equal(res.status, 200);
  const feed = (await res.json()) as Array<{ providerName: string; models: string[] }>;
  const groq = feed.find((p) => p.providerName === "groq");
  assert.ok(groq, "a BYOK row holding a key was missing from the picker feed");
  assert.deepEqual(groq.models, ["llama-3.3-70b-versatile"]);
});
// ── Catalogue: a brand row offers every id its key lists for that brand ──

test("the catalogue splits the key's list by name prefix and drops the other brand", () => {
  // Exactly the list the xpiki key returned on the Anthropic row.
  const listed = [
    "claude-sonnet-4-6",
    "claude-opus-4-5",
    "claude-haiku-4-5",
    "claude-fable-5",
    "claude-fable-5-1",
    "claude-opus-4-8",
    "claude-opus-5",
    "claude-opus-5-5",
    "claude-sonnet-5",
    "claude-sonnet-5-5",
    "gpt-5.6-luna",
    "gpt-5.6-sol",
    "gpt-5.6-terra",
    "gpt-6-luna",
    "gpt-6-sol",
    "gpt-6.1-sol",
    "gpt-6.1-terra",
  ];
  // Every claude-* id the key lists is offered, whether or not this build has
  // ever heard of it; the gpt-* ones belong to the OpenAI row.
  assert.deepEqual(
    filterModelsForProvider("anthropic", listed),
    listed.filter((id) => id.startsWith("claude-"))
  );
  // The OpenAI row takes the other half of the same list.
  assert.deepEqual(
    filterModelsForProvider("openai", listed),
    listed.filter((id) => id.startsWith("gpt-"))
  );
  // Release-date and namespaced spellings of a real id are the same model.
  assert.deepEqual(
    filterModelsForProvider("anthropic", ["claude-sonnet-4-5-20250929", "anthropic/claude-opus-4-6"]),
    ["claude-sonnet-4-5-20250929", "anthropic/claude-opus-4-6"]
  );
  // Dotted and dashed spellings of one id collapse to one entry.
  assert.deepEqual(filterModelsForProvider("openai", ["gpt-6.1-terra", "gpt-6-1-terra"]), [
    "gpt-6.1-terra",
  ]);
  // A row that is not one of the native brands (OpenRouter, any BYOK gateway)
  // legitimately lists anything and is never filtered.
  assert.deepEqual(filterModelsForProvider("openrouter", ["gpt-5.6-sol"]), ["gpt-5.6-sol"]);
});

test("a probe record from before the prefix rule still offers the ids its key listed", () => {
  // Written by the old whitelist: only two ids survived into `models`, the rest
  // of the key's list was parked in `ignored`.
  const legacy = {
    ok: true,
    listed: 5,
    models: ["claude-haiku-4-5", "claude-sonnet-4-6"],
    ignored: ["claude-fable-5", "claude-opus-5", "gpt-5.6-sol"],
  };
  assert.deepEqual(
    servedModelsForRow({ providerName: "anthropic", models: ["claude-haiku-4-5"] }, legacy),
    ["claude-haiku-4-5", "claude-sonnet-4-6", "claude-fable-5", "claude-opus-5"]
  );
});

test("models copied onto a brand row before the filter reach the picker feed clean", async () => {
  // provider_name is unique, and a deployment that has been used already holds
  // its own anthropic row — with a probe record that would change the offer.
  // Park that row under a temporary name, give the test a row of its own, and
  // put everything back afterwards.
  const [live] = await db
    .select({ id: aiProviders.id })
    .from(aiProviders)
    .where(eq(aiProviders.providerName, "anthropic"));
  if (live) {
    await db
      .update(aiProviders)
      .set({ providerName: `anthropic-parked-${crypto.randomBytes(3).toString("hex")}` })
      .where(eq(aiProviders.id, live.id));
  }

  let rowId: number | null = null;
  try {
    const [row] = await db
      .insert(aiProviders)
      .values({
        providerName: "anthropic",
        label: "Test polluted Anthropic",
        baseUrl: "https://api.anthropic.com",
        defaultModel: "gpt-5.6-sol",
        models: ["claude-sonnet-4-6", "gpt-5.6-sol", "claude-fable-5", "claude-opus-5"],
        isActive: true,
        apiKeyEncrypted: encryptKey(`anth-test-key-${crypto.randomBytes(6).toString("hex")}`),
      })
      .returning({ id: aiProviders.id });
    rowId = row.id;

    const res = await fetch(`${BASE}/api/admin2/providers/models`, { headers: { cookie: COOKIE } });
    assert.equal(res.status, 200);
    const feed = (await res.json()) as Array<{ providerName: string; models: string[]; defaultModel: string }>;
    const mine = feed.find((p) => p.providerName === "anthropic" && p.models.includes("claude-sonnet-4-6"));
    assert.ok(mine, "the polluted row was missing from the feed");
    assert.deepEqual(mine.models, ["claude-sonnet-4-6", "claude-fable-5", "claude-opus-5"]);
    // A default model of another brand is not offered either.
    assert.equal(mine.defaultModel, "claude-sonnet-4-6");
  } finally {
    if (rowId !== null) await db.delete(aiProviders).where(eq(aiProviders.id, rowId));
    if (live) {
      await db.update(aiProviders).set({ providerName: "anthropic" }).where(eq(aiProviders.id, live.id));
    }
  }
});

test("availability lists only providers that hold a key", async () => {
  const keyed = await db
    .insert(aiProviders)
    .values({
      providerName: "mockavail",
      label: "Test keyed",
      baseUrl: "http://127.0.0.1:9/v1",
      defaultModel: "",
      models: ["m1"],
      isActive: true,
      apiKeyEncrypted: encryptKey(`avail-test-key-${crypto.randomBytes(6).toString("hex")}`),
    })
    .returning({ id: aiProviders.id });
  const keyless = await db
    .insert(aiProviders)
    .values({
      providerName: "mockkeyless",
      label: "Test keyless",
      baseUrl: "http://127.0.0.1:9/v1",
      defaultModel: "",
      models: ["m2"],
      isActive: true,
    })
    .returning({ id: aiProviders.id });
  pollutedIds.push(keyed[0].id, keyless[0].id);

  const res = await fetch(`${BASE}/api/admin2/providers/availability`, { headers: { cookie: COOKIE } });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { providers: string[]; env: string[] };
  assert.ok(body.providers.includes("mockavail"), "a keyed provider was not listed as available");
  assert.ok(!body.providers.includes("mockkeyless"), "a keyless provider was listed as available");
  assert.ok(Array.isArray(body.env));

  await db.delete(aiProviders).where(eq(aiProviders.id, keyed[0].id));
  await db.delete(aiProviders).where(eq(aiProviders.id, keyless[0].id));
});

// ── Test button: a rejected key is a failure, and a keyless row is not probed ──

test("a 401 from the provider is reported as a failure, not as reachable", async () => {
  const upstream = await startMock({ status: 401, models: [] });
  const [row] = await db
    .insert(aiProviders)
    .values({
      providerName: "mock401",
      label: "Test 401",
      baseUrl: upstream.baseUrl,
      defaultModel: "",
      models: ["m"],
      isActive: true,
      apiKeyEncrypted: encryptKey(`bad-test-key-${crypto.randomBytes(6).toString("hex")}`),
    })
    .returning({ id: aiProviders.id });
  pollutedIds.push(row.id);

  const res = await fetch(`${BASE}/api/admin2/providers/${row.id}/test`, {
    method: "POST",
    headers: { cookie: COOKIE },
  });
  assert.equal(res.status, 200);
  const body = (await res.json()) as { ok: boolean; status?: number; error?: string };
  assert.equal(body.ok, false, "a 401 was reported as a successful test");
  assert.equal(body.status, 401);
  assert.match(String(body.error), /401/);

  await upstream.close();
  await db.delete(aiProviders).where(eq(aiProviders.id, row.id));
});

test("a provider with no key is not probed at all", async () => {
  const upstream = await startMock({ status: 200, models: ["m"] });
  const [row] = await db
    .insert(aiProviders)
    .values({
      providerName: "mocknokey",
      label: "Test no key",
      baseUrl: upstream.baseUrl,
      defaultModel: "",
      models: [],
      isActive: true,
    })
    .returning({ id: aiProviders.id });
  pollutedIds.push(row.id);

  const res = await fetch(`${BASE}/api/admin2/providers/${row.id}/test`, {
    method: "POST",
    headers: { cookie: COOKIE },
  });
  const body = (await res.json()) as { ok: boolean; noKey?: boolean; error?: string };
  assert.equal(body.ok, false);
  assert.equal(body.noKey, true);
  assert.match(String(body.error), /no key/i);
  assert.equal(upstream.requests.length, 0, "a keyless provider was probed anyway");

  await upstream.close();
  await db.delete(aiProviders).where(eq(aiProviders.id, row.id));
});

// ── The model picked in a chat decides who answers (BUG: Claude answered GPT-4o) ──

test("the conversation's model wins over the chatbot's, and its own key serves it", async () => {
  const answerer = await startMock({ status: 200, models: ["gpt-4o"], reply: "mock-reply" });
  const decoy = await startMock({ status: 500, models: [] });

  const [answerRow] = await db
    .insert(aiProviders)
    .values({
      providerName: "mockanswer",
      label: "Test answerer",
      baseUrl: answerer.baseUrl,
      defaultModel: "gpt-4o",
      models: ["gpt-4o"],
      isActive: true,
      apiKeyEncrypted: encryptKey(`answer-key-${crypto.randomBytes(6).toString("hex")}`),
    })
    .returning({ id: aiProviders.id });
  const [decoyRow] = await db
    .insert(aiProviders)
    .values({
      providerName: "mockdecoy",
      label: "Test pinned chatbot provider",
      baseUrl: decoy.baseUrl,
      defaultModel: "decoy-model",
      models: [],
      isActive: true,
      apiKeyEncrypted: encryptKey(`decoy-key-${crypto.randomBytes(6).toString("hex")}`),
    })
    .returning({ id: aiProviders.id });
  const slug = `test-precedence-${crypto.randomBytes(4).toString("hex")}`;
  await db.insert(chatbotsConfig).values({
    name: "Test precedence",
    slug,
    providerId: decoyRow.id,
    model: "claude-sonnet-4-6",
    systemPrompt: "",
    isActive: true,
  });
  const [conv] = await db
    .insert(conversations)
    .values({ title: "Precedence", userId: ownerUserId, chatbotSlug: slug, model: "gpt-4o" })
    .returning({ id: conversations.id });

  try {
    const res = await fetch(`${BASE}/api/anthropic/conversations/${conv.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify({ content: "which model are you?" }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /mock-reply/, "the reply did not come from the model the chat picked");
    assert.equal(answerer.requests.length, 1, "the picked model's provider was never called");
    const chatBody = answerer.requests.find((r) => r.url.includes("chat/completions"))?.body as
      | { model?: string }
      | undefined;
    assert.equal(chatBody?.model, "gpt-4o", "the provider was asked for the chatbot's model, not the chat's");
    assert.equal(decoy.requests.length, 0, "the chatbot's pinned provider was used for a different model");
  } finally {
    await db.delete(messages).where(eq(messages.conversationId, conv.id));
    await db.delete(conversations).where(eq(conversations.id, conv.id));
    await db.delete(chatbotsConfig).where(eq(chatbotsConfig.slug, slug));
    await answerer.close();
    await decoy.close();
    await db.delete(aiProviders).where(eq(aiProviders.id, answerRow.id));
    await db.delete(aiProviders).where(eq(aiProviders.id, decoyRow.id));
  }
});

test("a model with no key anywhere fails with the key to add, not silence", async () => {
  const slug = `test-nokey-${crypto.randomBytes(4).toString("hex")}`;
  await db.insert(chatbotsConfig).values({
    name: "Test no key",
    slug,
    model: "claude-sonnet-4-6",
    systemPrompt: "",
    isActive: true,
  });
  const [conv] = await db
    .insert(conversations)
    .values({ title: "No key", userId: ownerUserId, chatbotSlug: slug, model: "gpt-4o" })
    .returning({ id: conversations.id });
  try {
    const res = await fetch(`${BASE}/api/anthropic/conversations/${conv.id}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie: COOKIE },
      body: JSON.stringify({ content: "hello" }),
    });
    assert.equal(res.status, 200);
    const text = await res.text();
    assert.match(text, /"error"/, "a keyless model produced no error event");
    assert.match(text, /OpenAI API key/, "the error did not say which key to add");
  } finally {
    await db.delete(messages).where(eq(messages.conversationId, conv.id));
    await db.delete(conversations).where(eq(conversations.id, conv.id));
    await db.delete(chatbotsConfig).where(eq(chatbotsConfig.slug, slug));
  }
});

// ── Test Connection: an unreadable key is a failure, not an anonymous probe ──

test("a stored key that cannot be decrypted fails the test instead of probing anonymously", async () => {
  const upstream = await startMock({ status: 200, models: ["m"] });
  const [row] = await db
    .insert(aiProviders)
    .values({
      providerName: "mockundecryptable",
      label: "Test unreadable key",
      baseUrl: upstream.baseUrl,
      defaultModel: "",
      models: ["m"],
      isActive: true,
      // Written under a different encryption key than this process has.
      apiKeyEncrypted: "v1:not-a-real-ciphertext:00",
    })
    .returning({ id: aiProviders.id });
  pollutedIds.push(row.id);

  try {
    const res = await fetch(`${BASE}/api/admin2/providers/${row.id}/test`, {
      method: "POST",
      headers: { cookie: COOKIE },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { ok: boolean; models?: string[]; error?: string };
    assert.equal(body.ok, false, "an unreadable key was reported as a working connection");
    assert.match(String(body.error), /cannot be read/i);
    assert.equal(upstream.requests.length, 0, "an unreadable key was still sent to the provider");
  } finally {
    await upstream.close();
    await db.delete(aiProviders).where(eq(aiProviders.id, row.id));
  }
});

// ── The picker offers a key's own list; that key must be the one that answers ──

test("a model the key listed but nobody pressed Add for still routes to that key", async () => {
  const gatewayModels = ["llama-3.3-70b-instruct"];
  const [row] = await db
    .insert(aiProviders)
    .values({
      providerName: "mockgateway",
      label: "Test gateway",
      baseUrl: "http://127.0.0.1:9/v1",
      defaultModel: "",
      // Nothing saved on the card: the picker offers the probe's list instead.
      models: [],
      isActive: true,
      apiKeyEncrypted: encryptKey(`gateway-key-${crypto.randomBytes(6).toString("hex")}`),
    })
    .returning({ id: aiProviders.id });
  byokRowIds.push(row.id);
  await db.insert(appSettings).values({
    settingKey: `provider-probe:${row.id}`,
    settingValueJson: JSON.stringify({
      at: new Date().toISOString(),
      listed: gatewayModels.length,
      usable: gatewayModels.length,
      ignored: [],
      ok: true,
      status: 200,
      models: gatewayModels,
    }),
  });

  const resolved = await resolveKeyedProviderForModel(gatewayModels[0]);
  try {
    assert.ok(resolved, "a model the picker offers resolved to no key at all");
    assert.equal(resolved.id, row.id, "the model went to a key that never listed it");
  } finally {
    await db.delete(appSettings).where(eq(appSettings.settingKey, `provider-probe:${row.id}`));
    await db.delete(aiProviders).where(eq(aiProviders.id, row.id));
  }
});

// ── The model rail is the owner's: a signed-in non-admin cannot read a key's list ──

test("a signed-in account without an admin row cannot read the keyring or a key's models", async () => {
  const [adminRow] = await db.select().from(adminUsers).where(eq(adminUsers.userId, ownerUserId));
  assert.ok(adminRow, "the test owner has no admin row");
  await db.update(adminUsers).set({ isActive: false }).where(eq(adminUsers.id, adminRow.id));
  try {
    for (const path of ["/api/admin2/providers", "/api/admin2/providers/models"]) {
      const res = await fetch(`${BASE}${path}`, { headers: { cookie: COOKIE } });
      assert.equal(res.status, 403, `${path} was served to a signed-in account with no admin row`);
      const body = (await res.json()) as { error?: string };
      assert.match(String(body.error), /Admin access required/);
    }
    const anonymous = await fetch(`${BASE}/api/admin2/providers/models`);
    assert.equal(anonymous.status, 401, "the model feed was served without a session");
  } finally {
    await db
      .update(adminUsers)
      .set({ isActive: adminRow.isActive })
      .where(eq(adminUsers.id, adminRow.id));
  }
});

// ── Helpers ──

/**
 * A local stand-in for a model provider. It answers `/models` (with any status)
 * and streams one chat completion, so tests can watch which model a request
 * carried without calling a real API.
 */
function startMock(opts: { status: number; models: string[]; reply?: string }): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
  requests: Array<{ url: string; body: unknown }>;
}> {
  return new Promise((resolve, reject) => {
    const requests: Array<{ url: string; body: unknown }> = [];
    const server = http.createServer((req, res) => {
      let raw = "";
      req.on("data", (chunk) => (raw += chunk));
      req.on("end", () => {
        let body: unknown = null;
        try {
          body = raw ? JSON.parse(raw) : null;
        } catch {
          body = raw;
        }
        requests.push({ url: req.url ?? "", body });
        if ((req.url ?? "").includes("models")) {
          if (opts.status !== 200) {
            res.writeHead(opts.status, { "content-type": "application/json" });
            res.end(JSON.stringify({ error: { message: "invalid x-api-key" } }));
            return;
          }
          res.writeHead(200, { "content-type": "application/json" });
          res.end(JSON.stringify({ data: opts.models.map((id) => ({ id, object: "model" })) }));
          return;
        }
        res.writeHead(200, { "content-type": "text/event-stream" });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: opts.reply ?? "ok" } }] })}\n\n`);
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}/v1`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
        requests,
      });
    });
  });
}
