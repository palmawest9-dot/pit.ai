import { pgTable, serial, text, timestamp, boolean, integer, real } from "drizzle-orm/pg-core";
import { aiProviders } from "./ai_providers";

export const chatbotsConfig = pgTable("chatbots_config", {
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  slug: text("slug").notNull().unique(),
  providerId: integer("provider_id").references(() => aiProviders.id, { onDelete: "set null" }),
  fallbackProviderId: integer("fallback_provider_id").references(() => aiProviders.id, { onDelete: "set null" }),
  model: text("model").notNull().default(""),
  systemPrompt: text("system_prompt").notNull().default(""),
  welcomeMessage: text("welcome_message").notNull().default(""),
  temperature: real("temperature").notNull().default(0.7),
  topP: real("top_p").notNull().default(1.0),
  maxTokens: integer("max_tokens").notNull().default(32768),
  allowedDomainsJson: text("allowed_domains_json").notNull().default("[]"),
  widgetThemeJson: text("widget_theme_json").notNull().default("{}"),
  webhookUrl: text("webhook_url"),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type ChatbotConfig = typeof chatbotsConfig.$inferSelect;
