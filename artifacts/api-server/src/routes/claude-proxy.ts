import { Router, type Request, type Response, type NextFunction, type IRouter } from "express";

const router: IRouter = Router();

// ── Auth middleware ──────────────────────────────────────────────────────────
function requireProxyToken(req: Request, res: Response, next: NextFunction) {
  const proxyToken = process.env.CLAUDE_PROXY_TOKEN;
  if (!proxyToken) {
    res.status(503).json({
      type: "error",
      error: { type: "overloaded_error", message: "CLAUDE_PROXY_TOKEN not configured on server" },
    });
    return;
  }

  const incoming =
    req.headers["x-api-key"] ??
    req.headers["authorization"]?.toString().replace(/^Bearer\s+/i, "");

  if (!incoming || incoming !== proxyToken) {
    res.status(401).json({
      type: "error",
      error: { type: "authentication_error", message: "Invalid proxy token" },
    });
    return;
  }

  next();
}

// ── Helpers ──────────────────────────────────────────────────────────────────
function buildAnthropicHeaders(req: Request): Record<string, string> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-api-key": process.env.AI_INTEGRATIONS_ANTHROPIC_API_KEY ?? "",
    "anthropic-version":
      req.headers["anthropic-version"]?.toString() ?? "2023-06-01",
  };

  if (req.headers["anthropic-beta"]) {
    headers["anthropic-beta"] = req.headers["anthropic-beta"].toString();
  }

  return headers;
}

function anthropicBase(): string {
  return (
    process.env.AI_INTEGRATIONS_ANTHROPIC_BASE_URL ?? "https://api.anthropic.com"
  ).replace(/\/$/, "");
}

// ── POST /proxy/v1/messages ──────────────────────────────────────────────────
router.post("/proxy/v1/messages", requireProxyToken, async (req: Request, res: Response) => {
  const isStreaming = req.body?.stream === true;

  try {
    const upstream = await fetch(`${anthropicBase()}/v1/messages`, {
      method: "POST",
      headers: buildAnthropicHeaders(req),
      body: JSON.stringify(req.body),
    });

    if (isStreaming) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");
      res.setHeader("Access-Control-Allow-Origin", "*");

      if (!upstream.body) {
        res.status(500).json({ error: "No response body from Anthropic" });
        return;
      }

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        res.write(value);
      }
      res.end();
    } else {
      const data = await upstream.json();
      res.status(upstream.status).json(data);
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Proxy error";
    if (!res.headersSent) {
      res.status(502).json({
        type: "error",
        error: { type: "api_error", message: msg },
      });
    }
  }
});

// ── GET /proxy/v1/models ─────────────────────────────────────────────────────
// Some clients call this endpoint to list available models
router.get("/proxy/v1/models", requireProxyToken, (_req: Request, res: Response) => {
  res.json({
    data: [
      { id: "claude-opus-4-6", type: "model" },
      { id: "claude-sonnet-4-6", type: "model" },
      { id: "claude-haiku-4-5", type: "model" },
    ],
  });
});

// ── OPTIONS — CORS preflight ─────────────────────────────────────────────────
// Express v5 (path-to-regexp v8) uses {*path} for catch-all segments
router.options("/proxy/{*path}", (_req: Request, res: Response) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, x-api-key, Authorization, anthropic-version, anthropic-beta");
  res.status(204).end();
});

export default router;
