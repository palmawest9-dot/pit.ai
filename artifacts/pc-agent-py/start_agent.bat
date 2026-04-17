@echo off
REM ============================================================================
REM  Pit AI - Windows PC Agent launcher
REM  - Waits for network to be ready (cold-boot safe)
REM  - Logs everything to agent.log next to this script
REM  - Auto-restarts the agent if it crashes or loses connection
REM ============================================================================

cd /d "%~dp0"
set "LOGFILE=%~dp0agent.log"

REM --- Sanity check: python on PATH ------------------------------------------
where python >nul 2>&1
if not %errorlevel% == 0 (
    echo Python not found in PATH.
    echo Please install Python from https://python.org and check "Add Python to PATH"
    pause
    exit /b 1
)

call :rotate_log

REM --- Wait up to ~60 s for network connectivity (cold-boot Wi-Fi) ------------
REM 20 tries x (1s ping timeout + 2s sleep) = ~60 s worst case
call :log "[startup] waiting for network..."
set /a tries=0
:waitnet
ping -n 1 -w 1000 8.8.8.8 >nul 2>&1
if %errorlevel% == 0 goto netok
set /a tries+=1
if %tries% GEQ 20 (
    call :log "[startup] network still down after ~60s, launching anyway"
    goto netok
)
timeout /t 2 /nobreak >nul
goto waitnet
:netok
call :log "[startup] network ready (or giving up wait); starting agent"

REM --- Restart loop -----------------------------------------------------------
REM Force unbuffered stdout/stderr (-u) so [Connected]/[Tool] lines appear in
REM agent.log immediately. Without this, Python block-buffers when redirected
REM to a file and the log looks "frozen" even though the agent is healthy.
REM PYTHONIOENCODING=utf-8 prevents UnicodeEncodeError on Bengali/emoji args.
set "PYTHONUNBUFFERED=1"
set "PYTHONIOENCODING=utf-8"

:loop
call :rotate_log
call :log "[launch] python -u pc_agent.py"
python -u pc_agent.py >> "%LOGFILE%" 2>&1
call :log "[exit] agent exited with code %errorlevel%, restarting in 5s"
timeout /t 5 /nobreak >nul
goto loop

REM --- Helper: timestamped log line ------------------------------------------
:log
echo [%date% %time%] %~1 >> "%LOGFILE%"
exit /b 0

REM --- Helper: truncate log if it has grown past ~2 MB ----------------------
:rotate_log
if exist "%LOGFILE%" (
    for %%A in ("%LOGFILE%") do if %%~zA GTR 2097152 (
        del "%LOGFILE%"
        echo [%date% %time%] [rotate] previous log exceeded 2MB, truncated >> "%LOGFILE%"
    )
)
exit /b 0
