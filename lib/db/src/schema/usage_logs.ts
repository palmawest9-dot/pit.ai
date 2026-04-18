import { pgTable, serial, text, timestamp, integer, real } from "drizzle-orm/pg-core";
import { chatbotsConfig } from "./chatbots_config";
import { aiProviders } from "./ai_providers";

export const usageLogs = pgTable("usage_logs", {
  id: serial("id").primaryKey(),
  chatbotId: integer("chatbot_id").references(() => chatbotsConfig.id, { onDelete: "set null" }),
  providerId: integer("provider_id").references(() => aiProviders.id, { onDelete: "set null" }),
  requestCount: integer("request_count").notNull().default(1),
  inputTokens: integer("input_tokens").notNull().default(0),
  outputTokens: integer("output_tokens").notNull().default(0),
  estimatedCost: real("estimated_cost").notNull().default(0),
  status: text("status").notNull().default("success"),
  errorMessage: text("error_message"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export type UsageLog = typeof usageLogs.$inferSelect;
