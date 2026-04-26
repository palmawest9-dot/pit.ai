import { useEffect, useState } from "react";
import { useAuth } from "./auth-context";

// ── Categories ───────────────────────────────────────────────────────────────
//
// IMPORTANT: keep this list in sync with PROMPT_CATEGORY_IDS in
// artifacts/api-server/src/routes/user-prompts.ts. The server validates
// incoming categories against its own copy of this allow-list.

export const PROMPT_CATEGORIES = [
  { id: "general", label: "General" },
  { id: "coding", label: "Coding" },
  { id: "writing", label: "Writing" },
  { id: "marketing", label: "Marketing" },
  { id: "research", label: "Research" },
  { id: "analysis", label: "Analysis" },
] as const;

export type PromptCategory = (typeof PROMPT_CATEGORIES)[number]["id"];

export const DEFAULT_CATEGORY: PromptCategory = "general";

const CATEGORY_IDS: Set<string> = new Set(PROMPT_CATEGORIES.map((c) => c.id));

export function isPromptCategory(value: unknown): value is PromptCategory {
  return typeof value === "string" && CATEGORY_IDS.has(value);
}

// ── Prompt model ─────────────────────────────────────────────────────────────
//
// `id` stays a string at the client boundary so that mock prompts (string ids
// like "code-review") and user prompts (numeric DB ids stringified) can coexist
// in the same list and lookup paths without union types. The cache stringifies
// server ids on read and parses them back on write.

export type UserPrompt = {
  id: string;
  title: string;
  description: string;
  content: string;
  category: PromptCategory;
  /** Total number of times the user clicked "Send to Chat" on this prompt. */
  usageCount: number;
  /** Epoch ms of the most recent use, or `null` if never used. */
  lastUsedAt: number | null;
  /** True when the user has pinned this prompt to the top of the library. */
  isFavorite: boolean;
  /**
   * True when the owner has shared this prompt via a public link
   * (`/prompts/:id/public`). Defaults to false.
   */
  isPublic: boolean;
  createdAt: number;
};

/**
 * Trimmed prompt shape returned by the public read endpoints
 * (GET /api/prompts/public and GET /api/prompts/public/:id). Intentionally
 * omits owner id, usage stats, favorite/public flags, and timestamps —
 * anonymous viewers don't need them and we don't want to leak more than
 * necessary.
 *
 * `voteCount` is the aggregate upvote tally (visible to everyone).
 * `hasVoted` is the calling user's own membership — true only when the
 * caller is signed in AND has voted; the server never names other voters.
 */
export type PublicPrompt = {
  id: string;
  title: string;
  description: string;
  content: string;
  category: PromptCategory;
  voteCount: number;
  hasVoted: boolean;
};

// ── API wire types ───────────────────────────────────────────────────────────

type ApiPrompt = {
  id: number;
  title: string;
  description: string;
  content: string;
  category: string;
  usageCount: number;
  lastUsedAt: string | null;
  isFavorite: boolean;
  isPublic: boolean;
  createdAt: string;
  updatedAt: string;
};

function fromApi(row: ApiPrompt): UserPrompt {
  return {
    id: String(row.id),
    title: row.title,
    description: row.description,
    content: row.content,
    category: isPromptCategory(row.category) ? row.category : DEFAULT_CATEGORY,
    // Older API responses (pre-usage-tracking) won't have these fields. Fall
    // back to safe defaults so the client doesn't crash on stale caches.
    usageCount: typeof row.usageCount === "number" ? row.usageCount : 0,
    lastUsedAt: row.lastUsedAt ? Date.parse(row.lastUsedAt) : null,
    isFavorite: typeof row.isFavorite === "boolean" ? row.isFavorite : false,
    isPublic: typeof row.isPublic === "boolean" ? row.isPublic : false,
    createdAt: Date.parse(row.createdAt),
  };
}

async function readJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  if (!text) return {} as T;
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new Error(`Server returned non-JSON response (HTTP ${res.status})`);
  }
}

