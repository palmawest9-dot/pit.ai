====================================================
  Pit AI - Windows PC Agent
====================================================

REQUIREMENTS
------------
- Windows PC
- Python 3.9 or newer  (https://www.python.org/downloads/)

SETUP (one time only)
---------------------
1. Install Python 3.9+ from https://www.python.org/downloads/
   - During install, check "Add Python to PATH"

2. Open Command Prompt (Win+R -> cmd -> Enter) and run:
      pip install websocket-client pyautogui Pillow

3. Copy config.json.example  ->  config.json
   Edit config.json and fill in:
   - SERVER_URL  : Your deployed app URL, e.g. "my-bot.replit.app"
   - AGENT_TOKEN : The AGENT_TOKEN secret from your Replit project

HOW TO RUN
----------
Double-click  pc_agent.py  (if Python is associated with .py files)

   OR open Command Prompt in this folder and run:
      python pc_agent.py

You should see:
   [Connected] Authenticating...
   [Ready] PC Agent is connected and ready.

The agent will automatically reconnect if the connection drops.
Press Ctrl+C to stop.

WHAT THE AGENT CAN DO
---------------------
Once connected, the Pit AI bot (via Telegram) can:
  - Run PowerShell commands on your PC
  - Read and write files
  - Take screenshots and send them to Telegram
  - Type text or key combos (e.g. Ctrl+C, Win+R)
  - Click the mouse at specific coordinates

FINDING YOUR VALUES
-------------------
SERVER_URL:   Your deployed Replit app domain (e.g. pit-ai.replit.app)
AGENT_TOKEN:  In your Replit project -> Secrets -> AGENT_TOKEN
              Click the eye icon to reveal the value

AUTOSTART (optional)
--------------------
To make the agent launch automatically every time you log in to Windows:

   Double-click  install_autostart.bat   (one time only)

This drops a shortcut into your personal Startup folder
(%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup). No admin
rights needed. Reboot to test - the agent window will appear minimised.

To turn autostart off later:

   Double-click  uninstall_autostart.bat

Notes:
  - The agent only starts AFTER you log in, not at the Windows login
    screen. This is normal for Startup-folder entries.
  - On a cold boot, start_agent.bat waits up to 60 s for the network
    before launching python, so a slow Wi-Fi connect won't kill it.
  - If anything goes wrong, look at  agent.log  next to start_agent.bat.
    Example lines you might see:
       [.. ..] [startup] waiting for network...
       [.. ..] [launch] python pc_agent.py
       [.. ..] [exit] agent exited with code 1, restarting in 5s
       [ERROR] Missing dependency: pywinauto

SECURITY NOTE
-------------
Your AGENT_TOKEN grants full control over this PC (run commands, read/write
files, take screenshots, control mouse and keyboard). Keep it private and
never share it. Anyone with this token can fully control your machine.

TROUBLESHOOTING
---------------
- "websocket not found" or similar:  Run pip install websocket-client pyautogui Pillow
- "config.json not found":           Copy config.json.example to config.json
- "Reconnecting in 3s...":           Check your SERVER_URL is correct
- "Connection rejected":             Check your AGENT_TOKEN matches the Replit secret
====================================================
