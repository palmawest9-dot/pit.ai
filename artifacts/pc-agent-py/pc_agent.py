# =============================================================================
#  Pit AI - Windows PC Agent
# =============================================================================
#  Setup:
#    1. Install Python 3.9+  ->  https://python.org
#    2. pip install websocket-client pyautogui Pillow pywinauto
#    3. Copy config.json.example to config.json and fill in your values
#    4. python pc_agent.py
#
#  pywinauto is OPTIONAL — without it, the click_element tool is unavailable
#  but every other tool keeps working. Install it for resolution-independent
#  clicks by element name (e.g. "Voice call" in WhatsApp) instead of pixels.
# =============================================================================

import json
import os
import re
import sys
import time
import base64
import ctypes
import subprocess
import threading
import traceback
from io import BytesIO
from pathlib import Path

# ── DPI awareness (Windows) ───────────────────────────────────────────────────
# MUST run BEFORE importing pyautogui / Pillow ImageGrab so the entire process
# uses physical pixel coordinates. Without this, ImageGrab returns physical
# pixels (e.g. 1920x1080) but pyautogui.click uses logical coords (e.g.
# 1280x720 at 150% scaling) — causing every click to miss its target.
if sys.platform == "win32":
    try:
        # PROCESS_PER_MONITOR_DPI_AWARE_V2 (Windows 10 1703+)
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
    except Exception:
        try:
            ctypes.windll.user32.SetProcessDPIAware()  # fallback
        except Exception:
            pass

try:
    import websocket
except ImportError:
    print("[ERROR] Missing dependency: websocket-client")
    print("  Run: pip install websocket-client")
    sys.exit(1)

try:
    import pyautogui
    pyautogui.FAILSAFE = False
except ImportError:
    print("[ERROR] Missing dependency: pyautogui")
    print("  Run: pip install pyautogui")
    sys.exit(1)

try:
    from PIL import ImageGrab
except ImportError:
    print("[ERROR] Missing dependency: Pillow")
    print("  Run: pip install Pillow")
    sys.exit(1)

# pywinauto is OPTIONAL — gives us click_element (target Windows controls by
# accessibility name instead of pixel coords). If missing, click_element
# returns a clear error telling the user to install it; every other tool
# keeps working.
try:
    from pywinauto import Application, Desktop
    from pywinauto.findwindows import ElementNotFoundError, ElementAmbiguousError
    _PYWINAUTO_AVAILABLE = True
except ImportError:
    _PYWINAUTO_AVAILABLE = False
    print("[WARN] pywinauto not installed — click_element will be unavailable.")
    print("       Run `pip install pywinauto` to enable name-based clicking.")


# ── Config ────────────────────────────────────────────────────────────────────

CONFIG_FILE = Path(__file__).parent / "config.json"

def load_config():
    if not CONFIG_FILE.exists():
        print(f"[ERROR] config.json not found at {CONFIG_FILE}")
        print("  Copy config.json.example to config.json and fill in your values.")
        sys.exit(1)
    with open(CONFIG_FILE, "r") as f:
        cfg = json.load(f)
    server_url = cfg.get("SERVER_URL", "").strip().rstrip("/")
    token = cfg.get("AGENT_TOKEN", "").strip()
    if not server_url or not token:
        print("[ERROR] config.json is missing SERVER_URL or AGENT_TOKEN.")
        sys.exit(1)
    if server_url.startswith("http://") or server_url.startswith("ws://"):
        server_url = "wss://" + server_url.split("://", 1)[1]
    elif not server_url.startswith("wss://"):
        server_url = f"wss://{server_url}"
    ws_url = f"{server_url}/agent"
    return ws_url, token


# ── Tool implementations ──────────────────────────────────────────────────────

_LAUNCH_CMD_RE = re.compile(
    # Each alternative is followed by whitespace (and an argument) so we don't
    # match unrelated `Start-*` cmdlets like Start-Sleep, Start-Service,
    # Start-Job. Anchored at statement boundaries (^, ;, &, |, newline) so the
    # server-side wrapper `Set-Location ...; <cmd>; (Get-Location).Path` does
    # not hide the real launch.
    r"(?:^|[;&|\n])\s*"
    r"(?:"
    r"start\s+|"          # PowerShell `start` alias for Start-Process
    r"start-process\s+|"  # explicit cmdlet
    r"saps\s+|"           # Start-Process alias
    r"invoke-item\s+|"    # opens file/url with default app
    r"ii\s+|"             # Invoke-Item alias
    r"explorer(?:\s+|$)|" # explorer.exe (with or without arg)
    r"cmd\s+/c\s+start\s+"
    r")",
    re.IGNORECASE,
)


