@echo off
echo Building package...
echo Importing developer certificate for signing...
fnpack.exe cert import -key "%~dp0..\..\developer.key" -crt "%~dp0..\..\developer.crt"
if errorlevel 1 (
    echo [ERROR] Failed to import developer certificate. Aborting packaging.
    pause
    exit /b 1
)
fnpack.exe build .
pause
