import type { Request } from "express";
import { getSessionByToken, SESSION_COOKIE } from "./auth";

/**
 * Best-effort session lookup. Returns the active user id if the request
 * carries a valid session cookie, or `null` otherwise. Never throws and
 * never rejects the request — use this from public endpoints that want
 * to enrich responses for signed-in callers (e.g. `hasVoted` on the
 * public prompt feed) without forcing authentication.
 *
 * Inactive (suspended/banned) sessions return `null` just like missing
 * ones, so a banned user can't, say, vote-toggle through a stale cookie.
 */
export async function getOptionalUserId(req: Request): Promise<number | null> {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== "string") return null;
  const result = await getSessionByToken(token);
  if (!result) return null;
  if (result.user.status !== "active") return null;
  return result.user.id;
}
