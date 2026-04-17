import { GoogleGenAI } from "@google/genai";

if (!process.env.AI_INTEGRATIONS_GEMINI_BASE_URL) {
  console.warn(
    "[integrations-gemini] AI_INTEGRATIONS_GEMINI_BASE_URL not set — Gemini will be unavailable. Run setupReplitAIIntegrations to provision.",
  );
}
if (!process.env.AI_INTEGRATIONS_GEMINI_API_KEY) {
  console.warn(
    "[integrations-gemini] AI_INTEGRATIONS_GEMINI_API_KEY not set — Gemini will be unavailable. Run setupReplitAIIntegrations to provision.",
  );
}

export const ai = new GoogleGenAI({
  apiKey: process.env.AI_INTEGRATIONS_GEMINI_API_KEY ?? "not-provisioned",
  httpOptions: {
    apiVersion: "",
    baseUrl: process.env.AI_INTEGRATIONS_GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com",
  },
});
