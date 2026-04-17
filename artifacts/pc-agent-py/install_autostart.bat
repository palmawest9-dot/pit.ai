@echo off
REM ============================================================================
REM  Pit AI - Install Windows autostart
REM  Drops a shortcut to start_agent.bat into the current user's Startup folder
REM  so the agent launches automatically every time you log in.
REM  No admin rights required. Safe to re-run (overwrites existing shortcut).
REM ============================================================================

setlocal
set "TARGET=%~dp0start_agent.bat"
set "WORKDIR=%~dp0"
REM Strip trailing backslash from WORKDIR for the shortcut
if "%WORKDIR:~-1%"=="\" set "WORKDIR=%WORKDIR:~0,-1%"

set "STARTUP=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup"
set "SHORTCUT=%STARTUP%\Pit AI Agent.lnk"
set "VBS=%TEMP%\pit_ai_install_autostart.vbs"

if not exist "%TARGET%" (
    echo ERROR: Could not find start_agent.bat next to this installer.
    echo Expected: %TARGET%
    pause
    exit /b 1
)

REM Generate a tiny VBScript that creates the .lnk
> "%VBS%" echo Set sh = CreateObject("WScript.Shell")
>>"%VBS%" echo Set lnk = sh.CreateShortcut("%SHORTCUT%")
>>"%VBS%" echo lnk.TargetPath = "%TARGET%"
>>"%VBS%" echo lnk.WorkingDirectory = "%WORKDIR%"
>>"%VBS%" echo lnk.WindowStyle = 7
>>"%VBS%" echo lnk.Description = "Pit AI - Windows PC Agent"
>>"%VBS%" echo lnk.Save

cscript //nologo "%VBS%"
set "RC=%errorlevel%"
del "%VBS%" >nul 2>&1

if not %RC% == 0 (
    echo.
    echo ERROR: Failed to create the startup shortcut.
    pause
    exit /b 1
)

echo.
echo ============================================================
echo  Installed.
echo  The PC agent will now start automatically when you log in.
echo  Reboot to test.
echo.
echo  Shortcut created at:
echo    %SHORTCUT%
echo.
echo  To undo, double-click uninstall_autostart.bat
echo ============================================================
echo.
pause
endlocal
