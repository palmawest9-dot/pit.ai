import { Router, type IRouter } from "express";
import { z } from "zod";
import { getMemory, setMemory, clearMemory } from "../services/memory-service";

const router: IRouter = Router();

const PutMemoryBody = z.object({
  memory: z.string().max(1500),
});

router.get("/memory", async (req, res) => {
  const userId = req.userId!;
  const memory = await getMemory(userId);
  res.json({ memory });
});

router.put("/memory", async (req, res) => {
  const userId = req.userId!;
  const parsed = PutMemoryBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid memory payload" });
    return;
  }
  const updated = await setMemory(userId, parsed.data.memory);
  res.json({ memory: updated });
});

router.delete("/memory", async (req, res) => {
  const userId = req.userId!;
  await clearMemory(userId);
  res.json({ memory: "" });
});

export default router;