async function apiGet(): Promise<UserPrompt[] | null> {
  const res = await fetch("/api/prompts", { credentials: "same-origin" });
  // 401 = not authenticated. Treat as "no prompts visible right now" so the UI
  // gracefully renders the mock-only list instead of throwing.
  if (res.status === 401) return null;
  if (!res.ok) throw new Error(`Failed to load prompts (HTTP ${res.status})`);
  const body = await readJson<{ prompts: ApiPrompt[] }>(res);
  return (body.prompts ?? []).map(fromApi);
}

async function apiPost(input: {
  title: string;
  description: string;
  content: string;
  category: PromptCategory;
}): Promise<UserPrompt> {
  const res = await fetch("/api/prompts", {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!res.ok) {
    if (res.status === 401)
      throw new Error("You need to sign in to save prompts.");
    throw new Error(`Couldn't save the prompt (HTTP ${res.status})`);
  }
  const body = await readJson<{ prompt: ApiPrompt }>(res);
  return fromApi(body.prompt);
}

async function apiPatch(
  id: string,
  patch: Partial<
    Pick<
      UserPrompt,
      | "title"
      | "description"
      | "content"
      | "category"
      | "isFavorite"
      | "isPublic"
    >
  >,
): Promise<UserPrompt | null> {
  const res = await fetch(`/api/prompts/${encodeURIComponent(id)}`, {
    method: "PATCH",
    credentials: "same-origin",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    if (res.status === 401)
      throw new Error("You need to sign in to edit prompts.");
    throw new Error(`Couldn't update the prompt (HTTP ${res.status})`);
  }
  const body = await readJson<{ prompt: ApiPrompt }>(res);
  return fromApi(body.prompt);
}

async function apiDelete(id: string): Promise<boolean> {
  const res = await fetch(`/api/prompts/${encodeURIComponent(id)}`, {
    method: "DELETE",
    credentials: "same-origin",
  });
  if (res.status === 404) return false;
  if (!res.ok) {
    if (res.status === 401)
      throw new Error("You need to sign in to delete prompts.");
    throw new Error(`Couldn't delete the prompt (HTTP ${res.status})`);
  }
  return true;
}

// ── Module-level cache + subscriber pattern ─────────────────────────────────
//
// The cache is a singleton mirror of the user's prompts as known to the
// server. All mutations go through the API and then update the cache, which
// notifies React subscribers. This preserves the previous synchronous read
// API (`useUserPrompts`, `findDuplicateContent`) while moving writes onto the
// network.

let cache: UserPrompt[] = [];
let initialized = false;
let inflight: Promise<void> | null = null;

const listeners = new Set<() => void>();

function notify() {
  listeners.forEach((l) => {
    try {
      l();
    } catch {
      /* ignore */
    }
  });
}

function setCache(next: UserPrompt[]) {
  cache = next;
  notify();
}

async function loadOnce(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const prompts = await apiGet();
      if (prompts !== null) {
        setCache(prompts);
        await maybeMigrateLocalStorage();
      } else {
        // 401: leave cache empty, mark initialized so we don't spam the API.
        setCache([]);
      }
      initialized = true;
    } finally {
      inflight = null;
    }
  })();
  return inflight;
}

/**
 * Force a fresh load from the server. Used after auth state transitions
 * (sign-in / sign-out) so the cache reflects the new identity.
 */
export async function refreshUserPrompts(): Promise<void> {
  initialized = false;
  await loadOnce();
}

// ── localStorage → DB migration ─────────────────────────────────────────────
//
// Existing users have prompts in localStorage from before this feature
// existed. Once they're authenticated and we've successfully loaded their
// (possibly empty) DB collection, we POST any unmigrated localStorage
// entries up to the API.
//
// Partial-failure safety: each entry is POSTed individually and the
// localStorage key is only cleared once every entry succeeds. Failed entries
// stay in localStorage for the next attempt. The migration flag is set only
// on a clean run, so subsequent loads on the same device skip the work.

const LEGACY_STORAGE_KEY = "pit_user_prompts";
const MIGRATION_FLAG_KEY = "pit_user_prompts_migrated_v1";

type LegacyEntry = {
  id?: unknown;
  title?: unknown;
  description?: unknown;
  content?: unknown;
  category?: unknown;
  createdAt?: unknown;
};

