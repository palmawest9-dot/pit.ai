import OpenAI from "openai";

if (!process.env.AI_INTEGRATIONS_OPENAI_BASE_URL) {
  console.warn(
    "[integrations-openai] AI_INTEGRATIONS_OPENAI_BASE_URL not set — GPT-4o will be unavailable. Run setupReplitAIIntegrations to provision.",
  );
}
if (!process.env.AI_INTEGRATIONS_OPENAI_API_KEY) {
  console.warn(
    "[integrations-openai] AI_INTEGRATIONS_OPENAI_API_KEY not set — GPT-4o will be unavailable. Run setupReplitAIIntegrations to provision.",
  );
}

export const openai = new OpenAI({
  apiKey: process.env.AI_INTEGRATIONS_OPENAI_API_KEY ?? "not-provisioned",
  baseURL: process.env.AI_INTEGRATIONS_OPENAI_BASE_URL ?? "https://api.openai.com/v1",
});
