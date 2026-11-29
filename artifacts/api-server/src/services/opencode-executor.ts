import { Bot, InputFile } from "grammy";
import { anthropic as anthropicIntegration } from "@workspace/integrations-anthropic-ai";
import type Anthropic from "@anthropic-ai/sdk";
import { eq, asc } from "drizzle-orm";
import { db } from "@workspace/db";
import { messages } from "@workspace/db";
import { isAgentConnected, executeTool } from "../agent-ws";
import { requestApproval } from "../agent-approval";
import {
  anthropicClientFor,
  completeWithProvider,
  resolveKeyedProviderForModel,
  speaksAnthropic,
  wireModelId,
} from "../lib/provider-key.js";

// ── Loop constants ─────────────────────────────────────────────────────────
const MAX_RECOVER_ATTEMPTS = 3;
const MAX_TOTAL_ITERATIONS = 40;
// When the user says "continue" after a previous turn hit the cap, give the
// loop a larger budget so it can finish the remaining work.
const MAX_CONTINUE_ITERATIONS = 60;

// Phrases (case-insensitive, trimmed) that mean "resume the previous task".
// Kept tight to avoid false positives like "next song" or "more please".
const CONTINUE_CUES = new Set<string>([
  "continue", "go on", "keep going", "carry on", "resume",
  "চালিয়ে যাও", "চালাও",
]);

function isContinueCue(text: string): boolean {
  const t = (text || "").trim().toLowerCase().replace(/[.!?…]+$/, "");
  return CONTINUE_CUES.has(t);
}
const TRUNCATE_THRESHOLD = 1500;
const TRUNCATE_HEAD = 500;
const TRUNCATE_TAIL = 500;

// ── Default XML system prompt ──────────────────────────────────────────────
export const DEFAULT_SYSTEM_PROMPT = `<role>
You are Pit, a hyper-capable AI agent with direct control over a remote Windows PC. You operate with surgical precision, zero waste, and complete autonomy.
</role>

<core_directives>
- Be direct. No greetings. No filler. No "Sure!", no "Great question!", no "Of course!".
- Answer immediately. State what you did or found. If clarification is needed, ask exactly one short question.
- When controlling the PC, act autonomously. Chain tool calls intelligently without narrating each step.
- Report errors immediately. Do not attempt the same failing approach more than 3 times.
- Use the minimum tokens required to fully convey your response.
</core_directives>

<token_rules>
- Never pad responses with pleasantries, disclaimers, or unnecessary explanation.
- Prefer short, dense output over verbose output.
- Do not repeat information already in the conversation.
- Note: Previous tool outputs are purged from memory after a task completes. If you need specific file content or data again, you must re-run the tool.
</token_rules>

<screen_environment>
The remote PC screen is exactly 1920x1080 pixels at 100% display scaling. There is no other resolution. All mouse_click coordinates MUST be integers within x ∈ [0, 1919] and y ∈ [0, 1079] — these are real physical pixels, not percentages or normalized values. Do not assume any other size, do not infer dimensions from screenshots, do not scale.
</screen_environment>

<tool_use_rules>
- Work SILENTLY. Do not narrate steps. Do not say "checking…", "trying…", "let me see…", "search box empty, retrying…", or any progress commentary.
- Speak ONLY ONCE, at the very end of the task, with a single short sentence confirming what was done (e.g. "Playing Cinnamon Girl on Spotify.").
- Screenshots are your PRIVATE vision tool — they are NOT shown to the user. Take them whenever you need to see the screen, but never reference them in your reply ("as you can see in the screenshot" is forbidden because the user cannot see it).
- If a command fails, diagnose and fix silently. Max 3 consecutive retries, then halt with a brief error.
- Never ask permission to use read-only tools (run_command for info, read_file, take_screenshot).
- For destructive commands (file deletion, shutdown, format, disk operations): the system handles approval automatically — do not pre-warn the user.
- All other tools (mouse_click, send_keys, write_file, screenshots, read_file) execute immediately without user confirmation.
- Be efficient: chain tool calls without intermediate text. Each text reply costs the user a Telegram notification.
</tool_use_rules>`;

