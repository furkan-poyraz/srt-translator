@echo off
chcp 65001 >nul
title SRT/VTT Çevirmen
cd /d "%~dp0"
echo.
echo ==========================================
echo   SRT/VTT Turkce Cevirmen baslatiliyor...
echo ==========================================
echo.
echo Sunucu adresi: http://localhost:3737
echo Kapatmak icin bu pencereyi kapatin (CTRL+C)
echo.
timeout /t 2 /nobreak >nul
start "" chrome "http://localhost:3737"
node server.js
pause
