@echo off
setlocal

echo ===========================================
echo       LiteGame Icon Generator
echo ===========================================

set "ROOT_DIR=%~dp0"
set "FRONTEND_DIR=%ROOT_DIR%frontend"
set "SVG_SRC=%ROOT_DIR%icon_64@1x.svg"

if not exist "%FRONTEND_DIR%" (
    echo [ERROR] Frontend directory not found at: %FRONTEND_DIR%
    pause
    exit /b 1
)

cd /d "%FRONTEND_DIR%"

:: 1. Check for SVG icon file
if exist "%SVG_SRC%" (
    echo [INFO] Found SVG icon at: %SVG_SRC%
) else if exist "%FRONTEND_DIR%\icon_64@1x.svg" (
    set "SVG_SRC=%FRONTEND_DIR%\icon_64@1x.svg"
    echo [INFO] Found SVG icon at: %SVG_SRC%
) else if exist "%FRONTEND_DIR%\icon.svg" (
    set "SVG_SRC=%FRONTEND_DIR%\icon.svg"
    echo [INFO] Found SVG icon at: %SVG_SRC%
) else (
    echo [ERROR] No icon_64@1x.svg found!
    echo Please make sure your icon file is at:
    echo %ROOT_DIR%icon_64@1x.svg
    echo.
    pause
    exit /b 1
)

:: 2. Prepare assets folder
echo [INFO] Preparing assets directory...
if not exist "assets" mkdir assets
copy /Y "%SVG_SRC%" "assets\icon.svg" >nul
copy /Y "%SVG_SRC%" "assets\icon-only.svg" >nul
copy /Y "%SVG_SRC%" "assets\logo.svg" >nul

:: 3. Run Capacitor Assets tool
echo [INFO] Checking generation tool...
if not exist "node_modules\@capacitor\assets" (
    echo [INFO] Installing @capacitor/assets...
    call npm install --save-dev @capacitor/assets --registry=https://registry.npmmirror.com
)

:: 4. Generate icons and splash screens
echo [INFO] Generating icons and splash screens from SVG...
call npx @capacitor/assets generate --android --assetPath assets --iconBackgroundColor "#ffffff"

echo.
echo [SUCCESS] Android icons successfully generated from SVG!
echo You can now sync and rebuild your app:
echo npx cap sync android
echo.
pause
