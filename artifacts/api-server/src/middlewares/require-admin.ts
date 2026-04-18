import type { Request, Response, NextFunction } from "express";
import { eq, and } from "drizzle-orm";
import { db, adminUsers } from "@workspace/db";
import { getSessionByToken, SESSION_COOKIE } from "../lib/auth";
import type { AdminRole } from "../types/admin";

declare global {
  namespace Express {
    interface Request {
      adminUserId?: number;
      adminRole?: AdminRole;
    }
  }
}

const ROLE_HIERARCHY: Record<AdminRole, number> = {
  superadmin: 3,
  editor: 2,
  viewer: 1,
};

function meetsRole(actual: AdminRole, required: AdminRole): boolean {
  return ROLE_HIERARCHY[actual] >= ROLE_HIERARCHY[required];
}

/**
 * Factory that returns an Express middleware which:
 * 1. Verifies the session cookie (returns 401 if missing/expired).
 * 2. Looks up `admin_users` for that userId (returns 403 if not an admin).
 * 3. Checks the role meets the minimum required (returns 403 if not).
 * 4. Attaches `req.adminUserId` and `req.adminRole` for downstream use.
 *
 * Usage:
 *   router.use(requireAdmin())           // any admin role
 *   router.use(requireAdmin("superadmin")) // superadmin only
 */
export function requireAdmin(minRole: AdminRole = "viewer") {
  return async (req: Request, res: Response, next: NextFunction) => {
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

    const [adminRow] = await db
      .select()
      .from(adminUsers)
      .where(and(eq(adminUsers.userId, result.user.id), eq(adminUsers.isActive, true)));

    if (!adminRow) {
      res.status(403).json({ error: "Admin access required" });
      return;
    }

    if (!meetsRole(adminRow.role as AdminRole, minRole)) {
      res.status(403).json({ error: `Requires ${minRole} role` });
      return;
    }

    req.userId = result.user.id;
    req.userEmail = result.user.email;
    req.adminUserId = adminRow.id;
    req.adminRole = adminRow.role as AdminRole;
    next();
  };
}