function readLegacyEntries(): LegacyEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is LegacyEntry => !!p && typeof p === "object",
    );
  } catch {
    return [];
  }
}

async function maybeMigrateLocalStorage(): Promise<void> {
  if (typeof window === "undefined") return;
  if (window.localStorage.getItem(MIGRATION_FLAG_KEY) === "true") return;
  const legacy = readLegacyEntries();
  if (legacy.length === 0) {
    // Nothing to migrate, but record that we tried so we never re-check.
    window.localStorage.setItem(MIGRATION_FLAG_KEY, "true");
    return;
  }

  // POST each entry; collect the originals that failed so we can preserve
  // them in localStorage for a future retry.
  const remaining: LegacyEntry[] = [];
  const newRows: UserPrompt[] = [];
  for (const entry of legacy) {
    if (
      typeof entry.title !== "string" ||
      typeof entry.content !== "string" ||
      entry.title.trim().length === 0 ||
      entry.content.trim().length === 0
    ) {
      // Malformed legacy row — drop silently. It would have failed on
      // server-side validation anyway and there's no useful data to keep.
      continue;
    }
    try {
      const created = await apiPost({
        title: entry.title.trim(),
        description:
          typeof entry.description === "string" ? entry.description : "",
        content: entry.content,
        category: isPromptCategory(entry.category)
          ? entry.category
          : DEFAULT_CATEGORY,
      });
      newRows.push(created);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.warn("[user-prompts] migration entry failed:", err);
      remaining.push(entry);
    }
  }

  if (remaining.length === 0) {
    // Clean run — drop the legacy key and lock the migration so we don't
    // re-import anything if the user re-saves something to localStorage.
    window.localStorage.removeItem(LEGACY_STORAGE_KEY);
    window.localStorage.setItem(MIGRATION_FLAG_KEY, "true");
  } else {
    window.localStorage.setItem(
      LEGACY_STORAGE_KEY,
      JSON.stringify(remaining),
    );
  }

  if (newRows.length > 0) {
    // Newly migrated rows: prepend (newest first) and re-notify.
    setCache([...newRows, ...cache]);
  }
}

// ── Public API ──────────────────────────────────────────────────────────────

export async function addUserPrompt(input: {
  title: string;
  description: string;
  content: string;
  category?: PromptCategory;
}): Promise<UserPrompt> {
  const created = await apiPost({
    title: input.title,
    description: input.description,
    content: input.content,
    category: input.category ?? DEFAULT_CATEGORY,
  });
  setCache([created, ...cache]);
  return created;
}

/**
 * Patch an existing user prompt by id. Returns the updated prompt, or null
 * if the row was not found (e.g. deleted in another tab).
 */
export async function updateUserPrompt(
  id: string,
  patch: Partial<
    Pick<
      UserPrompt,
      | "title"
      | "description"
      | "content"
      | "category"
      | "isFavorite"
      | "isPublic"
    >
  >,
): Promise<UserPrompt | null> {
  const updated = await apiPatch(id, patch);
  if (!updated) {
    // Row was missing on the server — drop any stale cache entry too.
    if (cache.some((p) => p.id === id)) {
      setCache(cache.filter((p) => p.id !== id));
    }
    return null;
  }
  // Replace in place to preserve the newest-first ordering invariant.
  const idx = cache.findIndex((p) => p.id === id);
  if (idx === -1) {
    setCache([updated, ...cache]);
  } else {
    const next = [...cache];
    next[idx] = updated;
    setCache(next);
  }
  return updated;
}

/**
 * Record one usage of a saved prompt. Fire-and-forget: the call is dispatched
 * and the cache is updated optimistically so the UI reflects the new count
 * immediately, without blocking the caller's flow (typically navigation to
 * the chat page). Network failures are swallowed silently — the worst-case
 * outcome is a stale count that the next refresh will correct.
 *
 * Mock prompts (string ids that aren't numeric) are skipped: there's no
 * server row to increment.
 */
