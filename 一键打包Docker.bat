@echo off
if "%~1"=="RUNNING_IN_SUBPROCESS" goto :Main

REM Physical anti-exit wrapper
cmd /k ""%~f0" RUNNING_IN_SUBPROCESS"
exit /b

:Main
setlocal enabledelayedexpansion

title LiteGame Docker Build Tool

echo ===================================================
echo     LiteGame Docker Build and Packaging Tool
echo ===================================================
echo.

REM Change to project root directory
cd /d "%~dp0"

REM 1. Auto extract version from manifest
set "VERSION=1.0.6"
if exist "lite.game\manifest" for /f "tokens=2 delims==" %%i in ('findstr /i "^version=" "lite.game\manifest"') do set "VERSION=%%i"

echo [INFO] Current LiteGame Version: %VERSION%
echo [INFO] Checking Docker engine status...
echo.

REM 2. Check Docker engine status
docker info >nul 2>&1
if %errorlevel% neq 0 goto :ErrorDocker

echo [1/3] Building LiteGame Docker image...
echo [Image Tag] luodichanagn/litegame:latest
echo [Image Tag] luodichanagn/litegame:%VERSION%
echo.

REM Multi-registry fallback build
set "DOCKERFILE_PATH=Docker\Dockerfile"
if not exist "%DOCKERFILE_PATH%" set "DOCKERFILE_PATH=Dockerfile"

docker build -t luodichanagn/litegame:latest -t luodichanagn/litegame:%VERSION% -f %DOCKERFILE_PATH% .
if %errorlevel% equ 0 goto :BuildSuccess

echo.
echo [WARN] Default registry timed out, trying HuaweiCloud mirror...
docker build --build-arg BASE_IMAGE_PREFIX=swr.cn-north-4.myhuaweicloud.com/ddn-k8s/docker.io/ -t luodichanagn/litegame:latest -t luodichanagn/litegame:%VERSION% -f %DOCKERFILE_PATH% .
if %errorlevel% equ 0 goto :BuildSuccess

echo.
echo [WARN] Trying 1ms mirror accelerator...
docker build --build-arg BASE_IMAGE_PREFIX=docker.1ms.run/ -t luodichanagn/litegame:latest -t luodichanagn/litegame:%VERSION% -f %DOCKERFILE_PATH% .
if %errorlevel% equ 0 goto :BuildSuccess

echo.
echo [ERROR] Docker build failed. Please check network connection or Dockerfile.
goto :ErrorBuild

:BuildSuccess
echo.
echo ===================================================
echo [SUCCESS] LiteGame Docker Image Built Successfully!
echo ===================================================
echo.
echo Please select next action:
echo   [1] Export as .tar offline image (Saved to litegame_v%VERSION%.tar)
echo   [2] Push image to Docker Hub (luodichanagn/litegame)
echo   [3] Exit (Keep in local Docker image list)
echo.
set /p "CHOICE=Enter choice number (1-3): "

if "%CHOICE%"=="1" goto :ExportTar
if "%CHOICE%"=="2" goto :PushHub
goto :Finish

:ExportTar
echo.
echo [INFO] Exporting image file to litegame_v%VERSION%.tar ...
docker save -o "litegame_v%VERSION%.tar" luodichanagn/litegame:%VERSION%
if %errorlevel% neq 0 goto :ExportFail
echo.
echo [SUCCESS] Image file saved to: litegame_v%VERSION%.tar
goto :End

:ExportFail
echo [ERROR] Failed to export image!
goto :End

:PushHub
echo.
echo [INFO] Pushing image to Docker Hub...
docker push luodichanagn/litegame:latest
docker push luodichanagn/litegame:%VERSION%
if %errorlevel% neq 0 goto :PushFail
echo.
echo [SUCCESS] Image successfully pushed to Docker Hub!
goto :End

:PushFail
echo [ERROR] Push failed, please make sure you ran 'docker login' in terminal!
goto :End

:Finish
echo.
echo [DONE] Build complete. Local image is ready.
goto :End

:ErrorDocker
echo [ERROR] Docker Desktop or Docker service is not running!
echo Please start Docker Desktop first.
goto :End

:ErrorBuild
echo [ERROR] Build failed!
goto :End

:End
echo.
pause
