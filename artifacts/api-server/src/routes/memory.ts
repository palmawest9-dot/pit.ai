import { Router, type IRouter } from "express";
import { z } from "zod";
import {
  getStoredMemory,
  setMemory,
  clearMemory,
  getAutoMemoryEnabled,
  setAutoMemoryEnabled,
  getUserStats,
} from "../services/memory-service";

const router: IRouter = Router();

const PutMemoryBody = z.object({
  memory: z.string().max(1500),
});

const PatchMemoryBody = z.object({
  autoEnabled: z.boolean(),
});

router.get("/memory", async (req, res) => {
  const userId = req.userId!;
  // Use getStoredMemory (not getMemory) so the user always sees what's
  // actually saved on their row, regardless of the global bot.memory_enabled
  // admin toggle (which only affects prompt injection).
  const [memory, autoEnabled, stats] = await Promise.all([
    getStoredMemory(userId),
    getAutoMemoryEnabled(userId),
    getUserStats(userId),
  ]);
  res.json({
    memory,
    autoEnabled,
    messageCount: stats.messageCount,
    lastSeen: stats.lastSeen,
  });
});

router.put("/memory", async (req, res) => {
  const userId = req.userId!;
  const parsed = PutMemoryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid memory payload" });
    return;
  }
  const [updated, autoEnabled] = await Promise.all([
    setMemory(userId, parsed.data.memory),
    getAutoMemoryEnabled(userId),
  ]);
  res.json({ memory: updated, autoEnabled });
});

router.patch("/memory", async (req, res) => {
  const userId = req.userId!;
  const parsed = PatchMemoryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid memory settings payload" });
    return;
  }
  const autoEnabled = await setAutoMemoryEnabled(userId, parsed.data.autoEnabled);
  const memory = await getStoredMemory(userId);
  res.json({ memory, autoEnabled });
});

router.delete("/memory", async (req, res) => {
  const userId = req.userId!;
  await clearMemory(userId);
  const autoEnabled = await getAutoMemoryEnabled(userId);
  res.json({ memory: "", autoEnabled });
});

export default router;
