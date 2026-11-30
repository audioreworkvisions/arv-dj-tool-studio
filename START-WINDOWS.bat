@echo off
setlocal
set "ELECTRON_RUN_AS_NODE="
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
 echo Node.js LTS fehlt. Bitte zuerst https://nodejs.org/ installieren.
 pause
 exit /b 1
)
if not exist node_modules\electron\dist\electron.exe (
 echo Installiere Abhaengigkeiten. Internetverbindung erforderlich.
 call npm ci
 if errorlevel 1 goto failed
)
call npm start
if errorlevel 1 goto failed
exit /b 0
:failed
echo Start fehlgeschlagen. Fehler oben pruefen.
pause
exit /b 1
