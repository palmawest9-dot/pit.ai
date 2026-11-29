const BASE = "/api/admin2";

export type AdminRole = "superadmin" | "editor" | "viewer";

export interface AdminMe {
  adminUserId: number;
  role: AdminRole;
  userId: number;
  email: string;
}

export type KeyTier = "free" | "paid" | "unknown";

export interface Provider {
  id: number;
  providerName: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  models: string[];
  /** The saved models this key offers now (empty only when it ships none of the brand). */
  servedModels?: string[];
  /** Saved models the key does not list now; named on the card, still offered. */
  unlistedModels?: string[];
  isActive: boolean;
  notes: string;
  apiKeyMasked: string | null;
  tier?: KeyTier;
  createdAt: string;
  updatedAt: string;
}

export interface Chatbot {
  id: number;
  name: string;
  slug: string;
  providerId: number | null;
  fallbackProviderId: number | null;
  model: string;
  systemPrompt: string;
  welcomeMessage: string;
  isActive: boolean;
  temperature: number;
  topP: number;
  maxTokens: number;
  allowedDomainsJson: string;
  widgetThemeJson: string;
  webhookUrl: string | null;
  createdAt: string;
  updatedAt: string;
}

/** What the last discovery saw on a key's own model endpoint. */
export interface ProviderProbe {
  at: string;
  /** Ids the endpoint listed, before the provider catalogue filtered them. */
  listed: number;
  /** Of those, the ids this provider really ships (what the app can route). */
  usable: number;
  /** Names of the listed ids this provider does not ship. */
  ignored: string[];
  ok: boolean;
  status?: number;
}

export interface ProviderModelFeed {
  id: number;
  providerName: string;
  label: string;
  models: string[];
  /** Saved models this key does not list now: shown as a note, still offered. */
  unlistedModels?: string[];
  defaultModel: string;
  tier?: KeyTier;
  probe?: ProviderProbe | null;
}

export interface AdminUser {
  id: number;
  userId: number;
  role: AdminRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  email: string;
  userStatus?: string;
}

export interface AuditLog {
  id: number;
  adminUserId: number | null;
  action: string;
  entityType: string | null;
  entityId: string | number | null;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
}

export interface UsageLog {
  id: number;
  chatbotId: number | null;
  providerId: number | null;
  userId: number | null;
  status: string;
  /** The model id that answered this request. */
  model?: string | null;
  promptTokens: number | null;
  completionTokens: number | null;
  latencyMs: number | null;
  createdAt: string;
}

export interface PagedResult<T> {
  page: number;
  pageSize: number;
  data: T[];
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE}${path}`, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...init?.headers },
    ...init,
  });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error((body as { error?: string }).error ?? `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const adminApi = {
  me: () => request<AdminMe>("/me"),

  providers: {
    list: () => request<Provider[]>("/providers"),
    get: (id: number) => request<Provider>(`/providers/${id}`),
    create: (body: Partial<Provider> & { apiKey?: string }) =>
      request<Provider>("/providers", { method: "POST", body: JSON.stringify(body) }),
    update: (id: number, body: Partial<Provider> & { apiKey?: string | null }) =>
      request<Provider>(`/providers/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    // Clearing a key is a PATCH with a null key and no models: the server writes
    // a null column, and the models feed then omits the row.
    clearKey: (id: number) =>
      request<Provider>(`/providers/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ apiKey: null, models: [] }),
      }),
    delete: (id: number) => request<void>(`/providers/${id}`, { method: "DELETE" }),
    test: (id: number) =>
      request<{
        ok: boolean;
        status?: number;
        error?: string;
        noKey?: boolean;
        models?: string[];
        modelCount?: number;
        listed?: number;
        ignored?: string[];
        dropped?: number;
      }>(`/providers/${id}/test`, { method: "POST" }),
    discover: (id: number) =>
      request<{
        ok: boolean;
        status?: number;
        error?: string;
        models: string[];
        modelCount: number;
        added: string[];
        listed?: number;
        ignored?: string[];
        dropped?: number;
        saved: string[];
      }>(`/providers/${id}/discover`, { method: "POST" }),
    models: () =>
      request<ProviderModelFeed[]>("/providers/models"),
    // Which families can answer at all: keyed rows plus the server's own env keys.
    availability: () =>
      request<{ providers: string[]; env: string[] }>("/providers/availability"),
    rotate: (id: number, newApiKey: string) =>
      request<{ ok: boolean; apiKeyMasked: string }>(`/providers/${id}/rotate`, {
        method: "POST", body: JSON.stringify({ newApiKey }),
      }),
    toggle: (id: number) => request<Provider>(`/providers/${id}/toggle`, { method: "POST" }),
  },

  chatbots: {
    list: () => request<Chatbot[]>("/chatbots"),
    get: (id: number) => request<Chatbot>(`/chatbots/${id}`),
    create: (body: Partial<Chatbot>) =>
      request<Chatbot>("/chatbots", { method: "POST", body: JSON.stringify(body) }),
    update: (id: number, body: Partial<Chatbot>) =>
      request<Chatbot>(`/chatbots/${id}`, { method: "PATCH", body: JSON.stringify(body) }),
    delete: (id: number) => request<void>(`/chatbots/${id}`, { method: "DELETE" }),
    duplicate: (id: number) => request<Chatbot>(`/chatbots/${id}/duplicate`, { method: "POST" }),
    toggle: (id: number) => request<Chatbot>(`/chatbots/${id}/toggle`, { method: "POST" }),
  },

  settings: {
    list: () => request<Record<string, unknown>>("/settings"),
    set: (key: string, value: unknown) =>
      request<{ key: string; value: unknown }>(`/settings/${key}`, {
        method: "PUT", body: JSON.stringify({ value }),
      }),
    delete: (key: string) => request<void>(`/settings/${key}`, { method: "DELETE" }),
  },

  adminUsers: {
    list: () => request<AdminUser[]>("/admin-users"),
    add: (email: string, role: AdminRole) =>
      request<AdminUser>("/admin-users", { method: "POST", body: JSON.stringify({ email, role }) }),
    updateRole: (id: number, role: AdminRole) =>
      request<AdminUser>(`/admin-users/${id}`, { method: "PATCH", body: JSON.stringify({ role }) }),
    deactivate: (id: number) =>
      request<AdminUser>(`/admin-users/${id}`, { method: "PATCH", body: JSON.stringify({ isActive: false }) }),
  },

  logs: {
    audit: (params: { page?: number; action?: string; entityType?: string; adminUserId?: number; from?: string; to?: string }) =>
      request<PagedResult<AuditLog>>("/logs/audit?" + new URLSearchParams(
        Object.fromEntries(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))
      )),
    usage: (params: { page?: number; pageSize?: number; status?: string; chatbotId?: number; providerId?: number; from?: string; to?: string }) =>
      request<PagedResult<UsageLog>>("/logs/usage?" + new URLSearchParams(
        Object.fromEntries(Object.entries(params).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]))
      )),
  },

  testConsole: (body: { providerId?: number; chatbotId?: number; prompt: string }) =>
    request<{ ok: boolean; response?: string; latencyMs: number; tokens?: { input: number | null; output: number | null; total: number | null }; error?: string }>(
      "/test-console", { method: "POST", body: JSON.stringify(body) }
    ),

  budget: {
    status: () => request<{ month: string; budget: number | null; currentCost: number; pct: number | null }>("/budget/status"),
  },
};