export function recordPromptUsage(id: string): void {
  // Mock prompts use non-numeric ids ("code-review" etc.) and have no DB row.
  if (!/^\d+$/.test(id)) return;

  // Optimistic cache update so the list/detail UI reflects the new count
  // and "last used" timestamp on the next render — no need to await.
  const idx = cache.findIndex((p) => p.id === id);
  if (idx !== -1) {
    const next = [...cache];
    next[idx] = {
      ...next[idx],
      usageCount: next[idx].usageCount + 1,
      lastUsedAt: Date.now(),
    };
    setCache(next);
  }

  // Fire the request in the background. We don't await so the caller can
  // navigate immediately. Authoritative server values overwrite the optimistic
  // ones on success; failures are swallowed per spec.
  void (async () => {
    try {
      const res = await fetch(
        `/api/prompts/${encodeURIComponent(id)}/use`,
        { method: "POST", credentials: "same-origin" },
      );
      if (!res.ok) return;
      const body = await readJson<{ prompt: ApiPrompt }>(res);
      if (!body?.prompt) return;
      const fresh = fromApi(body.prompt);
      const i = cache.findIndex((p) => p.id === fresh.id);
      if (i === -1) return;
      const next = [...cache];
      next[i] = fresh;
      setCache(next);
    } catch {
      // Silent failure: spec is "do not block UX". The optimistic update
      // remains; a future refresh will reconcile if it was wrong.
    }
  })();
}

/**
 * Tracks favorite-toggle requests that are currently in flight, keyed by
 * prompt id. Used to drop overlapping toggles on the SAME prompt so that a
 * rapid double-click can't leave the cache inconsistent with the server:
 * without this guard, click #1 might fail and roll back to "previous=false"
 * AFTER click #2 had already optimistically set the state to true, leaving
 * the UI showing false while the server stored true.
 *
 * Toggles on DIFFERENT prompts never block each other.
 */
const favoriteInFlight = new Set<string>();

/**
 * Toggle the favorite (pinned) state of a saved prompt.
 *
 * Optimistic: the cache flips immediately so the star button feels snappy
 * and the list re-orders without waiting on the network. The server PATCH
 * runs in the background; on success the authoritative row replaces the
 * optimistic copy, on failure we roll back to the previous state so the
 * UI never lies about the persisted state.
 *
 * Concurrency: if a toggle for the same prompt is already in flight, the
 * new call is dropped (returns immediately). The user's most recent visible
 * state is whatever the in-flight call resolves to; once it settles they
 * can click again. This prevents cache/server divergence under rapid clicks.
 *
 * Mock prompts (non-numeric ids, no DB row) are no-ops — favoriting them
 * would have nowhere to persist to.
 */
export async function setPromptFavorite(
  id: string,
  next: boolean,
): Promise<void> {
  if (!/^\d+$/.test(id)) return;

  // Drop overlapping toggles on the same prompt. See comment on
  // `favoriteInFlight` for the race this prevents.
  if (favoriteInFlight.has(id)) return;

  const idx = cache.findIndex((p) => p.id === id);
  if (idx === -1) return;
  const previous = cache[idx].isFavorite;
  if (previous === next) return; // Nothing to do.

  // Optimistic flip.
  const optimistic = [...cache];
  optimistic[idx] = { ...optimistic[idx], isFavorite: next };
  setCache(optimistic);

  favoriteInFlight.add(id);
  try {
    const updated = await apiPatch(id, { isFavorite: next });
    if (!updated) {
      // Server says the row is gone (deleted in another tab, etc.).
      // Drop our cached copy so the list reflects reality.
      if (cache.some((p) => p.id === id)) {
        setCache(cache.filter((p) => p.id !== id));
      }
      return;
    }
    // Replace with authoritative row to pick up server-side updatedAt etc.
    const i = cache.findIndex((p) => p.id === id);
    if (i === -1) return;
    const fresh = [...cache];
    fresh[i] = updated;
    setCache(fresh);
  } catch {
    // Roll the optimistic flip back so the UI matches the persisted state.
    const i = cache.findIndex((p) => p.id === id);
    if (i === -1) return;
    const rollback = [...cache];
    rollback[i] = { ...rollback[i], isFavorite: previous };
    setCache(rollback);
  } finally {
    favoriteInFlight.delete(id);
  }
}

