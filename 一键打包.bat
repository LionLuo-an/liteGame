@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\pack.ps1"
set "PACK_EXIT=%ERRORLEVEL%"
echo.
pause
exit /b %PACK_EXIT%
