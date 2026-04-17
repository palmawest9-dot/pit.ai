import Anthropic from "@anthropic-ai/sdk";

function isValidHttpUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const u = new URL(url);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
}

const rawBaseURL = process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL;
const rawApiKey = process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY;

export const isAnthropicIntegrationAvailable =
  isValidHttpUrl(rawBaseURL) && !!rawApiKey;

if (!isValidHttpUrl(rawBaseURL)) {
  console.warn(
    "[integrations-anthropic] AI_INTEGRATIONS_ANTHROPIC_BASE_URL is missing or invalid — Claude proxy unavailable. Will fall back to OpenRouter.",
  );
}
if (!rawApiKey) {
  console.warn(
    "[integrations-anthropic] AI_INTEGRATIONS_ANTHROPIC_API_KEY not set — Claude proxy unavailable. Will fall back to OpenRouter.",
  );
}

export const anthropic = new Anthropic({
  apiKey: rawApiKey ?? "not-provisioned",
  baseURL: isValidHttpUrl(rawBaseURL) ? rawBaseURL : "https://api.anthropic.com",
});
