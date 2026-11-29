import crypto from "node:crypto";
import pg from "pg";

const { Pool } = pg;

// ── Encryption (mirrors artifacts/api-server/src/lib/crypto.ts) ───────────
const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const KEY_HEX_LENGTH = 64;

function encryptKey(plaintext: string): string {
  const raw = process.env.APP_ENCRYPTION_KEY;
  if (!raw || raw.length !== KEY_HEX_LENGTH || !/^[0-9a-fA-F]+$/.test(raw)) {
    throw new Error(
      "APP_ENCRYPTION_KEY must be a 64-character hex string. " +
      "Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"",
    );
  }
  const key = Buffer.from(raw, "hex");
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv) as crypto.CipherGCM;
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

// ── Provider definitions ──────────────────────────────────────────────────
/*
 * The seed used to copy AI_INTEGRATIONS_*_BASE_URL straight into the row. When
 * that env var still points at the old local model proxy (localhost:1106) the
 * seeded row is dead in production, so loopback values fall back to the public
 * API. Re-running the seed rewrites existing rows (base_url included).
 */
function resolveBaseUrl(envValue: string | undefined, publicDefault: string): string {
  if (!envValue) return publicDefault;
  try {
    const { hostname } = new URL(envValue);
    if (["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"].includes(hostname)) return publicDefault;
  } catch {
    return publicDefault;
  }
  return envValue.replace(/\/$/, "");
}

interface ProviderSeed {
  providerName: string;
  label: string;
  baseUrl: string;
  /**
   * Env var the seed may read a key from. Anthropic and OpenAI (the xpiki gift
   * key) are seeded this way. Gemini and OpenRouter have no key here on purpose:
   * the end user supplies their own key in the keyring (BYOK), so a seed must
   * never write one into the database.
   */
  apiKeyEnvVar?: string;
  defaultModel: string;
  models: string[];
  notes: string;
}

const PROVIDERS: ProviderSeed[] = [
  {
    providerName: "anthropic",
    label: "Anthropic (Claude)",
    baseUrl:
      (process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL ?? "https://api.anthropic.com/v1").replace(/\/$/, ""),
    apiKeyEnvVar: "AI_INTEGRATIONS_ANTHROPIC_API_KEY",
    defaultModel: "claude-sonnet-4-6",
    models: [
      "claude-opus-4-5",
      "claude-sonnet-4-6",
      "claude-haiku-3-5",
      "claude-3-5-sonnet-20241022",
      "claude-3-5-haiku-20241022",
      "claude-3-opus-20240229",
    ],
    notes: "Anthropic Claude models via Replit AI Integrations proxy",
  },
  {
    providerName: "openai",
    label: "OpenAI (GPT)",
    baseUrl: resolveBaseUrl(process.env.AI_INTEGRATIONS_OPENAI_BASE_URL, "https://api.openai.com/v1"),
    apiKeyEnvVar: "AI_INTEGRATIONS_OPENAI_API_KEY",
    defaultModel: "gpt-4o",
    models: [
      "gpt-4o",
      "gpt-4o-mini",
      "gpt-4-turbo",
      "gpt-4",
      "gpt-3.5-turbo",
      "o1",
      "o1-mini",
      "o3-mini",
    ],
    notes: "OpenAI GPT models via Replit AI Integrations proxy",
  },
  {
    providerName: "gemini",
    label: "Google Gemini",
    baseUrl: resolveBaseUrl(
      process.env.AI_INTEGRATIONS_GEMINI_BASE_URL,
      "https://generativelanguage.googleapis.com/v1beta/openai",
    ),
    defaultModel: "google/gemini-2.5-flash",
    models: [
      "google/gemini-2.5-flash",
      "google/gemini-2.5-pro",
      "google/gemini-1.5-flash",
      "google/gemini-1.5-pro",
      "google/gemini-1.5-flash-8b",
    ],
    notes: "Google Gemini models via Replit AI Integrations proxy",
  },
  {
    providerName: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "openai/gpt-4o",
    models: [
      "openai/gpt-4o",
      "openai/gpt-4o-mini",
      "anthropic/claude-3.5-sonnet",
      "anthropic/claude-3.5-haiku",
      "google/gemini-2.5-flash",
      "google/gemini-2.5-pro",
      "meta-llama/llama-3.3-70b-instruct",
      "mistralai/mistral-large",
      "deepseek/deepseek-chat",
    ],
    notes: "OpenRouter — access hundreds of models via one API key",
  },
];

