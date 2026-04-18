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
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = (cipher as any).getAuthTag() as Buffer;
  return [iv.toString("base64url"), tag.toString("base64url"), encrypted.toString("base64url")].join(".");
}

// ── Provider definitions ──────────────────────────────────────────────────
interface ProviderSeed {
  providerName: string;
  label: string;
  baseUrl: string;
  apiKeyEnvVar: string;
  defaultModel: string;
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
    notes: "Anthropic Claude models via Replit AI Integrations proxy",
  },
  {
    providerName: "openai",
    label: "OpenAI (GPT)",
    baseUrl:
      (process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, ""),
    apiKeyEnvVar: "AI_INTEGRATIONS_OPENAI_API_KEY",
    defaultModel: "gpt-4o",
    notes: "OpenAI GPT models via Replit AI Integrations proxy",
  },
  {
    providerName: "gemini",
    label: "Google Gemini",
    baseUrl:
      (process.env.AI_INTEGRATIONS_GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta/openai").replace(/\/$/, ""),
    apiKeyEnvVar: "AI_INTEGRATIONS_GEMINI_API_KEY",
    defaultModel: "gemini-2.5-flash",
    notes: "Google Gemini models via Replit AI Integrations proxy",
  },
  {
    providerName: "openrouter",
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    apiKeyEnvVar: "OPENROUTER_API_KEY",
    defaultModel: "openai/gpt-4o",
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
      const rawKey = process.env[p.apiKeyEnvVar];
      if (!rawKey) {
        console.warn(`  [SKIP] ${p.label} — env var ${p.apiKeyEnvVar} is not set`);
        skipped++;
        continue;
      }

      const encryptedKey = encryptKey(rawKey);

      const res = await client.query(
        `INSERT INTO ai_providers
           (provider_name, label, base_url, api_key_encrypted, default_model, is_active, notes, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, true, $6, NOW(), NOW())
         ON CONFLICT (provider_name) DO UPDATE
           SET label             = EXCLUDED.label,
               base_url          = EXCLUDED.base_url,
               api_key_encrypted = EXCLUDED.api_key_encrypted,
               default_model     = EXCLUDED.default_model,
               notes             = EXCLUDED.notes,
               updated_at        = NOW()
         RETURNING id`,
        [p.providerName, p.label, p.baseUrl, encryptedKey, p.defaultModel, p.notes],
      );

      console.log(`  [OK]   ${p.label} → id=${res.rows[0].id}`);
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
