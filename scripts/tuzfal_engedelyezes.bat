@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title WebDB — Windows Tűzfal engedélyezése

set "SCRIPT_DIR=%~dp0"
set "LOG_DIR=%SCRIPT_DIR%logs"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>&1
for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm-ss" 2^>nul') do set "TS=%%I"
if "%TS%"=="" set "TS=log"
set "LOGFILE=%LOG_DIR%\bat_tuzfal_%TS%.log"

set "PORT=8080"
if exist "%SCRIPT_DIR%webdb_config.json" (
    for /f %%P in ('powershell -NoProfile -Command "try { (Get-Content -Raw '%SCRIPT_DIR%webdb_config.json' | ConvertFrom-Json).defaultPort } catch { 8080 }" 2^>nul') do set "FOUND_PORT=%%P"
    if not "!FOUND_PORT!"=="" set "PORT=!FOUND_PORT!"
)

echo [%DATE% %TIME%] WebDB tuzfal beallitas indult (Port: %PORT%)>> "%LOGFILE%"
echo ============================================================
echo   Helyi Wi-Fi tűzfal szabály beállítása (TCP %PORT%)
echo ============================================================
echo.

net session >nul 2>&1
if errorlevel 1 (
    echo [%DATE% %TIME%] HIBA: Nem rendszergazdakent fut!>> "%LOGFILE%"
    set "ERRMSG=Ezt a fajlt rendszergazdakent kell futtatni! Kattintson jobb gombbal es valassza a Futtatas rendszergazdakent lehetoseget."
    goto fail
)

echo Régi szabály eltávolítása (ha létezett)...
netsh advfirewall firewall delete rule name="WebDB (%PORT%)" >> "%LOGFILE%" 2>&1
netsh advfirewall firewall delete rule name="WebDB (8080)" >> "%LOGFILE%" 2>&1

echo Új bejövő szabály hozzáadása a(z) %PORT%-es porthoz (Magán / Helyi Wi-Fi)...
netsh advfirewall firewall add rule name="WebDB (%PORT%)" dir=in action=allow protocol=TCP localport=%PORT% profile=private >> "%LOGFILE%" 2>&1

if errorlevel 1 (
    echo [%DATE% %TIME%] HIBA: netsh szabaly letrehozasa sikertelen (errorlevel=%ERRORLEVEL%)>> "%LOGFILE%"
    set "ERRMSG=Nem sikerult letrehozni a tuzfal szabalyt a(z) %PORT% porthoz."
    goto fail
)

echo [%DATE% %TIME%] SIKER: Tuzfal szabaly letrehozva (TCP %PORT%)>> "%LOGFILE%"
echo.
echo KÉSZ! A szerver (TCP %PORT%) mostantól elérhető a helyi Wi-Fi hálózaton.
echo Napló: %LOGFILE%
echo.
pause
exit /b 0

:fail
echo.
echo ============================================================
echo   HIBA: %ERRMSG%
echo   Részletes napló mentve ide:
echo     %LOGFILE%
echo ============================================================
echo.
set /p "COPYCHOICE=[M] Teljes naplo masolasa vagolapra | [Enter] Kilepes: "
if /I "%COPYCHOICE%"=="M" (
    type "%LOGFILE%" | clip
    echo A teljes naplo a vagolapra kerult.
    pause
)
exit /b 1
