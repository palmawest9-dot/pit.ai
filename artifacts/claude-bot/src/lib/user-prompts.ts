import { useEffect, useState } from "react";

export type UserPrompt = {
  id: string;
  title: string;
  description: string;
  content: string;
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

function isValid(p: unknown): p is UserPrompt {
  if (!p || typeof p !== "object") return false;
  const o = p as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    typeof o.title === "string" &&
    typeof o.description === "string" &&
    typeof o.content === "string" &&
    typeof o.createdAt === "number"
  );
}

function readAll(): UserPrompt[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(isValid);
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
}): UserPrompt {
  const prompt: UserPrompt = {
    id: makeId(),
    title: input.title,
    description: input.description,
    content: input.content,
    createdAt: Date.now(),
  };
  // Newest first.
  writeAll([prompt, ...readAll()]);
  return prompt;
}

export function removeUserPrompt(id: string) {
  writeAll(readAll().filter((p) => p.id !== id));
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