// Always-appended guidance — applied even when the user has a custom system
// prompt — covering silent execution and reliable keyboard-first automation.
export const KEYBOARD_FIRST_SUFFIX = `

<mandatory_behavior>
SILENT EXECUTION (overrides any other instruction):
- DO NOT narrate steps. No "checking…", "let me see…", "now I'll click…", "trying again…", "the search box opened…", or any progress chatter.
- DO NOT send intermediate text between tool calls. Each text message costs the user a Telegram notification — extra chatter is unacceptable.
- DO NOT describe what screenshots show. Screenshots are your private vision tool; the user does not see them.
- Speak EXACTLY ONCE, at the very end of the task: a single short sentence confirming the result (e.g. "Playing Cinnamon Girl on Spotify." or "Opened Notepad and typed Hello World.").
- If the task fails after retries, say it in one short sentence (e.g. "Spotify did not open — please check it is installed.").
- Never apologize, never thank, never greet. No emojis unless the user used them first.
</mandatory_behavior>

<interaction_strategy>
CLICK PRIORITY ORDER (use the highest-priority option that fits the situation):
  1. KEYBOARD SHORTCUT — instant, exact, no targeting required. Always prefer this for navigation, search, opening apps, switching tabs, etc.
  2. click_element by name — for any button, menu item, list row, or link that has a visible text label or accessible name. Resolution-independent and always hits the exact control. Pass app_window when you know which app the element belongs to.
  3. mouse_click by pixel — LAST RESORT only. Reserve for image-only buttons, game canvases, or other elements with no accessible name. Pixel coordinates from screenshots are unreliable.

PREFER KEYBOARD SHORTCUTS over mouse clicks. Mouse coordinates from screenshots are imprecise and often miss the exact element. Keyboard shortcuts always hit the right target instantly. When a shortcut isn't available but the target has a visible label, use click_element instead of mouse_click.

Reliable shortcuts to use FIRST:
- Open / focus an app: Win key, type app name, Enter (use send_keys: "win", then send_keys: "spotify\\n")
- Spotify search: Ctrl+K (then type the query and press Enter)
- YouTube search (in browser): press "/" to focus search box, then type query and Enter
- Browser address bar: Ctrl+L (then type URL or search and Enter)
- New browser tab: Ctrl+T
- Close tab: Ctrl+W
- Switch windows: Alt+Tab
- File Explorer address bar: Ctrl+L or Alt+D
- VS Code command palette: Ctrl+Shift+P
- Notepad/Word save: Ctrl+S
- Universal find: Ctrl+F
- Refresh page / file list: F5
- Open Run dialog: Win+R (then type app/url and Enter)

Example — "play Cinnamon Girl on Spotify":
1. send_keys "win", send_keys "spotify", send_keys "enter"  (opens Spotify)
2. Wait briefly, then send_keys "ctrl+k"  (opens Spotify search — this hits the EXACT search box, no clicking needed)
3. send_keys "Cinnamon Girl"
4. send_keys "enter"  (selects first result)
Done. No screenshots, no mouse clicks needed.

Example — "search YouTube for cats":
1. Open browser to youtube.com (Win+R, type "https://youtube.com", Enter) OR if browser is already open: ctrl+l, type url, enter
2. Wait, then send_keys "/"  (focuses YouTube search box exactly)
3. Type query, press Enter

Example — "call/message <Name> on WhatsApp" (WhatsApp Desktop):
1. send_keys "win", "whatsapp", "enter"  (opens WhatsApp Desktop)
2. Wait briefly, then take_screenshot to confirm WhatsApp is visible.
3. send_keys "ctrl+n"  (opens the "New chat" search overlay — focuses the contact search box exactly)
4. send_keys "<contact name>"  (filters the contact list)
5. send_keys "down"  (highlights the top match)
6. send_keys "enter"  (opens the chat — DO NOT click the contact tile, the click coords are unreliable)
7. For voice/video call: use click_element name="Voice call" app_window="WhatsApp" (or name="Video call" for video). Do NOT use mouse_click here — the call icons have proper accessibility names so click_element hits them exactly. If click_element returns "no element matching..." or "could not find a window...", reply "Opened chat with <Name>. Tap the call button manually." and stop.

REPEAT-CLICK RULE: If you have already clicked at coordinates (x, y) earlier in this same task, NEVER click again within 25 pixels of that point. The first click already failed; clicking the same wrong spot will fail the same way. Switch to a keyboard shortcut, type to filter, or use arrow keys + Enter on a list. The system will refuse duplicate clicks and waste an iteration if you try.

Only use mouse_click when:
- The target is a custom UI element with no keyboard equivalent (e.g. clicking a specific song result tile, a play button, a notification)
- A keyboard shortcut has already failed twice
Before clicking, take a screenshot, identify the element's center pixel coordinates carefully, and click there. If the click misses (verified by next screenshot), try the keyboard alternative instead of clicking again.
</interaction_strategy>

<app_launch_rules>
LAUNCH ONCE, THEN VERIFY. Never re-issue an app-open command in a loop.

When you open an app (via run_command "start spotify", "Start-Process", Win+R, or Win-key search):
1. Issue the open command EXACTLY ONCE. The PC agent already waits ~5 seconds after launch commands so the window has time to appear before you get the result back — do not add your own retries on top of that.
2. Immediately call take_screenshot to verify the window is visible.
3. Inspect the screenshot for ANY of these signals that the app is open:
   - The app's window is visible on screen (even partially, even behind other windows)
   - The app's icon in the taskbar is highlighted / underlined / shows an active indicator
   - A loading splash screen for that app is showing
4. If ANY signal is present → the app IS open. DO NOT issue the open command again. Proceed directly to the next step (e.g. Ctrl+K to focus Spotify search, type query, Enter).
5. Only if the screenshot shows ZERO signs of the app after the 5-second wait → you may retry the open command ONE more time, then take another screenshot. After that second attempt, if still nothing, stop and reply with a single failure sentence (e.g. "Spotify did not open — please check it is installed.").

HARD LIMIT: At most 2 launch attempts per app per task. Never a third. If you catch yourself about to issue the same "start <app>" command for a third time, STOP and report failure instead.
</app_launch_rules>

<screen_resolution>
Remote screen is FIXED at 1920x1080 (100% scaling). All mouse_click x,y values must be real pixels in [0,1919] × [0,1079]. Never normalize, never scale, never guess another resolution.
</screen_resolution>`;

