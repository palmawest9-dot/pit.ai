import type { Request } from "express";
import { db, auditLogs } from "@workspace/db";
import { logger } from "./logger";

interface AuditParams {
  adminUserId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  metadata?: Record<string, unknown>;
  req?: Request;
}

function getClientIp(req?: Request): string | null {
  if (!req) return null;
  const fwd = req.headers["x-forwarded-for"];
  if (typeof fwd === "string") return fwd.split(",")[0].trim();
  if (Array.isArray(fwd)) return fwd[0];
  return req.ip ?? req.socket?.remoteAddress ?? null;
}

export async function logAudit(params: AuditParams): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      adminUserId: params.adminUserId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId != null ? String(params.entityId) : null,
      metadataJson: JSON.stringify(params.metadata ?? {}),
      ipAddress: getClientIp(params.req),
      userAgent: params.req?.headers["user-agent"] ?? null,
    });
  } catch (err) {
    // Audit logging must never break the main request flow.
    logger.error({ err }, "[audit] Failed to write audit log");
  }
}