def _is_launch_command(command: str) -> bool:
    """True when the command is opening an app / file / URL (needs load delay).

    Examples that match:
        "start spotify", "Start-Process notepad", "saps chrome",
        "Invoke-Item C:\\foo.pdf", "explorer .",
        "Set-Location C:\\; start spotify; (Get-Location).Path"

    Examples that do NOT match (so they keep zero-delay behavior):
        "Start-Sleep 1", "Start-Service Spooler", "Start-Job ...",
        "dir", "ipconfig", "Get-Process"
    """
    return bool(_LAUNCH_CMD_RE.search(command or ""))


def tool_run_command(args):
    command = args.get("command", "")
    result = subprocess.run(
        ["powershell", "-Command", command],
        capture_output=True,
        text=True,
    )
    output = (result.stdout or "") + (result.stderr or "")
    if _is_launch_command(command):
        # App-launch commands return instantly but the window needs time to
        # appear. Sleep so the next screenshot shows the loaded UI and the
        # agent doesn't think the launch failed and re-issue it in a loop.
        time.sleep(5)
    return output.strip() or "(no output)"


def tool_read_file(args):
    path = args.get("path", "")
    try:
        return Path(path).read_text(encoding="utf-8")
    except UnicodeDecodeError:
        return Path(path).read_text(encoding="latin-1")


def tool_write_file(args):
    path = Path(args.get("path", ""))
    content = args.get("content", "")
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(content, encoding="utf-8")
    return f"Written {len(content)} bytes to {path}"


def tool_take_screenshot(_args):
    img = ImageGrab.grab()
    buf = BytesIO()
    img.save(buf, format="PNG")
    b64 = base64.b64encode(buf.getvalue()).decode("ascii")
    # Format: "DIMS:WxH|<base64>" — server splits on first '|' to extract size
    # so Claude knows the exact pixel coordinate space of every screenshot.
    return f"DIMS:{img.width}x{img.height}|{b64}"


def tool_send_keys(args):
    keys = args.get("keys", "")
    combo_keys = {"ctrl", "alt", "shift", "win", "enter", "tab", "esc",
                  "backspace", "delete", "up", "down", "left", "right",
                  "home", "end", "pageup", "pagedown", "f1", "f2", "f3",
                  "f4", "f5", "f6", "f7", "f8", "f9", "f10", "f11", "f12"}
    parts = [p.strip().lower() for p in keys.split("+")]
    if len(parts) > 1 or parts[0] in combo_keys:
        pyautogui.hotkey(*parts)
    else:
        pyautogui.typewrite(keys, interval=0.03)
    return f"Sent keys: {keys}"


def tool_mouse_click(args):
    x = int(args.get("x", 0))
    y = int(args.get("y", 0))
    button = args.get("button", "left")
    # Screen is fixed at 1920x1080 @ 100% scaling. Coordinates from the
    # server are already real pixels (no extra scaling applied here).
    print(f"Clicking at ({x}, {y}) on a 1920x1080 canvas.", flush=True)
    # Smooth move so the OS reliably registers the cursor at the target,
    # then a 200 ms settle delay before the click for max precision.
    pyautogui.moveTo(x, y, duration=0.1)
    time.sleep(0.2)
    if button == "double":
        pyautogui.doubleClick(x, y)
    elif button == "right":
        pyautogui.rightClick(x, y)
    else:
        pyautogui.click(x, y)
    w, h = pyautogui.size()
    return f"Clicked {button} at ({x}, {y}) on {w}x{h} screen"