/**
 * Same per-prompt in-flight guard as `favoriteInFlight`, but for the
 * isPublic toggle. Same race avoidance, same scope.
 */
const publicInFlight = new Set<string>();

/**
 * Toggle the public-share state of a saved prompt.
 *
 * Same shape as `setPromptFavorite`: optimistic flip, server PATCH in the
 * background, rollback on failure, drop-the-row on 404, per-id in-flight
 * lock to prevent rapid-double-click cache/server divergence.
 *
 * Mock prompts (non-numeric ids) are no-ops — there's no DB row to share.
 */
export async function setPromptPublic(
  id: string,
  next: boolean,
): Promise<void> {
  if (!/^\d+$/.test(id)) return;
  if (publicInFlight.has(id)) return;

  const idx = cache.findIndex((p) => p.id === id);
  if (idx === -1) return;
  const previous = cache[idx].isPublic;
  if (previous === next) return;

  const optimistic = [...cache];
  optimistic[idx] = { ...optimistic[idx], isPublic: next };
  setCache(optimistic);

  publicInFlight.add(id);
  try {
    const updated = await apiPatch(id, { isPublic: next });
    if (!updated) {
      if (cache.some((p) => p.id === id)) {
        setCache(cache.filter((p) => p.id !== id));
      }
      return;
    }
    const i = cache.findIndex((p) => p.id === id);
    if (i === -1) return;
    const fresh = [...cache];
    fresh[i] = updated;
    setCache(fresh);
  } catch {
    const i = cache.findIndex((p) => p.id === id);
    if (i === -1) return;
    const rollback = [...cache];
    rollback[i] = { ...rollback[i], isPublic: previous };
    setCache(rollback);
  } finally {
    publicInFlight.delete(id);
  }
}

/**
 * Fetch every public-shared prompt, newest first. Anonymous; returns an
 * empty array when nothing is shared yet. Throws on transport / non-2xx
 * errors so the page can surface a retry-friendly error state.
 *
 * Uncached: viewers may not be authenticated and the feed turns over as
 * owners share / unshare — keeping a stale module-level cache here would
 * make Public ↔ Private toggles look broken to the next visitor.
 */
type PublicPromptApi = {
  id: number;
  title: string;
  description: string;
  content: string;
  category: string;
  voteCount: number;
  hasVoted: boolean;
};

function fromPublicApi(p: PublicPromptApi): PublicPrompt {
  return {
    id: String(p.id),
    title: p.title,
    description: p.description,
    content: p.content,
    category: isPromptCategory(p.category) ? p.category : DEFAULT_CATEGORY,
    // Defensive defaults: rows from a stale API version that doesn't yet
    // include vote fields shouldn't crash the UI.
    voteCount: typeof p.voteCount === "number" ? p.voteCount : 0,
    hasVoted: typeof p.hasVoted === "boolean" ? p.hasVoted : false,
  };
}

/**
 * Sort modes for the public feed. Mirror the server enum in
 * `routes/user-prompts-public.ts` (`SORT_MODES`); when adding a new
 * mode, add it in both places. Invalid values are treated as `newest`
 * by the server, so a stale client never breaks the page.
 */
export const PUBLIC_FEED_SORTS = ["newest", "votes", "trending"] as const;
export type PublicFeedSort = (typeof PUBLIC_FEED_SORTS)[number];

export async function fetchPublicPromptFeed(
  sort: PublicFeedSort = "newest",
): Promise<PublicPrompt[]> {
  const url = `/api/prompts/public?sort=${encodeURIComponent(sort)}`;
  const res = await fetch(url, { credentials: "same-origin" });
  if (!res.ok) {
    throw new Error(`Couldn't load shared prompts (HTTP ${res.status})`);
  }
  const body = await readJson<{ prompts: PublicPromptApi[] }>(res);
  return (body.prompts ?? []).map(fromPublicApi);
}

