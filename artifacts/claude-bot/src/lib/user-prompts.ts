import { useEffect, useState } from "react";

// ── Categories ───────────────────────────────────────────────────────────────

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

export type UserPrompt = {
  id: string;
  title: string;
  description: string;
  content: string;
  category: PromptCategory;
  createdAt: number;
};

const STORAGE_KEY = "pit_user_prompts";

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

/**
 * Read a single raw localStorage entry and produce a fully-formed UserPrompt,
 * or return null if the entry is missing required fields. Legacy entries
 * persisted before the category field existed are normalized here: a missing
 * or unknown category falls back to DEFAULT_CATEGORY ("general") so existing
 * users keep their saved prompts when they upgrade.
 */
function normalize(raw: unknown): UserPrompt | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  if (
    typeof o.id !== "string" ||
    typeof o.title !== "string" ||
    typeof o.description !== "string" ||
    typeof o.content !== "string" ||
    typeof o.createdAt !== "number"
  ) {
    return null;
  }
  return {
    id: o.id,
    title: o.title,
    description: o.description,
    content: o.content,
    createdAt: o.createdAt,
    category: isPromptCategory(o.category) ? o.category : DEFAULT_CATEGORY,
  };
}

function readAll(): UserPrompt[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const out: UserPrompt[] = [];
    for (const item of parsed) {
      const n = normalize(item);
      if (n) out.push(n);
    }
    return out;
  } catch {
    return [];
  }
}

function writeAll(prompts: UserPrompt[]) {
  if (typeof window === "undefined") return;
  // Throws if quota exceeded — caller should catch and surface.
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prompts));
  notify();
}

function makeId(): string {
  if (
    typeof crypto !== "undefined" &&
    typeof (crypto as Crypto & { randomUUID?: () => string }).randomUUID === "function"
  ) {
    return `user-${(crypto as Crypto & { randomUUID: () => string }).randomUUID()}`;
  }
  return `user-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function addUserPrompt(input: {
  title: string;
  description: string;
  content: string;
  category?: PromptCategory;
}): UserPrompt {
  const prompt: UserPrompt = {
    id: makeId(),
    title: input.title,
    description: input.description,
    content: input.content,
    category: input.category ?? DEFAULT_CATEGORY,
    createdAt: Date.now(),
  };
  // Newest first.
  writeAll([prompt, ...readAll()]);
  return prompt;
}

/**
 * Patch an existing user prompt by id. Only the provided fields are updated;
 * createdAt and id are preserved. Returns the updated prompt, or null if no
 * prompt with that id exists.
 */
export function updateUserPrompt(
  id: string,
  patch: Partial<
    Pick<UserPrompt, "title" | "description" | "content" | "category">
  >,
): UserPrompt | null {
  const all = readAll();
  const idx = all.findIndex((p) => p.id === id);
  if (idx === -1) return null;
  const current = all[idx];
  const updated: UserPrompt = {
    ...current,
    title: patch.title !== undefined ? patch.title : current.title,
    description:
      patch.description !== undefined ? patch.description : current.description,
    content: patch.content !== undefined ? patch.content : current.content,
    category: patch.category !== undefined ? patch.category : current.category,
  };
  const next = [...all];
  next[idx] = updated;
  writeAll(next);
  return updated;
}

export function removeUserPrompt(id: string) {
  writeAll(readAll().filter((p) => p.id !== id));
}

/**
 * Returns the first existing user prompt whose content matches the given
 * content (after trimming whitespace), or null if none match. Pass `excludeId`
 * to ignore a specific prompt — useful in edit mode so a prompt isn't flagged
 * as a duplicate of itself.
 */
export function findDuplicateContent(
  content: string,
  excludeId?: string,
): UserPrompt | null {
  const target = content.trim();
  if (!target) return null;
  for (const p of readAll()) {
    if (excludeId && p.id === excludeId) continue;
    if (p.content.trim() === target) return p;
  }
  return null;
}

/**
 * Subscribe to the user prompt collection. Re-renders when prompts change
 * in this tab (via add/remove) or in another tab (via the storage event).
 */
export function useUserPrompts(): UserPrompt[] {
  const [prompts, setPrompts] = useState<UserPrompt[]>(() => readAll());

  useEffect(() => {
    const onChange = () => setPrompts(readAll());
    listeners.add(onChange);

    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) onChange();
    };
    window.addEventListener("storage", onStorage);

    // Pick up any change that happened between initial render and effect mount.
    onChange();

    return () => {
      listeners.delete(onChange);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  return prompts;
}
