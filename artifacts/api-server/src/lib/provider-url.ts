const PUBLIC_BASE_URLS: Record<string, string> = {
  openai: "https://api.openai.com/v1",
  gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
};

const LOOPBACK_HOSTNAMES = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "[::1]"]);

/**
 * Provider rows seeded behind the local Replit model proxy
 * (http://localhost:1106/modelfarm/openai, .../gemini) point at a host that only
 * exists on the dev box. Those rows fall back to the provider's public API;
 * every other provider (Anthropic, OpenRouter, a self-hosted or gateway base
 * URL) keeps its stored URL — including a custom loopback one.
 */
export function normalizeProviderBaseUrl(providerName: string, baseUrl: string): string {
  const publicBaseUrl = PUBLIC_BASE_URLS[providerName];
  if (!publicBaseUrl) return baseUrl;
  try {
    const url = new URL(baseUrl);
    const isReplitProxy = LOOPBACK_HOSTNAMES.has(url.hostname) && url.pathname.includes("/modelfarm");
    return isReplitProxy ? publicBaseUrl : baseUrl;
  } catch {
    return publicBaseUrl;
  }
}
