@echo off
setlocal

echo ===========================================
echo       LiteGame Icon Generator
echo ===========================================

set "SVG_SRC=%~dp0..\icon_64@1x.svg"

:: 1. Check for icon file
if not exist "%SVG_SRC%" (
    if exist "%~dp0icon_64@1x.svg" (
        set "SVG_SRC=%~dp0icon_64@1x.svg"
    ) else if exist "%~dp0icon.svg" (
        set "SVG_SRC=%~dp0icon.svg"
    ) else (
        echo [ERROR] No icon_64@1x.svg found!
        echo Please make sure your icon file is at:
        echo %~dp0..\icon_64@1x.svg
        echo.
        pause
        exit /b 1
    )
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
