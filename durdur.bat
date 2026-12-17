@echo off
chcp 65001 >nul
title SRT/VTT Çevirmen Durdur
echo.
echo  SRT/VTT Cevirmen sunucusu (port 3737) durduruluyor...

rem 3737 portunu dinleyen PID'leri bul ve sonlandir
set "found="
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":3737" ^| findstr "LISTENING"') do (
    set "found=1"
    echo  PID %%P sonlandiriliyor...
    taskkill /F /PID %%P >nul 2>&1
)

if defined found (
    echo  Durduruldu.
) else (
    echo  Calisan sunucu bulunamadi ^(zaten kapali^).
)

echo.
timeout /t 2 >nul
