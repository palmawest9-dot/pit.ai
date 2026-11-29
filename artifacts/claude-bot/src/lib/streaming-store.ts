/**
 * Module-level singleton that tracks one streaming session per conversation.
 *
 * Lifecycle:
 *   start()   → called when a fetch begins; registers the AbortController.
 *   append()  → called on every SSE chunk; accumulates content.
 *   end()     → called in the finally block; removes the session.
 *   abort()   → called by the Stop button; signals the AbortController without
 *               removing the session (the fetch's catch/finally will call end()).
 *
 * Components subscribe with subscribe(convId, callback) and receive a cleanup
 * function. The callback fires whenever state changes for that conversation.
 * Unsubscribing does NOT abort the stream — the fetch continues in the
 * background until it finishes or is explicitly stopped.
 */

type Session = {
  abortController: AbortController;
  content: string;
  isStreaming: boolean;
};

const sessions = new Map<number, Session>();
const listeners = new Map<number, Set<() => void>>();
/**
 * Last failed send per conversation. Kept outside the session so the reason
 * stays on screen after the stream ends (a 3-second toast is not an answer to
 * "why did nothing happen?"), until the person sends again or dismisses it.
 * Mirrored into sessionStorage so a reload keeps the provider's own words
 * instead of degrading to "no reply was saved".
 */
const errors = new Map<number, string>();
const ERROR_KEY_PREFIX = "pit-stream-error:";

function loadError(convId: number): string | undefined {
  const cached = errors.get(convId);
  if (cached) return cached;
  try {
    const stored = window.sessionStorage.getItem(`${ERROR_KEY_PREFIX}${convId}`);
    if (stored) {
      errors.set(convId, stored);
      return stored;
    }
  } catch {
    // Storage unavailable (private mode): the in-memory copy still works.
  }
  return undefined;
}

function persistError(convId: number, message: string | null) {
  try {
    if (message === null) window.sessionStorage.removeItem(`${ERROR_KEY_PREFIX}${convId}`);
    else window.sessionStorage.setItem(`${ERROR_KEY_PREFIX}${convId}`, message);
  } catch {
    // Storage unavailable: the in-memory copy still works.
  }
}

function notify(convId: number) {
  listeners.get(convId)?.forEach((cb) => cb());
}

export const streamingStore = {
  /** Current session for a conversation, if any. */
  get(convId: number): Session | undefined {
    return sessions.get(convId);
  },

  /**
   * Subscribe to state changes for a conversation.
   * Returns an unsubscribe function. Safe to call even if no session exists yet.
   */
  subscribe(convId: number, cb: () => void): () => void {
    if (!listeners.has(convId)) listeners.set(convId, new Set());
    listeners.get(convId)!.add(cb);
    return () => {
      listeners.get(convId)?.delete(cb);
    };
  },

  /** Register a new streaming session. Overwrites any stale entry. */
  start(convId: number, abortController: AbortController): void {
    sessions.set(convId, { abortController, content: "", isStreaming: true });
    notify(convId);
  },

  /** Accumulate streamed text and notify subscribers. */
  append(convId: number, content: string): void {
    const s = sessions.get(convId);
    if (!s) return;
    s.content = content;
    notify(convId);
  },

  /** Remove the session (stream finished or errored). */
  end(convId: number): void {
    sessions.delete(convId);
    notify(convId);
  },

  /** Remember why a send produced no reply, for this conversation. */
  setError(convId: number, message: string): void {
    errors.set(convId, message);
    persistError(convId, message);
    notify(convId);
  },

  getError(convId: number): string | undefined {
    return loadError(convId);
  },

  clearError(convId: number): void {
    errors.delete(convId);
    persistError(convId, null);
    notify(convId);
  },

  /**
   * Abort the underlying fetch for a conversation.
   * Does NOT call end() — the fetch's catch/finally block will do that.
   */
  abort(convId: number): void {
    sessions.get(convId)?.abortController.abort();
  },
};
