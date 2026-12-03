@echo off
setlocal

echo ===========================================
echo       LiteGame - Open Android Studio
echo ===========================================
echo.

echo [INFO] Opening project in Android Studio...
call npx.cmd cap open android

if %errorlevel% neq 0 (
    echo.
    echo [NOTE] If Android Studio did not open automatically,
    echo please open Android Studio manually and select folder:
    echo %~dp0android
)

echo.
pause
