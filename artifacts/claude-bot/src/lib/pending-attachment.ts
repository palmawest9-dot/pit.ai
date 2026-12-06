/**
 * Carries a file picked on the welcome composer across the navigation that
 * creates its conversation. A File cannot live in sessionStorage, so it waits
 * here with a short expiry instead.
 */
let pending: { file: File; expiresAt: number } | null = null;

const TTL_MS = 120_000;

export function stashPendingAttachment(file: File | null) {
  pending = file ? { file, expiresAt: Date.now() + TTL_MS } : null;
}

export function takePendingAttachment(): File | null {
  const current = pending;
  pending = null;
  if (!current || Date.now() > current.expiresAt) return null;
  return current.file;
}