export async function fetchPublicPrompt(
  id: string,
): Promise<PublicPrompt | null> {
  // Reject obviously invalid ids client-side so we don't bother the server.
  if (!/^\d+$/.test(id)) return null;
  const res = await fetch(
    `/api/prompts/public/${encodeURIComponent(id)}`,
    { credentials: "same-origin" },
  );
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Couldn't load the prompt (HTTP ${res.status})`);
  }
  const body = await readJson<{ prompt: PublicPromptApi }>(res);
  if (!body?.prompt) return null;
  return fromPublicApi(body.prompt);
}

/**
 * Cast or revoke this user's upvote on a public prompt. Auth required —
 * 401 surfaces as a thrown error so the caller can route the user through
 * the auth modal. 404 (prompt missing or no longer public) returns null
 * so the UI can drop the row.
 *
 * The request is intentionally idempotent at the server: voting twice or
 * unvoting twice both succeed silently and return the current authoritative
 * `{voteCount, hasVoted}` so the client can stop guessing.
 */
export async function setPromptVote(
  id: string,
  next: boolean,
): Promise<{ voteCount: number; hasVoted: boolean } | null> {
  if (!/^\d+$/.test(id)) return null;
  const res = await fetch(
    `/api/prompts/${encodeURIComponent(id)}/vote`,
    {
      method: next ? "POST" : "DELETE",
      credentials: "same-origin",
    },
  );
  if (res.status === 404) return null;
  if (res.status === 401) {
    throw new Error("You need to sign in to vote on prompts.");
  }
  if (!res.ok) {
    throw new Error(`Couldn't update your vote (HTTP ${res.status})`);
  }
  const body = await readJson<{ voteCount: number; hasVoted: boolean }>(res);
  return {
    voteCount: typeof body.voteCount === "number" ? body.voteCount : 0,
    hasVoted: !!body.hasVoted,
  };
}

export async function removeUserPrompt(id: string): Promise<void> {
  await apiDelete(id);
  if (cache.some((p) => p.id === id)) {
    setCache(cache.filter((p) => p.id !== id));
  }
}

/**
 * Returns the first existing user prompt whose content matches the given
 * content (after trimming whitespace), or null if none match. Pass `excludeId`
 * to ignore a specific prompt — useful in edit mode so a prompt isn't flagged
 * as a duplicate of itself.
 *
 * Reads from the in-memory cache, which is kept in sync with the server.
 */
export function findDuplicateContent(
  content: string,
  excludeId?: string,
): UserPrompt | null {
  const target = content.trim();
  if (!target) return null;
  for (const p of cache) {
    if (excludeId && p.id === excludeId) continue;
    if (p.content.trim() === target) return p;
  }
  return null;
}

// Tracked at module level so multiple consumers don't each re-fetch when the
// auth status changes — only the first useEffect in any render cycle does.
let lastSeenAuthStatus: string | null = null;

/**
 * Subscribe to the user prompt collection. Triggers a one-shot load on
 * first mount and re-renders whenever the cache changes (mutations, refresh,
 * or completed migration). Also reacts to auth state transitions: signing
 * in / out / switching accounts clears the cache and refetches so users
 * never see another user's prompts.
 */
export function useUserPrompts(): UserPrompt[] {
  const { status } = useAuth();
  const [prompts, setPrompts] = useState<UserPrompt[]>(cache);

  useEffect(() => {
    const onChange = () => setPrompts(cache);
    listeners.add(onChange);

    if (!initialized && !inflight) {
      // Fire-and-forget: the cache will notify on success/failure.
      void loadOnce();
    } else {
      // Reflect any change that landed between render and effect mount.
      onChange();
    }

    return () => {
      listeners.delete(onChange);
    };
  }, []);

  // When the auth status flips ("loading" → "authenticated" → "unauthenticated"
  // and back), reset the cache and refetch. Skips the very first observation
  // since `loadOnce` above already covers initial mount.
  useEffect(() => {
    if (status === "loading") return;
    if (lastSeenAuthStatus !== null && lastSeenAuthStatus !== status) {
      setCache([]);
      void refreshUserPrompts();
    }
    lastSeenAuthStatus = status;
  }, [status]);

  return prompts;
}
