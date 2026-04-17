import type { Request, Response, NextFunction } from "express";
import { getSessionByToken, SESSION_COOKIE } from "../lib/auth";

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      userId?: number;
      userEmail?: string;
    }
  }
}

export function getOwnerEmail(): string | null {
  const raw = process.env.OWNER_EMAIL;
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  return trimmed || null;
}

export function isOwnerEmail(email: string | null | undefined): boolean {
  const owner = getOwnerEmail();
  if (!owner || !email) return false;
  return email.trim().toLowerCase() === owner;
}

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== "string") {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const result = await getSessionByToken(token);
  if (!result) {
    res.status(401).json({ error: "Session expired" });
    return;
  }
  if (result.user.status !== "active") {
    res.status(403).json({ error: `Account ${result.user.status}` });
    return;
  }
  req.userId = result.user.id;
  req.userEmail = result.user.email;
  next();
}

export async function requireOwner(req: Request, res: Response, next: NextFunction) {
  const token = req.cookies?.[SESSION_COOKIE];
  if (!token || typeof token !== "string") {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  const result = await getSessionByToken(token);
  if (!result) {
    res.status(401).json({ error: "Session expired" });
    return;
  }
  if (result.user.status !== "active") {
    res.status(403).json({ error: `Account ${result.user.status}` });
    return;
  }
  if (!isOwnerEmail(result.user.email)) {
    res.status(403).json({ error: "Forbidden" });
    return;
  }
  req.userId = result.user.id;
  req.userEmail = result.user.email;
  next();
}
