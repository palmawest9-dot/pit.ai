import { pgTable, serial, text, timestamp, boolean, json } from "drizzle-orm/pg-core";

export const aiProviders = pgTable("ai_providers", {
  id: serial("id").primaryKey(),
  providerName: text("provider_name").notNull().unique(),
  label: text("label").notNull(),
  baseUrl: text("base_url").notNull(),
  apiKeyEncrypted: text("api_key_encrypted"),
  defaultModel: text("default_model").notNull().default(""),
  models: json("models").$type<string[]>().notNull().default([]),
  isActive: boolean("is_active").notNull().default(true),
  notes: text("notes").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export type AiProvider = typeof aiProviders.$inferSelect;
