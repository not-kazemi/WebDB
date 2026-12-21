@echo off
setlocal enabledelayedexpansion
chcp 65001 >nul
title WebDB — Jelszavak visszaállítása

set "SCRIPT_DIR=%~dp0"
set "EXE_PATH=%SCRIPT_DIR%WebDB.exe"
set "LOG_DIR=%SCRIPT_DIR%logs"
if not exist "%LOG_DIR%" mkdir "%LOG_DIR%" >nul 2>&1
for /f %%I in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HH-mm-ss" 2^>nul') do set "TS=%%I"
if "%TS%"=="" set "TS=log"
set "LOGFILE=%LOG_DIR%\bat_jelszo_reset_%TS%.log"

echo [%DATE% %TIME%] Jelszo visszaallitas indult>> "%LOGFILE%"

echo ============================================================
echo   Jelszavak visszaállítása (adatvesztés nélkül)
echo ============================================================
echo.
echo Ez a művelet törli a beállított jelszavakat, hogy a következő
echo indításkor újakat lehessen megadni.
echo.
echo FONTOS: Minden adat, mező, lomtár és biztonsági mentés
echo érintetlen marad!
echo.
if not exist "%EXE_PATH%" (
    echo [%DATE% %TIME%] HIBA: WebDB.exe nem talalhato: %EXE_PATH%>> "%LOGFILE%"
    set "ERRMSG=Nem talalhato a WebDB.exe ebben a mappaban: %EXE_PATH%"
    goto fail
)

set /p "CONFIRM=Biztosan folytatja? (I = igen, bármi más = mégse): "
if /I not "%CONFIRM%"=="I" (
    echo [%DATE% %TIME%] Megszakitva a felhasznalo altal.>> "%LOGFILE%"
    echo.
    echo Megszakítva. Nem történt változtatás.
    echo.
    pause
    exit /b 0
)

echo.
"%EXE_PATH%" --reset-passcode --data-dir "%SCRIPT_DIR:~0,-1%" --no-browser >> "%LOGFILE%" 2>&1
if errorlevel 1 (
    echo [%DATE% %TIME%] HIBA: reset-passcode errorlevel=%ERRORLEVEL%>> "%LOGFILE%"
    set "ERRMSG=A jelszo visszaallitasa hibaval leallt (kod: %ERRORLEVEL%)."
    goto fail
)

echo [%DATE% %TIME%] SIKER: Jelszavak visszaallitva>> "%LOGFILE%"
type "%LOGFILE%"
echo.
echo Napló: %LOGFILE%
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