def tool_click_element(args):
    """Click a Windows UI element by its accessibility name.

    Args:
        name (str, required): Element's accessible name (e.g. "Voice call",
            "Send", "Nibir Hossain"). Matched as a regex against the
            element's title — partial matches are allowed.
        control_type (str, optional): UIA control type filter (Button,
            ListItem, Edit, Hyperlink, MenuItem, etc.). When provided,
            only elements of that type are considered.
        app_window (str, optional): Window-title substring (regex) to scope
            the search to one application. Hugely speeds up the lookup
            and avoids cross-app ambiguity. Example: "WhatsApp".

    Returns a one-line success message or a descriptive error so the
    server-side loop can decide what to do next.
    """
    if not _PYWINAUTO_AVAILABLE:
        return ("Error: pywinauto is not installed on the PC agent. "
                "Run `pip install pywinauto` and restart the agent.")

    name = (args.get("name") or "").strip()
    if not name:
        return "Error: 'name' argument is required for click_element."
    control_type = (args.get("control_type") or "").strip() or None
    app_window = (args.get("app_window") or "").strip() or None

    try:
        # Pick a search root: a single app window when scoped, otherwise the
        # whole desktop. Window-scoped lookups are dramatically faster and
        # avoid matching identically named controls in unrelated apps.
        if app_window:
            # (?i) → case-insensitive substring match against the window title.
            window_pattern = f"(?i).*{re.escape(app_window)}.*"
            try:
                app = Application(backend="uia").connect(title_re=window_pattern, timeout=3)
                root = app.window(title_re=window_pattern)
            except (ElementNotFoundError, Exception) as exc:
                return (f"Error: could not find a window matching "
                        f"'{app_window}'. Is the app open? ({exc})")
        else:
            root = Desktop(backend="uia")

        # Find the target descendant. Use title_re so partial / case-insensitive
        # matches work — UI labels often have invisible whitespace or trailing
        # state ("Voice call" vs "Voice call button").
        find_kwargs = {"title_re": f".*{re.escape(name)}.*"}
        if control_type:
            find_kwargs["control_type"] = control_type

        matches = root.descendants(**find_kwargs)
        if not matches:
            return (f"Error: no element matching name='{name}'"
                    + (f" control_type='{control_type}'" if control_type else "")
                    + (f" in window '{app_window}'" if app_window else "")
                    + ". Take a screenshot to verify the element is visible, "
                    "or try a different name.")
        # Narrow to actionable (visible + enabled) matches before deciding,
        # so a non-interactable hidden element doesn't cause a false ambiguity.
        actionable = [m for m in matches if _safe_is_actionable(m)]
        candidates = actionable if actionable else matches

        if len(candidates) > 1:
            # Refuse to click on ambiguous matches — clicking the wrong one is
            # exactly the misclick failure mode this tool is supposed to cure.
            # Surface up to 5 candidate descriptions so the model can refine
            # the call (add control_type, more specific name, or app_window).
            samples = []
            for m in candidates[:5]:
                try:
                    sample_name = (m.window_text() or "").strip()[:60]
                except Exception:
                    sample_name = "?"
                try:
                    sample_type = m.element_info.control_type or "?"
                except Exception:
                    sample_type = "?"
                samples.append(f"name='{sample_name}' control_type='{sample_type}'")
            return (
                f"Error: ambiguous match for name='{name}'"
                + (f" control_type='{control_type}'" if control_type else "")
                + (f" in window '{app_window}'" if app_window else "")
                + f" — {len(candidates)} actionable elements matched. "
                + "Refine by adding control_type (e.g. Button, MenuItem) or "
                + "a more specific name, or scope with app_window. "
                + f"First candidates: {'; '.join(samples)}"
            )

        candidates[0].click_input()
        return f"Clicked element: {name}"

    except ElementAmbiguousError as exc:
        return f"Error: ambiguous element match for '{name}': {exc}"
    except ElementNotFoundError as exc:
        return f"Error: element not found: {exc}"
    except Exception as exc:
        return f"Error clicking element '{name}': {exc}"


def tool_list_elements(args):
    """Enumerate visible interactable controls inside a window.

    Args:
        app_window (str, required): Window-title substring (regex) to scope
            the search to one application. Required so the call doesn't try
            to walk the entire desktop tree (which is huge and slow).
        control_type (str, optional): UIA control type filter (Button,
            ListItem, Edit, Hyperlink, MenuItem, etc.). When provided,
            only elements of that type are returned.

    Returns a JSON string: a list of {name, control_type, automation_id}
    for up to 50 actionable descendants. Use this BEFORE click_element when
    you don't know the exact accessibility name of the target.
    """
    if not _PYWINAUTO_AVAILABLE:
        return ("Error: pywinauto is not installed on the PC agent. "
                "Run `pip install pywinauto` and restart the agent.")

    app_window = (args.get("app_window") or "").strip()
    if not app_window:
        return ("Error: 'app_window' argument is required for list_elements "
                "(scoping to one window keeps the result small and fast).")
    control_type = (args.get("control_type") or "").strip() or None

    try:
        window_pattern = f"(?i).*{re.escape(app_window)}.*"
        try:
            app = Application(backend="uia").connect(title_re=window_pattern, timeout=3)
            root = app.window(title_re=window_pattern)
        except (ElementNotFoundError, Exception) as exc:
            return (f"Error: could not find a window matching "
                    f"'{app_window}'. Is the app open? ({exc})")

        find_kwargs = {}
        if control_type:
            find_kwargs["control_type"] = control_type
        descendants = root.descendants(**find_kwargs)

        MAX_ENTRIES = 50
        results = []
        truncated = False
        for el in descendants:
            if not _safe_is_actionable(el):
                continue
            try:
                el_name = (el.window_text() or "").strip()
            except Exception:
                el_name = ""
            try:
                el_type = el.element_info.control_type or ""
            except Exception:
                el_type = ""
            try:
                el_aid = el.element_info.automation_id or ""
            except Exception:
                el_aid = ""
            # Skip nameless + idless controls — they can't be targeted by
            # click_element anyway, so listing them just wastes context.
            if not el_name and not el_aid:
                continue
            if len(results) >= MAX_ENTRIES:
                # We found another actionable match beyond the cap → mark
                # truncated so the model knows the list was cut off.
                truncated = True
                break
            results.append({
                "name": el_name[:80],
                "control_type": el_type,
                "automation_id": el_aid[:60],
            })
        payload = {
            "window": app_window,
            "control_type": control_type or "(any)",
            "count": len(results),
            "truncated": truncated,
            "elements": results,
        }
        return json.dumps(payload, ensure_ascii=False)

    except ElementNotFoundError as exc:
        return f"Error: window not found: {exc}"
    except Exception as exc:
        return f"Error listing elements in '{app_window}': {exc}"


