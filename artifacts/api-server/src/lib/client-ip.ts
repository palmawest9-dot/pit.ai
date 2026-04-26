import type { Request } from "express";

/**
 * Single source of truth for "what IP is this request from?".
 *
 * Relies on `app.set("trust proxy", 1)` configured in `app.ts`. With that
 * set, Express populates `req.ip` from the right-most untrusted hop in
 * `X-Forwarded-For` — i.e. the actual client IP if there's exactly one
 * proxy in front of us (Replit's edge in dev, the deployment proxy in
 * prod). Without trust proxy configured, `req.ip` falls back to the
 * socket address, which is also safe — it just won't reveal the real
 * client behind a proxy.
 *
 * IMPORTANT: do NOT read `req.headers["x-forwarded-for"]` directly.
 * That header is trivially forged by any HTTP client when not validated
 * through the trust-proxy contract, and using it bypasses Express's
 * hop-counting logic. The only correct readers are `req.ip` / `req.ips`.
 */
export function getClientIp(req: Request): string {
  return req.ip ?? req.socket?.remoteAddress ?? "unknown";
}
