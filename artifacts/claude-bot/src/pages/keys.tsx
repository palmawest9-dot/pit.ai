import { useEffect, useMemo, useState } from "react";
import { useLocation } from "wouter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  Lock,
  Pause,
  Play,
  Plus,
  RefreshCw,
  ShieldAlert,
  Trash2,
  Zap,
} from "lucide-react";
import { adminApi, type Provider } from "@/lib/admin-api";
import { useAutoDiscoverModels, freeCount, modelKey } from "@/lib/provider-models";
import { cn } from "@/lib/utils";
import { useToast } from "@/hooks/use-toast";
import { useAuthModal } from "@/lib/auth-modal-context";

/**
 * Keyring — one masked key per provider.
 *
 * Reads and writes the workspace's real provider rows through the admin API:
 * keys go in encrypted, only a server-side mask ever comes back.
 */

interface KeySlot {
  key: string;
  name: string;
  slug: string;
  glyph: string;
  hint: string;
  placeholder: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  docs: string;
}

const SLOTS: KeySlot[] = [
  {
    key: "anthropic",
    name: "Anthropic",
    slug: "anthropic",
    glyph: "A",
    hint: "Claude models answer here",
    placeholder: "sk-ant-…",
    baseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-4-6",
    models: ["claude-sonnet-4-6", "claude-haiku-4-5", "claude-opus-4-6"],
    docs: "console.anthropic.com → API keys",
  },
  {
    key: "openai",
    name: "OpenAI",
    slug: "openai",
    glyph: "O",
    hint: "GPT models answer here",
    placeholder: "sk-…",
    baseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-4o",
    // Only models an OpenAI key serves. `openai/gpt-oss-120b:free` is an
    // OpenRouter route, so it belongs to that card, not this one.
    models: ["gpt-4o"],
    docs: "platform.openai.com → API keys",
  },
  {
    key: "gemini",
    name: "Google Gemini",
    slug: "gemini",
    glyph: "G",
    hint: "Gemini models answer here",
    placeholder: "AIza…",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "google/gemini-2.5-flash",
    models: [
      "google/gemini-2.5-flash",
      "google/gemini-2.5-pro",
      "google/gemini-1.5-flash",
    ],
    docs: "aistudio.google.com → Get API key",
  },
  {
    key: "openrouter",
    name: "OpenRouter",
    slug: "openrouter",
    glyph: "·",
    hint: "Community models answer here",
    placeholder: "sk-or-v1-…",
    baseUrl: "https://openrouter.ai/api/v1",
    defaultModel: "meta-llama/llama-3.3-70b-instruct",
    models: [
      "minimax/minimax-m2.5:free",
      "openai/gpt-oss-120b:free",
      "meta-llama/llama-3.3-70b-instruct",
    ],
    docs: "openrouter.ai → Keys",
  },
];

function findBySlot(providers: Provider[], slot: KeySlot) {
  return providers.find((p) => {
    const name = p.providerName.toLowerCase();
    if (name === slot.key) return true;
    if (slot.key === "gemini" && name === "google") return true;
    // A row may have been created under another name for the same service.
    if (slot.key === "openrouter") {
      return (
        name === "open_router" ||
        p.baseUrl.toLowerCase().includes("openrouter") ||
        p.label.toLowerCase().includes("openrouter")
      );
    }
    return false;
  });
}

type TestState =
  | { status: "idle" }
  | { status: "testing" }
  | { status: "ok"; message: string; models: string[]; ignored?: string[]; at?: number }
  | { status: "fail"; message: string; at?: number };

/**
 * Test results survive a reload: the last probe of each provider is kept in this
 * browser, so navigating away and back no longer wipes what the test found.
 */
const TEST_CACHE_KEY = "pit:provider-tests";

function loadTestState(providerId: number): TestState {
  try {
    const raw = localStorage.getItem(`${TEST_CACHE_KEY}:${providerId}`);
    if (!raw) return { status: "idle" };
    const saved = JSON.parse(raw) as TestState;
    return saved.status === "ok" || saved.status === "fail" ? saved : { status: "idle" };
  } catch {
    return { status: "idle" };
  }
}

function storeTestState(providerId: number, state: TestState): void {
  try {
    if (state.status === "ok" || state.status === "fail") {
      localStorage.setItem(`${TEST_CACHE_KEY}:${providerId}`, JSON.stringify(state));
    } else {
      localStorage.removeItem(`${TEST_CACHE_KEY}:${providerId}`);
    }
  } catch {
    /* private mode: the result just does not outlive the page */
  }
}

function testAge(at?: number): string {
  if (!at) return "";
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60_000));
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  return hours < 24 ? `${hours}h ago` : `${Math.round(hours / 24)}d ago`;
}


