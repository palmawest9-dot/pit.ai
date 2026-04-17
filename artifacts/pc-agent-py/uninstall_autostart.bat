@echo off
REM ============================================================================
REM  Pit AI - Uninstall Windows autostart
REM  Removes the shortcut created by install_autostart.bat. Safe to re-run.
REM ============================================================================

setlocal
set "SHORTCUT=%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup\Pit AI Agent.lnk"

if exist "%SHORTCUT%" (
    del "%SHORTCUT%"
    echo Removed: %SHORTCUT%
) else (
    echo No autostart shortcut found - nothing to remove.
)

echo.
pause
endlocal
