@echo off
setlocal

echo ===========================================
echo       LiteGame - Sync Web and Android
echo ===========================================
echo.

set "FRONTEND_DIR=%~dp0frontend"

if not exist "%FRONTEND_DIR%" (
    echo [ERROR] Frontend directory not found at:
    echo %FRONTEND_DIR%
    echo.
    pause
    exit /b 1
)

cd /d "%FRONTEND_DIR%"

echo [1/2] Building frontend production bundle (npm run build)...
call npm.cmd run build
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Frontend build failed!
    echo.
    pause
    exit /b %errorlevel%
)

echo.
echo [2/2] Syncing assets to native Android project (npx cap sync android)...
call npx.cmd cap sync android
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Capacitor sync failed!
    echo.
    pause
    exit /b %errorlevel%
)

echo.
echo ===========================================
echo [SUCCESS] Sync complete! Native Android assets are up to date.
echo ===========================================
echo.
pause
