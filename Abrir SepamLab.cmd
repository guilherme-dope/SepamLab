@echo off
cd /d "%~dp0"
set "NODE=node.exe"
if exist "runtime\node.exe" set "NODE=runtime\node.exe"
"%NODE%" -v >nul 2>&1 || (echo Instale o Node.js 22 ou superior e tente novamente. & pause & exit /b 1)
start "SepamLab - servidor local" /min "%NODE%" server.cjs
timeout /t 2 /nobreak >nul
start "" "http://127.0.0.1:18740"

