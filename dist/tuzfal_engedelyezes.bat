@echo off
chcp 65001 >nul
title WebDB — Windows Tűzfal engedélyezése

echo ============================================================
echo   WebDB — Munkahelyi Wi-Fi tűzfal szabály beállítása
echo ============================================================
echo.

net session >nul 2>&1
if errorlevel 1 (
    echo HIBA: Ezt a fájlt rendszergazdaként kell futtatni!
    echo.
    echo Kattintson jobb gombbal a "tuzfal_engedelyezes.bat" fájlra,
    echo és válassza a "Futtatás rendszergazdaként" lehetőséget.
    echo.
    pause
    exit /b 1
)

echo Régi szabály eltávolítása (ha létezett)...
netsh advfirewall firewall delete rule name="WebDB (8080)" >nul 2>&1

echo Új bejövő szabály hozzáadása a 8080-as porthoz (Magán / Munkahelyi Wi-Fi)...
netsh advfirewall firewall add rule name="WebDB (8080)" dir=in action=allow protocol=TCP localport=8080 profile=private >nul

if errorlevel 1 (
    echo.
    echo HIBA: Nem sikerült létrehozni a tűzfal szabályt.
    echo.
    pause
    exit /b 1
)

echo.
echo KÉSZ! A WebDB (TCP 8080) mostantól elérhető a munkahelyi Wi-Fi hálózaton.
echo.
pause
