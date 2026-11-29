import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import net from "node:net";
import { spawn, type ChildProcess } from "node:child_process";
import { eq } from "drizzle-orm";
import { db, pool, users, sessions, aiProviders, adminUsers } from "@workspace/db";
import { decryptKey, encryptKey } from "../src/lib/crypto.js";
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
  for (const id of byokRowIds) await db.delete(aiProviders).where(eq(aiProviders.id, id));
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
