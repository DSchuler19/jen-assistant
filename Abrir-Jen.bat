@echo off
title J.E.N. - Central Privada
cd /d "%~dp0"

set "JEN_PORT=47831"
set "JEN_URL=http://127.0.0.1:%JEN_PORT%"

powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri '%JEN_URL%/api/health' -TimeoutSec 2; if ($r.ok -eq $true) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
if %errorlevel%==0 goto open_browser

powershell -NoProfile -WindowStyle Hidden -Command "Start-Process -FilePath 'node' -ArgumentList 'dist\src\api\start-api.js' -WorkingDirectory '%~dp0' -WindowStyle Hidden"

for /L %%i in (1,1,10) do (
  timeout /t 1 /nobreak >nul
  powershell -NoProfile -Command "try { $r = Invoke-RestMethod -Uri '%JEN_URL%/api/health' -TimeoutSec 1; if ($r.ok -eq $true) { exit 0 } else { exit 1 } } catch { exit 1 }" >nul 2>&1
  if not errorlevel 1 goto open_browser
)

:open_browser
start "" "%JEN_URL%"
