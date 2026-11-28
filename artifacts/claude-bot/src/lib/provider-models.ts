import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { adminApi, type ProviderModelFeed } from "@/lib/admin-api";
import { useAuth } from "@/lib/auth-context";
import type { ModelOption } from "@/components/model-picker";

/**
 * The chat model rail = the seeded list in chat-area plus every model name the
 * deployment's saved provider keys actually unlock (auto-discovered on key save).
 */

const TAG_BY_PROVIDER: Record<string, string> = {
  anthropic: "Claude",
  openai: "GPT",
  google: "Gemini",
  gemini: "Gemini",
  openrouter: "Others",
};

function humanize(id: string): string {
  const bare = id.includes("/") ? id.split("/").slice(-1)[0] : id;
  const words = bare
    .replace(/:free$/, "")
    .replace(/[-_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return words.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function mergeModels(
  base: readonly ModelOption[],
  providers: readonly ProviderModelFeed[]
): ModelOption[] {
  const seen = new Set(base.map((m) => m.id));
  const out: ModelOption[] = [...base];
  for (const provider of providers) {
    const tag = TAG_BY_PROVIDER[provider.providerName] ?? "Others";
    for (const id of provider.models) {
      if (seen.has(id)) continue;
      seen.add(id);
      const label = humanize(id);
      out.push({
        id,
        label,
        shortLabel: label.length > 22 ? `${label.slice(0, 21)}…` : label,
        desc: `From your ${provider.label} key`,
        tag,
        badge: "discovered",
      });
    }
  }
  return out;
}

export function useAvailableModels(base: readonly ModelOption[]): ModelOption[] {
  const { status } = useAuth();
  const { data } = useQuery({
    queryKey: ["admin2", "providers", "models"],
    queryFn: () => adminApi.providers.models(),
    staleTime: 30_000,
    retry: false,
    enabled: status === "authenticated",
  });
  return useMemo(() => mergeModels(base, data ?? []), [base, data]);
}
