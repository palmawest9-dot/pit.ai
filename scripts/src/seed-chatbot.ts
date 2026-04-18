import pg from "pg";

const { Pool } = pg;

const DEFAULT_SYSTEM_PROMPT = `You are Pit AI, a helpful and friendly AI assistant. You provide clear, accurate, and thoughtful responses. You are concise when brevity is appropriate, and thorough when depth is needed. You are honest about uncertainty and avoid making things up.`;

const DEFAULT_WELCOME_MESSAGE = `Hi! I'm Pit AI, your AI assistant. How can I help you today?`;

const dbUrl = process.env.NEON_DATABASE_URL ?? process.env.DATABASE_URL;
if (!dbUrl) throw new Error("NEON_DATABASE_URL or DATABASE_URL must be set.");

const pool = new Pool({ connectionString: dbUrl });

async function seed() {
  const client = await pool.connect();
  try {
    // Prefer Anthropic, but fall back to any other active provider
    const providerRes = await client.query(
      `SELECT id, provider_name, default_model
       FROM ai_providers
       WHERE is_active = true
       ORDER BY CASE WHEN provider_name = 'anthropic' THEN 0 ELSE 1 END, created_at ASC
       LIMIT 1`,
    );

    if (providerRes.rows.length === 0) {
      console.warn(
        "  [SKIP] No active providers found in ai_providers table.\n" +
        "         Run 'pnpm --filter @workspace/scripts seed-providers' first to seed the providers.",
      );
      return;
    }

    const { id: providerId, provider_name: providerName, default_model: defaultModel } = providerRes.rows[0];
    console.log(`  [INFO] Using provider '${providerName}' (id=${providerId}), model='${defaultModel}'`);

    const res = await client.query(
      `INSERT INTO chatbots_config
         (name, slug, provider_id, model, system_prompt, welcome_message,
          temperature, top_p, max_tokens, allowed_domains_json, widget_theme_json,
          is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, true, NOW(), NOW())
       ON CONFLICT (slug) DO NOTHING
       RETURNING id`,
      [
        "Pit AI",
        "pit-ai",
        providerId,
        defaultModel,
        DEFAULT_SYSTEM_PROMPT,
        DEFAULT_WELCOME_MESSAGE,
        0.7,
        1.0,
        2048,
        "[]",
        "{}",
      ],
    );

    if (res.rows.length > 0) {
      console.log(`  [OK]   "Pit AI" chatbot → id=${res.rows[0].id} (inserted)`);
    } else {
      console.log(`  [SKIP] "Pit AI" chatbot (slug=pit-ai) already exists — skipping`);
    }

    console.log("\nDone.");
  } finally {
    client.release();
    await pool.end();
  }
}

console.log("Seeding default chatbot...\n");
seed().catch((err) => {
  console.error("\nSeed failed:", err.message);
  process.exit(1);
});
