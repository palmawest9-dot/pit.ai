import { Router } from "express";
import { and, gte, lte, sum } from "drizzle-orm";
import { db, appSettings, usageLogs } from "@workspace/db";
import { requireAdmin } from "../../middlewares/require-admin";
import { notifyOwner } from "../../lib/telegram-notifier";
import { eq } from "drizzle-orm";

const router = Router();

const INPUT_COST_PER_M  = 3.0;
const OUTPUT_COST_PER_M = 15.0;

async function getSetting(key: string): Promise<string | null> {
  const rows = await db.select().from(appSettings).where(eq(appSettings.settingKey, key));
  return rows[0]?.settingValueJson ?? null;
}

async function setSetting(key: string, value: string): Promise<void> {
  const existing = await db.select().from(appSettings).where(eq(appSettings.settingKey, key));
  if (existing.length > 0) {
    await db.update(appSettings).set({ settingValueJson: value, updatedAt: new Date() }).where(eq(appSettings.settingKey, key));
  } else {
    await db.insert(appSettings).values({ settingKey: key, settingValueJson: value });
  }
}

function monthKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

async function computeMonthlyCost(startOfMonth: Date, endOfMonth: Date): Promise<number> {
  const rows = await db
    .select({
      inputSum:  sum(usageLogs.promptTokens),
      outputSum: sum(usageLogs.completionTokens),
    })
    .from(usageLogs)
    .where(
      and(
        gte(usageLogs.createdAt, startOfMonth),
        lte(usageLogs.createdAt, endOfMonth),
      )
    );

  const inputTok  = Number(rows[0]?.inputSum  ?? 0);
  const outputTok = Number(rows[0]?.outputSum ?? 0);
  return (inputTok / 1_000_000) * INPUT_COST_PER_M + (outputTok / 1_000_000) * OUTPUT_COST_PER_M;
}

async function checkAndAlertBudget(budget: number, cost: number, month: string): Promise<void> {
  const alertedKey = `budget.alerted_${month}`;
  const alertedJson = await getSetting(alertedKey);
  const alerted: number[] = alertedJson ? JSON.parse(alertedJson) : [];

  const pct = cost / budget;
  const thresholds = [
    { pct: 1.0,  label: "100%", emoji: "🚨" },
    { pct: 0.75, label: "75%",  emoji: "⚠️" },
  ];

  for (const t of thresholds) {
    if (pct >= t.pct && !alerted.includes(t.pct)) {
      const msg =
        `${t.emoji} <b>Budget Alert</b>\n\n` +
        `Monthly spend has reached <b>${t.label}</b> of the $${budget.toFixed(2)} budget.\n\n` +
        `Current cost: <b>$${cost.toFixed(4)}</b>\n` +
        `Budget: <b>$${budget.toFixed(2)}</b>\n` +
        `Month: ${month}`;
      await notifyOwner(msg, { parse_mode: "HTML" });
      alerted.push(t.pct);
      await setSetting(alertedKey, JSON.stringify(alerted));
    }
  }
}

// GET /api/admin2/budget/status
router.get("/status", requireAdmin("viewer"), async (_req, res) => {
  try {
    const now   = new Date();
    const month = monthKey(now);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
    const endOfMonth   = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);

    const budgetJson = await getSetting("budget.monthly_usd");
    const budget     = budgetJson ? parseFloat(JSON.parse(budgetJson)) : null;

    const cost = await computeMonthlyCost(startOfMonth, endOfMonth);
    const pct  = budget && budget > 0 ? cost / budget : null;

    if (budget && budget > 0) {
      await checkAndAlertBudget(budget, cost, month).catch(err =>
        console.error("[budget] alert check failed:", err)
      );
    }

    res.json({ month, budget, currentCost: parseFloat(cost.toFixed(6)), pct });
  } catch (err) {
    console.error("[budget] status error:", err);
    res.status(500).json({ error: "Failed to compute budget status" });
  }
});

export default router;
