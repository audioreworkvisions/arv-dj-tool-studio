@echo off
cd /d "%~dp0"
if not exist node_modules\electron\dist\electron.exe call npm ci
if errorlevel 1 goto failed
call npm run dist
if errorlevel 1 goto failed
echo Portable EXE befindet sich im Ordner dist\performance.
pause
exit /b 0
:failed
echo Build fehlgeschlagen.
pause
exit /b 1
