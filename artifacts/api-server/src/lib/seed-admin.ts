import { eq, and } from "drizzle-orm";
import { db, users, adminUsers } from "@workspace/db";
import { getOwnerEmail } from "../middlewares/require-auth";
import { logger } from "./logger";

/**
 * Idempotent startup seeder.
 * If OWNER_EMAIL is set and points to an active user who isn't already an
 * admin_users row, insert a superadmin row for them automatically.
 */
export async function seedAdminIfNeeded(): Promise<void> {
  const ownerEmail = getOwnerEmail();
  if (!ownerEmail) {
    logger.warn("[seed-admin] OWNER_EMAIL not set — superadmin not seeded");
    return;
  }

  try {
    const [ownerUser] = await db
      .select()
      .from(users)
      .where(and(eq(users.email, ownerEmail), eq(users.status, "active")));

    if (!ownerUser) {
      logger.info("[seed-admin] Owner user not active yet — skipping admin seed");
      return;
    }

    const [existing] = await db
      .select()
      .from(adminUsers)
      .where(eq(adminUsers.userId, ownerUser.id));

    if (existing) {
      return; // Already seeded
    }

    await db.insert(adminUsers).values({
      userId: ownerUser.id,
      role: "superadmin",
      isActive: true,
    });

    logger.info({ email: ownerEmail }, "[seed-admin] Superadmin seeded for owner");
  } catch (err) {
    logger.error({ err }, "[seed-admin] Failed to seed admin user");
  }
}
