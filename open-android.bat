@echo off
setlocal

echo ===========================================
echo       LiteGame - Open Android Studio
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

echo [INFO] Opening project in Android Studio...
call npx.cmd cap open android

if %errorlevel% neq 0 (
    echo.
    echo [NOTE] If Android Studio did not open automatically,
    echo please open Android Studio manually and select folder:
    echo %FRONTEND_DIR%\android
)

echo.
pause
