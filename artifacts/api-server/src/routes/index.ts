import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import adminRouter from "./admin";
import admin2Router from "./admin2/index";
import linkRouter from "./link";
import anthropicRouter from "./anthropic/index";
import memoryRouter from "./memory";
import memoryPublicRouter from "./memory-public";
import userPromptsRouter from "./user-prompts";
import userPromptsPublicRouter from "./user-prompts-public";
import claudeProxyRouter from "./claude-proxy";
import messagesRouter from "./messages";
import botRouter from "./bot";
import { requireAuth } from "../middlewares/require-auth";

const router: IRouter = Router();

// Public
router.use(healthRouter);
router.use(authRouter);
router.use(claudeProxyRouter);
router.use(memoryPublicRouter);
// Public read-only access to prompts that owners have flipped to is_public.
// MUST sit above the requireAuth wall below; do not move it.
router.use(userPromptsPublicRouter);

// Authenticated
router.use(linkRouter);
router.use(adminRouter);
router.use(admin2Router);
router.use(messagesRouter);
router.use(botRouter);
router.use(requireAuth, anthropicRouter);
router.use(requireAuth, memoryRouter);
router.use(requireAuth, userPromptsRouter);

export default router;
