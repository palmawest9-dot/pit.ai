import { Router } from "express";
import { adminRateLimit } from "../../lib/admin-rate-limit";
import { requireAdmin } from "../../middlewares/require-admin";
import providersRouter from "./providers";
import chatbotsRouter from "./chatbots";
import settingsRouter from "./settings";
import adminUsersRouter from "./admin-users";
import logsRouter from "./logs";
import testConsoleRouter from "./test-console";
import budgetRouter from "./budget";

const router = Router();

// Apply rate limiting to all admin2 mutation routes
const mutationLimiter = adminRateLimit({ windowMs: 60_000, max: 60 });
router.use((req, res, next) => {
  if (req.method === "POST" || req.method === "PATCH" || req.method === "PUT" || req.method === "DELETE") {
    return mutationLimiter(req, res, next);
  }
  next();
});

// GET /api/admin2/me — returns current admin identity (role, email)
router.get("/admin2/me", requireAdmin(), (req, res) => {
  res.json({
    adminUserId: req.adminUserId,
    role: req.adminRole,
    userId: req.userId,
    email: req.userEmail,
  });
});

router.use("/admin2/providers", providersRouter);
router.use("/admin2/chatbots", chatbotsRouter);
router.use("/admin2/settings", settingsRouter);
router.use("/admin2/admin-users", adminUsersRouter);
router.use("/admin2/logs", logsRouter);
router.use("/admin2/test-console", testConsoleRouter);
router.use("/admin2/budget", budgetRouter);

export default router;
