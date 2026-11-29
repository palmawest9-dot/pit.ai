import app from "./app";
import { logger } from "./lib/logger";
import { startTelegramBot } from "./telegram";
import { initAgentWs } from "./agent-ws";
import { setBot } from "./lib/telegram-notifier";
import { assertEncryptionKeyConfigured } from "./lib/crypto";
import { seedAdminIfNeeded } from "./lib/seed-admin";
import { db } from "@workspace/db";
import { chatbotsConfig } from "@workspace/db";
import { eq, sql } from "drizzle-orm";

const rawPort = process.env["PORT"];

if (!rawPort) {
  throw new Error(
    "PORT environment variable is required but was not provided.",
  );
}

const port = Number(rawPort);

if (Number.isNaN(port) || port <= 0) {
  throw new Error(`Invalid PORT value: "${rawPort}"`);
}

// Run startup checks and seeding (non-blocking)
assertEncryptionKeyConfigured();
void seedAdminIfNeeded();

// Columns added after the table shipped: the Render deploy runs no migration
// step, so add them here (idempotent) before any request can need them.
void db
  .execute(
    sql`ALTER TABLE usage_logs ADD COLUMN IF NOT EXISTS model text, ADD COLUMN IF NOT EXISTS latency_ms integer`
  )
  .then(() => {
    logger.info("[startup] usage_logs has model and latency_ms columns");
  })
  .catch((err) => {
    logger.warn(
      `[startup] could not add usage_logs columns: ${err instanceof Error ? err.message : err}`
    );
  });

// Backfill: upgrade any existing chatbot rows still carrying the old 2048 default
// so they immediately benefit from the higher token limit.
void db
  .update(chatbotsConfig)
  .set({ maxTokens: 32768 })
  .where(eq(chatbotsConfig.maxTokens, 2048))
  .then((result) => {
    if (result.rowCount && result.rowCount > 0) {
      logger.info(`[startup] Upgraded ${result.rowCount} chatbot(s) from maxTokens=2048 to 32768`);
    }
  })
  .catch((err) => logger.warn({ err }, "[startup] Failed to backfill chatbot maxTokens"));

const server = app.listen(port, (err?: Error) => {
  if (err) {
    logger.error({ err }, "Error listening on port");
    process.exit(1);
  }

  logger.info({ port }, "Server listening");
});

// WebSocket hub for PC Agent — starts independently of Telegram bot
initAgentWs(server);

// Telegram bot — only runs in production to avoid 409 conflicts with the deployed bot
const bot = process.env.NODE_ENV === "production" ? startTelegramBot() : null;
setBot(bot ?? null);
if (process.env.NODE_ENV !== "production") {
  logger.info("[Server] Telegram bot disabled in development (use deployed app for Telegram)");
}

// ── Graceful shutdown ────────────────────────────────────────────────────────
// Awaits bot.stop() so Telegram clears the long-poll connection before the
// process exits — prevents 409 Conflict on the next startup.
const shutdown = async (signal: string) => {
  logger.info(`[Server] ${signal} received — shutting down gracefully`);

  if (bot) {
    try {
      await bot.stop();
      logger.info("[Server] Telegram bot stopped");
    } catch (err) {
      logger.error({ err }, "[Server] Error stopping Telegram bot");
    }
  }

  server.close(() => {
    logger.info("[Server] HTTP server closed");
    process.exit(0);
  });

  // Force-exit safety net after 6 s
  setTimeout(() => {
    logger.warn("[Server] Forced exit after timeout");
    process.exit(1);
  }, 6000).unref();
};

process.once("SIGINT", () => void shutdown("SIGINT"));
process.once("SIGTERM", () => void shutdown("SIGTERM"));
