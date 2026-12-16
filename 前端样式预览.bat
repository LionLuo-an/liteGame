@echo off
setlocal
chcp 65001 >nul
title LiteGame - Mock Preview
pushd "%~dp0frontend" || goto :failed
where node.exe >nul 2>nul || goto :missing
where npm.cmd >nul 2>nul || goto :missing
if not exist "node_modules\vite\bin\vite.js" (
    echo Installing frontend dependencies...
    call npm.cmd ci --ignore-scripts --no-audit --no-fund
    if errorlevel 1 goto :failed
)
echo LiteGame mock preview - press Ctrl+C to stop.
call npm.cmd run mock
if errorlevel 1 goto :failed
popd
exit /b 0

:missing
echo Please install Node.js and npm first.
:failed
echo Preview could not start. Check the errors above.
pause
exit /b 1