def _safe_is_actionable(element):
    """Best-effort check that an element is on-screen and enabled."""
    try:
        return bool(element.is_visible()) and bool(element.is_enabled())
    except Exception:
        return False


TOOLS = {
    "run_command":    tool_run_command,
    "read_file":      tool_read_file,
    "write_file":     tool_write_file,
    "take_screenshot": tool_take_screenshot,
    "send_keys":      tool_send_keys,
    "mouse_click":    tool_mouse_click,
    "click_element":  tool_click_element,
    "list_elements":  tool_list_elements,
}


# ── Tool dispatcher (runs in a thread) ───────────────────────────────────────

def dispatch_tool(ws, call_id, name, tool_args):
    try:
        fn = TOOLS.get(name)
        if fn is None:
            raise ValueError(f"Unknown tool: {name}")
        result = fn(tool_args)
        msg = json.dumps({"type": "tool_result", "id": call_id, "result": result})
    except Exception as exc:
        traceback.print_exc()
        msg = json.dumps({"type": "tool_error", "id": call_id, "error": str(exc)})
    try:
        ws.send(msg)
    except Exception:
        print(f"[WARN] Could not send result for tool '{name}' (connection lost?)")


# ── WebSocket agent with auto-reconnect ───────────────────────────────────────

class PcAgent:
    def __init__(self, ws_url, token):
        self.ws_url = ws_url
        self.token = token
        self.delay = 3
        self.authenticated = False

    def run_forever(self):
        while True:
            try:
                self._connect()
            except KeyboardInterrupt:
                print("\n[Stopped] Goodbye!")
                break
            except Exception as exc:
                print(f"[ERROR] {exc}")
            print(f"[Reconnecting in {self.delay}s...]")
            time.sleep(self.delay)
            self.delay = min(self.delay * 2, 60)

    def _connect(self):
        self.authenticated = False
        ws = websocket.WebSocketApp(
            self.ws_url,
            on_open=self._on_open,
            on_message=self._on_message,
            on_error=self._on_error,
            on_close=self._on_close,
        )
        self._ws = ws
        ws.run_forever(ping_interval=30, ping_timeout=10)

    def _on_open(self, ws):
        self.authenticated = False
        print(f"[Connected] Authenticating...")
        ws.send(json.dumps({"type": "auth", "token": self.token}))

    def _on_message(self, ws, raw):
        try:
            msg = json.loads(raw)
        except json.JSONDecodeError:
            print(f"[WARN] Received non-JSON message: {raw[:100]}")
            return

        msg_type = msg.get("type")

        if msg_type == "auth_ok":
            self.authenticated = True
            self.delay = 3
            print("[Ready] PC Agent is connected and ready.")
            return

        if msg_type == "tool_call":
            if not self.authenticated:
                print("[WARN] Received tool_call before auth_ok — ignoring.")
                return
            call_id = msg.get("id", "")
            name = msg.get("name", "")
            tool_args = msg.get("args", {})
            print(f"[Tool] {name}({json.dumps(tool_args)[:120]})")
            threading.Thread(
                target=dispatch_tool,
                args=(ws, call_id, name, tool_args),
                daemon=True,
            ).start()
            return

        print(f"[WARN] Unknown message type: {msg_type}")

    def _on_error(self, ws, error):
        print(f"[Error] {error}")

    def _on_close(self, ws, code, reason):
        self.authenticated = False
        print(f"[Disconnected] code={code} reason={reason or 'none'}")


# ── Entry point ───────────────────────────────────────────────────────────────

if __name__ == "__main__":
    ws_url, token = load_config()
    print("=" * 60)
    print("  Pit AI — Windows PC Agent")
    print(f"  Server: {ws_url}")
    print("  Press Ctrl+C to stop")
    print("=" * 60)
    PcAgent(ws_url, token).run_forever()