// ── Main ──────────────────────────────────────────────────────────────────
const dbUrl = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL;
if (!dbUrl) throw new Error("NEON_DATABASE_URL or DATABASE_URL must be set.");

const pool = new Pool({ connectionString: dbUrl });

async function seed() {
  const client = await pool.connect();
  try {
    let inserted = 0;
    let skipped = 0;

    for (const p of PROVIDERS) {
      const rawKey = p.apiKeyEnvVar ? process.env[p.apiKeyEnvVar] : undefined;

      if (!p.apiKeyEnvVar) {
        // BYOK provider: keep the row and its metadata current, but never write a
        // key and never touch the model list — whatever the keyring stored stands.
        const res = await client.query(
          `UPDATE ai_providers
           SET label         = $2,
               base_url      = $3,
               default_model = $4,
               notes         = $6,
               updated_at    = NOW()
           WHERE provider_name = $1
           RETURNING id, (api_key_encrypted IS NOT NULL) AS has_key`,
          [p.providerName, p.label, p.baseUrl, p.defaultModel, JSON.stringify(p.models), p.notes],
        );
        if (res.rows.length > 0) {
          const kept = res.rows[0].has_key ? "existing key kept" : "no key (user supplies one)";
          console.log(`  [OK]   ${p.label} → id=${res.rows[0].id} (${kept})`);
          inserted++;
        } else {
          console.warn(`  [SKIP] ${p.label} — no row yet; create it from the keyring`);
          skipped++;
        }
        continue;
      }

      if (!rawKey) {
        // No API key available — try to backfill models on an existing row only.
        const res = await client.query(
          `UPDATE ai_providers
           SET label         = $2,
               base_url      = $3,
               default_model = $4,
               models        = $5::json,
               notes         = $6,
               updated_at    = NOW()
           WHERE provider_name = $1
           RETURNING id`,
          [p.providerName, p.label, p.baseUrl, p.defaultModel, JSON.stringify(p.models), p.notes],
        );
        if (res.rows.length > 0) {
          console.log(`  [OK]   ${p.label} → id=${res.rows[0].id} (models backfilled, key preserved)`);
          inserted++;
        } else {
          console.warn(`  [SKIP] ${p.label} — env var ${p.apiKeyEnvVar} is not set and no existing row found`);
          skipped++;
        }
        continue;
      }

      const encryptedKey = encryptKey(rawKey);

      const res = await client.query(
        `INSERT INTO ai_providers
           (provider_name, label, base_url, api_key_encrypted, default_model, models, is_active, notes, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6::json, true, $7, NOW(), NOW())
         ON CONFLICT (provider_name) DO UPDATE SET
           label         = EXCLUDED.label,
           base_url      = EXCLUDED.base_url,
           default_model = EXCLUDED.default_model,
           models        = EXCLUDED.models,
           notes         = EXCLUDED.notes,
           updated_at    = NOW()
         RETURNING id, (xmax = 0) AS inserted`,
        [p.providerName, p.label, p.baseUrl, encryptedKey, p.defaultModel, JSON.stringify(p.models), p.notes],
      );

      const row = res.rows[0];
      if (row.inserted) {
        console.log(`  [OK]   ${p.label} → id=${row.id} (inserted)`);
      } else {
        console.log(`  [OK]   ${p.label} → id=${row.id} (models backfilled)`);
      }
      inserted++;
    }

    console.log(`\nDone — ${inserted} seeded, ${skipped} skipped.`);
  } finally {
    client.release();
    await pool.end();
  }
}

console.log("Seeding AI providers...\n");
seed().catch((err) => {
  console.error("\nSeed failed:", err.message);
  process.exit(1);
});
