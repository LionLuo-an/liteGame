@echo off
setlocal

echo ===========================================
echo       LiteGame - Android Build Tool
echo ===========================================
echo.

set "PROJECT_ROOT=%~dp0"
set "FRONTEND_DIR=%PROJECT_ROOT%frontend"
set "ANDROID_DIR=%FRONTEND_DIR%\android"

if not exist "%FRONTEND_DIR%" (
    echo [ERROR] Frontend directory not found at:
    echo %FRONTEND_DIR%
    echo.
    pause
    exit /b 1
)

cd /d "%FRONTEND_DIR%"

echo [1/3] Building frontend production bundle (npm run build)...
call npm.cmd run build
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Frontend build failed!
    echo.
    pause
    exit /b %errorlevel%
)

echo.
echo [2/3] Syncing assets to native Android project (npx cap sync android)...
call npx.cmd cap sync android
if %errorlevel% neq 0 (
    echo.
    echo [ERROR] Capacitor sync failed!
    echo.
    pause
    exit /b %errorlevel%
)

echo.
echo [3/3] Attempting to compile Android Debug APK with Gradle...
if exist "%ANDROID_DIR%\gradlew.bat" (
    cd /d "%ANDROID_DIR%"
    call gradlew.bat assembleDebug
    if %errorlevel% equ 0 (
        echo.
        echo ===========================================
        echo [SUCCESS] Android APK built successfully!
        if not exist "%PROJECT_ROOT%dist-apk" mkdir "%PROJECT_ROOT%dist-apk"
        if exist "%ANDROID_DIR%\app\build\outputs\apk\debug\app-debug.apk" (
            copy /y "%ANDROID_DIR%\app\build\outputs\apk\debug\app-debug.apk" "%PROJECT_ROOT%dist-apk\litegame-debug.apk" >nul
            echo [OUTPUT] APK saved to: %PROJECT_ROOT%dist-apk\litegame-debug.apk
        )
        echo ===========================================
    ) else (
        echo.
        echo [NOTE] Local JDK/Android SDK not found or Gradle build failed.
        echo [TIP] Run open-android.bat to build and run the project in Android Studio.
    )
) else (
    echo [NOTE] gradlew.bat not found. Please open the project in Android Studio.
)

echo.
pause
