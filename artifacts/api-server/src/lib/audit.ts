import type { Request } from "express";
import { db, auditLogs } from "@workspace/db";
import { logger } from "./logger";
import { getClientIp } from "./client-ip";

interface AuditParams {
  adminUserId: number | null;
  action: string;
  entityType: string;
  entityId?: string | number | null;
  metadata?: Record<string, unknown>;
  req?: Request;
}

function ipFromReq(req?: Request): string | null {
  if (!req) return null;
  const ip = getClientIp(req);
  return ip === "unknown" ? null : ip;
}

export async function logAudit(params: AuditParams): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      adminUserId: params.adminUserId ?? null,
      action: params.action,
      entityType: params.entityType,
      entityId: params.entityId != null ? String(params.entityId) : null,
      metadataJson: JSON.stringify(params.metadata ?? {}),
      ipAddress: ipFromReq(params.req),
      userAgent: params.req?.headers["user-agent"] ?? null,
    });
  } catch (err) {
    // Audit logging must never break the main request flow.
    logger.error({ err }, "[audit] Failed to write audit log");
  }
}