function StatusChip({ provider }: { provider?: Provider }) {
  if (!provider?.apiKeyMasked) {
    return (
      <span className="kg-mono inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--kg-line)] px-2 py-1 text-[9.5px] uppercase tracking-[0.14em] text-[var(--kg-faint)]">
        <span className="h-1 w-1 rounded-full bg-[var(--kg-faint)]" aria-hidden />
        Not configured
      </span>
    );
  }
  if (!provider.isActive) {
    return (
      <span className="kg-mono inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--kg-warn)]/30 px-2 py-1 text-[9.5px] uppercase tracking-[0.14em] text-[var(--kg-warn)]">
        <Pause className="h-3 w-3" aria-hidden />
        Paused
      </span>
    );
  }
  return (
    <span className="kg-mono inline-flex items-center gap-1.5 rounded-[4px] border border-[var(--kg-accent-line)] px-2 py-1 text-[9.5px] uppercase tracking-[0.14em] text-[var(--kg-accent)]">
      <span className="kg-live h-1 w-1 rounded-full bg-[var(--kg-accent)]" aria-hidden />
      Key set
    </span>
  );
}

function ProviderKeyCard({ slot, provider }: { slot: KeySlot; provider?: Provider }) {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [baseUrlDraft, setBaseUrlDraft] = useState(provider?.baseUrl ?? slot.baseUrl);
  const [modelDraft, setModelDraft] = useState("");
  useEffect(() => {
    setBaseUrlDraft(provider?.baseUrl ?? slot.baseUrl);
  }, [provider?.baseUrl, slot.baseUrl]);
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testState, setTestState] = useState<TestState>({ status: "idle" });
  const { toast } = useToast();
  const hasKey = Boolean(provider?.apiKeyMasked);
  const setTest = (next: TestState) => {
    setTestState(next);
    if (provider) storeTestState(provider.id, next);
  };
  // Hydrate the last probe of this provider once the row arrives.
  useEffect(() => {
    if (!provider?.id) return;
    setTestState(loadTestState(provider.id));
  }, [provider?.id]);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [autoState, setAutoState] = useState<
    | { status: "idle" }
    | { status: "added"; count: number; added: number }
    | { status: "kept"; detail: string }
    | { status: "removed" }
  >({ status: "idle" });

  const inputId = `key-${slot.key}`;

  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: ["admin2", "providers"] });
  const save = useMutation({
    mutationFn: async ({ apiKey, baseUrl }: { apiKey: string; baseUrl: string }) => {
      const saved = !provider
        ? await adminApi.providers.create({
            providerName: slot.key,
            label: slot.name,
            baseUrl: baseUrl || slot.baseUrl,
            defaultModel: slot.defaultModel,
            models: slot.models,
            isActive: true,
            notes: "",
            apiKey,
          })
        : await (async () => {
            if (provider.isActive === false) {
              await adminApi.providers.toggle(provider.id);
            }
            await adminApi.providers.rotate(provider.id, apiKey);
            return provider;
          })();
      // The endpoint travels with the key: probe, discovery and chat all read
      // the row's base URL, so a BYOK gateway works the moment it is saved.
      if (baseUrl && baseUrl !== saved.baseUrl) {
        await adminApi.providers.update(saved.id, { baseUrl });
      }
      // The key is saved at this point. Discovery is best effort: any failure
      // keeps the seeded models and shows a note, and never undoes the save.
      try {
        const discovery = await adminApi.providers.discover(saved.id);
        return { saved, discovery };
      } catch (e) {
        return {
          saved,
          discovery: {
            ok: false,
            models: [],
            modelCount: 0,
            added: [],
            saved: saved.models,
            error: e instanceof Error ? e.message : "Could not list models",
          },
        };
      }
    },
    onSuccess: async (result) => {
      setDraft("");
      setReveal(false);
      setEditing(false);
      setTest({ status: "idle" });
      setAutoState(result.discovery.ok
        ? { status: "added", count: result.discovery.modelCount, added: result.discovery.added.length }
        : { status: "kept", detail: result.discovery.error ?? "Model list unavailable" });
      await refresh();
    },
    onError: (e) => {
      setError(e instanceof Error ? e.message : "Could not save the key");
    },
  });

  const toggle = useMutation({
    mutationFn: () => adminApi.providers.toggle(provider!.id),
    onSuccess: refresh,
    onError: (e) =>
      setTest({
        status: "fail",
        message: e instanceof Error ? e.message : "Could not change the state",
        at: Date.now(),
      }),
  });

  // Removing a key is a PATCH with apiKey null and models []: the row keeps its
  // place, the key column goes null and the picker stops listing its models.
  const removeKey = useMutation({
    mutationFn: () => adminApi.providers.clearKey(provider!.id),
    onSuccess: async () => {
      setConfirmRemove(false);
      setEditing(false);
      setDraft("");
      setReveal(false);
      setTest({ status: "idle" });
      setAutoState({ status: "removed" });
      await refresh();
      toast({
        title: `${slot.name} key removed`,
        description: `Its models leave the picker and the chat header until a key is added again.`,
        duration: 6000,
      });
    },
    onError: (e) => {
      setConfirmRemove(false);
      setTest({
        status: "fail",
        message: e instanceof Error ? e.message : "Could not remove the key",
        at: Date.now(),
      });
    },
  });

  const runTest = useMutation({
    mutationFn: () => adminApi.providers.test(provider!.id),
    onMutate: () => setTestState({ status: "testing" }),
    onSuccess: (r) => {
      const count = r.models?.length ?? 0;
      const ignored = r.ignored ?? [];
      const ignoredNote =
        ignored.length > 0
          ? ` · ${ignored.length} id${ignored.length === 1 ? "" : "s"} for another provider kept off this card`
          : "";
      setTest(
        r.ok
          ? {
              status: "ok",
              message: `${r.status ? `Reachable · HTTP ${r.status}` : "Reachable"} · ${count} model${count === 1 ? "" : "s"}${ignoredNote}`,
              models: r.models ?? [],
              ignored,
              at: Date.now(),
            }
          : {
              status: "fail",
              message: r.noKey
                ? "No key stored for this provider — save one first."
                : `${r.error ?? `HTTP ${r.status ?? "error"}`}`,
              at: Date.now(),
            }
      );
    },
    onError: (e) =>
      setTest({
        status: "fail",
        message: e instanceof Error ? e.message : "Test failed",
        at: Date.now(),
      }),
  });

  const addAll = useMutation({
    mutationFn: (models: string[]) => {
      const current = provider?.models ?? [];
      const merged = [...current];
      for (const id of models) if (!merged.some((m) => modelKey(m) === modelKey(id))) merged.push(id);
      const defaultModel =
        provider?.defaultModel && merged.includes(provider.defaultModel)
          ? provider.defaultModel
          : (models[0] ?? provider?.defaultModel ?? slot.defaultModel);
      return adminApi.providers.update(provider!.id, { models: merged, defaultModel });
    },
    onSuccess: async () => {
      await refresh();
      setTestState((prev) => {
        if (prev.status !== "ok") return prev;
        const next = { ...prev, message: `${prev.message} · models saved` };
        storeTestState(provider!.id, next);
        return next;
      });
    },
    onError: (e) =>
      setTest({
        status: "fail",
        message: e instanceof Error ? e.message : "Could not save the models",
        at: Date.now(),
      }),
  });

  // Adding a model by hand: always available once a key is saved, so a model a
  // gateway serves but does not list can still be put on the card.
  const addModel = useMutation({
    mutationFn: (id: string) => {
      const current = provider?.models ?? [];
      const merged = current.some((m) => modelKey(m) === modelKey(id)) ? current : [...current, id];
      return adminApi.providers.update(provider!.id, {
        models: merged,
        defaultModel: provider?.defaultModel || id,
      });
    },
    onSuccess: async () => {
      setModelDraft("");
      await refresh();
    },
    onError: (e) =>
      setError(e instanceof Error ? e.message : "Could not add that model"),
  });

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const value = draft.trim();
    if (value.length < 16) {
      setError("That looks too short for an API key — paste the full value.");
      return;
    }
    const baseUrl = baseUrlDraft.trim();
    if (baseUrl && !/^https?:\/\/\S+$/i.test(baseUrl)) {
      setError("Base URL must start with http:// or https://");
      return;
    }
    setError(null);
    save.mutate({ apiKey: value, baseUrl });
  };

  const masked = provider?.apiKeyMasked ?? null;
  const configured = Boolean(provider);

  // Models the test found that the provider row does not store yet, so "Add all"
  // says how much it will actually change. Ids compare the way the catalogue
  // does (case, `:free`, `vendor/` and dots) so a saved model never looks
  // missing, and a missing model never looks saved.
  const savedModels = provider?.models ?? [];
  const savedKeys = new Set(savedModels.map(modelKey));
  const pendingModels =
    testState.status === "ok" ? testState.models.filter((id) => !savedKeys.has(modelKey(id))) : [];

  return (
    <section
      aria-labelledby={`${inputId}-title`}
      className="min-w-0 rounded-[var(--kg-radius)] border border-[var(--kg-line)] bg-[var(--kg-surface)]"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[var(--kg-line)] px-4 py-3">
        <div className="flex min-w-0 items-start gap-3">
          <span
            className={cn(
              "mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-[var(--kg-radius-sm)] border text-[12px] font-semibold",
              configured
                ? "border-[var(--kg-accent-line)] bg-[var(--kg-accent-soft)] text-[var(--kg-accent)]"
                : "border-[var(--kg-line-strong)] text-[var(--kg-faint)]"
            )}
            aria-hidden
          >
            {slot.glyph}
          </span>
          <div className="min-w-0">
            <h2 id={`${inputId}-title`} className="text-[14px] font-medium text-[var(--kg-text)]">
              {slot.name}
            </h2>
            <p className="kg-mono mt-0.5 truncate text-[10.5px] text-[var(--kg-faint)]">
              {slot.slug} · {slot.hint}
            </p>
          </div>
        </div>
        <StatusChip provider={provider} />
        {provider?.tier && provider.tier !== "unknown" && (
          <span
            data-testid={`tier-${slot.key}`}
            title="Probed from this key — is_free_tier on the provider"
            className={cn(
              "kg-mono inline-flex items-center rounded-[4px] border px-2 py-1 text-[9.5px] uppercase tracking-[0.14em]",
              provider.tier === "free"
                ? "border-[var(--kg-accent-line)] text-[var(--kg-accent)]"
                : "border-[var(--kg-line-strong)] text-[var(--kg-warn)]"
            )}
          >
            {provider.tier === "free" ? "Free key" : "Paid key"}
          </span>
        )}
      </div>

      <div className="space-y-3 px-4 py-3">
        {autoState.status !== "idle" && (
          <p
            role="status"
            data-testid={`autodiscover-${slot.key}`}
            className={cn(
              "kg-mono flex items-start gap-1.5 text-[10.5px] leading-relaxed",
              autoState.status === "added" ? "text-[var(--kg-accent)]" : "text-[var(--kg-muted)]"
            )}
          >
            <span
              className={cn(
                "mt-1.5 h-1 w-1 shrink-0 rounded-full",
                autoState.status === "added" ? "bg-[var(--kg-accent)]" : "bg-[var(--kg-warn)]"
              )}
              aria-hidden
            />
            <span className="min-w-0 break-words">
              {autoState.status === "removed"
                ? "Key removed · this provider is out of the picker until a key is added again"
                : autoState.status === "added"
                ? `${autoState.count} model${autoState.count === 1 ? "" : "s"} on this key · ${autoState.added} added to the picker`
                : `Key saved · ${autoState.detail}. Seeded models kept.`}
            </span>
          </p>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 shrink-0 text-[var(--kg-faint)]" aria-hidden />
            <span
              className={cn(
                "kg-mono truncate text-[12px]",
                masked ? "tracking-[0.08em] text-[var(--kg-muted)]" : "text-[var(--kg-faint)]"
              )}
            >
              {masked ?? "No key stored"}
            </span>
          </div>
          <button
            type="button"
            onClick={() => {
              setEditing((v) => !v);
              setError(null);
            }}
            className="kg-btn kg-focus min-h-[36px] px-3 text-[11px] uppercase tracking-[0.1em]"
            aria-expanded={editing}
            aria-controls={`${inputId}-form`}
          >
            {masked ? "Change" : "Add key"}
          </button>
        </div>

        {editing && (
          <form
            id={`${inputId}-form`}
            onSubmit={submit}
            className="kg-enter space-y-3 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line-strong,#3a3f46)] bg-[#0d0f12] p-3"
          >
            <div>
              <label
                htmlFor={`${inputId}-base`}
                className="kg-mono mb-1 flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--kg-text)]"
              >
                <Link2 className="h-3.5 w-3.5" aria-hidden />
                Base URL (endpoint)
              </label>
              <input
                id={`${inputId}-base`}
                name={`${inputId}-base`}
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={baseUrlDraft}
                onChange={(e) => {
                  setBaseUrlDraft(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={slot.baseUrl}
                aria-describedby={`${inputId}-base-help`}
                data-testid={`input-base-url-${slot.key}`}
                className="kg-field border border-[var(--kg-line-strong,#3a3f46)] bg-[#14171b]"
              />
              <p
                id={`${inputId}-base-help`}
                className="mt-1 text-[11px] leading-relaxed text-[var(--kg-muted)]"
              >
                Used for test, discovery and chat. Leave it as{" "}
                <span className="kg-mono text-[10.5px] text-[var(--kg-text)]">{slot.baseUrl}</span>{" "}
                for {slot.name}; point it at your gateway (for example{" "}
                <span className="kg-mono text-[10.5px] text-[var(--kg-text)]">
                  https://api.xpiki.com
                </span>
                ) when the key was issued somewhere else.
              </p>
            </div>
            <div>
              <label
                htmlFor={inputId}
                className="kg-mono mb-1 block text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[var(--kg-text)]"
              >
                {masked ? "Replace key" : "New key"} · {slot.slug}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    id={inputId}
                    name={inputId}
                    type={reveal ? "text" : "password"}
                    autoComplete="off"
                    spellCheck={false}
                    value={draft}
                    onChange={(e) => {
                      setDraft(e.target.value);
                      if (error) setError(null);
                    }}
                    placeholder={slot.placeholder}
                    aria-invalid={Boolean(error)}
                    aria-describedby={`${inputId}-help`}
                    className="kg-field pr-11"
                  />
                  <button
                    type="button"
                    onClick={() => setReveal((v) => !v)}
                    aria-label={reveal ? "Hide key" : "Show key"}
                    className="kg-focus absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-[var(--kg-radius-sm)] text-[var(--kg-faint)] hover:text-[var(--kg-text)]"
                  >
                    {reveal ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
            </div>
            {error ? (
              <p id={`${inputId}-help`} role="alert" className="text-[11px] text-[var(--kg-danger)]">
                {error}
              </p>
            ) : (
              <p id={`${inputId}-help`} className="text-[11px] leading-relaxed text-[var(--kg-faint)]">
                Get it at {slot.docs}. Stored encrypted server-side; the browser
                only ever sees a mask.
              </p>
            )}
            <button
              type="submit"
              disabled={save.isPending}
              className="kg-btn kg-btn-primary kg-focus w-full"
            >
              {save.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
              ) : (
                <Check className="h-4 w-4" aria-hidden />
              )}
              Save key and base URL
            </button>
          </form>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--kg-line)] pt-2.5">
          <p
            className="kg-mono min-w-0 break-all text-[10px] text-[var(--kg-faint)]"
            title={provider?.baseUrl ?? slot.baseUrl}
            data-testid={`base-url-${slot.key}`}
          >
            Base URL · {provider?.baseUrl ?? slot.baseUrl}
          </p>
          <button
            type="button"
            onClick={() => {
              setEditing(true);
              setError(null);
              requestAnimationFrame(() =>
                document.getElementById(`${inputId}-base`)?.focus()
              );
            }}
            data-testid={`button-edit-base-url-${slot.key}`}
            aria-label={`Change the ${slot.name} base URL`}
            className="kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em]"
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden />
            Base URL
          </button>
          <div className="flex flex-wrap items-center justify-end gap-1.5">
            {provider && masked && !confirmRemove && (
              <button
                type="button"
                onClick={() => setConfirmRemove(true)}
                data-testid={`button-remove-key-${slot.key}`}
                aria-label={`Remove the stored ${slot.name} key`}
                className="kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em] text-[var(--kg-danger)]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden />
                Remove key
              </button>
            )}
            {provider && masked && confirmRemove && (
              <div
                role="group"
                aria-label={`Confirm removing the ${slot.name} key`}
                className="flex flex-wrap items-center gap-1.5"
              >
                <span className="kg-mono text-[10px] uppercase tracking-[0.12em] text-[var(--kg-warn)]">
                  Remove key?
                </span>
                <button
                  type="button"
                  onClick={() => removeKey.mutate()}
                  disabled={removeKey.isPending}
                  data-testid={`button-confirm-remove-${slot.key}`}
                  className="kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em] text-[var(--kg-danger)]"
                >
                  {removeKey.isPending ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" aria-hidden />
                  )}
                  Remove
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRemove(false)}
                  data-testid={`button-cancel-remove-${slot.key}`}
                  className="kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em]"
                >
                  Cancel
                </button>
              </div>
            )}
            {provider && (
              <button
                type="button"
                onClick={() => runTest.mutate()}
                disabled={!provider.isActive || !hasKey || testState.status === "testing"}
                data-testid={`button-test-${slot.key}`}
                title={
                  !hasKey
                    ? "No key configured for this provider — save a key first"
                    : "List the models this key can reach"
                }
                aria-label={
                  !hasKey ? `${slot.name}: no key configured, test disabled` : `Test the ${slot.name} key`
                }
                className={cn(
                  "kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em]",
                  !hasKey && "cursor-not-allowed opacity-40"
                )}
              >
                {testState.status === "testing" ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Zap className="h-3.5 w-3.5" aria-hidden />
                )}
                {hasKey ? "Test" : "No key"}
              </button>
            )}
            {provider && (
              <button
                type="button"
                onClick={() => toggle.mutate()}
                disabled={toggle.isPending}
                className="kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em]"
                aria-label={provider.isActive ? `Pause ${slot.name}` : `Resume ${slot.name}`}
              >
                {provider.isActive ? (
                  <Pause className="h-3.5 w-3.5" aria-hidden />
                ) : (
                  <Play className="h-3.5 w-3.5" aria-hidden />
                )}
                {provider.isActive ? "Pause" : "Resume"}
              </button>
            )}
          </div>
        </div>

        {testState.status !== "idle" && testState.status !== "testing" && (
          <div className="space-y-2">
            <p
              role="status"
              className={cn(
                "kg-mono flex items-start gap-1.5 text-[10.5px]",
                testState.status === "ok" ? "text-[var(--kg-accent)]" : "text-[var(--kg-danger)]"
              )}
            >
              <span
                className={cn(
                  "mt-1 h-1 w-1 shrink-0 rounded-full",
                  testState.status === "ok" ? "bg-[var(--kg-accent)]" : "bg-[var(--kg-danger)]"
                )}
                aria-hidden
              />
              <span className="min-w-0 break-words">{testState.message}</span>
              {testAge(testState.at) && (
                <span className="ml-auto shrink-0 pl-2 text-[9.5px] uppercase tracking-[0.1em] text-[var(--kg-faint)]">
                  {testAge(testState.at)}
                </span>
              )}
            </p>

            {testState.status === "ok" && testState.models.length > 0 && (
              <div className="rounded-[var(--kg-radius-sm)] border border-[var(--kg-line)] bg-[var(--kg-surface-2)] p-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p
                    className="kg-mono text-[10px] uppercase tracking-[0.14em] text-[var(--kg-muted)]"
                    data-testid={`test-model-count-${slot.key}`}
                  >
                    {testState.models.length} model
                    {testState.models.length === 1 ? "" : "s"} on this key
                  </p>
                  <p
                    className="kg-mono text-[9.5px] leading-relaxed text-[var(--kg-faint)]"
                    data-testid={`test-model-explainer-${slot.key}`}
                  >
                    {(() => {
                      // Saved models stay on the row; only the ones the key
                      // lists now are offered, and this line says which.
                      const saved = provider?.models.length ?? 0;
                      const fixed = (provider?.models ?? []).filter((m) => slot.models.includes(m)).length;
                      const discovered = saved - fixed;
                      const listed = testState.models.length;
                      if (saved === listed) {
                        return `${saved} saved = ${fixed} built-in + ${discovered} discovered; the key lists the same ${listed}.`;
                      }
                      return `${saved} saved (${fixed} built-in + ${discovered} discovered) · the key lists ${listed} right now; the rest stay saved but are not offered until the key lists them.`;
                    })()}
                  </p>
                  {/* TEST already saves what the gateway lists, so this control is
                      always usable: it adds what is still missing, or re-applies the
                      list the key just reported. */}
                  <button
                    type="button"
                    onClick={() =>
                      addAll.mutate(pendingModels.length > 0 ? pendingModels : testState.models)
                    }
                    disabled={addAll.isPending}
                    data-testid={`button-add-all-${slot.key}`}
                    className="kg-btn kg-btn-ghost kg-focus min-h-[36px] px-2.5 text-[10.5px] uppercase tracking-[0.1em]"
                  >
                    {addAll.isPending ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden />
                    )}
                    {pendingModels.length > 0
                      ? `Add ${pendingModels.length} to this key`
                      : `Re-sync ${testState.models.length} to this key`}
                  </button>
                  {pendingModels.length === 0 && addAll.isSuccess && (
                    <p
                      className="kg-mono flex items-center gap-1 text-[9.5px] text-[var(--kg-faint)]"
                      data-testid={`all-added-${slot.key}`}
                    >
                      <Check className="h-3 w-3 text-[var(--kg-accent)]" aria-hidden />
                      all {testState.models.length} saved
                    </p>
                  )}
                </div>
                <ul className="mt-2 flex max-h-36 flex-wrap gap-1 overflow-y-auto">
                  {testState.models.map((modelId) => (
                    <li
                      key={modelId}
                      title={savedModels.includes(modelId) ? "Saved on this key" : "Not saved yet"}
                      className={cn(
                        "kg-mono max-w-full truncate rounded-[3px] border px-1.5 py-0.5 text-[10px]",
                        savedModels.includes(modelId)
                          ? "border-[var(--kg-accent)]/35 text-[var(--kg-text)]"
                          : "border-[var(--kg-line)] text-[var(--kg-muted)]"
                      )}
                    >
                      {modelId}
                    </li>
                  ))}
                </ul>
                {(testState.ignored ?? []).length > 0 && (
                  <div className="mt-2 border-t border-[var(--kg-line)] pt-2">
                    <p className="kg-mono text-[9.5px] uppercase tracking-[0.12em] text-[var(--kg-faint)]">
                      {(testState.ignored ?? []).length} listed id
                      {(testState.ignored ?? []).length === 1 ? "" : "s"} from another provider — kept
                      off this card
                    </p>
                    <ul className="mt-1 flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                      {(testState.ignored ?? []).map((modelId) => (
                        <li
                          key={modelId}
                          className="kg-mono max-w-full truncate rounded-[3px] border border-[var(--kg-line)] px-1.5 py-0.5 text-[10px] text-[var(--kg-muted)]"
                        >
                          {modelId}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            {testState.status === "ok" && testState.models.length === 0 && (
              <div className="rounded-[var(--kg-radius-sm)] border border-[var(--kg-line)] bg-[var(--kg-surface-2)] p-2.5">
                {(testState.ignored ?? []).length > 0 ? (
                  <>
                    <p className="text-[11.5px] leading-relaxed text-[var(--kg-text)]">
                      This key answered with {(testState.ignored ?? []).length} model id
                      {(testState.ignored ?? []).length === 1 ? "" : "s"}, none of them a{" "}
                      {slot.name} model — they name another provider, so they are listed under
                      that provider&apos;s card instead. No {slot.name} model is offered for this
                      key.
                    </p>
                    <p className="kg-mono mt-1 text-[10px] leading-relaxed text-[var(--kg-muted)]">
                      The gateway in the base URL lists these: {(testState.ignored ?? []).join(", ")}
                    </p>
                    <p className="kg-mono mt-1 text-[10px] leading-relaxed text-[var(--kg-faint)]">
                      To chat with {slot.name} models, set this provider&apos;s base URL to the one the
                      key was issued for (for example https://api.openai.com/v1) and save a key for it.
                    </p>
                  </>
                ) : (
                  <p className="kg-mono text-[10px] text-[var(--kg-faint)]">
                    The key answered but listed no models. Check that it may read the model list, or
                    add models by hand below.
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {provider && provider.apiKeyMasked && (
          <div className="mt-2 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line)] p-2">
            <label
              htmlFor={`${inputId}-model`}
              className="kg-mono mb-1 block text-[9.5px] uppercase tracking-[0.12em] text-[var(--kg-muted)]"
            >
              Add a model by id
            </label>
            <div className="flex items-center gap-2">
              <input
                id={`${inputId}-model`}
                name={`${inputId}-model`}
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={modelDraft}
                onChange={(e) => setModelDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    const id = modelDraft.trim();
                    if (id) addModel.mutate(id);
                  }
                }}
                placeholder={slot.defaultModel || "model-id"}
                data-testid={`input-add-model-${slot.key}`}
                className="kg-field kg-mono min-w-0 flex-1 text-[11px]"
              />
              <button
                type="button"
                onClick={() => {
                  const id = modelDraft.trim();
                  if (id) addModel.mutate(id);
                }}
                disabled={modelDraft.trim().length === 0 || addModel.isPending}
                data-testid={`button-add-model-${slot.key}`}
                className="kg-btn kg-btn-ghost kg-focus min-h-[36px] shrink-0 px-2.5 text-[10.5px] uppercase tracking-[0.1em]"
              >
                {addModel.isPending ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                ) : (
                  <Plus className="h-3.5 w-3.5" aria-hidden />
                )}
                Add model
              </button>
            </div>
          </div>
        )}

        {provider && provider.apiKeyMasked && (
          <p className="kg-mono text-[10px] text-[var(--kg-faint)]">
            default model{" "}
            <span className="text-[var(--kg-muted)]">{provider.defaultModel || "not set"}</span>
            {" · "}
            {(() => {
              // One number for the card and the picker: the models the key
              // lists right now. Saved models it does not list are named on the
              // line below, so they are not silently gone.
              const served = provider.servedModels ?? provider.models;
              const count = served.length;
              const free = freeCount(served);
              // OpenRouter mixes free and paid models; show both numbers so a
              // free key knows how much of the row is usable.
              if (slot.key === "openrouter") {
                return `${count} model${count === 1 ? "" : "s"} the key lists, ${free} free`;
              }
              return `${count} model${count === 1 ? "" : "s"} the key lists now`;
            })()}
          </p>
        )}
        {provider && provider.apiKeyMasked && (provider.unlistedModels ?? []).length > 0 && (
          <p
            className="kg-mono mt-1 text-[10px] leading-relaxed text-[var(--kg-faint)]"
            data-testid={`unlisted-models-${slot.key}`}
          >
            not listed by this key, so not offered:{" "}
            <span className="text-[var(--kg-muted)]">{(provider.unlistedModels ?? []).join(", ")}</span>{" "}
            — fix the key or its base URL to bring them back.
          </p>
        )}
      </div>
    </section>
  );
}

function KeyCardSkeleton() {
  return (
    <div
      aria-hidden
      className="animate-pulse rounded-[var(--kg-radius)] border border-[var(--kg-line)] bg-[var(--kg-surface)] p-4"
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-[var(--kg-radius-sm)] bg-[var(--kg-surface-2)]" />
          <div className="space-y-1.5">
            <div className="h-3 w-24 rounded bg-[var(--kg-surface-2)]" />
            <div className="h-2.5 w-32 rounded bg-[var(--kg-surface-2)]" />
          </div>
        </div>
        <div className="h-5 w-16 rounded bg-[var(--kg-surface-2)]" />
      </div>
      <div className="mt-4 h-9 w-full rounded bg-[var(--kg-surface-2)]" />
    </div>
  );
}

export default function KeysPage() {
  const [, setLocation] = useLocation();
  const { requireAuth } = useAuthModal();
  const me = useQuery({
    queryKey: ["admin2", "me"],
    queryFn: adminApi.me,
    retry: false,
  });
  const providers = useQuery({
    queryKey: ["admin2", "providers"],
    queryFn: adminApi.providers.list,
    retry: false,
    enabled: me.isSuccess,
  });

  // Refresh the model list of every saved key on load, so keys saved before
  // discovery existed (or ones that have since unlocked more models) show up
  // without a manual Test click.
  useAutoDiscoverModels();

  const denial = me.error instanceof Error ? me.error.message : null;
  const needsSignIn = denial === "Not authenticated" || denial === "Session expired";
  const forbidden = Boolean(denial) && !needsSignIn;

  const configuredCount = useMemo(() => {
    if (!providers.data) return 0;
    return SLOTS.filter((slot) => Boolean(findBySlot(providers.data, slot)?.apiKeyMasked)).length;
  }, [providers.data]);

  return (
    <main className="kg relative min-h-dvh overflow-x-hidden">
      <div className="kg-grid pointer-events-none absolute inset-0" aria-hidden />

      <div className="relative mx-auto w-full max-w-[960px] px-4 pb-16 pt-5 sm:px-6">
        <header className="flex items-center justify-between gap-3">
          <button
            onClick={() => setLocation("/")}
            className="kg-btn kg-btn-ghost kg-focus px-3"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden />
            Chat
          </button>
          <span className="kg-eyebrow hidden sm:inline">Pit · keyring</span>
          <a
            href="/admin2/providers"
            className="kg-link kg-focus kg-mono inline-flex min-h-[44px] items-center text-[12px] uppercase tracking-[0.14em]"
          >
            All providers
          </a>
        </header>

        <div className="mt-8 space-y-3">
          <p className="kg-eyebrow">Bring your own API key</p>
          <h1 className="text-[clamp(1.7rem,4.6vw,2.4rem)] font-semibold leading-[1.1] tracking-[-0.03em] text-white">
            Your keys, your models.
          </h1>
          <p className="max-w-[58ch] text-[14px] leading-relaxed text-[var(--kg-muted)]">
            One key per provider is enough to unlock every model that provider
            serves. Paste it once — Pit encrypts it server-side, masks it here,
            and routes your chats with it.
          </p>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-x-5 gap-y-2 border-y border-[var(--kg-line)] py-3">
          <p className="kg-mono flex items-center gap-2 text-[12px] uppercase tracking-[0.14em] text-[var(--kg-faint)]">
            <Lock className="h-3 w-3" aria-hidden />
            AES-256-GCM at rest
          </p>
          <p className="kg-mono text-[12px] uppercase tracking-[0.14em] text-[var(--kg-faint)]">
            {!me.isSuccess
              ? "Owner sign-in required"
              : providers.isSuccess
                ? `${configuredCount}/${SLOTS.length} providers configured`
                : "Reading keyring…"}
          </p>
          <p className="kg-mono ml-auto text-[12px] uppercase tracking-[0.14em] text-[var(--kg-faint)]">
            never exposed to the browser
          </p>
        </div>

        <div className="mt-6 grid gap-3">
          {me.isLoading || (me.isSuccess && providers.isLoading) ? (
            <>
              <KeyCardSkeleton />
              <KeyCardSkeleton />
              <KeyCardSkeleton />
            </>
          ) : needsSignIn || forbidden ? (
            <div className="rounded-[var(--kg-radius)] border border-[var(--kg-line)] bg-[var(--kg-surface)] p-6">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[var(--kg-warn)]" aria-hidden />
                <div className="space-y-2">
                  <h2 className="text-[15px] font-medium text-[var(--kg-text)]">
                    {needsSignIn ? "The keyring is locked" : "Owner access required"}
                  </h2>
                  <p className="max-w-[52ch] text-[13px] leading-relaxed text-[var(--kg-muted)]">
                    {needsSignIn
                      ? "Provider API keys belong to the workspace owner. Sign in with the owner account to add or rotate them."
                      : `This account cannot manage keys: ${denial}. Ask the workspace owner to grant access, then reload.`}
                  </p>
                  <ul
                    className="flex flex-wrap gap-2 pt-1"
                    aria-label="Providers managed by this keyring"
                  >
                    {SLOTS.map((slot) => (
                      <li
                        key={slot.key}
                        className="flex items-center gap-2 rounded-[var(--kg-radius-sm)] border border-[var(--kg-line)] px-2.5 py-1"
                      >
                        <span aria-hidden className="kg-mono text-[10px] text-[var(--kg-faint)]">
                          {slot.glyph}
                        </span>
                        <span className="text-[12px] text-[var(--kg-muted)]">{slot.name}</span>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2 pt-1">
                    {needsSignIn && (
                      <button
                        type="button"
                        onClick={() =>
                          requireAuth(
                            () => {
                              me.refetch();
                              providers.refetch();
                            },
                            { intro: "Sign in with the workspace owner account to open the keyring." },
                          )
                        }
                        className="kg-btn kg-btn-primary kg-focus"
                      >
                        Sign in to open the keyring
                      </button>
                    )}
                    {forbidden && (
                      <button
                        onClick={() => {
                          me.refetch();
                          providers.refetch();
                        }}
                        className="kg-btn kg-focus"
                      >
                        <RefreshCw className="h-4 w-4" aria-hidden />
                        Try again
                      </button>
                    )}
                    <button onClick={() => setLocation("/")} className="kg-btn kg-btn-ghost kg-focus">
                      Back to chat
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : providers.isError ? (
            <div className="rounded-[var(--kg-radius)] border border-[var(--kg-danger)]/30 bg-[var(--kg-surface)] p-6">
              <h2 className="text-[15px] font-medium text-[var(--kg-text)]">Could not load keys</h2>
              <p role="alert" className="mt-1 text-[13px] text-[var(--kg-muted)]">
                {providers.error instanceof Error ? providers.error.message : "Unknown error"}
              </p>
              <button onClick={() => providers.refetch()} className="kg-btn kg-focus mt-4">
                <RefreshCw className="h-4 w-4" aria-hidden />
                Retry
              </button>
            </div>
          ) : (
            SLOTS.map((slot) => (
              <ProviderKeyCard
                key={slot.key}
                slot={slot}
                provider={findBySlot(providers.data ?? [], slot)}
              />
            ))
          )}
        </div>

        {providers.isSuccess && configuredCount === 0 && (
          <p className="mt-4 text-[12.5px] leading-relaxed text-[var(--kg-muted)]">
            No provider has a key yet. Add one above, then hit Test to pull its
            live model list and save it in one click.
          </p>
        )}

        <footer className="mt-10 border-t border-[var(--kg-line)] pt-4">
          <p className="kg-mono text-[12px] uppercase leading-relaxed tracking-[0.12em] text-[var(--kg-faint)]">
            Pit never logs a key · rotate any time · pauses take effect on the next message
          </p>
        </footer>
      </div>
    </main>
  );
}
