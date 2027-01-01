@echo off
title Encerrando J.E.N. e Ollama...
echo Encerrando apenas o servidor da J.E.N. e o motor local Ollama...
powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -match 'start-api\.js' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
taskkill /F /IM ollama.exe /T >nul 2>&1
taskkill /F /IM "ollama app.exe" /T >nul 2>&1
echo J.E.N. fechada com seguranca (outros projetos preservados)!
timeout /t 2 >nul
