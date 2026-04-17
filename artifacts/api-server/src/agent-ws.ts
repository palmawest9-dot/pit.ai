import { WebSocketServer, WebSocket } from "ws";
import type { Server } from "node:http";

const AGENT_TOKEN = process.env.AGENT_TOKEN;
const TOOL_TIMEOUT_MS = 30_000;

let agentSocket: WebSocket | null = null;

interface PendingCall {
  resolve: (result: string) => void;
}
const pendingCalls = new Map<string, PendingCall>();

export function initAgentWs(server: Server): void {
  const wss = new WebSocketServer({ server, path: "/agent" });

  if (!AGENT_TOKEN) {
    console.warn(
      "[AgentWS] AGENT_TOKEN not set — PC Agent connections will be rejected."
    );
  }

  wss.on("connection", (ws) => {
    let authenticated = false;

    ws.once("message", (data) => {
      try {
        const msg = JSON.parse(data.toString()) as {
          type: string;
          token?: string;
        };

        if (!AGENT_TOKEN || msg.type !== "auth" || msg.token !== AGENT_TOKEN) {
          ws.close(4001, "Unauthorized");
          console.warn("[AgentWS] Connection rejected — bad or missing token.");
          return;
        }

        authenticated = true;

        if (agentSocket && agentSocket.readyState === WebSocket.OPEN) {
          agentSocket.close(4002, "Replaced by new agent connection");
        }
        agentSocket = ws;
        console.log("[AgentWS] PC Agent authenticated and connected.");
        ws.send(JSON.stringify({ type: "auth_ok" }));

        ws.on("message", (raw) => {
          try {
            const msg = JSON.parse(raw.toString()) as {
              type: string;
              id: string;
              result?: string;
              error?: string;
            };

            if (
              msg.type === "tool_result" ||
              msg.type === "tool_error"
            ) {
              const pending = pendingCalls.get(msg.id);
              if (pending) {
                pendingCalls.delete(msg.id);
                if (msg.type === "tool_result") {
                  pending.resolve(msg.result ?? "");
                } else {
                  pending.resolve(`Error from PC Agent: ${msg.error ?? "unknown"}`);
                }
              }
            }
          } catch (e) {
            console.error("[AgentWS] Failed to parse tool result:", e);
          }
        });

        ws.on("close", () => {
          if (agentSocket === ws) {
            agentSocket = null;
            console.log("[AgentWS] PC Agent disconnected.");
          }
        });

        ws.on("error", (err) => {
          console.error("[AgentWS] Socket error:", err.message);
          if (agentSocket === ws) agentSocket = null;
        });
      } catch {
        ws.close(4003, "Invalid auth message");
      }
    });

    ws.on("error", (err) => {
      if (!authenticated) {
        console.error("[AgentWS] Unauthenticated socket error:", err.message);
      }
    });
  });

  console.log("[AgentWS] WebSocket hub listening at /agent");
}

export function isAgentConnected(): boolean {
  return agentSocket !== null && agentSocket.readyState === WebSocket.OPEN;
}

export async function executeTool(
  name: string,
  args: Record<string, unknown>
): Promise<string> {
  if (!isAgentConnected()) {
    return "Error: PC Agent is not connected. Start the agent on your PC first.";
  }

  const id = crypto.randomUUID();

  return new Promise<string>((resolve) => {
    const timer = setTimeout(() => {
      pendingCalls.delete(id);
      resolve(
        `Error: Tool "${name}" timed out after 30 seconds. The PC Agent may be busy or unresponsive.`
      );
    }, TOOL_TIMEOUT_MS);

    pendingCalls.set(id, {
      resolve: (result) => {
        clearTimeout(timer);
        resolve(result);
      },
    });

    agentSocket!.send(JSON.stringify({ type: "tool_call", id, name, args }));
  });
}
