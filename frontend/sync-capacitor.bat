@echo off
setlocal

echo ===========================================
echo       LiteGame - Sync Web and Android
echo ===========================================
echo.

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