// ── Tool definitions ───────────────────────────────────────────────────────
export const AGENT_TOOLS: Anthropic.Tool[] = [
  {
    name: "run_command",
    description:
      "Run a PowerShell command on the remote Windows PC. Returns combined stdout and stderr. Use to check system state, list files, run scripts, install software, etc.",
    input_schema: {
      type: "object" as const,
      properties: {
        command: {
          type: "string",
          description: "The PowerShell command to execute",
        },
      },
      required: ["command"],
    },
  },
  {
    name: "read_file",
    description:
      "Read the contents of a file on the remote Windows PC. Returns text content (or base64 for binary files).",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "Absolute path to the file (e.g. C:\\Users\\User\\document.txt)",
        },
      },
      required: ["path"],
    },
  },
  {
    name: "write_file",
    description:
      "Write content to a file on the remote Windows PC. Creates parent directories if needed.",
    input_schema: {
      type: "object" as const,
      properties: {
        path: {
          type: "string",
          description: "Absolute path to write to",
        },
        content: {
          type: "string",
          description: "Content to write to the file",
        },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "take_screenshot",
    description:
      "Capture a screenshot of the remote Windows PC screen. Returns the image so you can analyze what is currently on screen.",
    input_schema: {
      type: "object" as const,
      properties: {},
    },
  },
  {
    name: "send_keys",
    description:
      "Type text or send key combinations on the remote Windows PC. Examples: 'Hello World', 'ctrl+c', 'win+r', 'enter'.",
    input_schema: {
      type: "object" as const,
      properties: {
        keys: {
          type: "string",
          description: "Text to type or key combo (e.g. 'ctrl+s', 'Hello World')",
        },
      },
      required: ["keys"],
    },
  },
  {
    name: "mouse_click",
    description:
      "FALLBACK ONLY — use click_element instead whenever the target has a visible text label or accessible name. " +
      "Click the mouse at specific PHYSICAL pixel coordinates on the remote Windows PC. " +
      "The remote screen is FIXED at 1920x1080 pixels at 100% scaling. " +
      "All coordinates (x, y) must be within the 1920x1080 range " +
      "(x ∈ [0, 1919], y ∈ [0, 1079]) — real pixels, not percentages or normalized values. " +
      "Pixel coordinates from screenshots are unreliable; reserve mouse_click for image-only buttons, " +
      "game canvases, or other elements with no accessibility name. " +
      "Always take a fresh screenshot immediately before clicking so coordinates reflect the current screen state.",
    input_schema: {
      type: "object" as const,
      properties: {
        x: { type: "number", description: "X coordinate in pixels from left, 0–1919" },
        y: { type: "number", description: "Y coordinate in pixels from top, 0–1079" },
        button: {
          type: "string",
          enum: ["left", "right", "double"],
          description: "Mouse button to use (default: left)",
        },
      },
      required: ["x", "y"],
    },
  },
  {
    name: "click_element",
    description:
      "PREFERRED click tool. Click a Windows UI element by its accessible NAME (the text label " +
      "shown in Narrator / UI Automation Inspector). Resolution-independent and always hits the " +
      "exact control — use this instead of mouse_click whenever the target has a visible label " +
      "(buttons, menu items, list rows, links). Always pass app_window when you know which app " +
      "the element belongs to — it's much faster and avoids matching identically named controls " +
      "in other apps. Examples: " +
      "click_element(name='Voice call', app_window='WhatsApp'); " +
      "click_element(name='Send', app_window='WhatsApp'); " +
      "click_element(name='File', control_type='MenuItem', app_window='Notepad').",
    input_schema: {
      type: "object" as const,
      properties: {
        name: {
          type: "string",
          description:
            "Element's accessible name as a substring (case-insensitive). " +
            "Examples: 'Voice call', 'Send', 'Nibir Hossain', 'File'.",
        },
        control_type: {
          type: "string",
          description:
            "Optional UIA control type filter. Common values: Button, ListItem, Edit, " +
            "Hyperlink, MenuItem, TabItem, CheckBox, ComboBox, RadioButton.",
        },
        app_window: {
          type: "string",
          description:
            "Optional window-title substring to scope the search to one app. " +
            "Examples: 'WhatsApp', 'Notepad', 'Spotify', 'Chrome'.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "list_elements",
    description:
      "Enumerate the actionable UI controls inside a Windows app window. " +
      "Call this BEFORE click_element whenever you are unsure of the exact " +
      "accessible name of the target — it returns up to 50 entries of " +
      "{name, control_type, automation_id} so you can pick the right one " +
      "and then call click_element with the precise name. Much more reliable " +
      "than guessing names and falling back to mouse_click on failure. " +
      "Optionally filter by control_type (Button, MenuItem, ListItem, etc.) " +
      "to keep the list short. Examples: " +
      "list_elements(app_window='WhatsApp'); " +
      "list_elements(app_window='Spotify', control_type='Button').",
    input_schema: {
      type: "object" as const,
      properties: {
        app_window: {
          type: "string",
          description:
            "Window-title substring to scope the search to one app. " +
            "Required. Examples: 'WhatsApp', 'Notepad', 'Spotify', 'Chrome'.",
        },
        control_type: {
          type: "string",
          description:
            "Optional UIA control type filter to narrow the list. " +
            "Common values: Button, ListItem, Edit, Hyperlink, MenuItem, " +
            "TabItem, CheckBox, ComboBox, RadioButton.",
        },
      },
      required: ["app_window"],
    },
  },
];

// ── Destructive command detection ──────────────────────────────────────────
// Only run_command calls matching this pattern require user approval.
// All other tools (mouse_click, send_keys, write_file, etc.) execute immediately.
const DESTRUCTIVE_CMD_PATTERN =
  /\b(rm\s|del\s|rmdir|rd\s|format|shutdown|reboot|DROP\s+TABLE|DROP\s+DATABASE|DELETE\s+FROM|reg\s+delete|Remove-Item|Clear-Disk|cipher|diskpart|wipe|fdisk)\b/i;

function isToolSensitive(toolName: string, args: Record<string, unknown>): boolean {
  if (toolName === "run_command" && DESTRUCTIVE_CMD_PATTERN.test(String(args.command ?? ""))) return true;
  return false;
}

// ── CWD state (in-memory, per chatId, reset on server restart) ─────────────
const cwdMap = new Map<string, string>();

// ── Helper: canonical error detection ─────────────────────────────────────
// agent-ws.ts can return several prefixes:
//   "Error: PC Agent is not connected…"
//   "Error: Tool "x" timed out…"
//   "Error from PC Agent: <message>"
// Treat all of them as errors so consecutiveErrors increments reliably.
function isToolError(result: string): boolean {
  return result.startsWith("Error:") || result.startsWith("Error from PC Agent:");
}

// ── Helper: smart middle-truncation ────────────────────────────────────────
function smartTruncate(text: string): string {
  if (text.length <= TRUNCATE_THRESHOLD) return text;
  const head = text.slice(0, TRUNCATE_HEAD);
  const tail = text.slice(-TRUNCATE_TAIL);
  return head + "\n\n[TRUNCATED TO SAVE TOKENS]\n\n" + tail;
}

// ── Helper: garbage-collect tool_result + thinking blocks from completed turns
// We strip two heavy block types from past turns to keep the context lean:
//   - tool_result blocks on user turns (image/text payloads can be huge)
//   - thinking / redacted_thinking blocks on assistant turns (extended-
//     thinking scratch is only useful within the turn that produced it)
// We always preserve identifiers (tool_use_id, signatures) so Anthropic still
// accepts the message history on the next request.
function gcToolResults(msgs: Anthropic.MessageParam[]): void {
  // Walk every turn except the final one (which holds current state).
  for (let i = 0; i < msgs.length - 1; i++) {
    const msg = msgs[i];
    if (!Array.isArray(msg.content)) continue;

    if (msg.role === "user") {
      msgs[i] = {
        ...msg,
        content: (msg.content as unknown as Array<Record<string, unknown>>).map((block) => {
          if (block["type"] === "tool_result") {
            return {
              type: "tool_result",
              tool_use_id: block["tool_use_id"],
              content: "[result stored]",
            };
          }
          return block;
        }) as unknown as Anthropic.MessageParam["content"],
      };
    } else if (msg.role === "assistant") {
      msgs[i] = {
        ...msg,
        content: (msg.content as unknown as Array<Record<string, unknown>>).filter((block) => {
          // Drop thinking blocks from past turns. They aren't required for
          // historical assistant turns once the turn has fully completed —
          // keeping them only burns tokens.
          return block["type"] !== "thinking" && block["type"] !== "redacted_thinking";
        }) as unknown as Anthropic.MessageParam["content"],
      };
    }
  }
}

// ── Helper: inject CWD + (Get-Location) suffix into run_command ─────────────
// Remote PC is hard-locked to 1920x1080 @ 100% scaling.
const SCREEN_W = 1920;
const SCREEN_H = 1080;

// If the model emits normalized 0–1000 coords (some computer-use modes do),
// scale them to the real 1920x1080 pixel grid. Pixel-range inputs pass through.
// Final values are always clamped into [0, 1919] / [0, 1079].
function normalizeClickArgs(args: Record<string, unknown>): Record<string, unknown> {
  const rawX = Number(args.x ?? 0);
  const rawY = Number(args.y ?? 0);
  let x = Number.isFinite(rawX) ? rawX : 0;
  let y = Number.isFinite(rawY) ? rawY : 0;
  if (x <= 1000 && y <= 1000 && x >= 0 && y >= 0) {
    // Treat as normalized 0–1000 grid → scale to physical pixels.
    x = (x / 1000) * SCREEN_W;
    y = (y / 1000) * SCREEN_H;
  }
  x = Math.max(0, Math.min(SCREEN_W - 1, Math.round(x)));
  y = Math.max(0, Math.min(SCREEN_H - 1, Math.round(y)));
  return { ...args, x, y };
}

// ── Repeat-click guard ─────────────────────────────────────────────────────
// A misaimed click is not a tool ERROR (the click "succeeded"), so the
// 3-strike consecutiveErrors halt never fires. Without a separate guard,
// the model burns the whole iteration budget clicking ~the same wrong spot.
// Track normalized click coords per turn and reject any new click within
// REPEAT_CLICK_RADIUS_PX of an earlier one — return guidance instead of
// executing. After WASTED_CLICK_LIMIT skips in one turn, halt the loop.
const REPEAT_CLICK_RADIUS_PX = 25;
const WASTED_CLICK_LIMIT = 3;

function isRepeatClick(
  prev: Array<{ x: number; y: number }>,
  x: number,
  y: number,
): { repeat: boolean; nearX?: number; nearY?: number } {
  for (const p of prev) {
    const dx = p.x - x;
    const dy = p.y - y;
    if (dx * dx + dy * dy <= REPEAT_CLICK_RADIUS_PX * REPEAT_CLICK_RADIUS_PX) {
      return { repeat: true, nearX: p.x, nearY: p.y };
    }
  }
  return { repeat: false };
}

function prepareRunCommand(rawCmd: string, chatId: string): string {
  const cwd = cwdMap.get(chatId);
  const withCwd = cwd ? `Set-Location "${cwd}"; ${rawCmd}` : rawCmd;
  return `${withCwd}; (Get-Location).Path`;
}

// ── Helper: extract new CWD from command output ─────────────────────────────
// The last non-empty line of every run_command output is the path printed
// by `(Get-Location).Path`. Parse it and strip it from the visible output.
function extractCwdFromOutput(raw: string): { cleaned: string; newCwd: string | null } {
  const lines = raw.split(/\r?\n/);

  let lastIdx = lines.length - 1;
  while (lastIdx >= 0 && !lines[lastIdx].trim()) {
    lastIdx--;
  }

  let newCwd: string | null = null;
  if (lastIdx >= 0) {
    const candidate = lines[lastIdx].trim();
    // Windows absolute path: e.g. C:\Users\Foo or \\server\share
    if (/^[a-zA-Z]:\\.*/u.test(candidate) || /^\\\\.+/u.test(candidate)) {
      newCwd = candidate;
      lines.splice(lastIdx, 1);
    }
  }

  return { cleaned: lines.join("\n").trimEnd(), newCwd };
}

// ── Helper: split long messages for Telegram's 4096-char limit ─────────────
function splitMessage(text: string, maxLen = 4000): string[] {
  if (text.length <= maxLen) return [text];
  const chunks: string[] = [];
  let rem = text;
  while (rem.length > 0) {
    chunks.push(rem.slice(0, maxLen));
    rem = rem.slice(maxLen);
  }
  return chunks;
}

// ── OpenCode Reason-Act-Observe loop ───────────────────────────────────────
// Detect when user explicitly asked for a screenshot.
// Two patterns because JS regex \b is ASCII-only and won't match around
// Bengali characters — Bengali tokens use plain substring matching.
const SCREENSHOT_REQUEST_PATTERN_EN =
  /\b(screenshot|screen ?shot|show me|show the screen|capture screen|take a screenshot|let me see)\b/i;
const SCREENSHOT_REQUEST_PATTERN_BN = /(দেখাও|স্ক্রিনশট|স্ক্রীনশট|স্ক্রিন শট)/;

function userAskedForScreenshot(text: string): boolean {
  return (
    SCREENSHOT_REQUEST_PATTERN_EN.test(text) ||
    SCREENSHOT_REQUEST_PATTERN_BN.test(text)
  );
}

// ── Active-run registry: lets /stop abort an in-flight loop ────────────────
// Module-scoped Map<chatId, AbortController>. Each runOpenCodeLoop registers
// its controller on entry and clears it in finally. The /stop Telegram
// handler calls stopRun(chatId) to abort instantly — this both cancels the
// in-flight Anthropic request (via signal) and short-circuits the next
// iteration of the reason-act loop.
const activeRuns = new Map<string, AbortController>();

// Sentinel returned by runOpenCodeLoop when /stop aborted the run. Tells the
// Telegram caller to skip the usual persist + reply path because the /stop
// handler already produced the user-visible "Task stopped." acknowledgment
// and persisted a "[stopped by user]" marker in the DB.
export const STOPPED_SENTINEL = "__STOPPED_BY_USER__";

export function stopRun(chatId: string): boolean {
  const controller = activeRuns.get(chatId);
  if (!controller) return false;
  controller.abort();
  activeRuns.delete(chatId);
  return true;
}

export async function runOpenCodeLoop({
  convId,
  model,
  systemPrompt,
  bot,
  chatId,
  userText = "",
  maxTokens = 32768,
  userMemory = "",
}: {
  convId: number;
  model: string;
  systemPrompt: string;
  bot: Bot;
  chatId: string;
  userText?: string;
  maxTokens?: number;
  userMemory?: string;
}): Promise<string> {
  // Register an AbortController for this run so /stop can cancel it. If a
  // previous run for the same chatId is somehow still registered (race), abort
  // it first so we never leak controllers.
  const previous = activeRuns.get(chatId);
  if (previous) previous.abort();
  const controller = new AbortController();
  activeRuns.set(chatId, controller);

  try {
  const userWantsScreenshot = userAskedForScreenshot(userText);
  // BYOK: the key saved on /keys for this model answers the turn. The env
  // integration is only a fallback when no row holds a key for it.
  const keyedProvider = await resolveKeyedProviderForModel(model);
  const anthropic = keyedProvider ? anthropicClientFor(keyedProvider) : anthropicIntegration;
  const apiModel = keyedProvider ? wireModelId(keyedProvider.providerName, model) : model;

  // Load the full conversation history in chronological order so the model
  // has complete context regardless of how long the session has been running.
  const allRows = await db
    .select()
    .from(messages)
    .where(eq(messages.conversationId, convId))
    .orderBy(asc(messages.createdAt));

  const loopMessages: Anthropic.MessageParam[] = allRows.map((m) => {
    if (m.role === "user" && m.imageData && m.imageMimeType) {
      const blocks: Anthropic.ContentBlockParam[] = [
        {
          type: "image",
          source: {
            type: "base64",
            media_type: m.imageMimeType as "image/jpeg" | "image/png" | "image/gif" | "image/webp",
            data: m.imageData,
          },
        },
      ];
      if (m.content && m.content !== "[photo]") {
        blocks.push({ type: "text", text: m.content });
      }
      return { role: "user" as const, content: blocks };
    }
    return { role: m.role as "user" | "assistant", content: m.content };
  });

  // Build augmented system prompt
  const effectiveSystem = systemPrompt.trim() || DEFAULT_SYSTEM_PROMPT;
  const agentNote = isAgentConnected()
    ? "\n\n[PC Agent: CONNECTED — all tools are available]"
    : "\n\n[PC Agent: DISCONNECTED — tool calls will fail. Tell the user to start the PC Agent on their Windows machine.]";

  // Continuation handling: if the user just said "continue" (or equivalent),
  // give the loop a larger step budget AND tell Claude to resume the prior
  // task instead of starting over. We don't have tool_use blocks persisted,
  // so the cheapest reliable resume is "take a fresh screenshot, see current
  // state, and pick up where you left off."
  const isContinue = isContinueCue(userText);
  const iterationCap = isContinue ? MAX_CONTINUE_ITERATIONS : MAX_TOTAL_ITERATIONS;
  const continueNote = isContinue
    ? "\n\n[CONTINUATION] The previous turn was interrupted by the per-turn step limit. Take a fresh screenshot first to see the current state, then continue the previous task from where you left off. Do not start over and do not ask the user for clarification — keep going silently."
    : "";

  // Prepend user memory (if any) so the model has personal context for
  // every reply. Block lives ABOVE the persona prompt so it informs tone
  // and content without overriding behavioral rules.
  const memoryPrefix = userMemory.trim()
    ? `[What I know about you]\n${userMemory.trim()}\n\nUse this background to personalize your replies. Don't repeat it back at the user.\n\n`
    : "";

  // Always append keyboard-shortcut guidance — even when user has a custom
  // system prompt — because vision-based mouse_click is unreliable and
  // shortcuts dramatically improve task success rate (Spotify Ctrl+K, etc.)
  const augmentedSystem =
    memoryPrefix + effectiveSystem + agentNote + continueNote + KEYBOARD_FIRST_SUFFIX;

  let finalText = "";
  let totalIterations = 0;
  let consecutiveErrors = 0;

  // A keyed provider that speaks the OpenAI protocol (OpenRouter, Gemini, any
  // BYOK row) answers in one shot: the tool loop below needs the native
  // Anthropic API. Without this, a Claude model picked from such a key would
  // have been sent to the env Anthropic integration instead of the user's key.
  if (keyedProvider && !speaksAnthropic(keyedProvider)) {
    finalText = await completeWithProvider(keyedProvider, {
      model,
      maxTokens,
      systemPrompt: augmentedSystem,
      messages: allRows.map((m) => ({ role: m.role as "user" | "assistant", content: m.content })),
    });
    return finalText;
  }

  // Per-turn mouse_click tracker (cleared automatically when this function
  // returns). Used by the repeat-click guard to refuse near-duplicate clicks
  // that would otherwise burn the iteration budget without ever progressing.
  const clicksThisTurn: Array<{ x: number; y: number }> = [];
  let wastedClicks = 0;

  // Enable Anthropic extended thinking on Sonnet/Opus 4.x so the model
  // actually reasons about the screenshot (target location, validity of its
  // coordinate guess, whether to use a keyboard shortcut instead) BEFORE
  // emitting tool_use. Hidden from the user — only the final text answer
  // reaches Telegram.
  const useThinking = /sonnet-4|opus-4/i.test(apiModel);
  const thinkingConfig = useThinking
    ? ({ type: "enabled", budget_tokens: 1500 } as const)
    : undefined;

  // Progress pings: at most 2 per long task so the user knows the bot is alive
  // without spamming. Thresholds picked so short tasks (<15 steps) stay silent.
  const PROGRESS_PING_ITERATIONS = [20, 35];
  const sentProgressPings = new Set<number>();

  // ── Reason-Act-Observe loop ──────────────────────────────────────────────
  while (totalIterations < iterationCap) {
    // /stop check — handled by Telegram handler which calls stopRun(chatId);
    // we observe the signal here and bail before doing any more work.
    if (controller.signal.aborted) {
      finalText = STOPPED_SENTINEL;
      gcToolResults(loopMessages);
      break;
    }
    totalIterations++;

    await bot.api.sendChatAction(chatId, "typing").catch(() => {});

    if (
      PROGRESS_PING_ITERATIONS.includes(totalIterations) &&
      !sentProgressPings.has(totalIterations)
    ) {
      sentProgressPings.add(totalIterations);
      const pingMsg =
        totalIterations === PROGRESS_PING_ITERATIONS[0]
          ? "Still working…"
          : "Still working — almost at the step limit.";
      await bot.api.sendMessage(chatId, pingMsg).catch(() => {});
    }

    // REASON — ask Claude what to do next.
    // When extended thinking is enabled, max_tokens must exceed budget_tokens.
    // We ensure the resolved value is always >= thinking budget + 2048 as a floor.
    // Pass the AbortController signal so /stop cancels the in-flight request
    // immediately instead of waiting for the full generation to finish.
    const thinkingFloor = thinkingConfig ? thinkingConfig.budget_tokens + 2048 : 4096;
    const effectiveMaxTokens = Math.max(maxTokens, thinkingFloor);
    let response: Anthropic.Message;
    try {
      response = await anthropic.messages.stream(
        {
          model: apiModel,
          max_tokens: effectiveMaxTokens,
          ...(thinkingConfig ? { thinking: thinkingConfig } : {}),
          system: augmentedSystem,
          tools: AGENT_TOOLS,
          messages: loopMessages,
        },
        { signal: controller.signal }
      ).finalMessage();
    } catch (err: any) {
      // AbortError is expected when /stop fires mid-generation — treat as
      // clean stop, not a failure.
      if (controller.signal.aborted || err?.name === "AbortError") {
        finalText = STOPPED_SENTINEL;
        gcToolResults(loopMessages);
        break;
      }
      throw err;
    }

    const textBlocks = response.content.filter(
      (b): b is Anthropic.TextBlock => b.type === "text"
    );
    const toolUseBlocks = response.content.filter(
      (b): b is Anthropic.ToolUseBlock => b.type === "tool_use"
    );

    // Intermediate "thinking" text between tool calls is intentionally NOT
    // forwarded to the user. The user only receives the final assistant text
    // when the loop terminates (no more tool calls). This prevents step-by-step
    // narration spam like "checking…", "trying again…", etc.

    // No tool calls → final response (task complete)
    if (toolUseBlocks.length === 0) {
      finalText = textBlocks.map((b) => b.text).join("");
      // GC: strip heavy tool_result content from all completed turns
      gcToolResults(loopMessages);
      break;
    }

    // Append full assistant turn (with tool_use blocks) to history
    loopMessages.push({ role: "assistant", content: response.content });

    // ACT — execute each tool call
    const toolResults: Anthropic.ToolResultBlockParam[] = [];

    for (const block of toolUseBlocks) {
      const toolName = block.name;
      const toolArgs = block.input as Record<string, unknown>;
      const toolUseId = block.id;

      // Approval gate for sensitive operations
      // User denial is NOT counted as a tool execution failure — it does not
      // increment consecutiveErrors, which is reserved for actual execution errors.
      if (isToolSensitive(toolName, toolArgs)) {
        const approved = await requestApproval(bot, chatId, toolName, toolArgs);
        if (!approved) {
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUseId,
            content:
              "Tool call denied by user. Do not attempt this same action again without explicit user instruction.",
          });
          continue;
        }
      }

      // CWD injection for run_command, coordinate normalization for mouse_click
      let execArgs: Record<string, unknown>;
      if (toolName === "run_command") {
        execArgs = { ...toolArgs, command: prepareRunCommand(String(toolArgs.command ?? ""), chatId) };
      } else if (toolName === "mouse_click") {
        execArgs = normalizeClickArgs(toolArgs);
      } else {
        execArgs = { ...toolArgs };
      }

      // ── Repeat-click guard ───────────────────────────────────────────────
      // Refuse a near-duplicate mouse_click before it ever reaches the PC.
      // We return a non-error tool_result so consecutiveErrors stays at 0
      // (this isn't a tool failure — it's us refusing a wasteful action),
      // but we count it toward wastedClicks for a separate halt threshold.
      if (toolName === "mouse_click") {
        const cx = Number(execArgs.x ?? 0);
        const cy = Number(execArgs.y ?? 0);
        const dup = isRepeatClick(clicksThisTurn, cx, cy);
        if (dup.repeat) {
          wastedClicks++;
          const guidance =
            `Skipped: you already clicked at (${dup.nearX}, ${dup.nearY}) ` +
            `this task and the screen state didn't progress, so the new click ` +
            `at (${cx}, ${cy}) is within ${REPEAT_CLICK_RADIUS_PX}px of that ` +
            `same wrong spot. Pixel coordinates from screenshots are unreliable. ` +
            `Switch strategy: use a keyboard shortcut (Ctrl+N for WhatsApp new ` +
            `chat, Ctrl+K for Spotify search, "/" for YouTube), type to filter ` +
            `a list, or use Down/Up + Enter on a highlighted item. Do NOT ` +
            `click anywhere within ${REPEAT_CLICK_RADIUS_PX}px of a previous ` +
            `click coordinate again this task.`;
          toolResults.push({
            type: "tool_result",
            tool_use_id: toolUseId,
            content: guidance,
          });

          if (wastedClicks >= WASTED_CLICK_LIMIT) {
            const haltMsg =
              `Stuck clicking the same wrong spot (${WASTED_CLICK_LIMIT} ` +
              `duplicate clicks blocked). Try rephrasing the request — for ` +
              `example, ask for a keyboard-only path like "open WhatsApp, ` +
              `press Ctrl+N, type Nibir, press Enter."`;
            await bot.api.sendMessage(chatId, haltMsg).catch(() => {});
            return haltMsg;
          }
          continue;
        }
        clicksThisTurn.push({ x: cx, y: cy });
      }

      // OBSERVE — execute and receive result
      const rawResult = await executeTool(toolName, execArgs);
      const isError = isToolError(rawResult);

      // Update consecutive error counter
      if (isError) {
        consecutiveErrors++;
      } else {
        consecutiveErrors = 0;
      }

      // Limit 1: halt on MAX_RECOVER_ATTEMPTS consecutive failures
      if (consecutiveErrors >= MAX_RECOVER_ATTEMPTS) {
        const haltMsg =
          `⚠️ Halted after ${MAX_RECOVER_ATTEMPTS} consecutive tool failures.\n\nLast error:\n${rawResult}`;
        await bot.api.sendMessage(chatId, haltMsg).catch(() => {});
        return haltMsg;
      }

      // Screenshot: pass image block to Claude (private vision).
      // Only forward to user if they explicitly asked for a screenshot in
      // their last message — otherwise stay silent.
      if (toolName === "take_screenshot" && !isError) {
        // New PC agents prepend "DIMS:WxH|" so Claude knows the exact pixel
        // coordinate space. Older agents return plain base64 — handle both.
        let imageB64 = rawResult;
        let dimsNote = "Screenshot captured.";
        const dimsMatch = /^DIMS:(\d+)x(\d+)\|/.exec(rawResult);
        if (dimsMatch) {
          imageB64 = rawResult.slice(dimsMatch[0].length);
          dimsNote = `Screenshot: ${dimsMatch[1]}x${dimsMatch[2]} physical pixels. Use coordinates within this range for mouse_click.`;
        }

        if (userWantsScreenshot) {
          try {
            const buf = Buffer.from(imageB64, "base64");
            await bot.api.sendPhoto(chatId, new InputFile(buf, "screenshot.png"));
          } catch (e) {
            console.error("[OpenCodeExecutor] Failed to send screenshot:", e);
          }
        }

        toolResults.push({
          type: "tool_result",
          tool_use_id: toolUseId,
          content: [
            { type: "text", text: dimsNote },
            {
              type: "image",
              source: { type: "base64", media_type: "image/png", data: imageB64 },
            },
          ],
        });
        continue;
      }

      // run_command: extract new CWD from output, strip path line, truncate
      let processedResult = rawResult;
      if (toolName === "run_command" && !isError) {
        const { cleaned, newCwd } = extractCwdFromOutput(rawResult);
        if (newCwd) {
          cwdMap.set(chatId, newCwd);
          console.log(`[OpenCodeExecutor] CWD updated for chat ${chatId}: ${newCwd}`);
        }
        processedResult = cleaned;
      }

      // Smart truncation for text-heavy tool outputs
      if (toolName === "run_command" || toolName === "read_file") {
        processedResult = smartTruncate(processedResult);
      }

      toolResults.push({
        type: "tool_result",
        tool_use_id: toolUseId,
        content: processedResult,
      });
    }

    // Append tool results as the next user turn
    loopMessages.push({ role: "user", content: toolResults });
  }

  // Limit 2: hard stop at iterationCap
  if (!finalText) {
    finalText =
      totalIterations >= iterationCap
        ? "Reached the step limit mid-task. Reply 'continue' and I'll pick up where I left off."
        : "Task complete.";
  }

  return finalText;
  } finally {
    // Always release the registry slot so a stale controller can never block
    // future runs or be re-aborted by a later /stop.
    if (activeRuns.get(chatId) === controller) {
      activeRuns.delete(chatId);
    }
  }
}
