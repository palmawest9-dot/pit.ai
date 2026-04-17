import Anthropic from "@anthropic-ai/sdk";

if (!process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL) {
  console.warn(
    "[integrations-anthropic] AI_INTEGRATIONS_ANTHROPIC_BASE_URL not set — Claude models will be unavailable. Run setupReplitAIIntegrations to provision.",
  );
}
if (!process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY) {
  console.warn(
    "[integrations-anthropic] AI_INTEGRATIONS_ANTHROPIC_API_KEY not set — Claude models will be unavailable. Run setupReplitAIIntegrations to provision.",
  );
}

export const anthropic = new Anthropic({
  apiKey: process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY ?? "not-provisioned",
  baseURL: process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL ?? "https://api.anthropic.com",
});
